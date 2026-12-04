-- Импорт сводки подрядчика «работы × этажи» (Excel): план и накопленный факт по этажам.
-- Файл разбирает браузер (раскладывает по местам и задаёт вопросы), сюда приходят готовые строки.
-- Повторная загрузка того же файла за следующий месяц обновляет план и добавляет только прирост факта.
-- См. docs: 04-modules/26-field-work.md §«Импорт сводки по этажам».

-- ---------------------------------------------------------------------------
-- Раздел (группа работ из файла) и ключ строки файла для повторной загрузки
-- ---------------------------------------------------------------------------
alter table public.work_items
  add column section    text check (section is null or length(btrim(section)) between 1 and 120),
  add column import_key text check (import_key is null or length(btrim(import_key)) between 1 and 60);
grant insert (section) on public.work_items to authenticated;
grant update (section) on public.work_items to authenticated;
create index on public.work_items (project_id, location_id, import_key) where import_key is not null and deleted_at is null;

-- представление раскрывает wi.* при создании: пересоздаём, чтобы в нём появились новые колонки
drop view public.work_items_progress;
create view public.work_items_progress with (security_invoker = true) as
select wi.*,
       p.done_qty,
       p.pending_qty,
       ck.id                as check_id,
       ck.checked_at        as checked_at,
       ck.observed_qty      as observed_qty,
       ck.reported_qty      as check_reported_qty,
       ck.verdict           as check_verdict,
       ck.independent       as check_independent,
       ck.resolution        as check_resolution,
       case
         when ck.id is null then 'unchecked'
         when (ck.verdict = 'match' and ck.independent) or ck.resolution = 'accept_observed' then 'verified'
         when ck.verdict = 'match' then 'unchecked'
         when ck.resolution is not null then 'accepted'
         else 'disputed'
       end                  as verification,
       case when ck.id is not null and ((ck.verdict = 'match' and ck.independent) or ck.resolution = 'accept_observed')
            then greatest(least(p.done_qty + p.pending_qty, ck.observed_qty), 0) else 0 end as verified_qty
  from public.work_items wi
 cross join lateral (
   select coalesce(sum(wp.qty) filter (where wp.approved_at is not null), 0) as done_qty,
          coalesce(sum(wp.qty) filter (where wp.approved_at is null), 0)     as pending_qty
     from public.work_progress wp where wp.work_item_id = wi.id) p
  left join lateral (
   select c.* from public.work_checks c where c.work_item_id = wi.id
    order by c.checked_at desc, c.id desc limit 1) ck on true
 where wi.deleted_at is null;
grant select on public.work_items_progress to authenticated;

-- ---------------------------------------------------------------------------
-- import_floor_sheet(проект, строки, настройки, проверка_без_записи)
--   строки:    [{location_id, key, section, name, unit, plan, done, discipline_id}]
--              done — накопленный факт по файлу (null — факт не трогать)
--   настройки: {fact_date: 'ГГГГ-ММ-ДД', contractor_id: uuid|null, lower_fact: 'keep'|'correct'}
--              lower_fact — что делать, если в файле факта меньше, чем уже внесено в систему
-- Позиция ищется на том же месте по ключу строки файла, иначе по названию; нет — создаётся.
-- Факт пишется приростом до значения из файла. Всё или ничего.
-- ---------------------------------------------------------------------------
create or replace function public.import_floor_sheet(p_project uuid, p_rows jsonb, p_options jsonb default '{}', p_dry_run boolean default true)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid      uuid := auth.uid();
  v_tenant   uuid := private.tenant_id();
  v_errors   jsonb := '[]';
  v_lower    jsonb := '[]';
  v_date     date;
  v_org      uuid;
  v_mode     text := coalesce(nullif(p_options ->> 'lower_fact', ''), 'keep');
  v_auto     boolean;
  r          record;
  v_loc      public.locations;
  v_item     public.work_items;
  v_disc     uuid;
  v_key      text;
  v_name     text;
  v_unit     text;
  v_section  text;
  v_plan     numeric;
  v_done     numeric;
  v_current  numeric;
  v_delta    numeric;
  n          integer := 0;
  c_created  integer := 0;
  c_updated  integer := 0;
  c_same     integer := 0;
  c_fact     integer := 0;
  c_lowered  integer := 0;
  c_lower    integer := 0;
begin
  if v_uid is null or v_tenant is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if not exists (select 1 from public.projects where id = p_project and tenant_id = v_tenant)
     or not private.has_project_permission(p_project, 'workitem.manage') then
    raise exception 'permission denied: workitem.manage' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then
    raise exception 'invalid rows' using errcode = '22023';
  end if;
  if v_mode not in ('keep', 'correct') then
    raise exception 'invalid lower_fact' using errcode = '22023';
  end if;

  begin
    v_date := coalesce(nullif(btrim(coalesce(p_options ->> 'fact_date', '')), '')::date, current_date);
  exception when others then
    raise exception 'invalid fact_date' using errcode = '22023';
  end;
  if v_date > current_date + 1 then
    raise exception 'fact_date in future' using errcode = '22023';
  end if;

  if nullif(p_options ->> 'contractor_id', '') is not null then
    select id into v_org from public.organizations
     where id = (p_options ->> 'contractor_id')::uuid and tenant_id = v_tenant and deleted_at is null;
    if v_org is null then
      raise exception 'contractor not found' using errcode = '23503';
    end if;
  end if;

  -- факт принимается сразу, если подтверждение выключено или загружает тот, кто подтверждает обходы
  select coalesce((p.settings ->> 'progress_approval')::boolean, false) = false
         or private.has_project_permission(p_project, 'walk.approve')
    into v_auto from public.projects p where p.id = p_project;

  for r in select value as row, ordinality as idx from jsonb_array_elements(p_rows) with ordinality loop
    n := n + 1;
    v_item := null; v_disc := null; v_plan := null; v_done := null;
    v_key     := nullif(btrim(coalesce(r.row ->> 'key', '')), '');
    v_name    := nullif(btrim(coalesce(r.row ->> 'name', '')), '');
    v_unit    := nullif(btrim(coalesce(r.row ->> 'unit', '')), '');
    v_section := nullif(btrim(coalesce(r.row ->> 'section', '')), '');

    select * into v_loc from public.locations
     where id = case when coalesce(r.row ->> 'location_id', '') ~* '^[0-9a-f-]{36}$' then (r.row ->> 'location_id')::uuid end
       and project_id = p_project and deleted_at is null;
    if not found then
      v_errors := v_errors || jsonb_build_object('row', r.idx, 'message', 'Место не найдено в структуре проекта');
      continue;
    end if;
    if v_name is null or v_unit is null then
      v_errors := v_errors || jsonb_build_object('row', r.idx, 'message', 'Не заполнено название работы или единица измерения');
      continue;
    end if;
    if length(v_name) > 200 or length(v_unit) > 20 or length(coalesce(v_key, '')) > 60 or length(coalesce(v_section, '')) > 120 then
      v_errors := v_errors || jsonb_build_object('row', r.idx, 'message', 'Слишком длинный текст: «' || left(v_name, 60) || '»');
      continue;
    end if;

    begin
      v_plan := (r.row ->> 'plan')::numeric;
      v_done := (r.row ->> 'done')::numeric;
    exception when others then
      v_errors := v_errors || jsonb_build_object('row', r.idx, 'message', 'Объём или факт — не число: «' || v_name || '»');
      continue;
    end;
    if v_plan is null or v_plan < 0 or (v_done is not null and v_done < 0) then
      v_errors := v_errors || jsonb_build_object('row', r.idx, 'message', 'Объём или факт меньше нуля: «' || v_name || '»');
      continue;
    end if;

    if nullif(r.row ->> 'discipline_id', '') is not null then
      select id into v_disc from public.disciplines
       where id = (r.row ->> 'discipline_id')::uuid and project_id = p_project and deleted_at is null;
      if v_disc is null then
        v_errors := v_errors || jsonb_build_object('row', r.idx, 'message', 'Направление не найдено в проекте');
        continue;
      end if;
    end if;

    -- та же позиция на том же месте: по ключу строки файла, иначе по названию
    select * into v_item from public.work_items wi
     where wi.project_id = p_project and wi.location_id = v_loc.id and wi.deleted_at is null and wi.status = 'active'
       and ((v_key is not null and wi.import_key = v_key)
            or (wi.import_key is null and lower(wi.name) = lower(v_name)))
     order by (wi.import_key is not distinct from v_key) desc, wi.created_at
     limit 1;

    if v_item.id is null then
      c_created := c_created + 1;
      v_current := 0;
      if not p_dry_run then
        insert into public.work_items (project_id, location_id, discipline_id, contractor_org_id, name, unit, planned_qty, section, import_key)
        values (p_project, v_loc.id, v_disc, v_org, v_name, v_unit, v_plan, v_section, v_key)
        returning * into v_item;
      end if;
    else
      if v_item.planned_qty <> v_plan or v_item.name <> v_name or v_item.unit <> v_unit
         or v_item.section is distinct from v_section or v_item.import_key is distinct from v_key
         or v_item.discipline_id is distinct from v_disc
         or (v_org is not null and v_item.contractor_org_id is distinct from v_org) then
        c_updated := c_updated + 1;
        if not p_dry_run then
          update public.work_items set
            planned_qty = v_plan, name = v_name, unit = v_unit, section = v_section, import_key = v_key,
            discipline_id = v_disc, contractor_org_id = coalesce(v_org, contractor_org_id), updated_by = v_uid
           where id = v_item.id;
        end if;
      else
        c_same := c_same + 1;
      end if;
      select coalesce(sum(wp.qty), 0) into v_current from public.work_progress wp where wp.work_item_id = v_item.id;
    end if;

    -- факт: прирост до значения из файла
    if v_done is not null then
      v_delta := v_done - v_current;
      if v_delta > 0 then
        c_fact := c_fact + 1;
        if not p_dry_run then
          insert into public.work_progress (tenant_id, project_id, work_item_id, entry_date, qty, reported_by, approved_by, approved_at, kind)
          values (v_tenant, p_project, v_item.id, v_date, v_delta, v_uid,
                  case when v_auto then v_uid end, case when v_auto then now() end, 'report');
        end if;
      elsif v_delta < 0 then
        c_lower := c_lower + 1;
        if jsonb_array_length(v_lower) < 50 then
          v_lower := v_lower || jsonb_build_object('location', v_loc.path::text, 'name', v_name, 'current', v_current, 'file', v_done);
        end if;
        if v_mode = 'correct' then
          c_lowered := c_lowered + 1;
          if not p_dry_run then
            insert into public.work_progress (tenant_id, project_id, work_item_id, entry_date, qty, reported_by, approved_by, approved_at, kind)
            values (v_tenant, p_project, v_item.id, v_date, v_delta, v_uid,
                    case when v_auto then v_uid end, case when v_auto then now() end, 'correction');
          end if;
        end if;
      end if;
    end if;
  end loop;

  if not p_dry_run and jsonb_array_length(v_errors) > 0 then
    raise exception 'import_has_errors' using errcode = '22023', detail = v_errors::text;
  end if;

  if not p_dry_run then
    perform private.record_event(v_tenant, p_project, 'project', p_project, 'floor_sheet_imported',
      jsonb_build_object('rows', n, 'created', c_created, 'updated', c_updated, 'fact', c_fact, 'lowered', c_lowered, 'fact_date', v_date),
      'internal');
  end if;

  return jsonb_build_object(
    'total', n, 'errors', v_errors,
    'created', c_created, 'updated', c_updated, 'unchanged', c_same,
    'fact_added', c_fact, 'fact_lower', c_lower, 'fact_lowered', c_lowered, 'lower', v_lower,
    'pending_approval', not v_auto,
    'dry_run', p_dry_run);
end;
$$;

revoke execute on function public.import_floor_sheet(uuid, jsonb, jsonb, boolean) from public, anon;
grant  execute on function public.import_floor_sheet(uuid, jsonb, jsonb, boolean) to authenticated;
