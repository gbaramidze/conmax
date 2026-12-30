-- Помощник: чат внутри CONMAX на своей модели. См. docs: 04-modules/33-assistant-chat.md.
--
-- Разговор ведёт Edge-функция `assistant` обычным входом сотрудника: она вызывает функции ниже его же токеном, модель токена
-- не видит. Данные отдают те же запросы, что у MCP (`private.mcp_tool`, миграции 173–175): права считаются как в самом CONMAX.
-- Текст вопросов и ответов в базу не пишется, в журнале только человек, время, какие данные запрошены и чем закончилось.

-- ---------------------------------------------------------------------------
-- Право: по умолчанию никому не выдано, внешним недоступно
-- ---------------------------------------------------------------------------
insert into public.permissions (code, module, sort, label, tenant_only, external_ok) values
  ('ai.chat', 'Администрирование', 110, 'Спрашивать помощника в CONMAX', true, false)
on conflict (code) do nothing;

create or replace function public.my_tenant_permissions() returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct rp.permission order by rp.permission), '{}')
    from public.user_tenant_roles utr
    join public.role_permissions rp on rp.role_id = utr.role_id
   where utr.user_id = auth.uid() and utr.tenant_id = private.tenant_id()
     and (rp.permission like 'admin.%' or rp.permission like 'staff.%' or rp.permission in ('mail.connect', 'ai.connect', 'ai.chat'));
$$;

-- private.tenant_id() пуст, пока не введён второй фактор, поэтому недовошедшему тоже отказ
create function private.assistant_allowed() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.users u
     where u.id = auth.uid() and u.tenant_id = private.tenant_id() and u.status = 'active' and not u.is_external and u.deleted_at is null
       and private.user_has_tenant_permission(u.id, u.tenant_id, 'ai.chat'));
$$;

-- ---------------------------------------------------------------------------
-- Журнал
-- ---------------------------------------------------------------------------
create table public.assistant_log (
  id          uuid primary key default public.uuidv7(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  user_id     uuid not null references public.users(id) on delete cascade,
  tools       text[] not null default '{}',   -- какие данные запрошены, без слов поиска
  status      text not null default 'started' check (status in ('started', 'ok', 'stopped', 'error')),
  error       text,                           -- короткий код, не текст
  created_at  timestamptz not null default now(),
  finished_at timestamptz
);
create index on public.assistant_log (user_id, created_at desc);

alter table public.assistant_log enable row level security;
revoke all on public.assistant_log from public, anon, authenticated, service_role;
create policy assistant_log_select on public.assistant_log for select to authenticated
  using (tenant_id = (select private.tenant_id()) and user_id = (select auth.uid()));
grant select on public.assistant_log to authenticated;

-- ---------------------------------------------------------------------------
-- Вопрос: начать и закончить
-- ---------------------------------------------------------------------------
create function public.assistant_begin() returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not private.assistant_allowed() then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if (select count(*) from public.assistant_log where user_id = auth.uid() and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'assistant_limit' using errcode = 'P0001';
  end if;
  insert into public.assistant_log (tenant_id, user_id) values (private.tenant_id(), auth.uid()) returning id into v_id;
  return v_id;
end;
$$;

create function public.assistant_finish(p_id uuid, p_tools text[], p_status text, p_error text default null) returns void
language sql volatile security definer set search_path = '' as $$
  update public.assistant_log
     set status = p_status, error = left(p_error, 40), finished_at = clock_timestamp(),
         tools = coalesce((select array_agg(left(t.name, 40) order by t.n) from unnest(p_tools) with ordinality t(name, n) where t.n <= 20), '{}')
   where id = p_id and user_id = auth.uid() and status = 'started';
$$;

-- ---------------------------------------------------------------------------
-- Данные: роль и права самого человека, транзакция только для чтения
-- ---------------------------------------------------------------------------
-- Список короче, чем у MCP: маленькая модель в большом наборе путается, а бюджет и документы ждут модели побольше.
create function public.assistant_tool(p_tool text, p_args jsonb) returns jsonb
language plpgsql volatile set search_path = '' as $$
begin
  if not private.assistant_allowed() then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if p_tool is null or p_tool <> all (array[
       'list_projects', 'my_tasks', 'search_tasks', 'task', 'place', 'field_notes', 'meetings', 'meeting', 'schedule',
       'purchase_requests', 'inspections', 'work_progress', 'contractors']) then
    raise exception 'tool_unknown' using errcode = '22023';
  end if;
  perform set_config('transaction_read_only', 'on', true);
  return private.mcp_tool(p_tool, coalesce(p_args, '{}'));
end;
$$;

revoke execute on function private.assistant_allowed(), public.assistant_begin(), public.assistant_finish(uuid, text[], text, text), public.assistant_tool(text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function private.assistant_allowed(), public.assistant_begin(), public.assistant_finish(uuid, text[], text, text), public.assistant_tool(text, jsonb)
  to authenticated;
