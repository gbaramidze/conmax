-- Требует сид-данных. Помощник (чат внутри CONMAX): право, предел вопросов, журнал без текста, только чтение, набор инструментов.
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

create function pg_temp.act_as(p_email text) returns void language plpgsql as $$
declare u record;
begin
  select id, tenant_id, is_external into u from public.users where email = p_email;
  perform set_config('request.jwt.claims',
    json_build_object('sub', u.id, 'role', 'authenticated', 'tenant_id', u.tenant_id, 'is_external', u.is_external, 'aal', 'aal1')::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.back() returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claims', '', true); end $$;

-- В API каждый вызов — своя транзакция. Здесь она одна, поэтому «только чтение» снимаем откатом вложенной транзакции
create function pg_temp.tool(p_tool text, p_args jsonb) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  begin
    v := public.assistant_tool(p_tool, p_args);
    raise exception 'undo' using errcode = 'T0136';
  exception when sqlstate 'T0136' then null;
  end;
  return v;
end $$;

select id as zk7, tenant_id as tenant from public.projects where code = 'ZK7' \gset
select id as pm from public.users where email = 'pm1@demo.test' \gset
select id as foreman from public.users where email = 'foreman1@demo.test' \gset
select id as sub from public.users where email = 'sub1@demo.test' \gset

-- На локальной базе право могли уже выдать и вопросы задать: внутри этой транзакции начинаем с чистого листа
delete from public.role_permissions where permission = 'ai.chat';
delete from public.assistant_log;

-- Право
select is((select (tenant_only, external_ok)::text from public.permissions where code = 'ai.chat'), '(t,f)', 'право только для ролей компании и не для внешних');
select is((select count(*)::int from public.role_permissions rp join public.roles r on r.id = rp.role_id where rp.permission = 'ai.chat' and r.is_system), 0,
  'по умолчанию право никому не выдано');
select ok(not has_function_privilege('anon', 'public.assistant_begin()', 'execute')
      and not has_function_privilege('anon', 'public.assistant_tool(text,jsonb)', 'execute')
      and not has_function_privilege('anon', 'public.assistant_finish(uuid,text[],text,text)', 'execute'), 'без входа ничего не вызвать');
select ok(not has_table_privilege('authenticated', 'public.assistant_log', 'insert') and not has_table_privilege('authenticated', 'public.assistant_log', 'update'),
  'журнал напрямую не меняется');

select pg_temp.act_as('foreman1@demo.test');
select ok(not ('ai.chat' = any(public.my_tenant_permissions())), 'сайт не видит права, пока его нет');
select throws_ok('select public.assistant_begin()', '42501', null, 'без права вопрос не начать');
select throws_ok($$select pg_temp.tool('my_tasks', '{}')$$, '42501', null, 'без права данных нет');
select pg_temp.back();

insert into public.roles (tenant_id, scope, code, name) values (:'tenant', 'tenant', 't136_chat', 'T136') returning id as role \gset
insert into public.role_permissions (tenant_id, role_id, permission) values (:'tenant', :'role', 'ai.chat');
insert into public.user_tenant_roles (tenant_id, user_id, role_id) values (:'tenant', :'pm', :'role'), (:'tenant', :'foreman', :'role');

-- Внешнему право не помогает, даже если роль ему как-то досталась
alter table public.user_tenant_roles disable trigger user;
insert into public.user_tenant_roles (tenant_id, user_id, role_id) values (:'tenant', :'sub', :'role') on conflict do nothing;
alter table public.user_tenant_roles enable trigger user;
select pg_temp.act_as('sub1@demo.test');
select throws_ok('select public.assistant_begin()', '42501', null, 'внешнему отказано');
select throws_ok($$select pg_temp.tool('list_projects', '{}')$$, '42501', null, 'внешнему данные не отдаются');
select pg_temp.back();

-- Данные: права самого человека
insert into public.tasks (tenant_id, project_id, number, key, type, title, workflow_id, status_id, status_category, assignee_id, due_date, reporter_id)
select :'tenant', :'zk7', 9136, 'ZK7-T-T136', t.type, 'Задача T136', t.workflow_id, t.status_id, t.status_category, :'foreman', current_date - 5, :'pm'
  from public.tasks t where t.project_id = :'zk7' and t.type = 'task' and t.status_category = 'todo' limit 1;
select pg_temp.act_as('foreman1@demo.test');
select ok('ai.chat' = any(public.my_tenant_permissions()), 'сайт видит право');
select ok((select pg_temp.tool('my_tasks', '{"overdue_only":true}') -> 'items') @> '[{"key":"ZK7-T-T136"}]', 'мои задачи приходят');
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test');
select ok(not (select pg_temp.tool('my_tasks', '{}') -> 'items') @> '[{"key":"ZK7-T-T136"}]', 'чужая задача в «моих» не появляется');
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test');
select throws_ok($$select pg_temp.tool('find_budget_items', '{"project":"ZK7"}')$$, '22023', 'tool_unknown', 'бюджет помощнику не отдаётся даже руководителю');
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test');
create function pg_temp.read_then_write() returns void language plpgsql as $$
begin perform public.assistant_tool('list_projects', '{}'); update public.tasks set title = title where false; end $$;
select throws_ok('select pg_temp.read_then_write()', '25006', null,
  'после чтения в этой же транзакции ничего не изменить');
select pg_temp.back();

-- Журнал
select pg_temp.act_as('foreman1@demo.test');
select public.assistant_begin() as log \gset
select lives_ok(format('select public.assistant_finish(%L, array[''my_tasks''], ''ok'', null)', :'log'), 'вопрос закрывается');
select is((select status || ':' || tools[1] from public.assistant_log where id = :'log'), 'ok:my_tasks', 'в журнале состояние и запрошенные данные');
select public.assistant_begin() as log2 \gset
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test');
select is((select count(*)::int from public.assistant_log where id in (:'log', :'log2')), 0, 'чужой журнал не виден');
select public.assistant_finish(:'log2', array['task'], 'error', 'x');
select pg_temp.back();
select is((select status from public.assistant_log where id = :'log2'), 'started', 'чужую запись не закрыть');
select ok(not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'assistant_log' and column_name in ('question', 'answer', 'args', 'text')),
  'текста вопросов и ответов в журнале нет');

-- Предел: 20 вопросов в минуту
select pg_temp.act_as('foreman1@demo.test');
select lives_ok('select count(public.assistant_begin()) from generate_series(1, 18)', 'двадцать вопросов за минуту можно');
select throws_ok('select public.assistant_begin()', 'P0001', 'assistant_limit', 'двадцать первый — нет');
select pg_temp.back();

select * from finish();
rollback;
