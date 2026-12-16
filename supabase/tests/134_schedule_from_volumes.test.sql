-- Требует сид-данных. Выполнение графика из «Объёмов»: создание работ, процент, пересчёт по факту, этажи, защита от ручного ввода.
begin;
create extension if not exists pgtap with schema extensions;
select plan(28);

create function pg_temp.act_as(p_email text) returns void language plpgsql as $$
declare u record;
begin
  select id, tenant_id, is_external into u from public.users where email = p_email;
  perform set_config('request.jwt.claims',
    json_build_object('sub', u.id, 'role', 'authenticated', 'tenant_id', u.tenant_id, 'is_external', u.is_external)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.back() returns void language plpgsql as $$ begin execute 'reset role'; end $$;
-- в работе пересчёт идёт при commit; здесь вызываем отложенные триггеры сами
create function pg_temp.commit_now() returns void language plpgsql as $$
begin
  perform set_config('app.volume_projects_done', '', true);
  set constraints all immediate;
  set constraints all deferred;
end $$;

select id as zk7 from public.projects where code = 'ZK7' \gset
select id as f3 from public.locations where project_id = :'zk7' and path::text = 'K1.S1.F03' \gset
select id as f4 from public.locations where project_id = :'zk7' and path::text = 'K1.S1.F04' \gset
delete from public.schedule_activities where project_id = :'zk7';

create function pg_temp.sheet(f3 uuid, f4 uuid, d3 numeric, d4 numeric) returns jsonb language sql as $$
  select jsonb_build_array(
    jsonb_build_object('location_id', f3, 'key', 'T 1.1', 'section', 'Тест отделка', 'name', 'Тест стяжка', 'unit', 'м²', 'plan', 100, 'done', d3),
    jsonb_build_object('location_id', f4, 'key', 'T 1.1', 'section', 'Тест отделка', 'name', 'Тест стяжка', 'unit', 'м²', 'plan', 300, 'done', d4),
    jsonb_build_object('location_id', f3, 'key', 'T 1.2', 'section', 'Тест отделка', 'name', 'Тест двери', 'unit', 'шт', 'plan', 10, 'done', 5)) $$;
create temp table s1 as select pg_temp.sheet(:'f3', :'f4', 150, 50) v;   -- на 3 этаже перевыполнение
create temp table s2 as select pg_temp.sheet(:'f3', :'f4', 150, 300) v;
grant select on s1, s2 to authenticated;

select pg_temp.act_as('pm1@demo.test');
select lives_ok(format($$select public.import_floor_sheet(%L, (select v from s1), '{}', false)$$, :'zk7'), 'сводка загружена');
select is((select places || '/' || planned::int || '/' || done::int || '/' || linked from public.volume_works(:'zk7') where work_key = 'k:T 1.1'), '2/400/150/0',
          'список работ: два места, план 400, зачтено 100 + 50');

-- создание
select is(public.create_schedule_from_volumes(:'zk7', array['k:T 1.1', 'k:T 1.2'], 10), 2, 'созданы две работы');
select is((select count(*)::int from public.schedule_activities where project_id = :'zk7' and kind = 'summary' and name = 'Тест отделка'), 1, 'раздел стал группой');
select id as a from public.schedule_activities where project_id = :'zk7' and name = 'Тест стяжка' \gset
select id as b from public.schedule_activities where project_id = :'zk7' and name = 'Тест двери' \gset
select id as g from public.schedule_activities where project_id = :'zk7' and name = 'Тест отделка' \gset
select is((select percent_complete from public.schedule_activities where id = :'a'), 37.50, 'процент = 150 из 400: перевыполнение этажа не засчитано');
select is((select done_quantity::int || '/' || plan_quantity::int || ' ' || quantity_unit from public.schedule_activities where id = :'a'), '150/400 м²', 'объём виден в работе');
select is((select percent_complete from public.schedule_activities where id = :'g'), 43.75, 'процент группы пересчитан');
select ok((select actual_start is null and actual_finish is null from public.schedule_activities where id = :'a'), 'фактические даты не тронуты');
select is(public.create_schedule_from_volumes(:'zk7', array['k:T 1.1', 'k:T 1.2'], 10), 0, 'повторное создание не делает дублей');

-- новая загрузка Excel обновляет график
select public.import_floor_sheet(:'zk7', (select v from s2), '{}', false);
select pg_temp.commit_now();
select is((select percent_complete from public.schedule_activities where id = :'a'), 100.00, 'после новой загрузки 100%');
select is((select percent_complete from public.schedule_activities where id = :'g'), 75.00, 'группа тоже обновилась');
select public.recalculate_schedule(:'zk7');
select ok((select not is_critical from public.schedule_activities where id = :'a'), 'готовая работа не критическая');
select ok((select actual_finish is null from public.schedule_activities where id = :'a'), '100% не ставит дату окончания');

-- неподтверждённый факт не считается
select pg_temp.back();
update public.work_progress set approved_at = null, approved_by = null
 where work_item_id = (select id from public.work_items where project_id = :'zk7' and import_key = 'T 1.2');
select pg_temp.commit_now();
select is((select percent_complete from public.schedule_activities where id = :'b'), 0.00, 'неподтверждённый факт в график не идёт');
update public.work_progress set approved_at = now(), approved_by = reported_by
 where work_item_id = (select id from public.work_items where project_id = :'zk7' and import_key = 'T 1.2');
select pg_temp.commit_now();
select pg_temp.act_as('pm1@demo.test');

-- защита
select throws_ok(format($$update public.schedule_activities set percent_complete = 10 where id = %L$$, :'b'), '23514', 'percent_from_volumes', 'вручную процент не меняется');
select throws_ok(format($$select public.report_progress(%L, current_date, 10, 'x')$$, :'b'), '23514', 'linked_to_volumes', 'ввод факта закрыт');
select throws_ok(format($$select public.set_progress_method(%L, 'manual')$$, :'b'), '23514', 'linked_to_volumes', 'метод не меняется в обход связи');
update public.schedule_activities set actual_finish = current_date where id = :'b';
select is((select percent_complete from public.schedule_activities where id = :'b'), 50.00, 'дата окончания не подменяет процент из объёмов');

-- только один этаж; разные единицы
select public.set_activity_volumes(:'b', array['k:T 1.1'], array[:'f3']::uuid[]);
select is((select percent_complete || ' ' || plan_quantity::int from public.schedule_activities where id = :'b'), '100.00 100', 'учтён только выбранный этаж');
select public.set_activity_volumes(:'b', array['k:T 1.1', 'k:T 1.2'], array[:'f3']::uuid[]);
select is((select percent_complete || coalesce(quantity_unit, '-') from public.schedule_activities where id = :'b'), '75.00-', 'разные единицы: среднее по позициям, объём не складывается');
select throws_ok(format($$select public.set_activity_volumes(%L, array['k:нет такой'])$$, :'b'), '23503', 'volume_work_not_found', 'несуществующую работу связать нельзя');
select throws_ok(format($$select public.set_activity_volumes(%L, array['k:T 1.1'])$$, :'g'), '23514', 'summary_link_not_allowed', 'группу связать нельзя');

-- снятие связи
update public.schedule_activities set actual_finish = null where id = :'b';
select public.set_activity_volumes(:'b', '{}');
select is((select progress_method || ' ' || percent_complete from public.schedule_activities where id = :'b'), 'manual 75.00', 'связь снята, процент остался');
select lives_ok(format($$update public.schedule_activities set percent_complete = 80 where id = %L$$, :'b'), 'ручной ввод снова открыт');

-- связанная работа стала группой
insert into public.schedule_activities (project_id, parent_id, name) values (:'zk7', :'a', 'Тест вложенная');
select is((select progress_method || (select count(*) from public.schedule_volume_links where activity_id = :'a') from public.schedule_activities where id = :'a'), 'manual0', 'у группы связи нет');
select pg_temp.back();

-- права
select pg_temp.act_as('master@demo.test');
select throws_ok(format($$select public.set_activity_volumes(%L, array['k:T 1.1'])$$, :'b'), '42501', null, 'мастер связь не меняет');
select pg_temp.back();
select pg_temp.act_as('client@demo.test');
select throws_ok(format($$select * from public.volume_works(%L)$$, :'zk7'), '42501', null, 'внешний список работ не получает');
select is((select count(*)::int from public.schedule_volume_links), 0, 'внешний связей не видит');
select pg_temp.back();

select * from finish();
rollback;
