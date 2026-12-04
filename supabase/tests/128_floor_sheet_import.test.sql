-- Требует сид-данных. Импорт сводки «работы × этажи»: план, прирост факта, повторная загрузка, уменьшение факта.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

create function pg_temp.act_as(p_email text) returns void language plpgsql as $$
declare u record;
begin
  select id, tenant_id, is_external into u from public.users where email = p_email;
  perform set_config('request.jwt.claims',
    json_build_object('sub', u.id, 'role', 'authenticated', 'tenant_id', u.tenant_id, 'is_external', u.is_external)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.back() returns void language plpgsql as $$ begin execute 'reset role'; end $$;

select id as zk7 from public.projects where code = 'ZK7' \gset
select id as f3 from public.locations where project_id = :'zk7' and path::text = 'K1.S1.F03' \gset
select id as f4 from public.locations where project_id = :'zk7' and path::text = 'K1.S1.F04' \gset

create temp table rows1 as select jsonb_build_array(
  jsonb_build_object('location_id', :'f3', 'key', 'T-SC 1.2', 'section', 'Тест Shell & Core', 'name', 'Тест гипсокартон', 'unit', 'м²', 'plan', 10, 'done', 5),
  jsonb_build_object('location_id', :'f4', 'key', 'T-SC 1.2', 'section', 'Тест Shell & Core', 'name', 'Тест гипсокартон', 'unit', 'м²', 'plan', 10, 'done', 0)
) as v;
grant select on rows1 to authenticated;

-- 1. Права
select pg_temp.act_as('foreman1@demo.test');
select throws_ok(format($$select public.import_floor_sheet(%L, %L::jsonb)$$, :'zk7', (select v from rows1)), '42501', null,
                 'прораб не может загружать сводку');
select pg_temp.back();

select pg_temp.act_as('pm1@demo.test');

-- 2. Проверка без записи
select is((select (public.import_floor_sheet(:'zk7', (select v from rows1), '{"fact_date":"2026-08-01"}', true) ->> 'created')::int), 2,
          'проверка показывает две новые позиции');
select is((select count(*)::int from public.work_items where project_id = :'zk7' and import_key = 'T-SC 1.2'), 0,
          'проверка ничего не записывает');

-- 3. Загрузка
select public.import_floor_sheet(:'zk7', (select v from rows1), '{"fact_date":"2026-08-01"}', false) as r1 \gset
select is((:'r1'::jsonb ->> 'fact_added')::int, 1, 'факт добавлен только там, где он больше нуля');
select is((select section from public.work_items where location_id = :'f3' and import_key = 'T-SC 1.2'), 'Тест Shell & Core',
          'раздел из файла сохраняется в позиции');
select is((select done_qty from public.work_items_progress where location_id = :'f3' and import_key = 'T-SC 1.2'), 5::numeric,
          'факт принят сразу: 5');
select is((select entry_date from public.work_progress wp join public.work_items wi on wi.id = wp.work_item_id
            where wi.location_id = :'f3' and wi.import_key = 'T-SC 1.2'), '2026-08-01'::date, 'факт записан на дату сводки');

-- 4. Повторная загрузка: план изменился, факт вырос — пишется только прирост
select public.import_floor_sheet(:'zk7', jsonb_build_array(
  jsonb_build_object('location_id', :'f3', 'key', 'T-SC 1.2', 'section', 'Тест Shell & Core', 'name', 'Тест гипсокартон', 'unit', 'м²', 'plan', 12, 'done', 8)),
  '{"fact_date":"2026-09-01"}', false) as r2 \gset
select is((:'r2'::jsonb ->> 'created')::int, 0, 'повторная загрузка не создаёт дубль');
select is((select planned_qty from public.work_items where location_id = :'f3' and import_key = 'T-SC 1.2'), 12::numeric, 'план обновлён до 12');
select is((select done_qty from public.work_items_progress where location_id = :'f3' and import_key = 'T-SC 1.2'), 8::numeric, 'факт дорос до 8 (прирост +3)');

-- 5. В файле факта меньше, чем в системе
select is((public.import_floor_sheet(:'zk7', jsonb_build_array(
  jsonb_build_object('location_id', :'f3', 'key', 'T-SC 1.2', 'section', 'Тест Shell & Core', 'name', 'Тест гипсокартон', 'unit', 'м²', 'plan', 12, 'done', 6)),
  '{"fact_date":"2026-09-02","lower_fact":"keep"}', false) ->> 'fact_lower')::int, 1, 'уменьшение факта замечено');
select is((select done_qty from public.work_items_progress where location_id = :'f3' and import_key = 'T-SC 1.2'), 8::numeric,
          '«оставить как в системе» — факт не меняется');
select public.import_floor_sheet(:'zk7', jsonb_build_array(
  jsonb_build_object('location_id', :'f3', 'key', 'T-SC 1.2', 'section', 'Тест Shell & Core', 'name', 'Тест гипсокартон', 'unit', 'м²', 'plan', 12, 'done', 6)),
  '{"fact_date":"2026-09-02","lower_fact":"correct"}', false);
select is((select done_qty from public.work_items_progress where location_id = :'f3' and import_key = 'T-SC 1.2'), 6::numeric,
          '«исправить по файлу» — корректировка до 6');

-- 6. Позиция без ключа находится по названию на том же месте
insert into public.work_items (project_id, location_id, name, unit, planned_qty) values (:'zk7', :'f4', 'Тест ручная позиция', 'шт', 3);
select is((public.import_floor_sheet(:'zk7', jsonb_build_array(
  jsonb_build_object('location_id', :'f4', 'key', 'T-X 1', 'name', 'тест ручная позиция', 'unit', 'шт', 'plan', 3, 'done', 1)),
  '{}', true) ->> 'created')::int, 0, 'существующая позиция находится по названию');

-- 7. Ошибки: всё или ничего
select is(jsonb_array_length(public.import_floor_sheet(:'zk7', jsonb_build_array(
  jsonb_build_object('location_id', gen_random_uuid(), 'name', 'Тест', 'unit', 'шт', 'plan', 1)), '{}', true) -> 'errors'), 1,
  'чужое место — ошибка строки');
select throws_ok(format($$select public.import_floor_sheet(%L, %L::jsonb, '{}', false)$$, :'zk7', jsonb_build_array(
  jsonb_build_object('location_id', :'f3', 'key', 'T-Y', 'name', 'Тест Y', 'unit', 'шт', 'plan', 1),
  jsonb_build_object('location_id', gen_random_uuid(), 'name', 'Тест', 'unit', 'шт', 'plan', 1))),
  '22023', 'import_has_errors', 'при ошибке ничего не записывается');

select pg_temp.back();
select * from finish();
rollback;
