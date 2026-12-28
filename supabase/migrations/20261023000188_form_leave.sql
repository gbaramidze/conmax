-- Закрытые формы и блок «Отпуск» (заявление на отпуск по бланку Geverse). Доки: 04-modules/32-forms.md
--
-- Закрытая форма — признак `private` в schema записи: вместо всех сотрудников с form.view её видят автор, согласующие и
-- получатели. Комментарии, файлы, история и уведомления проверяют тот же `user_can_see_form`, поэтому закрываются вместе с ней.
-- Ответственным за этажи она сама не уходит: ответственный «за весь проект» подходит к любой форме, даже без места.
-- Остаток отпуска считается по служебным столбцам leave_* согласованных заявлений сотрудника во всех проектах компании.

alter table public.form_records
  add column leave_from   date,
  add column leave_to     date,
  add column leave_paid   integer,
  add column leave_unpaid integer,
  add column rejected_at  timestamptz;
comment on column public.form_records.rejected_at is 'Согласующий отказал. У отменённой автором или уже выданной формы пусто';
create index form_records_leave_idx on public.form_records (created_by, leave_from) where leave_from is not null;

-- Период и дни заполнены верно: конец не раньше начала, дней от одного и не больше, чем в периоде
create or replace function private.form_leave_ok(v jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  v_len integer;
  v_days integer;
begin
  if jsonb_typeof(v) is distinct from 'object'
     or coalesce(v ->> 'from', '') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(v ->> 'to', '') !~ '^\d{4}-\d{2}-\d{2}$'
     or coalesce(v ->> 'paid', '') !~ '^\d{0,3}$' or coalesce(v ->> 'unpaid', '') !~ '^\d{0,3}$' then
    return false;
  end if;
  v_len := (v ->> 'to')::date - (v ->> 'from')::date + 1;
  v_days := coalesce(nullif(v ->> 'paid', ''), '0')::integer + coalesce(nullif(v ->> 'unpaid', ''), '0')::integer;
  return v_len >= 1 and v_days between 1 and v_len;
exception when datetime_field_overflow or invalid_datetime_format then
  return false; -- 31 февраля
end;
$$;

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
  if jsonb_typeof(coalesce(p_schema -> 'private', 'false'::jsonb)) <> 'boolean' then raise exception 'form_schema_invalid' using errcode = '22023'; end if;
  for f in select * from jsonb_array_elements(p_schema -> 'fields') loop
    v_type := f ->> 'type';
    if coalesce(f ->> 'id', '') !~ '^[a-z0-9_]{1,40}$' or (f ->> 'id') = any (v_ids)
       or char_length(btrim(coalesce(f ->> 'label', ''))) not between 1 and 200 then
      raise exception 'form_schema_invalid' using errcode = '22023';
    end if;
    v_ids := v_ids || (f ->> 'id');
    if v_type in ('subject', 'discipline', 'location', 'priority', 'due', 'attachments', 'recipients', 'budget', 'leave') then
      if v_type = any (v_special) then raise exception 'form_block_twice' using errcode = '22023'; end if;
      v_special := v_special || v_type;
    elsif v_type is null or v_type not in ('section', 'text', 'textarea', 'number', 'date', 'select', 'multiselect', 'checkbox', 'table', 'person') then
      raise exception 'form_schema_invalid' using errcode = '22023';
    end if;
    if v_type = 'leave' and (coalesce(f #>> '{limits,paid}', '') !~ '^\d{1,3}$' or coalesce(f #>> '{limits,unpaid}', '') !~ '^\d{1,3}$'
       -- логотип для PDF лежит в самой форме: картинка до ~90 КБ
       or (f ? 'logo' and (char_length(coalesce(f ->> 'logo', '')) > 120000 or coalesce(f ->> 'logo', '') !~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$'))) then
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

create or replace function private.form_filled(p_type text, v jsonb, p_files integer) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p_type = 'section' then true
    when p_type = 'attachments' then p_files > 0
    when v is null or jsonb_typeof(v) = 'null' then false
    when p_type = 'checkbox' then v = 'true'::jsonb
    when p_type in ('multiselect', 'table', 'budget') then jsonb_typeof(v) = 'array' and jsonb_array_length(v) > 0
    when p_type = 'leave' then private.form_leave_ok(v)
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

create or replace function private.form_extract() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  f jsonb;
  v jsonb;
  v_mode text;
begin
  new.title := ''; new.priority := null; new.due_date := null; new.discipline_id := null; new.whole_project := false; new.location_ids := '{}';
  new.leave_from := null; new.leave_to := null; new.leave_paid := null; new.leave_unpaid := null;
  for f in select * from jsonb_array_elements(new.schema -> 'fields') loop
    v := new.data -> (f ->> 'id');
    continue when v is null or jsonb_typeof(v) = 'null';
    case f ->> 'type'
      when 'subject'  then new.title := left(btrim(v #>> '{}'), 200);
      when 'priority' then new.priority := case when v #>> '{}' in ('normal', 'urgent', 'critical') then v #>> '{}' end;
      when 'due'      then new.due_date := case when v #>> '{}' ~ '^\d{4}-\d{2}-\d{2}$' then (v #>> '{}')::date end;
      when 'discipline' then
        select d.id into new.discipline_id from public.disciplines d where d.id::text = v #>> '{}' and d.project_id = new.project_id;
      when 'leave' then
        -- недозаполненный черновик в расчёт не попадает
        if private.form_leave_ok(v) then
          new.leave_from := (v ->> 'from')::date;
          new.leave_to := (v ->> 'to')::date;
          new.leave_paid := coalesce(nullif(v ->> 'paid', ''), '0')::integer;
          new.leave_unpaid := coalesce(nullif(v ->> 'unpaid', ''), '0')::integer;
        end if;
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

create or replace function private.user_can_see_form(p_user uuid, p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.form_records r
     where r.id = p_id
       and private.user_can_see_project(p_user, r.project_id)
       and (r.created_by = p_user
            or (r.status <> 'draft'
                and case when r.schema -> 'private' = 'true'::jsonb
                  -- закрытая форма: вместо всех сотрудников с правом — только те, кто её согласует
                  then private.user_can_approve_form(p_user, r) and not exists (select 1 from public.users u where u.id = p_user and u.is_external)
                  else private.user_has_project_permission(p_user, r.project_id, 'form.view')
                       and private.user_has_project_permission(p_user, r.project_id, 'comment.internal.view') end)
            -- остальным (подрядчик, сотрудник без прав на формы) — только выданное и адресованное им
            or (r.issued_at is not null
                and (exists (select 1 from public.form_recipients x where x.record_id = r.id and x.user_id = p_user)
                     or exists (select 1 from public.form_record_orgs o join public.users u on u.organization_id = o.organization_id
                                 where o.record_id = r.id and u.id = p_user)))));
$$;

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
      select d.user_id, null, 2, 'duty' from private.form_duties(r.project_id, r.whole_project, r.location_ids, r.discipline_id) d
       where d.user_id is not null and r.schema -> 'private' is distinct from 'true'::jsonb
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
  v_reject boolean;
  x record;
begin
  select * into r from public.form_records where id = p_id and tenant_id = private.tenant_id() for update;
  if not found or not private.can_see_form(p_id) then raise exception 'form_not_found' using errcode = 'P0002'; end if;
  v_author := r.created_by = v_me;
  v_boss := private.user_can_approve_form(v_me, r);
  v_exec := exists (select 1 from public.form_recipients where record_id = r.id and user_id = v_me)
         or exists (select 1 from public.form_record_orgs o join public.users u on u.organization_id = o.organization_id where o.record_id = r.id and u.id = v_me);
  v_track := coalesce(r.schema ->> 'flow', 'execution') <> 'register';

  -- отказ: согласующий отменяет чужую форму, которую ещё не выдали
  v_reject := p_action = 'cancel' and r.status = 'approval' and not v_author;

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
    rejected_at = case when v_reject then now() else rejected_at end,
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
      for x in select user_id from public.form_recipients where record_id = r.id and user_id <> v_me loop
        perform private.form_tell(r, x.user_id, 'cancelled', 'Форма отменена');
      end loop;
      if v_reject then
        perform private.form_tell(r, r.created_by, 'rejected', 'В согласовании отказано');
      elsif not v_author then
        perform private.form_tell(r, r.created_by, 'cancelled', 'Форма отменена');
      end if;
      -- отменили согласованное: согласовавший должен знать
      if r.approved_by is not null and r.approved_by not in (v_me, r.created_by)
         and not exists (select 1 from public.form_recipients where record_id = r.id and user_id = r.approved_by) then
        perform private.form_tell(r, r.approved_by, 'cancelled', 'Форма отменена');
      end if;
    else null;
  end case;
end;
$$;

-- Использованные дни отпуска за год. Без записи — свои; с записью — её автора (тем, кто видит запись), сама она не считается.
-- У согласованной записи берутся только согласованные раньше неё: цифры в старом заявлении потом не меняются.
create or replace function public.form_leave_used(p_year integer, p_record uuid default null)
returns table (paid integer, unpaid integer, waiting_paid integer, waiting_unpaid integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_at timestamptz;
begin
  if p_record is not null then
    select r.created_by, r.issued_at into v_user, v_at from public.form_records r
     where r.id = p_record and r.tenant_id = private.tenant_id() and private.can_see_form(r.id);
    if not found then raise exception 'form_not_found' using errcode = 'P0002'; end if;
  end if;
  return query
    select coalesce(sum(r.leave_paid) filter (where r.issued_at is not null), 0)::integer,
           coalesce(sum(r.leave_unpaid) filter (where r.issued_at is not null), 0)::integer,
           coalesce(sum(r.leave_paid) filter (where r.status = 'approval'), 0)::integer,
           coalesce(sum(r.leave_unpaid) filter (where r.status = 'approval'), 0)::integer
      from public.form_records r
     where r.created_by = v_user and r.tenant_id = private.tenant_id() and r.id is distinct from p_record
       and r.leave_from between make_date(p_year, 1, 1) and make_date(p_year, 12, 31)
       and r.status not in ('draft', 'cancelled')
       and (v_at is null or r.issued_at < v_at);
end;
$$;
revoke execute on function public.form_leave_used(integer, uuid) from public, anon;
grant execute on function public.form_leave_used(integer, uuid) to authenticated;
