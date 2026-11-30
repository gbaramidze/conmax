-- Внешний ИИ-помощник (Claude) через MCP: подключение, ключи, журнал. См. docs: 04-modules/31-mcp.md.
--
-- Помощник НЕ получает токен Supabase. Проверено 30.11.2026: токеном OAuth-сервера Supabase можно обращаться к API базы
-- в обход MCP и даже сменить пароль пользователя, а второй фактор в нём не сохраняется (всегда aal1). Поэтому ключи свои:
-- случайная строка, которую понимает только Edge-функция `mcp`; в базе лежит только её хеш (SHA-256).
--
-- Вход: OAuth 2.1, код + PKCE (S256). Клиенты заведены заранее (`mcp_clients`), саморегистрации нет. Согласие человек даёт
-- на странице `/oauth/consent` своим обычным входом: код выдаёт `mcp_authorize`, она требует введённый второй фактор
-- (через `private.tenant_id()`) и право `ai.connect`. Право по умолчанию никому не выдано, внешним недоступно.
-- При каждом вызове заново проверяются ключ, статус человека и право, поэтому отзыв и блокировка действуют сразу.

-- ---------------------------------------------------------------------------
-- Право
-- ---------------------------------------------------------------------------
insert into public.permissions (code, module, sort, label, tenant_only, external_ok) values
  ('ai.connect', 'Администрирование', 109, 'Подключать ИИ-помощника (Claude)', true, false)
on conflict (code) do nothing;

create or replace function public.my_tenant_permissions() returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct rp.permission order by rp.permission), '{}')
    from public.user_tenant_roles utr
    join public.role_permissions rp on rp.role_id = utr.role_id
   where utr.user_id = auth.uid() and utr.tenant_id = private.tenant_id()
     and (rp.permission like 'admin.%' or rp.permission like 'staff.%' or rp.permission in ('mail.connect', 'ai.connect'));
$$;

-- ---------------------------------------------------------------------------
-- Таблицы
-- ---------------------------------------------------------------------------
create table public.mcp_clients (
  id            text primary key check (id ~ '^[a-z0-9-]{3,60}$'),
  name          text not null check (length(btrim(name)) between 1 and 80),
  redirect_uris text[] not null default '{}',
  -- программы на компьютере (Claude Code): http://localhost:<любой порт>/callback
  loopback      boolean not null default false,
  enabled       boolean not null default true
);
insert into public.mcp_clients (id, name, redirect_uris, loopback) values
  ('conmax-claude', 'Claude', array['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'], false),
  ('conmax-claude-code', 'Claude Code', '{}', true);

create table public.mcp_connections (
  id                 uuid primary key default public.uuidv7(),
  tenant_id          uuid not null references public.tenants(id) on delete cascade,
  user_id            uuid not null references public.users(id) on delete cascade,
  client_id          text not null references public.mcp_clients(id),
  resource           text not null,
  aal                text not null,                    -- уровень входа в момент согласия
  created_at         timestamptz not null default now(),
  last_used_at       timestamptz,
  revoked_at         timestamptz,
  access_hash        bytea unique,
  access_expires_at  timestamptz,
  refresh_hash       bytea unique,
  refresh_expires_at timestamptz,
  -- уже использованные ключи обновления: повтор такого ключа означает утечку, подключение закрывается
  refresh_used       bytea[] not null default '{}'
);
create index on public.mcp_connections (user_id) where revoked_at is null;
create index on public.mcp_connections using gin (refresh_used);

create table public.mcp_codes (
  code_hash     bytea primary key,
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  user_id       uuid not null references public.users(id) on delete cascade,
  client_id     text not null references public.mcp_clients(id),
  redirect_uri  text not null,
  challenge     text not null,
  resource      text not null,
  aal           text not null,
  expires_at    timestamptz not null,
  connection_id uuid references public.mcp_connections(id) on delete cascade   -- заполнено = код использован
);

create table public.mcp_log (
  id            uuid primary key default public.uuidv7(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  user_id       uuid not null references public.users(id) on delete cascade,
  connection_id uuid not null references public.mcp_connections(id) on delete cascade,
  tool          text not null,
  args          jsonb not null default '{}',
  status        text not null default 'started' check (status in ('started', 'ok', 'denied', 'error')),
  created_at    timestamptz not null default now(),
  finished_at   timestamptz
);
create index on public.mcp_log (user_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['mcp_clients', 'mcp_connections', 'mcp_codes', 'mcp_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
  end loop;
end $$;

-- Человек видит только свои подключения (без хешей) и свой журнал
create policy mcp_connections_select on public.mcp_connections for select to authenticated
  using (tenant_id = (select private.tenant_id()) and user_id = (select auth.uid()));
grant select (id, tenant_id, user_id, client_id, created_at, last_used_at, revoked_at) on public.mcp_connections to authenticated;
create policy mcp_log_select on public.mcp_log for select to authenticated
  using (tenant_id = (select private.tenant_id()) and user_id = (select auth.uid()));
grant select on public.mcp_log to authenticated;

-- ---------------------------------------------------------------------------
-- Внутренние функции
-- ---------------------------------------------------------------------------
create function private.mcp_hash(p_value text) returns bytea
language sql immutable set search_path = '' as $$
  select extensions.digest(convert_to(coalesce(p_value, ''), 'utf8'), 'sha256');
$$;

create function private.mcp_b64u(p_value bytea) returns text
language sql immutable set search_path = '' as $$
  select translate(encode(p_value, 'base64'), E'+/=\n', '-_');
$$;

create function private.mcp_new_key(p_prefix text) returns text
language sql volatile set search_path = '' as $$
  select p_prefix || private.mcp_b64u(extensions.gen_random_bytes(32));
$$;

create function private.mcp_redirect_ok(p_client text, p_redirect text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.mcp_clients c
     where c.id = p_client and c.enabled
       and (p_redirect = any (c.redirect_uris)
            or (c.loopback and p_redirect ~ '^http://(localhost|127\.0\.0\.1):[0-9]{1,5}/callback$')));
$$;

create function private.mcp_user_allowed(p_user uuid, p_tenant uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.users u
     where u.id = p_user and u.tenant_id = p_tenant and u.status = 'active' and not u.is_external and u.deleted_at is null
       and private.user_has_tenant_permission(p_user, p_tenant, 'ai.connect'));
$$;

-- Действующее подключение по ключу доступа (или ничего). Если второй фактор включили уже после согласия — нужно новое согласие.
create function private.mcp_connection(p_access text, p_resource text) returns setof public.mcp_connections
language sql stable security definer set search_path = '' as $$
  select c.*
    from public.mcp_connections c
    join public.mcp_clients cl on cl.id = c.client_id and cl.enabled
   where c.access_hash = private.mcp_hash(p_access)
     and c.resource = p_resource
     and c.revoked_at is null
     and c.access_expires_at > now()
     and private.mcp_user_allowed(c.user_id, c.tenant_id)
     and (c.aal = 'aal2' or not exists (select 1 from auth.mfa_factors f where f.user_id = c.user_id and f.status = 'verified'));
$$;

-- Новая пара ключей для подключения: доступ — 1 час, обновление — 30 дней
create function private.mcp_issue(p_connection uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_access  text := private.mcp_new_key('cmx_at_');
  v_refresh text := private.mcp_new_key('cmx_rt_');
begin
  update public.mcp_connections
     set refresh_used       = case when refresh_hash is null then refresh_used else refresh_used || refresh_hash end,
         access_hash        = private.mcp_hash(v_access),
         access_expires_at  = now() + interval '1 hour',
         refresh_hash       = private.mcp_hash(v_refresh),
         refresh_expires_at = now() + interval '30 days'
   where id = p_connection;
  return jsonb_build_object('access_token', v_access, 'refresh_token', v_refresh, 'token_type', 'Bearer', 'expires_in', 3600, 'scope', 'read');
end;
$$;

-- ---------------------------------------------------------------------------
-- Страница согласия (вызывает сам человек)
-- ---------------------------------------------------------------------------
create function public.mcp_auth_info(p_client text, p_redirect text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or private.tenant_id() is null then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if p_client is null or p_redirect is null or not private.mcp_redirect_ok(p_client, p_redirect) then
    raise exception 'mcp_client_invalid' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'client_name', (select name from public.mcp_clients where id = p_client),
    'allowed', private.mcp_user_allowed(auth.uid(), private.tenant_id()));
end;
$$;

create function public.mcp_authorize(p_client text, p_redirect text, p_challenge text, p_resource text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_code text;
begin
  if auth.uid() is null or private.tenant_id() is null or not private.mcp_user_allowed(auth.uid(), private.tenant_id()) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if p_client is null or p_redirect is null or not private.mcp_redirect_ok(p_client, p_redirect) then
    raise exception 'mcp_client_invalid' using errcode = '22023';
  end if;
  if p_challenge is null or p_challenge !~ '^[A-Za-z0-9_-]{43}$'
     or p_resource is null or length(p_resource) > 300 or p_resource !~ '^https?://[^ ?#]+/mcp$' then
    raise exception 'mcp_request_invalid' using errcode = '22023';
  end if;

  delete from public.mcp_codes where expires_at < now() - interval '1 day';
  v_code := private.mcp_new_key('cmx_ac_');
  insert into public.mcp_codes (code_hash, tenant_id, user_id, client_id, redirect_uri, challenge, resource, aal, expires_at)
  values (private.mcp_hash(v_code), private.tenant_id(), auth.uid(), p_client, p_redirect, p_challenge, p_resource,
          coalesce(auth.jwt() ->> 'aal', 'aal1'), now() + interval '2 minutes');
  return v_code;
end;
$$;

create function public.mcp_disconnect(p_connection uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.mcp_connections
     set revoked_at = now(), access_hash = null, refresh_hash = null
   where id = p_connection and user_id = auth.uid() and revoked_at is null;
  if not found then
    raise exception 'mcp_connection_not_found' using errcode = 'P0002';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Ключи (вызывает только Edge-функция). Ошибку возвращаем, а не бросаем: иначе откатится закрытие подключения.
-- ---------------------------------------------------------------------------
create function public.mcp_exchange(p_code text, p_client text, p_redirect text, p_verifier text, p_resource text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  c    public.mcp_codes;
  v_id uuid;
begin
  select * into c from public.mcp_codes where code_hash = private.mcp_hash(p_code) for update;
  if not found then
    return jsonb_build_object('error', 'invalid_grant');
  end if;
  -- повторное использование кода: закрываем то, что по нему уже выдано
  if c.connection_id is not null then
    update public.mcp_connections set revoked_at = now(), access_hash = null, refresh_hash = null
     where id = c.connection_id and revoked_at is null;
    return jsonb_build_object('error', 'invalid_grant');
  end if;
  if c.expires_at < now()
     or c.client_id is distinct from p_client
     or c.redirect_uri is distinct from p_redirect
     or c.resource is distinct from p_resource
     or coalesce(p_verifier, '') !~ '^[A-Za-z0-9._~-]{43,128}$'
     or private.mcp_b64u(private.mcp_hash(p_verifier)) is distinct from c.challenge
     or not private.mcp_redirect_ok(c.client_id, c.redirect_uri)
     or not private.mcp_user_allowed(c.user_id, c.tenant_id) then
    return jsonb_build_object('error', 'invalid_grant');
  end if;

  insert into public.mcp_connections (tenant_id, user_id, client_id, resource, aal)
  values (c.tenant_id, c.user_id, c.client_id, c.resource, c.aal) returning id into v_id;
  update public.mcp_codes set connection_id = v_id where code_hash = c.code_hash;
  return private.mcp_issue(v_id);
end;
$$;

create function public.mcp_refresh(p_refresh text, p_client text, p_resource text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_hash bytea := private.mcp_hash(p_refresh);
  c      public.mcp_connections;
begin
  select * into c from public.mcp_connections where refresh_hash = v_hash for update;
  if not found then
    update public.mcp_connections set revoked_at = now(), access_hash = null, refresh_hash = null
     where refresh_used @> array[v_hash] and revoked_at is null;
    return jsonb_build_object('error', 'invalid_grant');
  end if;
  if c.revoked_at is not null or c.refresh_expires_at < now()
     or c.client_id is distinct from p_client or c.resource is distinct from p_resource
     or not exists (select 1 from public.mcp_clients where id = c.client_id and enabled)
     or not private.mcp_user_allowed(c.user_id, c.tenant_id)
     or (c.aal <> 'aal2' and exists (select 1 from auth.mfa_factors f where f.user_id = c.user_id and f.status = 'verified')) then
    return jsonb_build_object('error', 'invalid_grant');
  end if;
  return private.mcp_issue(c.id);
end;
$$;

create function public.mcp_revoke_key(p_key text, p_client text) returns void
language sql volatile security definer set search_path = '' as $$
  update public.mcp_connections set revoked_at = now(), access_hash = null, refresh_hash = null
   where client_id = p_client and revoked_at is null and private.mcp_hash(p_key) in (access_hash, refresh_hash);
$$;

-- Проверка ключа без вызова инструмента (initialize, tools/list)
create function public.mcp_check(p_access text, p_resource text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.mcp_connection(p_access, p_resource));
$$;

-- Запись в журнал до выполнения: даже упавший запрос оставляет след. null = ключ не действует, 'limit' = слишком часто.
create function public.mcp_begin(p_access text, p_resource text, p_tool text, p_args jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  c    public.mcp_connections;
  v_id uuid;
begin
  select * into c from private.mcp_connection(p_access, p_resource);
  if not found then
    return null;
  end if;
  if (select count(*) from public.mcp_log where user_id = c.user_id and created_at > now() - interval '1 minute') >= 60 then
    return jsonb_build_object('error', 'limit');
  end if;
  update public.mcp_connections set last_used_at = now() where id = c.id;
  insert into public.mcp_log (tenant_id, user_id, connection_id, tool, args)
  values (c.tenant_id, c.user_id, c.id, left(p_tool, 60),
          case when length(p_args::text) <= 2000 then coalesce(p_args, '{}') else jsonb_build_object('truncated', true) end)
  returning id into v_id;
  return jsonb_build_object('log_id', v_id);
end;
$$;

create function public.mcp_finish(p_log uuid, p_status text) returns void
language sql volatile security definer set search_path = '' as $$
  update public.mcp_log set status = p_status, finished_at = now() where id = p_log and status = 'started';
$$;

revoke execute on function
  private.mcp_hash(text), private.mcp_b64u(bytea), private.mcp_new_key(text), private.mcp_redirect_ok(text, text),
  private.mcp_user_allowed(uuid, uuid), private.mcp_connection(text, text), private.mcp_issue(uuid),
  public.mcp_auth_info(text, text), public.mcp_authorize(text, text, text, text), public.mcp_disconnect(uuid),
  public.mcp_exchange(text, text, text, text, text), public.mcp_refresh(text, text, text), public.mcp_revoke_key(text, text),
  public.mcp_check(text, text), public.mcp_begin(text, text, text, jsonb), public.mcp_finish(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.mcp_auth_info(text, text), public.mcp_authorize(text, text, text, text), public.mcp_disconnect(uuid) to authenticated;
grant execute on function
  public.mcp_exchange(text, text, text, text, text), public.mcp_refresh(text, text, text), public.mcp_revoke_key(text, text),
  public.mcp_check(text, text), public.mcp_begin(text, text, text, jsonb), public.mcp_finish(uuid, text)
  to service_role;
