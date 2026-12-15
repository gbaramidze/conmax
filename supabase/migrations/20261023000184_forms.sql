-- Формы проекта: конструктор, заполненные формы (Site Instruction и любые другие), маршрут, получатели, «кто за какие этажи отвечает».
--
-- Шаблон (`form_templates`) хранит поля и настройки в `schema`. Заполненная форма (`form_records`) держит свою копию `schema`,
-- поэтому правка шаблона старые записи не меняет. Номер (`SI-001`) выдаётся при отправке; счётчик — kind 'form:<id шаблона>',
-- с ключами задач не пересекается.
-- Путь: draft → (approval) → issued → in_progress → done → closed; cancelled — отменена. Вид `register` — без исполнения: выдана и всё.
-- Получатели фиксируются в момент выдачи: роли из шаблона, выбранные люди, ответственные за этажи (`floor_duties`), организации.
-- Список получателей из `data` при выдаче убирается: подрядчик видит запись, но не должен видеть, кому ещё она ушла.
-- Запись — только через функции. См. docs: 04-modules/32-forms.md.

insert into public.permissions (code, module, sort, label, tenant_only, external_ok) values
  ('form.view',    'Документы и качество', 1005, 'Видеть формы проекта (Site Instruction и другие)', false, false),
  ('form.create',  'Документы и качество', 1006, 'Заполнять и отправлять формы', false, false),
  ('form.approve', 'Документы и качество', 1007, 'Согласовывать и закрывать формы', false, false),
  ('form.manage',  'Документы и качество', 1008, 'Собирать формы в конструкторе и назначать этажи', false, false);

create or replace function private.permission_module(p_permission text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_permission like 'budget.%' or p_permission in ('cost.record', 'snapshot.create') or p_permission like 'risk.%' then 'budget'
    when p_permission like 'change.%' then 'contracts'
    when p_permission like 'schedule.%' or p_permission like 'progress.%' or p_permission like 'daily_log.%'
         or p_permission in ('baseline.create', 'period.manage', 'workitem.manage') then 'schedule'
    when p_permission like 'document.%' or p_permission like 'form.%' then 'documents'
    when p_permission like 'procurement.%' then 'procurement'
    when p_permission like 'inspection.%' or p_permission like 'walk.%' or p_permission like 'signal.%' then 'reporting'
    else null
  end
$$;

-- Права выводятся из уже выданных: видит внутреннее — видит формы; грузит документы или ведёт задачи — заполняет;
-- выпускает документы — согласует; настраивает проект — собирает формы. Внешние роли внутреннего не видят и прав не получают.
create or replace function private.form_perm_for(p_permission text) returns text[]
language sql immutable set search_path = '' as $$
  select case p_permission
    when 'document.upload'         then array['form.create']
    when 'task.create'             then array['form.create']
    when 'document.publish'        then array['form.approve']
    when 'project.settings.manage' then array['form.manage']
    when 'comment.internal.view'   then array['form.view']
    else array[]::text[]
  end
$$;
insert into public.role_permissions (tenant_id, role_id, permission)
select distinct rp.tenant_id, rp.role_id, p
  from public.role_permissions rp
  join public.roles r on r.id = rp.role_id and r.deleted_at is null
 cross join lateral unnest(private.form_perm_for(rp.permission)) p
 where exists (select 1 from public.role_permissions i where i.role_id = r.id and i.permission = 'comment.internal.view')
on conflict do nothing;
drop function private.form_perm_for(text);

-- Системные роли новых компаний
create or replace function private.roles_form_defaults() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.is_system then
    insert into public.role_permissions (tenant_id, role_id, permission)
    select new.tenant_id, new.id, p
      from unnest(case
        when new.code in ('project_manager', 'tenant_admin') then array['form.view', 'form.create', 'form.approve', 'form.manage']
        when new.code in ('chief_engineer', 'pto')           then array['form.view', 'form.create', 'form.approve']
        when new.code in ('designer', 'foreman', 'master', 'safety_officer') then array['form.view', 'form.create']
        when new.code in ('economist', 'observer')           then array['form.view']
        else array[]::text[] end) p
    on conflict do nothing;
  end if;
  return null;
end;
$$;
create trigger roles_form_defaults after insert on public.roles for each row execute function private.roles_form_defaults();

insert into public.entity_types (code, module, features) values ('form_record', 'forms', array['comments', 'attachments', 'activity']);

-- ---------------------------------------------------------------------------
-- Таблицы
-- ---------------------------------------------------------------------------
create table public.form_templates (
  id          uuid primary key default public.uuidv7(),
  tenant_id   uuid not null references public.tenants(id),
  project_id  uuid not null references public.projects(id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 120),
  description text not null default '' check (char_length(description) <= 1000),
  prefix      text not null check (prefix ~ '^[A-Z][A-Z0-9]{0,7}$'),
  schema      jsonb not null check (pg_column_size(schema) <= 131072),
  status      text not null default 'draft' check (status in ('draft', 'active', 'archived')),
  created_by  uuid default auth.uid() references public.users(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index form_templates_prefix_uniq on public.form_templates (project_id, prefix);

create table public.form_records (
  id            uuid primary key default public.uuidv7(),
  tenant_id     uuid not null references public.tenants(id),
  project_id    uuid not null references public.projects(id) on delete cascade,
  template_id   uuid not null references public.form_templates(id),
  template_name text not null,
  schema        jsonb not null,
  number        integer,
  key           text,
  title         text not null default '' check (char_length(title) <= 200),
  data          jsonb not null default '{}'::jsonb check (pg_column_size(data) <= 262144),
  status        text not null default 'draft' check (status in ('draft', 'approval', 'issued', 'in_progress', 'done', 'closed', 'cancelled')),
  priority      text check (priority is null or priority in ('normal', 'urgent', 'critical')),
  due_date      date,
  discipline_id uuid references public.disciplines(id),
  whole_project boolean not null default false,
  location_ids  uuid[] not null default '{}',
  created_by    uuid not null default auth.uid() references public.users(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  approved_by   uuid references public.users(id),
  approved_at   timestamptz,
  issued_at     timestamptz,
  done_by       uuid references public.users(id),
  done_at       timestamptz,
  closed_by     uuid references public.users(id),
  closed_at     timestamptz,
  unique (template_id, number)
);
create index on public.form_records (project_id, created_at desc);

create table public.form_recipients (
  id              uuid primary key default public.uuidv7(),
  tenant_id       uuid not null references public.tenants(id),
  record_id       uuid not null references public.form_records(id) on delete cascade,
  user_id         uuid not null references public.users(id) on delete cascade,
  organization_id uuid references public.organizations(id),
  source          text not null check (source in ('role', 'duty', 'manual', 'org')),
  acked_at        timestamptz,
  unique (record_id, user_id)
);
create index on public.form_recipients (user_id);

create table public.form_record_orgs (
  record_id       uuid not null references public.form_records(id) on delete cascade,
  organization_id uuid not null references public.organizations(id),
  tenant_id       uuid not null references public.tenants(id),
  primary key (record_id, organization_id)
);

create table public.form_files (
  id          uuid primary key default public.uuidv7(),
  tenant_id   uuid not null references public.tenants(id),
  record_id   uuid not null references public.form_records(id) on delete cascade,
  file_id     uuid not null references public.files(id),
  document_id uuid references public.documents(id) on delete set null,
  name        text not null check (char_length(name) between 1 and 300),
  position    integer not null default 0,
  unique (record_id, file_id)
);
create index on public.form_files (file_id);

create table public.form_events (
  id         uuid primary key default public.uuidv7(),
  tenant_id  uuid not null references public.tenants(id),
  record_id  uuid not null references public.form_records(id) on delete cascade,
  action     text not null,
  note       text not null default '' check (char_length(note) <= 4000),
  internal   boolean not null default false,
  actor_id   uuid default auth.uid() references public.users(id),
  created_at timestamptz not null default clock_timestamp()
);
create index on public.form_events (record_id, created_at);

-- Кто за какие этажи отвечает: организация ИЛИ человек; места — любые узлы структуры; без направления — все виды работ
create table public.floor_duties (
  id              uuid primary key default public.uuidv7(),
  tenant_id       uuid not null references public.tenants(id),
  project_id      uuid not null references public.projects(id) on delete cascade,
  organization_id uuid references public.organizations(id),
  user_id         uuid references public.users(id) on delete cascade,
  discipline_id   uuid references public.disciplines(id),
  whole_project   boolean not null default false,
  location_ids    uuid[] not null default '{}',
  note            text not null default '' check (char_length(note) <= 300),
  created_by      uuid default auth.uid() references public.users(id),
  created_at      timestamptz not null default now(),
  check (num_nonnulls(organization_id, user_id) = 1),
  check (whole_project or cardinality(location_ids) > 0)
);
create index on public.floor_duties (project_id);

do $$
declare t text;
begin
  foreach t in array array['form_templates', 'form_records', 'form_recipients', 'form_record_orgs', 'form_files', 'form_events', 'floor_duties'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Видимость
-- ---------------------------------------------------------------------------
create or replace function private.user_can_see_form(p_user uuid, p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.form_records r
     where r.id = p_id
       and private.user_can_see_project(p_user, r.project_id)
       and (r.created_by = p_user
            or (r.status <> 'draft'
                and private.user_has_project_permission(p_user, r.project_id, 'form.view')
                and private.user_has_project_permission(p_user, r.project_id, 'comment.internal.view'))
            -- остальным (подрядчик, сотрудник без прав на формы) — только выданное и адресованное им
            or (r.issued_at is not null
                and (exists (select 1 from public.form_recipients x where x.record_id = r.id and x.user_id = p_user)
                     or exists (select 1 from public.form_record_orgs o join public.users u on u.organization_id = o.organization_id
                                 where o.record_id = r.id and u.id = p_user)))));
$$;
create or replace function private.can_see_form(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$ select private.user_can_see_form(auth.uid(), p_id) $$;

-- Полный список получателей — тем, кто видит внутреннее
create or replace function private.can_see_form_list(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_see_form(p_id) and private.can_see_internal((select project_id from public.form_records where id = p_id))
$$;

create policy form_templates_select on public.form_templates for select to authenticated
  using (tenant_id = (select private.tenant_id()) and private.can_see_project(project_id) and private.can_see_internal(project_id));
create policy form_records_select on public.form_records for select to authenticated
  using (tenant_id = (select private.tenant_id()) and private.can_see_form(id));
create policy form_recipients_select on public.form_recipients for select to authenticated
  using (tenant_id = (select private.tenant_id()) and (user_id = (select auth.uid()) or private.can_see_form_list(record_id)));
create policy form_record_orgs_select on public.form_record_orgs for select to authenticated
  using (tenant_id = (select private.tenant_id()) and (organization_id = (select private.my_org_id()) or private.can_see_form_list(record_id)));
create policy form_files_select on public.form_files for select to authenticated
  using (tenant_id = (select private.tenant_id()) and private.can_see_form(record_id));
create policy form_events_select on public.form_events for select to authenticated
  using (tenant_id = (select private.tenant_id()) and case when internal then private.can_see_form_list(record_id) else private.can_see_form(record_id) end);
create policy floor_duties_select on public.floor_duties for select to authenticated
  using (tenant_id = (select private.tenant_id()) and private.can_see_project(project_id) and private.can_see_internal(project_id));

-- Форма как объект с обсуждением: реестр сущностей (прежние определения + form_record)
CREATE OR REPLACE FUNCTION private.entity_project_id(p_type text, p_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case p_type
    when 'project'    then (select id from public.projects where id = p_id and tenant_id = private.tenant_id())
    when 'task'       then (select project_id from public.tasks where id = p_id and tenant_id = private.tenant_id())
    when 'location'   then (select project_id from public.locations where id = p_id and tenant_id = private.tenant_id())
    when 'document'   then (select project_id from public.documents where id = p_id and tenant_id = private.tenant_id())
    when 'meeting'    then (select project_id from public.meetings where id = p_id and tenant_id = private.tenant_id())
    when 'signal'     then (select project_id from public.signals where id = p_id and tenant_id = private.tenant_id())
    when 'field_note' then (select project_id from public.field_notes where comment_id = p_id and tenant_id = private.tenant_id())
    when 'material_request' then (select project_id from public.material_requests where id = p_id and tenant_id = private.tenant_id())
    when 'form_record' then (select project_id from public.form_records where id = p_id and tenant_id = private.tenant_id())
  end;
$function$;

CREATE OR REPLACE FUNCTION private.entity_project_id_any(p_type text, p_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case p_type
    when 'project'    then (select id from public.projects where id = p_id)
    when 'task'       then (select project_id from public.tasks where id = p_id)
    when 'location'   then (select project_id from public.locations where id = p_id)
    when 'document'   then (select project_id from public.documents where id = p_id)
    when 'meeting'    then (select project_id from public.meetings where id = p_id)
    when 'ffe_item'   then (select project_id from public.ffe_items where id = p_id)
    when 'signal'     then (select project_id from public.signals where id = p_id)
    when 'room_type'  then (select project_id from public.room_types where id = p_id)
    when 'field_note' then (select project_id from public.field_notes where comment_id = p_id)
    when 'board_card' then (select b.project_id from public.board_cards c join public.boards b on b.id = c.board_id where c.id = p_id)
    when 'form_record' then (select project_id from public.form_records where id = p_id)
  end;
$function$;

CREATE OR REPLACE FUNCTION private.user_can_view_entity(p_user uuid, p_type text, p_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case p_type
    when 'project' then private.user_can_see_project(p_user, p_id)
    when 'task' then exists (
      select 1 from public.tasks t
      where t.id = p_id
        and private.user_task_visible(p_user, t.project_id, t.assignee_id, t.reporter_id, t.organization_id, t.visibility))
    when 'location' then exists (
      select 1 from public.locations l
      where l.id = p_id and private.user_can_see_project(p_user, l.project_id))
    when 'document' then private.user_can_view_document(p_user, p_id)
    when 'meeting' then private.user_can_view_meeting(p_user, p_id)
    when 'signal' then exists (
      select 1 from public.signals s
      where s.id = p_id and private.user_can_see_project(p_user, s.project_id)
        and private.user_has_project_permission(p_user, s.project_id, 'signal.view')
        and private.user_has_project_permission(p_user, s.project_id, 'comment.internal.view'))
    when 'field_note' then exists (
      select 1 from public.field_notes f join public.comments c on c.id = f.comment_id
      where f.comment_id = p_id and c.deleted_at is null
        and private.user_can_see_project(p_user, f.project_id)
        and (c.visibility = 'external' or private.user_has_project_permission(p_user, f.project_id, 'comment.internal.view')))
    when 'board_card' then exists (
      select 1 from public.board_cards c
      where c.id = p_id and private.board_user_can_view(c.board_id, p_user)
        and private.board_card_user_visible(c.board_id, c.id, c.created_by, p_user))
    when 'material_request' then private.user_can_see_request(p_user, p_id)
    when 'form_record' then private.user_can_see_form(p_user, p_id)
    else false
  end;
$function$;

CREATE OR REPLACE FUNCTION private.entity_display(p_type text, p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case p_type
    when 'task' then (
      select jsonb_build_object('key', t.key, 'title', t.title, 'project_code', p.code)
        from public.tasks t join public.projects p on p.id = t.project_id where t.id = p_id)
    when 'project' then (
      select jsonb_build_object('key', p.code, 'title', p.name, 'project_code', p.code)
        from public.projects p where p.id = p_id)
    when 'location' then (
      select jsonb_build_object('key', l.path::text, 'title', l.name, 'project_code', p.code)
        from public.locations l join public.projects p on p.id = l.project_id where l.id = p_id)
    when 'document' then (
      select jsonb_build_object('key', coalesce(d.code, 'Документ'), 'title', d.title, 'project_code', p.code)
        from public.documents d join public.projects p on p.id = d.project_id where d.id = p_id)
    when 'meeting' then (
      select jsonb_build_object('key', m.key, 'title', m.title, 'project_code', p.code)
        from public.meetings m join public.projects p on p.id = m.project_id where m.id = p_id)
    when 'signal' then (
      select jsonb_build_object('key', 'Сигнал', 'title', s.title, 'project_code', p.code)
        from public.signals s join public.projects p on p.id = s.project_id where s.id = p_id)
    when 'field_note' then (
      select jsonb_build_object('key', 'Заметка', 'title', coalesce(nullif(left(c.body_text, 60), ''), l.name), 'project_code', p.code)
        from public.field_notes f
        join public.comments c on c.id = f.comment_id
        join public.locations l on l.id = f.location_id
        join public.projects p on p.id = f.project_id
       where f.comment_id = p_id)
    when 'board_card' then (
      select jsonb_build_object('key', 'Карточка', 'title', c.title, 'project_code', p.code, 'board_title', b.title,
                                'link', '/projects/' || p.code || '/boards?kind=' || b.kind || '&board=' || b.id || '&card=' || c.id)
        from public.board_cards c
        join public.boards b on b.id = c.board_id
        join public.projects p on p.id = b.project_id
       where c.id = p_id)
    when 'form_record' then (
      select jsonb_build_object('key', coalesce(r.key, r.template_name), 'title', r.title, 'project_code', p.code,
                                'link', '/projects/' || p.code || '/form/' || r.id)
        from public.form_records r join public.projects p on p.id = r.project_id where r.id = p_id)
  end;
$function$;

-- Вложения формы видят те, кто видит саму форму
drop policy files_select on public.files;
create policy files_select on public.files for select to authenticated using ((tenant_id = ( SELECT private.tenant_id() AS tenant_id)) AND ((created_by = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
   FROM public.attachments a
  WHERE (a.file_id = files.id))) OR (EXISTS ( SELECT 1
   FROM public.document_versions v
  WHERE ((v.file_id = files.id) OR (v.preview_file_id = files.id)))) OR private.user_can_hear_file(( SELECT auth.uid() AS uid), id) OR (EXISTS ( SELECT 1
   FROM public.projects p
  WHERE ((p.cover_file_id = files.id) AND (p.deleted_at IS NULL) AND private.can_see_project(p.id)))) OR (EXISTS ( SELECT 1
   FROM public.entity_images i
  WHERE (i.file_id = files.id))) OR (EXISTS ( SELECT 1
   FROM public.entity_image_versions v
  WHERE (v.file_id = files.id))) OR (EXISTS ( SELECT 1
   FROM public.inspection_photos ph
  WHERE (ph.file_id = files.id))) OR (EXISTS ( SELECT 1
   FROM public.inspection_reports r
  WHERE (((files.id = r.scheme_file_id) OR (files.id = r.client_sign_file_id)) OR (files.id = r.contractor_sign_file_id)))) OR (EXISTS ( SELECT 1
   FROM public.board_card_attachments ba
  WHERE (ba.file_id = files.id))) OR (EXISTS ( SELECT 1
   FROM public.signature_requests sr
  WHERE (sr.current_file_id = files.id))) OR (EXISTS ( SELECT 1
   FROM public.form_files ff
  WHERE (ff.file_id = files.id)))));

-- ---------------------------------------------------------------------------
-- Шаблоны
-- ---------------------------------------------------------------------------
create or replace function private.form_schema_check(p_schema jsonb) returns void
language plpgsql immutable set search_path = '' as $$
declare
  f jsonb;
  v_ids text[] := '{}';
  v_special text[] := '{}';
  v_type text;
begin
  if jsonb_typeof(p_schema -> 'fields') is distinct from 'array' or jsonb_array_length(p_schema -> 'fields') not between 1 and 100 then
    raise exception 'form_schema_invalid' using errcode = '22023';
  end if;
  for f in select * from jsonb_array_elements(p_schema -> 'fields') loop
    v_type := f ->> 'type';
    if coalesce(f ->> 'id', '') !~ '^[a-z0-9_]{1,40}$' or (f ->> 'id') = any (v_ids)
       or char_length(btrim(coalesce(f ->> 'label', ''))) not between 1 and 200 then
      raise exception 'form_schema_invalid' using errcode = '22023';
    end if;
    v_ids := v_ids || (f ->> 'id');
    if v_type in ('subject', 'discipline', 'location', 'priority', 'due', 'attachments', 'recipients') then
      if v_type = any (v_special) then raise exception 'form_block_twice' using errcode = '22023'; end if;
      v_special := v_special || v_type;
    elsif v_type is null or v_type not in ('section', 'text', 'textarea', 'number', 'date', 'select', 'multiselect', 'checkbox', 'table', 'person') then
      raise exception 'form_schema_invalid' using errcode = '22023';
    end if;
    if v_type in ('select', 'multiselect') and coalesce(jsonb_array_length(f -> 'options'), 0) = 0 then
      raise exception 'form_options_required' using errcode = '22023';
    end if;
    if v_type = 'table' and coalesce(jsonb_array_length(f -> 'columns'), 0) = 0 then
      raise exception 'form_columns_required' using errcode = '22023';
    end if;
  end loop;
  if not 'subject' = any (v_special) then raise exception 'form_subject_required' using errcode = '22023'; end if;
end;
$$;

create or replace function public.form_template_save(
  p_project uuid, p_id uuid, p_name text, p_prefix text, p_description text, p_schema jsonb, p_status text default 'draft'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_old public.form_templates;
begin
  perform private.week_guard(p_project, array['form.manage']);
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 120 then raise exception 'form_name_required' using errcode = '22023'; end if;
  if coalesce(p_prefix, '') !~ '^[A-Z][A-Z0-9]{0,7}$' then raise exception 'form_prefix_invalid' using errcode = '22023'; end if;
  if p_status is null or p_status not in ('draft', 'active', 'archived') then raise exception 'form_status_invalid' using errcode = '22023'; end if;
  perform private.form_schema_check(p_schema);
  if exists (select 1 from public.form_templates t where t.project_id = p_project and t.prefix = p_prefix and t.id is distinct from p_id) then
    raise exception 'form_prefix_taken' using errcode = '23505';
  end if;
  if p_id is null then
    insert into public.form_templates (tenant_id, project_id, name, prefix, description, schema, status)
    values (private.tenant_id(), p_project, btrim(p_name), p_prefix, btrim(coalesce(p_description, '')), p_schema, p_status)
    returning id into v_id;
    return v_id;
  end if;
  select * into v_old from public.form_templates where id = p_id and project_id = p_project for update;
  if not found then raise exception 'form_not_found' using errcode = 'P0002'; end if;
  -- приставка уже стоит в номерах выданных записей
  if v_old.prefix <> p_prefix and exists (select 1 from public.form_records where template_id = p_id and number is not null) then
    raise exception 'form_prefix_used' using errcode = '22023';
  end if;
  update public.form_templates
     set name = btrim(p_name), prefix = p_prefix, description = btrim(coalesce(p_description, '')), schema = p_schema, status = p_status, updated_at = now()
   where id = p_id;
  return p_id;
end;
$$;

-- Удалить можно форму, по которой ничего не заполнено; остальные — в архив (form_template_save со статусом archived)
create or replace function public.form_template_delete(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.form_templates;
begin
  select * into t from public.form_templates where id = p_id and tenant_id = private.tenant_id();
  if not found then raise exception 'form_not_found' using errcode = 'P0002'; end if;
  perform private.week_guard(t.project_id, array['form.manage']);
  if exists (select 1 from public.form_records where template_id = p_id) then raise exception 'form_has_records' using errcode = '22023'; end if;
  delete from public.form_templates where id = p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Ответственные за этажи
-- ---------------------------------------------------------------------------
create or replace function public.floor_duty_save(
  p_project uuid, p_id uuid, p_org uuid, p_user uuid, p_discipline uuid, p_whole boolean, p_locations uuid[], p_note text default ''
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid := private.tenant_id();
  v_ids uuid[] := case when p_whole then '{}'::uuid[] else coalesce((select array_agg(distinct x) from unnest(p_locations) x), '{}') end;
  v_id uuid;
begin
  perform private.week_guard(p_project, array['form.manage']);
  if num_nonnulls(p_org, p_user) <> 1 then raise exception 'duty_who_required' using errcode = '22023'; end if;
  if not coalesce(p_whole, false) and cardinality(v_ids) = 0 then raise exception 'duty_place_required' using errcode = '22023'; end if;
  if p_org is not null and not exists (select 1 from public.organizations o where o.id = p_org and o.tenant_id = v_tenant and o.deleted_at is null) then
    raise exception 'organization_not_found' using errcode = 'P0002';
  end if;
  if p_user is not null and not private.user_is_project_member(p_user, p_project) then raise exception 'user_not_member' using errcode = '22023'; end if;
  if p_discipline is not null and not exists (select 1 from public.disciplines d where d.id = p_discipline and d.project_id = p_project) then
    raise exception 'discipline_not_found' using errcode = 'P0002';
  end if;
  if (select count(*) from public.locations l where l.id = any (v_ids) and l.project_id = p_project and l.deleted_at is null) <> cardinality(v_ids) then
    raise exception 'location_not_found' using errcode = 'P0002';
  end if;
  if p_id is null then
    insert into public.floor_duties (tenant_id, project_id, organization_id, user_id, discipline_id, whole_project, location_ids, note)
    values (v_tenant, p_project, p_org, p_user, p_discipline, coalesce(p_whole, false), v_ids, btrim(coalesce(p_note, '')))
    returning id into v_id;
  else
    update public.floor_duties
       set organization_id = p_org, user_id = p_user, discipline_id = p_discipline, whole_project = coalesce(p_whole, false),
           location_ids = v_ids, note = btrim(coalesce(p_note, ''))
     where id = p_id and project_id = p_project
    returning id into v_id;
    if v_id is null then raise exception 'duty_not_found' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end;
$$;

create or replace function public.floor_duty_delete(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_project uuid;
begin
  select project_id into v_project from public.floor_duties where id = p_id and tenant_id = private.tenant_id();
  if v_project is null then raise exception 'duty_not_found' using errcode = 'P0002'; end if;
  perform private.week_guard(v_project, array['form.manage']);
  delete from public.floor_duties where id = p_id;
end;
$$;

-- Совпадают ли направления: одно и то же или одно внутри другого
create or replace function private.disciplines_related(p_a uuid, p_b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  with recursive up_a(id, parent_id) as (
    select d0.id, d0.parent_id from public.disciplines d0 where d0.id = p_a
    union select d1.id, d1.parent_id from public.disciplines d1 join up_a on d1.id = up_a.parent_id
  ), up_b(id, parent_id) as (
    select d0.id, d0.parent_id from public.disciplines d0 where d0.id = p_b
    union select d1.id, d1.parent_id from public.disciplines d1 join up_b on d1.id = up_b.parent_id
  )
  select exists (select 1 from up_a where id = p_b) or exists (select 1 from up_b where id = p_a);
$$;

-- Кто отвечает за выбранные места. Выбран этаж — подходят ответственные за этаж, его корпус и помещения на нём.
create or replace function private.form_duties(p_project uuid, p_whole boolean, p_locations uuid[], p_discipline uuid) returns setof public.floor_duties
language sql stable security definer set search_path = '' as $$
  select d.* from public.floor_duties d
   where d.project_id = p_project
     and (d.discipline_id is null or p_discipline is null or private.disciplines_related(d.discipline_id, p_discipline))
     and (d.whole_project or p_whole
          or exists (select 1 from public.locations a
                       join public.locations b on b.project_id = a.project_id
                         and (a.path operator(extensions.<@) b.path or b.path operator(extensions.<@) a.path)
                      where a.id = any (d.location_ids) and b.id = any (p_locations)
                        and a.project_id = p_project))
$$;

create or replace function public.form_suggest(p_project uuid, p_whole boolean, p_locations uuid[], p_discipline uuid default null)
returns table (organization_id uuid, user_id uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.week_guard(p_project, array['form.create', 'form.manage']);
  return query select distinct d.organization_id, d.user_id from private.form_duties(p_project, coalesce(p_whole, false), coalesce(p_locations, '{}'), p_discipline) d;
end;
$$;

-- ---------------------------------------------------------------------------
-- Заполнение
-- ---------------------------------------------------------------------------
create or replace function private.jsonb_uuids(p jsonb) returns uuid[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct x::uuid), '{}')
    from jsonb_array_elements_text(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) x
   where x ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
$$;

-- Служебные столбцы записи (тема, срок, приоритет, места…) из ответов — по ним работают реестр и рассылка
create or replace function private.form_extract() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  f jsonb;
  v jsonb;
  v_mode text;
begin
  new.title := ''; new.priority := null; new.due_date := null; new.discipline_id := null; new.whole_project := false; new.location_ids := '{}';
  for f in select * from jsonb_array_elements(new.schema -> 'fields') loop
    v := new.data -> (f ->> 'id');
    continue when v is null or jsonb_typeof(v) = 'null';
    case f ->> 'type'
      when 'subject'  then new.title := left(btrim(v #>> '{}'), 200);
      when 'priority' then new.priority := case when v #>> '{}' in ('normal', 'urgent', 'critical') then v #>> '{}' end;
      when 'due'      then new.due_date := case when v #>> '{}' ~ '^\d{4}-\d{2}-\d{2}$' then (v #>> '{}')::date end;
      when 'discipline' then
        select d.id into new.discipline_id from public.disciplines d where d.id::text = v #>> '{}' and d.project_id = new.project_id;
      when 'location' then
        v_mode := v ->> 'mode';
        if v_mode = 'project' then
          new.whole_project := true;
        elsif v_mode in ('floors', 'rooms') then
          select coalesce(array_agg(l.id), '{}') into new.location_ids from public.locations l
           where l.id = any (private.jsonb_uuids(v -> 'ids')) and l.project_id = new.project_id and l.deleted_at is null;
        elsif v_mode = 'room_type' then
          select coalesce(array_agg(s.location_id), '{}') into new.location_ids from public.room_specs s
            join public.locations l on l.id = s.location_id and l.deleted_at is null
           where s.project_id = new.project_id and s.type_id::text = v ->> 'room_type_id';
        end if;
      else null;
    end case;
  end loop;
  new.updated_at := now();
  return new;
end;
$$;
create trigger form_records_extract before insert or update of data on public.form_records for each row
  when (new.status = 'draft') execute function private.form_extract();

-- Сохранить черновик (новый или свой). p_files: [{file_id, document_id, name}] — полный список вложений.
create or replace function public.form_save(p_template uuid, p_id uuid, p_data jsonb, p_files jsonb default '[]'::jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  t public.form_templates;
  r public.form_records;
  x record;
  v_keep uuid[] := '{}';
begin
  if jsonb_typeof(p_data) is distinct from 'object' or jsonb_typeof(p_files) is distinct from 'array' or jsonb_array_length(p_files) > 50 then
    raise exception 'form_data_invalid' using errcode = '22023';
  end if;
  if p_id is null then
    select * into t from public.form_templates where id = p_template and tenant_id = private.tenant_id() and status = 'active';
    if not found then raise exception 'form_not_found' using errcode = 'P0002'; end if;
    perform private.week_guard(t.project_id, array['form.create']);
    insert into public.form_records (tenant_id, project_id, template_id, template_name, schema, data)
    values (t.tenant_id, t.project_id, t.id, t.name, t.schema, p_data) returning * into r;
    insert into public.form_events (tenant_id, record_id, action, internal) values (r.tenant_id, r.id, 'created', true);
  else
    select * into r from public.form_records where id = p_id and tenant_id = private.tenant_id() for update;
    if not found or r.created_by <> auth.uid() then raise exception 'form_not_found' using errcode = 'P0002'; end if;
    perform private.week_guard(r.project_id, array['form.create']);
    if r.status <> 'draft' then raise exception 'form_not_draft' using errcode = '22023'; end if;
    update public.form_records set data = p_data where id = r.id;
  end if;

  for x in select (e ->> 'file_id')::uuid as file_id, nullif(e ->> 'document_id', '')::uuid as document_id,
                  left(coalesce(nullif(e ->> 'name', ''), 'file'), 300) as name, ord
             from jsonb_array_elements(p_files) with ordinality a(e, ord) loop
    -- свой загруженный файл, уже приложенный или версия документа, которую автор видит
    if not exists (select 1 from public.files fl where fl.id = x.file_id and fl.project_id = r.project_id
                     and (fl.created_by = auth.uid()
                          or exists (select 1 from public.form_files ff where ff.record_id = r.id and ff.file_id = fl.id)
                          or exists (select 1 from public.document_versions v where v.file_id = fl.id and private.user_can_view_version(auth.uid(), v.id)))) then
      raise exception 'file_not_found' using errcode = '23503';
    end if;
    insert into public.form_files (tenant_id, record_id, file_id, document_id, name, position)
    values (r.tenant_id, r.id, x.file_id,
            (select d.id from public.documents d where d.id = x.document_id and d.project_id = r.project_id), x.name, x.ord)
    on conflict (record_id, file_id) do update set name = excluded.name, position = excluded.position;
    v_keep := v_keep || x.file_id;
  end loop;
  delete from public.form_files where record_id = r.id and file_id <> all (v_keep);
  return r.id;
end;
$$;

create or replace function public.form_delete(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  -- удаляется только черновик без номера: выданный номер не должен пропасть из реестра
  delete from public.form_records where id = p_id and tenant_id = private.tenant_id() and created_by = auth.uid() and status = 'draft' and number is null;
  if not found then raise exception 'form_not_draft' using errcode = '22023'; end if;
end;
$$;

-- Заполнено ли обязательное поле
create or replace function private.form_filled(p_type text, v jsonb, p_files integer) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p_type = 'section' then true
    when p_type = 'attachments' then p_files > 0
    when v is null or jsonb_typeof(v) = 'null' then false
    when p_type = 'checkbox' then v = 'true'::jsonb
    when p_type in ('multiselect', 'table') then jsonb_typeof(v) = 'array' and jsonb_array_length(v) > 0
    when p_type = 'recipients' then coalesce(jsonb_array_length(v -> 'orgs'), 0) + coalesce(jsonb_array_length(v -> 'users'), 0) > 0
    when p_type = 'location' then case v ->> 'mode'
      when 'project' then true
      when 'floors' then coalesce(jsonb_array_length(v -> 'ids'), 0) > 0
      when 'rooms' then coalesce(jsonb_array_length(v -> 'ids'), 0) > 0
      when 'room_type' then coalesce(v ->> 'room_type_id', '') <> ''
      when 'area' then btrim(coalesce(v ->> 'text', '')) <> ''
      else false end
    else btrim(v #>> '{}') <> ''
  end
$$;

create or replace function private.user_can_approve_form(p_user uuid, r public.form_records) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when cardinality(private.jsonb_uuids(r.schema #> '{approval,roles}')) > 0
    then exists (select 1 from public.project_members m where m.project_id = r.project_id and m.user_id = p_user and m.deleted_at is null
                    and (m.left_at is null or m.left_at > current_date) and m.role_id = any (private.jsonb_uuids(r.schema #> '{approval,roles}')))
    else private.user_has_project_permission(p_user, r.project_id, 'form.approve') end
$$;

create or replace function private.form_link(r public.form_records) returns text
language sql stable security definer set search_path = '' as $$
  select '/projects/' || p.code || '/form/' || r.id from public.projects p where p.id = r.project_id
$$;

create or replace function private.form_tell(r public.form_records, p_user uuid, p_event text, p_body text) returns void
language sql security definer set search_path = '' as $$
  select private.notify_direct(p_user, r.project_id, 'assigned',
    case r.priority when 'critical' then 'critical' when 'urgent' then 'high' else 'normal' end,
    'form_record.' || p_event, 'form_record', r.id, r.key || ' «' || r.title || '»', p_body, private.form_link(r))
$$;

-- Выдача: получатели фиксируются, уведомления уходят всем сразу
create or replace function private.form_issue(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.form_records;
  v_field text;
  v_rec jsonb;
  x record;
begin
  select * into r from public.form_records where id = p_id for update;
  select f ->> 'id' into v_field from jsonb_array_elements(r.schema -> 'fields') f where f ->> 'type' = 'recipients';
  v_rec := coalesce(r.data -> v_field, '{}'::jsonb);

  insert into public.form_record_orgs (record_id, organization_id, tenant_id)
  select r.id, o.id, r.tenant_id from public.organizations o
   where o.id = any (private.jsonb_uuids(v_rec -> 'orgs')) and o.tenant_id = r.tenant_id and o.deleted_at is null and o.kind <> 'own'
  on conflict do nothing;

  insert into public.form_recipients (tenant_id, record_id, user_id, organization_id, source)
  select distinct on (q.user_id) r.tenant_id, r.id, q.user_id, q.org, q.source
    from (
      select m.user_id, o.organization_id as org, 1 as prio, 'org' as source
        from public.project_members m join public.users u on u.id = m.user_id
        join public.form_record_orgs o on o.record_id = r.id and o.organization_id = coalesce(u.organization_id, m.organization_id)
       where m.project_id = r.project_id
      union all
      select d.user_id, null, 2, 'duty' from private.form_duties(r.project_id, r.whole_project, r.location_ids, r.discipline_id) d where d.user_id is not null
      union all
      select m.user_id, null, 3, 'role' from public.project_members m
       where m.project_id = r.project_id and m.deleted_at is null and (m.left_at is null or m.left_at > current_date)
         and m.role_id = any (private.jsonb_uuids(r.schema #> '{recipients,roles}'))
      union all
      select w.id, null, 4, 'manual' from unnest(private.jsonb_uuids(v_rec -> 'users')) w(id)
    ) q
   where q.user_id <> r.created_by and private.user_is_project_member(q.user_id, r.project_id)
   order by q.user_id, q.prio
  on conflict do nothing;

  update public.form_records
     set status = 'issued', issued_at = now(), updated_at = now(), data = case when v_field is null then data else data - v_field end
   where id = r.id returning * into r;
  insert into public.form_events (tenant_id, record_id, action) values (r.tenant_id, r.id, 'issued');
  for x in select user_id from public.form_recipients where record_id = r.id loop
    perform private.form_tell(r, x.user_id, 'issued', 'Вам направлена форма. Откройте и отметьте, что ознакомились');
  end loop;
end;
$$;

-- Отправить черновик: проверка полей, номер, согласование (если форма его требует) или сразу выдача
create or replace function public.form_submit(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  r public.form_records;
  f jsonb;
  v_prefix text;
  v_missing text[] := '{}';
  v_files integer;
  v_mode text;
  v_answer jsonb;
  v_need boolean;
  x record;
begin
  select * into r from public.form_records where id = p_id and tenant_id = private.tenant_id() for update;
  if not found or r.created_by <> auth.uid() then raise exception 'form_not_found' using errcode = 'P0002'; end if;
  perform private.week_guard(r.project_id, array['form.create']);
  if r.status <> 'draft' then raise exception 'form_not_draft' using errcode = '22023'; end if;

  select count(*) into v_files from public.form_files where record_id = r.id;
  for f in select * from jsonb_array_elements(r.schema -> 'fields') loop
    if ((f ->> 'type') = 'subject' or coalesce((f ->> 'required')::boolean, false))
       and not private.form_filled(f ->> 'type', r.data -> (f ->> 'id'), v_files) then
      v_missing := v_missing || (f ->> 'id');
    end if;
  end loop;
  if cardinality(v_missing) > 0 then raise exception 'form_required: %', array_to_string(v_missing, ',') using errcode = '22023'; end if;

  if r.number is null then
    select prefix into v_prefix from public.form_templates where id = r.template_id;
    insert into public.project_counters as pc (project_id, kind, last_number) values (r.project_id, 'form:' || r.template_id, 1)
    on conflict (project_id, kind) do update set last_number = pc.last_number + 1 returning last_number into r.number;
    r.key := v_prefix || '-' || lpad(r.number::text, greatest(3, length(r.number::text)), '0');
    update public.form_records set number = r.number, key = r.key where id = r.id;
  end if;

  v_mode := coalesce(r.schema #>> '{approval,mode}', 'none');
  v_need := v_mode = 'always';
  if v_mode = 'when' then
    v_answer := r.data -> (r.schema #>> '{approval,field}');
    v_need := exists (select 1 from jsonb_array_elements_text(coalesce(r.schema #> '{approval,options}', '[]')) o
                       where case when jsonb_typeof(v_answer) = 'array' then v_answer ? o else v_answer #>> '{}' = o end);
  end if;

  if not v_need then
    perform private.form_issue(r.id);
    return 'issued';
  end if;
  update public.form_records set status = 'approval', updated_at = now() where id = r.id returning * into r;
  insert into public.form_events (tenant_id, record_id, action, internal) values (r.tenant_id, r.id, 'submitted', true);
  for x in select distinct m.user_id from public.project_members m
            where m.project_id = r.project_id and m.deleted_at is null and private.user_can_approve_form(m.user_id, r) loop
    perform private.form_tell(r, x.user_id, 'approval', 'Форма ждёт вашего согласования');
  end loop;
  return 'approval';
end;
$$;

-- Шаг по маршруту
create or replace function public.form_step(p_id uuid, p_action text, p_note text default '', p_checked boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.form_records;
  v_me uuid := auth.uid();
  v_note text := btrim(coalesce(p_note, ''));
  v_author boolean;
  v_boss boolean;
  v_exec boolean;
  v_track boolean;
  x record;
begin
  select * into r from public.form_records where id = p_id and tenant_id = private.tenant_id() for update;
  if not found or not private.can_see_form(p_id) then raise exception 'form_not_found' using errcode = 'P0002'; end if;
  v_author := r.created_by = v_me;
  v_boss := private.user_can_approve_form(v_me, r);
  v_exec := exists (select 1 from public.form_recipients where record_id = r.id and user_id = v_me)
         or exists (select 1 from public.form_record_orgs o join public.users u on u.organization_id = o.organization_id where o.record_id = r.id and u.id = v_me);
  v_track := coalesce(r.schema ->> 'flow', 'execution') <> 'register';

  if p_action = 'ack' then
    update public.form_recipients set acked_at = coalesce(acked_at, now()) where record_id = r.id and user_id = v_me;
    if not found then raise exception 'form_step_denied' using errcode = '42501'; end if;
    return;
  end if;

  if not (case p_action
       when 'approve' then r.status = 'approval'
       when 'return'  then r.status = 'approval'
       when 'start'   then r.status = 'issued' and v_track
       when 'done'    then r.status in ('issued', 'in_progress') and v_track
       when 'reopen'  then r.status = 'done'
       when 'close'   then r.status = 'done'
       when 'cancel'  then r.status in ('approval', 'issued', 'in_progress', 'done')
       else false end) then
    raise exception 'form_step_invalid' using errcode = '22023';
  end if;
  if not (case p_action
       when 'approve' then v_boss
       when 'return'  then v_boss or v_author
       when 'start'   then v_exec or v_author or v_boss
       when 'done'    then v_exec or v_author or v_boss
       else v_author or v_boss end) then
    raise exception 'form_step_denied' using errcode = '42501';
  end if;
  if v_note = '' and (p_action in ('reopen', 'cancel') or (p_action = 'return' and not v_author)) then
    raise exception 'form_note_required' using errcode = '22023';
  end if;
  if p_action = 'close' and not coalesce(p_checked, false) then raise exception 'form_check_required' using errcode = '22023'; end if;

  update public.form_records set
    status = case p_action when 'approve' then status when 'return' then 'draft' when 'start' then 'in_progress' when 'done' then 'done'
                           when 'reopen' then 'in_progress' when 'close' then 'closed' else 'cancelled' end,
    approved_by = case when p_action = 'approve' then v_me else approved_by end,
    approved_at = case when p_action = 'approve' then now() else approved_at end,
    done_by = case p_action when 'done' then v_me when 'reopen' then null else done_by end,
    done_at = case p_action when 'done' then now() when 'reopen' then null else done_at end,
    closed_by = case when p_action = 'close' then v_me else closed_by end,
    closed_at = case when p_action = 'close' then now() else closed_at end,
    updated_at = now()
  where id = r.id returning * into r;
  insert into public.form_events (tenant_id, record_id, action, note, internal)
  values (r.tenant_id, r.id, p_action, v_note, p_action in ('approve', 'return') or r.issued_at is null);

  case p_action
    when 'approve' then
      perform private.form_tell(r, r.created_by, 'approved', 'Форма согласована и выдана');
      perform private.form_issue(r.id);
    when 'return' then perform private.form_tell(r, r.created_by, 'returned', 'Форма возвращена на доработку');
    when 'done'   then perform private.form_tell(r, r.created_by, 'done', 'Работа выполнена, проверьте и закройте форму');
    when 'reopen' then
      for x in select user_id from public.form_recipients where record_id = r.id and source in ('org', 'duty') loop
        perform private.form_tell(r, x.user_id, 'reopened', 'Работа не принята, форма возвращена в работу');
      end loop;
    when 'cancel' then
      for x in select user_id from public.form_recipients where record_id = r.id loop
        perform private.form_tell(r, x.user_id, 'cancelled', 'Форма отменена');
      end loop;
    else null;
  end case;
end;
$$;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('form_template_save', 'form_template_delete', 'floor_duty_save', 'floor_duty_delete',
                                                         'form_suggest', 'form_save', 'form_delete', 'form_submit', 'form_step') loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

alter publication supabase_realtime add table public.form_records;
