-- Задача на несколько мест (11.12.2026): одна задача, один исполнитель и статус, но несколько помещений или этажей.
-- Полный список мест — в task_locations. tasks.location_id остаётся «главным» местом (первым выбранным):
-- по нему по-прежнему работают все старые счётчики, планы, 3D и ИИ-помощник.
-- Фильтр списка задач, страница места и шахматка этажа ищут по task_locations — задача видна у каждого своего места.

create table public.task_locations (
  task_id       uuid not null references public.tasks(id) on delete cascade,
  location_id   uuid not null references public.locations(id) on delete cascade,
  tenant_id     uuid not null,
  project_id    uuid not null,
  location_path text not null,
  sort          smallint not null default 0,
  created_at    timestamptz not null default now(),
  primary key (task_id, location_id)
);
create index on public.task_locations (project_id, location_path text_pattern_ops);
create index on public.task_locations (location_id);

alter table public.task_locations enable row level security;
-- видно тем, кто видит саму задачу (подзапрос к tasks идёт под её RLS)
create policy task_locations_select on public.task_locations for select to authenticated
  using (tenant_id = (select private.tenant_id()) and exists (select 1 from public.tasks t where t.id = task_id));
grant select on public.task_locations to authenticated;
-- пишет только триггер и set_task_locations()

-- Главное место задачи всегда есть в списке. Если главное место сменили обычной правкой (старый интерфейс, план),
-- прежнее главное из списка убирается, новое встаёт первым; остальные места не трогаются.
create or replace function private.tasks_sync_locations() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.location_id is not distinct from new.location_id then
    return null;
  end if;
  if new.location_id is null then
    delete from public.task_locations where task_id = new.id;
    return null;
  end if;
  if tg_op = 'UPDATE' and old.location_id is not null then
    delete from public.task_locations where task_id = new.id and location_id = old.location_id;
  end if;
  insert into public.task_locations (task_id, location_id, tenant_id, project_id, location_path, sort)
  values (new.id, new.location_id, new.tenant_id, new.project_id, new.location_path, 0)
  on conflict (task_id, location_id) do update set sort = 0, location_path = excluded.location_path;
  return null;
end;
$$;
create trigger tasks_sync_locations after insert or update of location_id on public.tasks
  for each row execute function private.tasks_sync_locations();

-- перенос: у всех задач с местом это место становится единственным в списке
insert into public.task_locations (task_id, location_id, tenant_id, project_id, location_path, sort)
select t.id, t.location_id, t.tenant_id, t.project_id, t.location_path, 0
  from public.tasks t
 where t.location_id is not null and t.location_path is not null
on conflict do nothing;

-- Места задачи целиком: порядок как в массиве, первое становится главным. Пустой массив — без места (у замечания нельзя).
-- Права — как на правку задачи.
create or replace function public.set_task_locations(p_task uuid, p_locations uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_task  public.tasks;
  v_ids   uuid[];
  v_first uuid;
  v_bad   integer;
begin
  select * into v_task from public.tasks
   where id = p_task and tenant_id = private.tenant_id() and deleted_at is null;
  if not found
     or not private.task_visible(v_task.project_id, v_task.assignee_id, v_task.reporter_id, v_task.organization_id, v_task.visibility)
     or not private.task_editable(v_task.project_id, v_task.assignee_id, v_task.reporter_id, v_task.organization_id) then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  -- без повторов, в порядке выбора
  select coalesce(array_agg(x.id order by x.ord), '{}') into v_ids
    from (select id, min(ord) as ord from unnest(coalesce(p_locations, '{}')) with ordinality as u(id, ord)
           where id is not null group by id) x;
  if cardinality(v_ids) > 500 then
    raise exception 'too many locations' using errcode = '22023';
  end if;

  select count(*) into v_bad
    from unnest(v_ids) as u(id)
   where not exists (select 1 from public.locations l
                      where l.id = u.id and l.project_id = v_task.project_id and l.deleted_at is null);
  if v_bad > 0 then
    raise exception 'location not found in this project' using errcode = '23503';
  end if;

  v_first := v_ids[1];   -- null при пустом списке; у замечания триггер tasks_set_location не даст снять место
  if v_task.location_id is distinct from v_first then
    update public.tasks set location_id = v_first where id = p_task;
  end if;
  if v_first is null then
    return;
  end if;

  delete from public.task_locations where task_id = p_task and location_id <> all (v_ids);
  insert into public.task_locations (task_id, location_id, tenant_id, project_id, location_path, sort)
  select p_task, l.id, v_task.tenant_id, v_task.project_id, l.path::text, (u.ord - 1)::smallint
    from unnest(v_ids) with ordinality as u(id, ord)
    join public.locations l on l.id = u.id
  on conflict (task_id, location_id) do update set sort = excluded.sort, location_path = excluded.location_path;
end;
$$;
revoke execute on function public.set_task_locations(uuid, uuid[]) from public, anon;
grant execute on function public.set_task_locations(uuid, uuid[]) to authenticated;

-- Шахматка этажа: задача считается в каждом своём помещении, а не только в главном
create or replace function public.floor_board(p_floor uuid) returns table (
  id uuid, path text, code text, name text, purpose text, type_id uuid, type_name text, area numeric,
  ffe_total integer, ffe_installed integer, tasks_open integer, tasks_overdue integer, cover_key text
)
language sql stable set search_path = '' as $$
  select l.id, l.path::text, l.code, l.name, l.purpose, rs.type_id, rt.name, coalesce(rs.area, rt.area),
         coalesce(f.total, 0)::integer, coalesce(f.installed, 0)::integer, coalesce(t.open, 0)::integer, coalesce(t.overdue, 0)::integer, img.storage_key
    from public.locations l
    left join public.room_specs rs on rs.location_id = l.id
    left join public.room_types rt on rt.id = rs.type_id and rt.deleted_at is null
    left join lateral (select sum(r.qty) as total, sum(r.qty) filter (where r.status = 'installed') as installed
                         from public.room_ffe r where r.location_id = l.id) f on true
    left join lateral (select count(*) filter (where k.status_category not in ('done', 'cancelled')) as open,
                              count(*) filter (where k.status_category not in ('done', 'cancelled') and k.due_date < current_date) as overdue
                         from public.task_locations tl join public.tasks k on k.id = tl.task_id
                        where tl.location_id = l.id and k.deleted_at is null) t on true
    left join lateral (select fl.storage_key
                         from public.entity_images i join public.files fl on fl.id = i.file_id
                        where i.is_cover and ((i.entity_type = 'location' and i.entity_id = l.id) or (i.entity_type = 'room_type' and i.entity_id = rs.type_id))
                        order by (i.entity_type = 'location') desc limit 1) img on true
   where l.parent_id = p_floor and l.kind = 'room' and l.deleted_at is null
   order by coalesce(l.position, l.sort::numeric), l.code;
$$;

notify pgrst, 'reload schema';
