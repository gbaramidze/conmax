-- Требует сид-данных. ИИ-помощник (MCP): согласие, второй фактор, ключи, права, бюджет с прогнозом, запрет записи.
begin;
create extension if not exists pgtap with schema extensions;
select plan(32);

create function pg_temp.act_as(p_email text, p_aal text default 'aal1') returns void language plpgsql as $$
declare u record;
begin
  select id, tenant_id, is_external into u from public.users where email = p_email;
  perform set_config('request.jwt.claims',
    json_build_object('sub', u.id, 'role', 'authenticated', 'tenant_id', u.tenant_id, 'is_external', u.is_external, 'aal', p_aal)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.back() returns void language plpgsql as $$ begin execute 'reset role'; perform set_config('request.jwt.claims', '', true); end $$;

select id as zk7, tenant_id as tenant from public.projects where code = 'ZK7' \gset
select id as pm from public.users where email = 'pm1@demo.test' \gset
select id as foreman from public.users where email = 'foreman1@demo.test' \gset
\set res 'https://t.example/mcp'
\set cb 'http://localhost:9999/callback'
\set verifier 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
select private.mcp_b64u(private.mcp_hash(:'verifier')) as challenge \gset

-- Право
select is((select count(*)::int from public.role_permissions where permission = 'ai.connect' and tenant_id = :'tenant'
            and role_id in (select id from public.roles where is_system)), 0, 'по умолчанию право не выдано системным ролям');
select is((select (tenant_only, external_ok)::text from public.permissions where code = 'ai.connect'), '(t,f)', 'право только для ролей компании и не для внешних');
insert into public.roles (tenant_id, scope, code, name) values (:'tenant', 'tenant', 't124_ai', 'T124') returning id as role \gset
insert into public.role_permissions (tenant_id, role_id, permission) values (:'tenant', :'role', 'ai.connect');
insert into public.user_tenant_roles (tenant_id, user_id, role_id) values (:'tenant', :'pm', :'role'), (:'tenant', :'foreman', :'role');

-- Доступ к функциям
select ok(not has_function_privilege('authenticated', 'public.mcp_run(text,text,text,jsonb)', 'execute')
      and not has_function_privilege('authenticated', 'public.mcp_claims(text,text)', 'execute')
      and not has_function_privilege('authenticated', 'public.mcp_exchange(text,text,text,text,text)', 'execute')
      and not has_function_privilege('anon', 'public.mcp_authorize(text,text,text,text)', 'execute'),
  'ключи и вызов инструментов — только у Edge-функции');
select ok(not has_table_privilege('authenticated', 'public.mcp_codes', 'select') and not has_table_privilege('authenticated', 'public.mcp_connections', 'update')
      and not has_column_privilege('authenticated', 'public.mcp_connections', 'refresh_hash', 'select'), 'коды и хеши не читаются');

-- Согласие
select pg_temp.act_as('sub1@demo.test');
select throws_ok(format('select public.mcp_authorize(%L, %L, %L, %L)', 'conmax-claude-code', :'cb', :'challenge', :'res'), '42501', null, 'внешнему отказано');
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test');
select throws_ok(format('select public.mcp_authorize(%L, %L, %L, %L)', 'conmax-claude', 'https://claude.ai.evil.example/api/mcp/auth_callback', :'challenge', :'res'),
  '22023', 'mcp_client_invalid', 'адрес возврата сверяется точно');
select throws_ok(format('select public.mcp_authorize(%L, %L, %L, %L)', 'conmax-claude-code', :'cb', null, :'res'), '22023', 'mcp_request_invalid', 'без PKCE нельзя');
select lives_ok(format('select public.mcp_authorize(%L, %L, %L, %L)', 'conmax-claude', 'https://claude.ai/api/mcp/auth_callback', :'challenge', :'res'), 'адрес Claude разрешён');
select public.mcp_authorize('conmax-claude-code', :'cb', :'challenge', :'res') as code1 \gset
select public.mcp_authorize('conmax-claude-code', :'cb', :'challenge', :'res') as code2 \gset
select pg_temp.back();

-- Ключи
update public.mcp_codes set expires_at = now() - interval '1 second' where code_hash = private.mcp_hash(:'code2');
select is(public.mcp_exchange(:'code2', 'conmax-claude-code', :'cb', :'verifier', :'res') ->> 'error', 'invalid_grant', 'просроченный код отклонён');
select public.mcp_exchange(:'code1', 'conmax-claude-code', :'cb', :'verifier', :'res') ->> 'access_token' as key \gset
select ok(public.mcp_check(:'key', :'res'), 'ключ действует');
select ok(not public.mcp_check(:'key', 'https://other.example/mcp'), 'ключ не действует для другого адреса');
update public.mcp_connections set access_expires_at = now() - interval '1 second' where user_id = :'pm';
select ok(not public.mcp_check(:'key', :'res'), 'просроченный ключ не действует');
update public.mcp_connections set access_expires_at = now() + interval '1 hour' where user_id = :'pm';
update public.mcp_clients set enabled = false where id = 'conmax-claude-code';
select ok(not public.mcp_check(:'key', :'res'), 'отключённый клиент закрывает все его ключи');
update public.mcp_clients set enabled = true where id = 'conmax-claude-code';

-- Второй фактор: включили после согласия — старое подключение не действует; новое согласие — только с кодом
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
values (gen_random_uuid(), :'pm', 't124', 'totp', 'verified', now(), now(), 'T124');
select ok(not public.mcp_check(:'key', :'res'), 'включили второй фактор — подключение без кода больше не действует');
select pg_temp.act_as('pm1@demo.test', 'aal1');
select throws_ok(format('select public.mcp_authorize(%L, %L, %L, %L)', 'conmax-claude-code', :'cb', :'challenge', :'res'), '42501', null, 'без кода второго фактора согласие не дать');
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test', 'aal2');
select public.mcp_authorize('conmax-claude-code', :'cb', :'challenge', :'res') as code3 \gset
select pg_temp.back();
select public.mcp_exchange(:'code3', 'conmax-claude-code', :'cb', :'verifier', :'res') ->> 'access_token' as key2 \gset
select ok(public.mcp_check(:'key2', :'res'), 'с кодом второго фактора подключение действует');

-- Модули: тест задаёт их сам — в чистой базе (CI) у ZK7 включён только reporting, в рабочей набор другой
update public.projects set modules = array['reporting'] where id = :'zk7';
select pg_temp.act_as('pm1@demo.test', 'aal2');
select throws_ok($$select private.mcp_tool('find_budget_items', '{"project":"ZK7"}')$$, '42501', 'permission denied', 'модуль выключен — бюджет закрыт даже с правом');
select pg_temp.back();
update public.projects set modules = array['schedule', 'budget', 'documents', 'reporting'] where id = :'zk7';

-- Бюджет: раздел включает вложенные статьи, закрытые месяцы не считаются, ближайший месяц — не раньше текущего
insert into public.cbs_items (tenant_id, project_id, code, name) values (:'tenant', :'zk7', 'T124', 'Раздел T124') returning id as sec \gset
insert into public.cbs_items (tenant_id, project_id, parent_id, code, name) values (:'tenant', :'zk7', :'sec', 'T124.1', 'Двери T124') returning id as leaf \gset
insert into public.budget_actuals (tenant_id, project_id, item_id, amount, created_by) values (:'tenant', :'zk7', :'leaf', 700, :'pm');
insert into public.budget_settings (tenant_id, project_id, closed_through) values (:'tenant', :'zk7', (date_trunc('month', now()) - interval '2 months')::date)
on conflict (project_id) do update set closed_through = excluded.closed_through;
insert into public.budget_forecast (item_id, month, tenant_id, project_id, amount)
select :'leaf', (date_trunc('month', now()) + m * interval '1 month')::date, :'tenant', :'zk7', a
  from (values (-3, 10), (-1, 20), (2, 30), (3, 40)) v(m, a);

select pg_temp.act_as('pm1@demo.test', 'aal2');
select private.mcp_tool('budget_item', '{"project":"ZK7","code":"T124"}')::text as item \gset
select private.mcp_tool('floor_work', '{"project":"ZK7","floor":"3"}')::text as floors \gset
select pg_temp.back();
select is((:'item'::jsonb ->> 'actual')::numeric, 700::numeric, 'факт раздела включает вложенные статьи');
select is((:'item'::jsonb ->> 'forecast_from_this_month')::numeric, 70::numeric, 'прогноз — с текущего месяца, закрытые месяцы не считаются');
select is((:'item'::jsonb ->> 'forecast_in_past_open_months')::numeric, 20::numeric, 'прошлые незакрытые месяцы — отдельно');
select is(:'item'::jsonb ->> 'next_forecast_month', to_char(date_trunc('month', now()) + interval '2 months', 'YYYY-MM'), 'следующая трата — ближайший месяц с прогнозом');
select ok(jsonb_array_length(:'floors'::jsonb -> 'need_choice') > 1, 'несколько третьих этажей — просим выбрать');

select pg_temp.act_as('foreman1@demo.test');
select throws_ok($$select private.mcp_tool('find_budget_items', '{"project":"ZK7"}')$$, '42501', 'permission denied', 'без права на бюджет — явный отказ');
select lives_ok($$select private.mcp_tool('furniture_status', '{"project":"ZK7"}')$$, 'мебель прорабу видна');
select pg_temp.back();

-- Сводки читают таблицы в обход RLS, поэтому сами обязаны проверять доступ
select pg_temp.act_as('foreman1@demo.test');
select throws_ok(format('select * from private.mcp_budget_rows(%L)', :'zk7'), '42501', null, 'сводка бюджета без права закрыта');
select throws_ok(format('select private.mcp_budget_details(%L, %L)', :'zk7', :'leaf'), '42501', null, 'записи факта без права закрыты');
select pg_temp.back();
select pg_temp.act_as('sub1@demo.test');
select throws_ok(format('select * from private.mcp_room_furniture(%L)', :'zk7'), '42501', null, 'мебель внешнему закрыта');
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test', 'aal1');
select throws_ok(format('select * from private.mcp_rooms(%L, null)', :'zk7'), '42501', null, 'без кода второго фактора номера закрыты');
select pg_temp.back();
insert into public.cbs_items (tenant_id, project_id, code, name)
select tenant_id, id, 'T124X', 'Чужая статья T124' from public.projects where code = 'BC2' returning id as alien \gset
select pg_temp.act_as('pm1@demo.test', 'aal2');
select is((select count(*)::int from private.mcp_budget_subtree(:'zk7', :'alien')), 0, 'статья из другого проекта не подставляется');
select pg_temp.back();

-- Журнал
select ok(public.mcp_begin(:'key2', :'res', 'my_tasks', '{}') ? 'log_id', 'запрос записан в журнал');

-- Запрет записи: после mcp_run остаёмся в его режиме (роль человека, транзакция «только чтение»). Проверки после этой строки базу менять не могут.
select ok(public.mcp_run(:'key2', :'res', 'my_tasks', '{}') -> 'data' ? 'total', 'инструмент выполнен');
select throws_ok($$update public.tasks set title = title$$, '25006', null, 'запись запрещена самой базой');

select * from finish();
rollback;
