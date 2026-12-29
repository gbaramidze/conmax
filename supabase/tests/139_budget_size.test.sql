-- Требует сид-данных. Число номеров и площадь для показателей бюджета: запись, очистка, проверка значений, права.
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);
create function pg_temp.act_as(p_email text) returns void language plpgsql as $$
declare u record;
begin
  select id, tenant_id, is_external into u from public.users where email = p_email;
  perform set_config('request.jwt.claims',
    json_build_object('sub', u.id, 'role', 'authenticated', 'tenant_id', u.tenant_id, 'is_external', u.is_external)::text, true);
  execute 'set local role authenticated';
end $$;
select id as zk7 from public.projects where code = 'ZK7' \gset
delete from public.budget_settings where project_id = :'zk7';
insert into public.budget_settings (project_id, tenant_id, closed_through) select id, tenant_id, date '2026-02-01' from public.projects where code = 'ZK7';

select pg_temp.act_as('economist@demo.test');
select public.set_budget_size(:'zk7', 542, 54562.8);
select is((select keys_count from public.budget_settings where project_id = :'zk7'), 542, 'число номеров записано');
select is((select gross_area from public.budget_settings where project_id = :'zk7'), 54562.80, 'площадь записана');
select is((select closed_through from public.budget_settings where project_id = :'zk7'), date '2026-02-01', 'закрытые месяцы не тронуты');
select public.set_budget_size(:'zk7', null, 100);
select ok((select keys_count is null from public.budget_settings where project_id = :'zk7'), 'пустое значение убирает показатель');
select throws_ok(format($$select public.set_budget_size(%L, 0, 100)$$, :'zk7'), '22023', 'bad_size', 'ноль номеров нельзя');
reset role;
select pg_temp.act_as('master@demo.test');
select throws_ok(format($$select public.set_budget_size(%L, 5, 5)$$, :'zk7'), '42501', null, 'без права правки бюджета нельзя');
reset role;
select * from finish();
rollback;
