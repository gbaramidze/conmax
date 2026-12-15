-- Формы: готовый блок «Позиция бюджета» (budget). Доки: 04-modules/32-forms.md
-- В ответе хранятся только id статей. Код и название отдаёт form_budget_items — сотрудникам и без сумм;
-- подрядчик и заказчик их не получают, даже если читают форму напрямую.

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
    if v_type in ('subject', 'discipline', 'location', 'priority', 'due', 'attachments', 'recipients', 'budget') then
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

create or replace function private.form_filled(p_type text, v jsonb, p_files integer) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p_type = 'section' then true
    when p_type = 'attachments' then p_files > 0
    when v is null or jsonb_typeof(v) = 'null' then false
    when p_type = 'checkbox' then v = 'true'::jsonb
    when p_type in ('multiselect', 'table', 'budget') then jsonb_typeof(v) = 'array' and jsonb_array_length(v) > 0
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

-- Статьи бюджета для форм: код и названия, без сумм.
-- Кто создаёт формы или видит бюджет — весь список; остальные сотрудники — только статьи из форм, которые им видны, и разделы над ними.
-- Удалённая статья остаётся в списке (deleted), если на неё ссылается видимая форма: в старой форме она должна читаться.
create or replace function public.form_budget_items(p_project uuid)
returns table (id uuid, parent_id uuid, code text, name text, alt_name text, source_code text, sort integer, deleted boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_all boolean;
begin
  if not private.can_see_project(p_project) or private.is_external() then return; end if;
  v_all := private.has_project_permission(p_project, 'form.create') or private.has_project_permission(p_project, 'form.manage')
        or private.has_project_permission(p_project, 'budget.view');
  return query
  with recursive used as (
    select distinct u.item_id
      from public.form_records r
      cross join lateral jsonb_array_elements(r.schema -> 'fields') f
      cross join lateral unnest(private.jsonb_uuids(r.data -> (f ->> 'id'))) u(item_id)
     where r.project_id = p_project and f ->> 'type' = 'budget' and private.can_see_form(r.id)
  ), up as (
    select i.id, i.parent_id from public.cbs_items i where i.project_id = p_project and i.id in (select item_id from used)
    union
    select p.id, p.parent_id from public.cbs_items p join up on p.id = up.parent_id
  )
  select i.id, i.parent_id, i.code, i.name, i.alt_name, i.source_code, i.sort, i.deleted_at is not null
    from public.cbs_items i
   where i.project_id = p_project and i.tenant_id = private.tenant_id()
     and ((v_all and i.deleted_at is null) or i.id in (select up.id from up));
end;
$$;
revoke execute on function public.form_budget_items(uuid) from public, anon;
grant execute on function public.form_budget_items(uuid) to authenticated;
