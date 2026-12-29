-- Требует сид-данных. Резерва нет в новом файле, его номер занял другой раздел: статья уходит на свободный номер с суммой и планом.
begin;
create extension if not exists pgtap with schema extensions;
select plan(5);
create function pg_temp.act_as(p_email text) returns void language plpgsql as $$
declare u record;
begin
  select id, tenant_id, is_external into u from public.users where email = p_email;
  perform set_config('request.jwt.claims',
    json_build_object('sub', u.id, 'role', 'authenticated', 'tenant_id', u.tenant_id, 'is_external', u.is_external)::text, true);
  execute 'set local role authenticated';
end $$;
select id as zk7 from public.projects where code = 'ZK7' \gset
update public.budget_versions set status = 'superseded' where project_id = :'zk7' and status = 'draft';
insert into public.budget_versions (tenant_id, project_id, number, name, status)
select tenant_id, id, 9001, 'тест резерва', 'draft' from public.projects where id = :'zk7' returning id as ver \gset

select pg_temp.act_as('economist@demo.test');
select public.import_budget_lookahead(:'ver', '{"items":[{"code":"913","name":"Contingency","cost_type":"contingency","amount":500}],"forecast":[{"item_code":"913","month":"2099-01-01","amount":500}]}');
reset role;
select id as res from public.cbs_items where project_id = :'zk7' and code = '913' and deleted_at is null \gset
select pg_temp.act_as('economist@demo.test');
select public.import_budget_lookahead(:'ver', '{"items":[{"code":"913","name":"Preliminaries","cost_type":"other","amount":70}],"recode":[{"from":"913","to":"917"}],"missing":[],"remove_missing":true}');
reset role;
select is((select code from public.cbs_items where id = :'res' and deleted_at is null), '917', 'резерв получил свободный номер');
select is((select name from public.cbs_items where project_id = :'zk7' and code = '913' and deleted_at is null), 'Preliminaries', 'прежний номер занял новый раздел');
select is((select amount from public.budget_amounts where version_id = :'ver' and item_id = :'res'), 500::numeric, 'сумма резерва сохранилась');
select is((select sum(amount) from public.budget_forecast where item_id = :'res'), 500::numeric, 'план по месяцам сохранился');
select is((select cost_type::text from public.cbs_items where id = :'res'), 'contingency', 'вид статьи — резерв');
select * from finish();
rollback;
