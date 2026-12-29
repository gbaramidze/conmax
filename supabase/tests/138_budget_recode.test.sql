-- Требует сид-данных. Загрузка раскладки с новой нумерацией: статьи переезжают на новые коды вместе со ссылками,
-- пересекающиеся коды не путаются, лишние статьи убираются, если на них ничего не ссылается.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

create function pg_temp.act_as(p_email text) returns void language plpgsql as $$
declare u record;
begin
  select id, tenant_id, is_external into u from public.users where email = p_email;
  perform set_config('request.jwt.claims',
    json_build_object('sub', u.id, 'role', 'authenticated', 'tenant_id', u.tenant_id, 'is_external', u.is_external)::text, true);
  execute 'set local role authenticated';
end $$;

select id as zk7 from public.projects where code = 'ZK7' \gset
delete from public.budget_forecast where project_id = :'zk7';
delete from public.budget_settings where project_id = :'zk7';
delete from public.activity_budgets where project_id = :'zk7';
delete from public.budget_actuals where project_id = :'zk7';
delete from public.budget_commitments where project_id = :'zk7';
delete from public.budget_etc where project_id = :'zk7';
delete from public.budget_amounts where project_id = :'zk7';
delete from public.budget_versions where project_id = :'zk7';
update public.cbs_items set deleted_at = now(), code = left(id::text, 40) where project_id = :'zk7' and deleted_at is null;

select pg_temp.act_as('economist@demo.test');
select public.create_budget_draft(:'zk7', 'Старая') as v \gset
select public.import_budget_lookahead(:'v', $j${"items": [
  {"code": "1", "name": "Каркас", "amount": 0, "alt_name": "კარკასი"}, {"code": "1.1", "name": "Монолит", "amount": 1000}, {"code": "1.2", "name": "Уголок", "amount": 50},
  {"code": "2", "name": "Сети", "amount": 0}, {"code": "2.1", "name": "Вода", "amount": 200},
  {"code": "3", "name": "Резерв", "amount": 70}, {"code": "4", "name": "Прочее", "amount": 30}],
  "forecast": [{"item_code": "3", "month": "2099-01-01", "amount": 70}]}$j$::jsonb);
select id as mono from public.cbs_items where project_id = :'zk7' and code = '1.1' and deleted_at is null \gset
select id as water from public.cbs_items where project_id = :'zk7' and code = '2.1' and deleted_at is null \gset
select id as reserve from public.cbs_items where project_id = :'zk7' and code = '3' and deleted_at is null \gset
select id as other from public.cbs_items where project_id = :'zk7' and code = '4' and deleted_at is null \gset
select public.budget_save_commitment(p_project => :'zk7', p_id => null, p_item => :'mono', p_title => 'Договор', p_counterparty => null, p_doc_number => null, p_signed_on => null, p_amount => 10);
select public.budget_save_commitment(p_project => :'zk7', p_id => null, p_item => :'other', p_title => 'Договор 2', p_counterparty => null, p_doc_number => null, p_signed_on => null, p_amount => 5);

-- раздел 1 стал 2, раздел 2 стал 3 (раньше это был «Резерв»), 4 теперь другая статья
select public.import_budget_lookahead(:'v', $j${"items": [
  {"code": "2", "name": "Каркас", "amount": 0}, {"code": "2.1", "name": "Монолит", "amount": 1100, "source_code": "1.1"},
  {"code": "3", "name": "Сети", "amount": 0}, {"code": "3.1", "name": "Вода", "amount": 250},
  {"code": "4", "name": "Подготовка", "amount": 5}],
  "recode": [{"from": "1", "to": "2"}, {"from": "1.1", "to": "2.1"}, {"from": "2", "to": "3"}, {"from": "2.1", "to": "3.1"}],
  "missing": ["1.2", "3", "4"], "remove_missing": true}$j$::jsonb) as res \gset

select is((select code from public.cbs_items where id = :'mono'), '2.1', 'статья получила новый код');
select is((select alt_name from public.cbs_items where project_id = :'zk7' and code = '2' and deleted_at is null), 'კარკასი', 'второе название осталось, если в файле его нет');
select is((select code from public.cbs_items where id = :'water'), '3.1', 'статья, чей старый код занят другой, не перепутана');
select is((select amount from public.budget_amounts where version_id = :'v' and item_id = :'mono'), 1100.00, 'сумма из нового файла у той же статьи');
select is((select p.name from public.cbs_items i join public.cbs_items p on p.id = i.parent_id where i.id = :'water'), 'Сети', 'раздел статьи верный');
select is((select count(*)::int from public.budget_commitments where item_id = :'mono' and deleted_at is null), 1, 'договор остался на статье');
select ok((select deleted_at is not null from public.cbs_items where id = :'reserve'), 'статья без ссылок удалена');
select is((select count(*)::int from public.budget_forecast where item_id = :'reserve'), 0, 'её прогноз убран');
select is((select code from public.cbs_items where id = :'other' and deleted_at is null), '4-old', 'статья с договором осталась, занятый код помечен');
select is((select sum(amount) from public.budget_amounts where version_id = :'v'), 1355.00, 'бюджет равен файлу, старые суммы не прибавились');
select is((:'res'::jsonb ->> 'recoded')::int, 4, 'перенесено четыре статьи');
select is(:'res'::jsonb -> 'kept', '["4-old"]'::jsonb, 'оставшиеся статьи названы');
select throws_ok(format($$select public.import_budget_lookahead(%L, '{"recode": [{"from": "2.1", "to": "3.1"}]}')$$, :'v'), '23505', 'code_taken', 'занятый код не перезаписывается');
select throws_ok(format($$select public.import_budget_lookahead(%L, '{"recode": [{"from": "2", "to": "9"}, {"from": "3", "to": "9"}]}')$$, :'v'), '22023', 'bad_rows', 'две статьи на один код нельзя');

select * from finish();
rollback;
