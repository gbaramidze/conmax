-- График из «Объёмов»: работа графика связана с работами из «Объёмов», её процент считается по подтверждённому факту.
-- См. docs: 04-modules/08-schedule-planning.md (§0, «Выполнение из объёмов»).
--
-- Связь хранится по ключу работы (строка файла или «название | единица»), а не по позициям:
-- новые этажи из следующей загрузки Excel попадают в процент сами.
-- Фактические даты не заполняются: в Excel есть только дата отчёта, она сдвинула бы сроки.

-- ---------------------------------------------------------------------------
-- Таблица связей и накопленный факт
-- ---------------------------------------------------------------------------
create or replace function private.volume_work_key(p_import_key text, p_name text, p_unit text) returns text
language sql immutable set search_path = '' as $$
  select case when p_import_key is not null then 'k:' || btrim(p_import_key)
              else 'n:' || lower(btrim(p_name)) || '|' || lower(btrim(p_unit)) end;
$$;

create table public.schedule_volume_links (
  activity_id  uuid not null references public.schedule_activities(id) on delete cascade,
  work_key     text not null check (length(work_key) between 3 and 300),
  tenant_id    uuid not null references public.tenants(id),
  project_id   uuid not null references public.projects(id) on delete cascade,
  location_ids uuid[] not null default '{}',   -- пусто: все места; иначе выбранные места со всем, что внутри
  created_at   timestamptz not null default now(),
  created_by   uuid default auth.uid() references public.users(id),
  primary key (activity_id, work_key)
);
create index on public.schedule_volume_links (project_id, work_key);

alter table public.schedule_volume_links enable row level security;
alter table public.schedule_volume_links force row level security;
create policy schedule_volume_links_select on public.schedule_volume_links for select to authenticated
  using (tenant_id = (select private.tenant_id()) and private.can_see_project(project_id) and private.can_see_internal(project_id)
         and private.has_project_permission(project_id, 'schedule.view'));
revoke all on public.schedule_volume_links from anon, authenticated;
grant select on public.schedule_volume_links to authenticated;

alter table public.schedule_activities add column done_quantity numeric(18,3);
alter table public.schedule_activities drop constraint schedule_activities_progress_method_check;
alter table public.schedule_activities add constraint schedule_activities_progress_method_check
  check (progress_method in ('manual', 'quantity', 'zero_hundred', 'fifty_fifty', 'volumes'));

-- ---------------------------------------------------------------------------
-- Расчёт процента
-- ---------------------------------------------------------------------------
create or replace function private.refresh_volume_progress(p_project uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.schedule_volume_links where project_id = p_project) then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('volume_progress:' || p_project::text, 0));
  perform set_config('app.volume_refresh', 'on', true);

  with l as materialized (
    select v.activity_id, v.work_key, v.location_ids
      from public.schedule_volume_links v
      join public.schedule_activities a on a.id = v.activity_id and a.deleted_at is null and a.progress_method = 'volumes'
     where v.project_id = p_project
  ), places as materialized (
    select l.activity_id, l.work_key, loc.path::text as path
      from l cross join lateral unnest(l.location_ids) x(id)
      join public.locations loc on loc.id = x.id and loc.deleted_at is null
  ), facts as materialized (
    select wp.work_item_id, sum(wp.qty) as qty
      from public.work_progress wp
     where wp.project_id = p_project and wp.approved_at is not null
     group by wp.work_item_id
  ), items as (
    -- перевыполнение на одном этаже не закрывает недоделку на другом
    select l.activity_id, lower(btrim(w.unit)) as unit_key, btrim(w.unit) as unit, w.planned_qty as plan,
           greatest(0, least(w.planned_qty, coalesce(f.qty, 0))) as done
      from l
      join public.work_items w on w.project_id = p_project and w.deleted_at is null and w.status = 'active' and w.planned_qty > 0
       and private.volume_work_key(w.import_key, w.name, w.unit) = l.work_key
       and (l.location_ids = '{}' or exists (
              select 1 from places pl where pl.activity_id = l.activity_id and pl.work_key = l.work_key
                 and (w.location_path = pl.path or starts_with(w.location_path, pl.path || '.'))))
      left join facts f on f.work_item_id = w.id
  ), agg as (
    select activity_id, count(distinct unit_key) = 1 as same_unit, min(unit) as unit, sum(plan) as plan, sum(done) as done, avg(done / plan) as mean
      from items group by activity_id
  ), res as (
    -- trunc, а не round: 100% только когда сделано всё
    select distinct l.activity_id,
           coalesce(trunc(100 * case when g.same_unit then g.done / g.plan else g.mean end, 2), 0) as pct,
           case when g.same_unit then nullif(round(g.plan, 3), 0) end as plan,
           case when g.same_unit then round(g.done, 3) end as done,
           case when g.same_unit then g.unit end as unit
      from l left join agg g on g.activity_id = l.activity_id
  )
  update public.schedule_activities a
     set percent_complete = r.pct, plan_quantity = r.plan, done_quantity = r.done, quantity_unit = r.unit,
         is_critical = a.is_critical and r.pct < 100
    from res r
   where a.id = r.activity_id
     and (a.percent_complete, a.plan_quantity, a.done_quantity, a.quantity_unit) is distinct from (r.pct, r.plan, r.done, r.unit);

  -- группы над связанными работами: то же среднее по длительности, что и в recalculate_schedule
  for i in 1..50 loop
    with recursive up(id) as (
      select a.parent_id from public.schedule_activities a
       where a.project_id = p_project and a.deleted_at is null and a.progress_method = 'volumes' and a.parent_id is not null
      union
      select a.parent_id from public.schedule_activities a join up on a.id = up.id where a.parent_id is not null
    ), s as (
      select ch.parent_id, round(sum(ch.percent_complete * greatest(ch.duration_days, 1)) / sum(greatest(ch.duration_days, 1)), 2) as pct
        from public.schedule_activities ch join up on up.id = ch.parent_id
       where ch.deleted_at is null group by ch.parent_id
    )
    update public.schedule_activities p set percent_complete = s.pct
      from s where p.id = s.parent_id and p.kind = 'summary' and p.percent_complete is distinct from s.pct;
    exit when not found;
  end loop;

  perform set_config('app.volume_refresh', 'off', true);
end;
$$;

-- Пересчёт один раз в конце транзакции: загрузка Excel меняет тысячи строк по одной
create or replace function private.volume_progress_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid := case when tg_op = 'DELETE' then old.project_id else new.project_id end;
  v_done    text := coalesce(current_setting('app.volume_projects_done', true), '');
begin
  if position(v_project::text in v_done) = 0 then
    perform set_config('app.volume_projects_done', v_done || ' ' || v_project::text, true);
    perform private.refresh_volume_progress(v_project);
  end if;
  return null;
end;
$$;
create constraint trigger volume_progress_fact after insert or update or delete on public.work_progress
  deferrable initially deferred for each row execute function private.volume_progress_changed();
create constraint trigger volume_progress_item
  after insert or delete or update of planned_qty, status, deleted_at, import_key, name, unit, location_path, location_id on public.work_items
  deferrable initially deferred for each row execute function private.volume_progress_changed();

-- Ручная позиция, которую «усыновила» загрузка Excel, меняет ключ: связь переходит вместе с ней
create or replace function private.volume_link_follow_key() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.schedule_volume_links (activity_id, work_key, tenant_id, project_id, location_ids, created_by)
  select l.activity_id, private.volume_work_key(new.import_key, new.name, new.unit), l.tenant_id, l.project_id, l.location_ids, l.created_by
    from public.schedule_volume_links l
   where l.project_id = new.project_id and l.work_key = private.volume_work_key(old.import_key, old.name, old.unit)
  on conflict do nothing;
  return null;
end;
$$;
create trigger volume_link_follow_key after update on public.work_items
  for each row when (old.import_key is null and new.import_key is not null) execute function private.volume_link_follow_key();

-- ---------------------------------------------------------------------------
-- Точечные правки существующих функций: процент связанной работы меняет только расчёт
-- ---------------------------------------------------------------------------
do $do$
declare
  f record;
  v_src text;
  v_new text;
begin
  for f in select * from (values
    ('private.schedule_activities_guard()',
     $a$if new.actual_finish is not null then new.percent_complete := 100; end if;$a$,
     $b$if new.kind = 'summary' and new.progress_method = 'volumes' then
    new.progress_method := 'manual'; new.plan_quantity := null; new.done_quantity := null; new.quantity_unit := null;
  end if;
  if new.progress_method = 'volumes' then
    if tg_op = 'UPDATE' and new.percent_complete is distinct from old.percent_complete
       and coalesce(current_setting('app.volume_refresh', true), '') <> 'on' then
      raise exception 'percent_from_volumes' using errcode = '23514';
    end if;
  elsif new.actual_finish is not null then new.percent_complete := 100; end if;$b$),
    ('private.schedule_activities_after()',
     $a$update public.schedule_activities set kind = 'summary' where id = new.parent_id and kind <> 'summary';$a$,
     $b$update public.schedule_activities set kind = 'summary' where id = new.parent_id and kind <> 'summary';
    delete from public.schedule_volume_links where activity_id = new.parent_id;$b$),
    ('public.recalculate_schedule(uuid)',
     $a$is_critical = (a.tf <= 0 and a.actual_finish is null),$a$,
     $b$is_critical = (a.tf <= 0 and a.actual_finish is null and not (t.progress_method = 'volumes' and t.percent_complete >= 100)),$b$),
    ('public.set_progress_method(uuid,text,numeric,text)',
     $a$if p_method not in ('manual',$a$,
     $b$if act.progress_method = 'volumes' then raise exception 'linked_to_volumes' using errcode = '23514'; end if;
  if p_method not in ('manual',$b$),
    ('public.report_progress(uuid,date,numeric,text)',
     $a$if p_date is null or p_date > current_date + 1 then$a$,
     $b$if act.progress_method = 'volumes' then raise exception 'linked_to_volumes' using errcode = '23514'; end if;
  if p_date is null or p_date > current_date + 1 then$b$),
    ('private.apply_progress(uuid)',
     $a$select * into act from public.schedule_activities where id = p_activity;$a$,
     $b$select * into act from public.schedule_activities where id = p_activity;
  if act.progress_method = 'volumes' then return; end if;$b$),
    -- у связанных работ нет записей progress_entries: сигнал «факт не вводился» для них был бы ложным
    ('private.evaluate_core(uuid)',
     $a$and a.actual_start is not null and a.percent_complete < 100$a$,
     $b$and a.actual_start is not null and a.percent_complete < 100 and a.progress_method <> 'volumes'$b$),
    ('private.mcp_schedule(jsonb)',
     $a$case when x.actual_finish is not null then 'done' when x.actual_start is not null then 'in_progress'$a$,
     $b$case when x.actual_finish is not null or (x.progress_method = 'volumes' and x.percent_complete >= 100) then 'done'
                when x.actual_start is not null or (x.progress_method = 'volumes' and x.percent_complete > 0) then 'in_progress'$b$),
    ('private.mcp_schedule(jsonb)',
     $a$x.actual_finish is null and x.finish_date < v_today as late,$a$,
     $b$x.actual_finish is null and not (x.progress_method = 'volumes' and x.percent_complete >= 100) and x.finish_date < v_today as late,$b$)
  ) t(fn, was, becomes) loop
    v_src := pg_get_functiondef(f.fn::regprocedure);
    v_new := replace(v_src, f.was, f.becomes);
    if v_new = v_src then raise exception 'не найдено место правки в %', f.fn; end if;
    execute v_new;
  end loop;
end $do$;

-- ---------------------------------------------------------------------------
-- Функции для экрана
-- ---------------------------------------------------------------------------
-- Список работ «Объёмов» (одна строка на работу, а не на этаж)
create or replace function public.volume_works(p_project uuid)
returns table (work_key text, code text, name text, section text, unit text, places integer, planned numeric, done numeric, linked integer)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform private.week_guard(p_project, array['schedule.view']);
  return query
  with f as materialized (
    select wp.work_item_id, sum(wp.qty) as qty from public.work_progress wp
     where wp.project_id = p_project and wp.approved_at is not null group by wp.work_item_id
  ), w as (
    select private.volume_work_key(wi.import_key, wi.name, wi.unit) as k, wi.id, wi.import_key, wi.name, wi.section, wi.unit, wi.location_id,
           wi.planned_qty, greatest(0, least(wi.planned_qty, coalesce(f.qty, 0))) as d
      from public.work_items wi left join f on f.work_item_id = wi.id
     where wi.project_id = p_project and wi.deleted_at is null and wi.status = 'active' and wi.planned_qty > 0
  )
  select w.k, min(w.import_key), mode() within group (order by w.name), mode() within group (order by w.section), mode() within group (order by w.unit),
         count(distinct w.location_id)::integer, sum(w.planned_qty), sum(w.d),
         (select count(*)::integer from public.schedule_volume_links l join public.schedule_activities a on a.id = l.activity_id and a.deleted_at is null
           where l.project_id = p_project and l.work_key = w.k)
    from w group by w.k order by min(w.id::text);
end;
$$;

-- Связать работу графика с работами «Объёмов»; пустой список снимает связь, процент при этом остаётся
create or replace function public.set_activity_volumes(p_activity uuid, p_keys text[], p_locations uuid[] default '{}') returns void
language plpgsql security definer set search_path = '' as $$
declare
  act    public.schedule_activities;
  v_keys text[] := array(select distinct k from unnest(coalesce(p_keys, '{}')) k where k is not null);
  v_locs uuid[] := array(select distinct x from unnest(coalesce(p_locations, '{}')) x where x is not null);
begin
  select * into act from public.schedule_activities where id = p_activity and tenant_id = private.tenant_id() and deleted_at is null;
  if not found then raise exception 'activity_not_found' using errcode = 'P0002'; end if;
  perform private.week_guard(act.project_id, array['schedule.edit']);
  if act.kind = 'summary' then raise exception 'summary_link_not_allowed' using errcode = '23514'; end if;
  if exists (select 1 from unnest(v_keys) k
              where not exists (select 1 from public.work_items w
                                 where w.project_id = act.project_id and w.deleted_at is null and w.status = 'active'
                                   and private.volume_work_key(w.import_key, w.name, w.unit) = k)
                and not exists (select 1 from public.schedule_volume_links l where l.activity_id = act.id and l.work_key = k)) then
    raise exception 'volume_work_not_found' using errcode = '23503';
  end if;
  if exists (select 1 from unnest(v_locs) x where not exists (
       select 1 from public.locations l where l.id = x and l.project_id = act.project_id and l.deleted_at is null)) then
    raise exception 'location does not belong to this project' using errcode = '23514';
  end if;

  delete from public.schedule_volume_links where activity_id = act.id;
  if cardinality(v_keys) = 0 then
    if act.progress_method = 'volumes' then
      update public.schedule_activities set progress_method = 'manual', plan_quantity = null, done_quantity = null, quantity_unit = null where id = act.id;
    end if;
    return;
  end if;
  insert into public.schedule_volume_links (activity_id, work_key, tenant_id, project_id, location_ids)
    select act.id, k, act.tenant_id, act.project_id, v_locs from unnest(v_keys) k;
  update public.schedule_activities set progress_method = 'volumes' where id = act.id and progress_method <> 'volumes';
  perform private.refresh_volume_progress(act.project_id);
end;
$$;

-- Создать работы графика из «Объёмов»: раздел — группа, работа — строка. Уже связанные работы пропускаются
create or replace function public.create_schedule_from_volumes(p_project uuid, p_keys text[], p_duration integer default 10) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid := private.tenant_id();
  v_group  uuid;
  v_id     uuid;
  v_count  integer := 0;
  r        record;
begin
  perform private.week_guard(p_project, array['schedule.edit']);
  if p_duration is null or p_duration not between 1 and 5000 then raise exception 'bad_duration' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('volume_progress:' || p_project::text, 0));

  for r in select v.* from public.volume_works(p_project) v where v.work_key = any (p_keys) and v.linked = 0 loop
    v_group := null;
    if r.section is not null then
      select a.id into v_group from public.schedule_activities a
       where a.project_id = p_project and a.deleted_at is null and a.kind = 'summary' and a.parent_id is null and lower(a.name) = lower(btrim(r.section))
       order by a.sort limit 1;
      if v_group is null then
        insert into public.schedule_activities (project_id, kind, name, sort)
        values (p_project, 'summary', r.section,
                (select coalesce(max(sort), 0) + 10 from public.schedule_activities where project_id = p_project and parent_id is null and deleted_at is null))
        returning id into v_group;
      end if;
    end if;
    insert into public.schedule_activities (project_id, parent_id, kind, name, duration_days, sort, discipline_id, contractor_org_id)
    select p_project, v_group, 'task', r.name, p_duration,
           (select coalesce(max(sort), 0) + 10 from public.schedule_activities where project_id = p_project and parent_id is not distinct from v_group and deleted_at is null),
           (select d.id from public.disciplines d where d.id = q.disc and d.deleted_at is null), q.org
      from (select case when count(distinct w.discipline_id) = 1 then min(w.discipline_id::text)::uuid end as disc,
                   case when count(distinct w.contractor_org_id) = 1 then min(w.contractor_org_id::text)::uuid end as org
              from public.work_items w
             where w.project_id = p_project and w.deleted_at is null and w.status = 'active'
               and private.volume_work_key(w.import_key, w.name, w.unit) = r.work_key) q
    returning id into v_id;
    insert into public.schedule_volume_links (activity_id, work_key, tenant_id, project_id) values (v_id, r.work_key, v_tenant, p_project);
    update public.schedule_activities set progress_method = 'volumes' where id = v_id;
    v_count := v_count + 1;
  end loop;

  if v_count > 0 then perform private.refresh_volume_progress(p_project); end if;
  return v_count;
end;
$$;

revoke all on function public.volume_works(uuid), public.set_activity_volumes(uuid, text[], uuid[]), public.create_schedule_from_volumes(uuid, text[], integer) from public, anon;
grant execute on function public.volume_works(uuid), public.set_activity_volumes(uuid, text[], uuid[]), public.create_schedule_from_volumes(uuid, text[], integer) to authenticated;
