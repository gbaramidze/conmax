-- Требует сид-данных. ИИ-помощник (MCP), этап 2: список инструментов по модулям, закупки без цен для тех, кому цены не положены,
-- изменения, риски, EVM, журналы. Модули и данные тест задаёт сам: в CI чистая база без RTG1, у ZK7 включён только reporting.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

create function pg_temp.act_as(p_email text) returns void language plpgsql as $$
declare u record;
begin
  select id, tenant_id, is_external into u from public.users where email = p_email;
  perform set_config('request.jwt.claims',
    json_build_object('sub', u.id, 'role', 'authenticated', 'tenant_id', u.tenant_id, 'is_external', u.is_external, 'aal', 'aal2')::text, true);
  execute 'set local role authenticated';
end $$;
-- Назад к суперпользователю, но с сессией руководителя: триггеры берут компанию из сессии
create function pg_temp.back() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', (select json_build_object('sub', id, 'tenant_id', tenant_id)::text from public.users where email = 'pm1@demo.test'), true);
end $$;
create function pg_temp.modules(p_modules text[]) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  update public.projects set modules = p_modules where code = 'ZK7';
  perform pg_temp.back();
end $$;
create function pg_temp.tool(p_tool text, p_args text) returns jsonb language sql as $$ select private.mcp_tool(p_tool, p_args::jsonb) $$;
select pg_temp.back();

select id as zk7, tenant_id as tenant from public.projects where code = 'ZK7' \gset
select id as pm from public.users where email = 'pm1@demo.test' \gset
select id as foreman from public.users where email = 'foreman1@demo.test' \gset

-- Список инструментов: модули этапа 2 появляются только включёнными
select set_config('request.jwt.claims', '', true);
update public.projects set modules = array['reporting'] where tenant_id = :'tenant';
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test');
select ok(not (pg_temp.tool('_available', '{}') ?| array['purchase_requests', 'changes', 'cost_control', 'contractors', 'work_progress', 'daily_logs']),
  'выключенные модули — инструментов этапа 2 нет');
select ok(pg_temp.tool('_available', '{}') ?& array['site_walks', 'signals'], 'отчётность включена — обходы и сигналы есть');
select pg_temp.back();
select pg_temp.modules(array['contracts', 'schedule', 'budget', 'staffing', 'procurement', 'reporting']);
select pg_temp.act_as('pm1@demo.test');
select ok(pg_temp.tool('_available', '{}') ?& array['purchase_requests', 'purchase_request', 'changes', 'risks', 'cost_control', 'contractors', 'work_progress', 'daily_logs'],
  'модули включены — инструменты появились');
select pg_temp.back();
select pg_temp.act_as('foreman1@demo.test');
select ok(not (pg_temp.tool('_available', '{}') ?| array['changes', 'cost_control']), 'без прав на изменения и бюджет их нет в списке прораба');
select throws_ok($$select pg_temp.tool('cost_control', '{"project":"ZK7"}')$$, '42501', 'permission denied', 'и вызов EVM — явный отказ');
select pg_temp.back();

-- Модуль выключен — отказ даже с правом
select pg_temp.modules(array['reporting']);
select pg_temp.act_as('pm1@demo.test');
select throws_ok($$select pg_temp.tool('purchase_requests', '{"project":"ZK7"}')$$, '42501', 'permission denied', 'закупки: модуль выключен — отказ');
select throws_ok($$select pg_temp.tool('changes', '{"project":"ZK7"}')$$, '42501', 'permission denied', 'изменения: модуль выключен — отказ');
select pg_temp.back();
select pg_temp.modules(array['contracts', 'schedule', 'budget', 'staffing', 'procurement', 'reporting']);

-- Закупки: сумму видит тот, кому положены цены; инициатору без права на бюджет — нет
insert into public.material_requests (tenant_id, project_id, number, key, title, requested_by, status, amount, currency, supplier)
values (:'tenant', :'zk7', 9126, 'ZK7-PR-T126', 'Арматура T126', :'foreman', 'sourcing', 500, 'GEL', 'Поставщик T126') returning key as req \gset
select pg_temp.act_as('foreman1@demo.test');
select pg_temp.tool('purchase_requests', '{"project":"ZK7","query":"T126"}') as list_foreman \gset
select pg_temp.tool('purchase_request', format('{"project":"ZK7","key":"%s"}', :'req')) as card_foreman \gset
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test');
select pg_temp.tool('purchase_request', format('{"project":"ZK7","key":"%s"}', :'req')) as card_pm \gset
select pg_temp.back();
select is(:'list_foreman'::jsonb #>> '{items,0,title}', 'Арматура T126', 'инициатор видит свою заявку');
select ok(:'list_foreman'::jsonb #> '{items,0,amount}' = 'null'::jsonb and :'card_foreman'::jsonb -> 'amount' = 'null'::jsonb,
  'сумма инициатору без права на цены скрыта и в списке, и в карточке');
select is((:'card_pm'::jsonb ->> 'amount')::numeric, 500::numeric, 'руководитель с правом на бюджет сумму видит');

-- Изменения: итоги по согласованным и ожидающим
insert into public.change_requests (tenant_id, project_id, number, key, title, status, cost_impact, initiator_id)
values (:'tenant', :'zk7', 9126, 'ZK7-CR-T126A', 'Изменение T126 А', 'approved', 1000, :'pm'), (:'tenant', :'zk7', 9127, 'ZK7-CR-T126B', 'Изменение T126 Б', 'assessment', 250, :'pm');
select pg_temp.act_as('pm1@demo.test');
select pg_temp.tool('changes', '{"project":"ZK7","query":"T126"}') as changes \gset
select pg_temp.back();
select ok((:'changes'::jsonb #>> '{totals,approved_cost_impact}')::numeric = 1000 and (:'changes'::jsonb #>> '{totals,pending_cost_impact}')::numeric = 250,
  'изменения: согласованные и ожидающие считаются отдельно');

-- Риски: фильтр по оценке
insert into public.risks (tenant_id, project_id, number, key, title, category, probability, impact, status, created_by)
values (:'tenant', :'zk7', 9126, 'ZK7-R-T126A', 'Риск T126 высокий', 'site', 5, 4, 'open', :'pm'), (:'tenant', :'zk7', 9127, 'ZK7-R-T126B', 'Риск T126 низкий', 'site', 1, 2, 'open', :'pm');
select pg_temp.act_as('foreman1@demo.test');
select is(pg_temp.tool('risks', '{"project":"ZK7","query":"T126","min_score":10}') #>> '{items,0,title}', 'Риск T126 высокий', 'риски: только с оценкой не ниже заданной');
select pg_temp.back();

-- Журналы: дата только в виде ГГГГ-ММ-ДД
select pg_temp.act_as('pm1@demo.test');
select throws_ok($$select pg_temp.tool('daily_logs', '{"project":"ZK7","from":"01.10.2026"}')$$, '22023', 'argument_invalid', 'дата в другом виде — ошибка, а не пустой ответ');
select lives_ok($$select pg_temp.tool('work_progress', '{"project":"ZK7","state":"all"}')$$, 'ход работ читается');
select pg_temp.back();

select * from finish();
rollback;
