-- Помощник, этапы 3–4: совет по письму и чтение документов. См. docs: 04-modules/33-assistant-chat.md.
--
-- Совет опирается на то, что знает CONMAX: должность, строку «Чем я занимаюсь», свои задачи и действия. Всё это читается
-- с правами самого человека (security invoker): в совет не попадёт ничего, чего он не видит в CONMAX.

-- ---------------------------------------------------------------------------
-- «Чем я занимаюсь»: пишет и видит только сам человек
-- ---------------------------------------------------------------------------
create table public.assistant_about (
  user_id    uuid primary key default auth.uid() references public.users(id) on delete cascade,
  tenant_id  uuid not null default private.tenant_id() references public.tenants(id) on delete cascade,
  about      text not null default '' check (length(about) <= 500),
  updated_at timestamptz not null default now()
);
alter table public.assistant_about enable row level security;
revoke all on public.assistant_about from public, anon, authenticated, service_role;
create policy assistant_about_own on public.assistant_about for all to authenticated
  using (tenant_id = (select private.tenant_id()) and user_id = (select auth.uid()))
  with check (tenant_id = (select private.tenant_id()) and user_id = (select auth.uid()));
grant select on public.assistant_about to authenticated;

create function public.assistant_about_save(p_about text) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not private.assistant_allowed() then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  insert into public.assistant_about (user_id, tenant_id, about)
  values (auth.uid(), private.tenant_id(), left(btrim(coalesce(p_about, '')), 500))
  on conflict (user_id) do update set about = excluded.about, tenant_id = excluded.tenant_id, updated_at = now();
end;
$$;

-- ---------------------------------------------------------------------------
-- Кто я и чем занят: для совета по письму
-- ---------------------------------------------------------------------------
-- «Что я делал» — это выборка истории по человеку, такого индекса не было
create index if not exists entity_events_actor_idx on public.entity_events (actor_id, occurred_at desc) where actor_id is not null;

create function public.assistant_me() returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_me  uuid := auth.uid();
  v_res jsonb;
begin
  if not private.assistant_allowed() then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  with did as materialized (
    select e.entity_type, e.entity_id, max(e.occurred_at) as at
      from public.entity_events e
     where e.actor_id = v_me and e.occurred_at > now() - interval '45 days' and e.entity_type in ('task', 'document')
       and e.event_type not in ('pinned', 'unpinned', 'preview_set', 'overdue_escalated')
     group by 1, 2 order by 3 desc limit 60),
  mine as (
    select t.id from public.tasks t
     where t.tenant_id = (select private.tenant_id()) and t.assignee_id = v_me and t.deleted_at is null and t.status_category not in ('done', 'cancelled')
     order by t.due_date nulls last limit 80),
  things as (
    select 'task' as kind, t.key, t.title, p.code as project, l.name as place, t.status_category as status, t.due_date as due,
           t.assignee_id is not distinct from v_me as mine, d.at, '/projects/' || p.code || '/task/' || t.key as link
      from (select id from mine union select entity_id from did where entity_type = 'task') x
      join public.tasks t on t.id = x.id and t.deleted_at is null
      join public.projects p on p.id = t.project_id and p.deleted_at is null
      left join public.locations l on l.id = t.location_id
      left join did d on d.entity_type = 'task' and d.entity_id = t.id
    union all
    select 'document', doc.code, doc.title, p.code, null, null, null, false, d.at, '/projects/' || p.code || '/document/' || doc.id
      from did d
      join public.documents doc on doc.id = d.entity_id and doc.deleted_at is null
      join public.projects p on p.id = doc.project_id and p.deleted_at is null
     where d.entity_type = 'document')
  select jsonb_build_object(
      'name', u.full_name,
      'position', u.job_title,
      'about', coalesce((select a.about from public.assistant_about a where a.user_id = v_me), ''),
      -- по адресу ящика видно, пришло письмо лично или в копии
      'mailbox', (select m.email from public.mail_accounts m where m.user_id = v_me limit 1),
      'things', coalesce((select jsonb_agg(to_jsonb(things) order by things.at desc nulls last, things.due nulls last) from things), '[]'))
    into v_res
    from public.users u where u.id = v_me;
  return v_res;
end;
$$;

-- ---------------------------------------------------------------------------
-- Документы проекта: помощнику добавляются поиск и чтение текста
-- ---------------------------------------------------------------------------
create or replace function public.assistant_tool(p_tool text, p_args jsonb) returns jsonb
language plpgsql volatile set search_path = '' as $$
begin
  if not private.assistant_allowed() then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if p_tool is null or p_tool <> all (array[
       'list_projects', 'my_tasks', 'search_tasks', 'task', 'place', 'field_notes', 'meetings', 'meeting', 'schedule',
       'purchase_requests', 'inspections', 'work_progress', 'contractors', 'search_documents', 'read_document']) then
    raise exception 'tool_unknown' using errcode = '22023';
  end if;
  perform set_config('transaction_read_only', 'on', true);
  return private.mcp_tool(p_tool, coalesce(p_args, '{}'));
end;
$$;

revoke execute on function public.assistant_me(), public.assistant_about_save(text) from public, anon, authenticated, service_role;
grant execute on function public.assistant_me(), public.assistant_about_save(text) to authenticated;
