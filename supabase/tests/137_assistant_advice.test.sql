-- Требует сид-данных. Помощник, этапы 3–4: «Чем я занимаюсь», сведения для совета по письму, поиск по документам.
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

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
create function pg_temp.tool(p_tool text, p_args jsonb) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  begin
    v := public.assistant_tool(p_tool, p_args);
    raise exception 'undo' using errcode = 'T0137';
  exception when sqlstate 'T0137' then null;
  end;
  return v;
end $$;

select id as zk7, tenant_id as tenant from public.projects where code = 'ZK7' \gset
select id as pm from public.users where email = 'pm1@demo.test' \gset
select id as foreman from public.users where email = 'foreman1@demo.test' \gset
delete from public.role_permissions where permission = 'ai.chat';
delete from public.assistant_about;

select ok(not has_function_privilege('anon', 'public.assistant_me()', 'execute') and not has_function_privilege('anon', 'public.assistant_about_save(text)', 'execute'), 'без входа ничего не вызвать');
select ok(not has_table_privilege('authenticated', 'public.assistant_about', 'insert') and not has_table_privilege('authenticated', 'public.assistant_about', 'update'),
  'строка о себе меняется только через функцию');
select pg_temp.act_as('foreman1@demo.test');
select throws_ok('select public.assistant_me()', '42501', null, 'без права сведений нет');
select throws_ok($$select public.assistant_about_save('x')$$, '42501', null, 'без права строку не сохранить');
select pg_temp.back();

insert into public.roles (tenant_id, scope, code, name) values (:'tenant', 'tenant', 't137_chat', 'T137') returning id as role \gset
insert into public.role_permissions (tenant_id, role_id, permission) values (:'tenant', :'role', 'ai.chat');
insert into public.user_tenant_roles (tenant_id, user_id, role_id) values (:'tenant', :'pm', :'role'), (:'tenant', :'foreman', :'role');

-- «Чем я занимаюсь»
select pg_temp.act_as('foreman1@demo.test');
select lives_ok($$select public.assistant_about_save('  Монолит и приёмка бетона, корпус 2  ')$$, 'строка сохраняется');
select is(public.assistant_me() ->> 'about', 'Монолит и приёмка бетона, корпус 2', 'и приходит без пробелов по краям');
select public.assistant_about_save(repeat('я', 900));
select is(length(public.assistant_me() ->> 'about'), 500, 'длинная обрезается');
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test');
select is((select count(*)::int from public.assistant_about), 0, 'чужую строку не увидеть даже руководителю');
select is(public.assistant_me() ->> 'about', '', 'своя пока пустая');
select pg_temp.back();

-- Мои дела: свои открытые задачи и то, что человек недавно менял
insert into public.tasks (tenant_id, project_id, number, key, type, title, workflow_id, status_id, status_category, assignee_id, due_date, reporter_id)
select :'tenant', :'zk7', n.n, 'ZK7-T-T' || n.n, t.type, 'Задача T' || n.n, t.workflow_id, t.status_id, t.status_category, case n.n when 9137 then :'foreman'::uuid else :'pm'::uuid end, current_date, :'pm'
  from (select * from public.tasks where project_id = :'zk7' and type = 'task' and status_category = 'todo' limit 1) t, (values (9137), (9138), (9139)) n(n);
insert into public.entity_events (tenant_id, project_id, entity_type, entity_id, event_type, actor_id, occurred_at)
select :'tenant', :'zk7', 'task', t.id, 'commented', :'foreman', case t.key when 'ZK7-T-T9138' then now() else now() - interval '60 days' end
  from public.tasks t where t.key in ('ZK7-T-T9138', 'ZK7-T-T9139');
select pg_temp.act_as('foreman1@demo.test');
select ok(public.assistant_me() -> 'things' @> '[{"key":"ZK7-T-T9137","mine":true}]', 'моя открытая задача есть');
select ok(public.assistant_me() -> 'things' @> '[{"key":"ZK7-T-T9138","mine":false}]', 'чужая, которую я на днях комментировал, — тоже');
select ok(not public.assistant_me() -> 'things' @> '[{"key":"ZK7-T-T9139"}]', 'двухмесячной давности — нет');
select is(public.assistant_me() ->> 'position', (select job_title from public.users where id = :'foreman'), 'должность приходит');
select pg_temp.back();

-- Документы
select pg_temp.act_as('pm1@demo.test');
select ok(pg_temp.tool('search_documents', '{"project":"ZK7","query":"cabling"}') ? 'items', 'поиск по документам доступен');
select throws_ok($$select pg_temp.tool('find_budget_items', '{"project":"ZK7"}')$$, '22023', 'tool_unknown', 'бюджет — по-прежнему нет');
select throws_ok($$select pg_temp.tool('read_document', '{"version_id":"00000000-0000-0000-0000-000000000000"}')$$, 'P0002', 'document_not_found', 'несуществующий документ не читается');
select pg_temp.back();
select ok(exists (select 1 from pg_indexes where indexname = 'entity_events_actor_idx'), 'выборка своих действий идёт по индексу');

select * from finish();
rollback;
