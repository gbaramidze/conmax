-- Требует сид-данных (проект ZK7). Задача на несколько мест: список мест, главное место, права, шахматка этажа.
begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

create function pg_temp.act_as(p_email text) returns void language plpgsql as $$
declare u record;
begin
  select id, tenant_id, is_external into u from public.users where email = p_email;
  perform set_config('request.jwt.claims',
    json_build_object('sub', u.id, 'role', 'authenticated', 'tenant_id', u.tenant_id, 'is_external', u.is_external)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.back() returns void language plpgsql as $$ begin execute 'reset role'; end $$;

select id as prj from public.projects where code = 'ZK7' \gset
-- три помещения одного этажа и помещение другого проекта
select l.id as r1, l.parent_id as fl from public.locations l where l.project_id = :'prj' and l.kind = 'room' and l.deleted_at is null order by l.path limit 1 \gset
select id as r2 from public.locations where parent_id = :'fl' and kind = 'room' and deleted_at is null and id <> :'r1' order by path limit 1 \gset
select id as r3 from public.locations where parent_id = :'fl' and kind = 'room' and deleted_at is null and id not in (:'r1', :'r2') order by path limit 1 \gset
-- место чужого проекта создаём сами: в базе CI есть только сид, проекта RTG1 там нет
-- (компанию места триггер берёт из входа пользователя)
select set_config('request.jwt.claims', json_build_object('tenant_id', tenant_id)::text, true) from public.projects where code = 'BC2' \gset
insert into public.locations (project_id, kind, code, name)
select id, 'building', 'TST131', 'Чужое место' from public.projects where code = 'BC2'
returning id as foreign_room \gset

select pg_temp.act_as('pm1@demo.test');
select (public.create_task(:'prj', 'Покраска в трёх номерах', 'task', null, null, 'normal', null, null, :'r1')).id as t \gset

select is((select count(*)::int from public.task_locations where task_id = :'t'), 1, 'новая задача: её место сразу в списке мест');

select lives_ok(format('select public.set_task_locations(%L, array[%L, %L, %L]::uuid[])', :'t', :'r1', :'r2', :'r3'), 'можно задать три места');
select is((select count(*)::int from public.task_locations where task_id = :'t'), 3, 'в списке три места');

select public.set_task_locations(:'t', array[:'r3', :'r1', :'r3']::uuid[]);
select is((select location_id from public.tasks where id = :'t'), :'r3'::uuid, 'первое выбранное становится главным местом');
select is((select array_agg(location_id order by sort) from public.task_locations where task_id = :'t'), array[:'r3', :'r1']::uuid[], 'повторы убраны, лишнее место удалено, порядок как выбрали');

-- обычная правка главного места (старый интерфейс, план): прежнее главное уходит, остальные остаются
update public.tasks set location_id = :'r2' where id = :'t';
select is((select array_agg(location_id order by sort, location_id) from public.task_locations where task_id = :'t'),
          (select array_agg(x order by s, x) from (values (:'r2'::uuid, 0), (:'r1'::uuid, 1)) v(x, s)), 'смена главного места правкой задачи меняет только его');

select throws_ok(format('select public.set_task_locations(%L, array[%L]::uuid[])', :'t', :'foreign_room'), '23503', null, 'место из другого проекта не принимается');

select is((select tasks_open from public.floor_board(:'fl') where id = :'r1'), 1, 'шахматка этажа считает задачу и в неглавном помещении');

select (public.create_task(:'prj', 'Замечание в двух номерах', 'punch', null, null, 'normal', null, null, :'r1')).id as p \gset
select throws_ok(format('select public.set_task_locations(%L, %L::uuid[])', :'p', '{}'), '22023', null, 'у замечания нельзя убрать все места');

select public.set_task_locations(:'t', '{}'::uuid[]);
select is((select count(*)::int from public.task_locations where task_id = :'t') + (select count(*)::int from public.tasks where id = :'t' and location_id is not null), 0, 'пустой список снимает место у обычной задачи');
select pg_temp.back();

select pg_temp.act_as('client@demo.test');
select throws_ok(format('select public.set_task_locations(%L, array[%L]::uuid[])', :'p', :'r2'), '42501', null, 'без прав на задачу менять её места нельзя');
select pg_temp.back();

select * from finish();
rollback;
