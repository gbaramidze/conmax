-- Требует сид-данных. Администратор компании удаляет задачи (с подзадачами) и заявки на закупку (с запросом цен,
-- уведомлениями и обязательствами в бюджете); у кого права нет — не может.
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
create function pg_temp.back() returns void language plpgsql as $$ begin execute 'reset role'; perform set_config('request.jwt.claims', '', true); end $$;

select id as zk7, tenant_id as ten from public.projects where code = 'ZK7' \gset
select id as pm1 from public.users where email = 'pm1@demo.test' \gset

-- права
select pg_temp.act_as('admin@demo.test');
select ok('task.delete' = any(public.my_permissions(:'zk7')), 'у администратора есть «Удалять задачи» в проекте');
select ok('procurement.delete' = any(public.my_permissions(:'zk7')), 'у администратора есть «Удалять заявки на закупку»');
select pg_temp.back();
select is((select tenant_only from public.permissions where code = 'procurement.delete'), true, 'право удалять заявки — только для ролей компании');
-- задачи админ видит как участник проекта (наблюдатель: видит, но сам удалять не может)
insert into public.project_members (tenant_id, project_id, user_id, role_id)
select :'ten', :'zk7', u.id, r.id from public.users u, public.roles r
 where u.email = 'admin@demo.test' and r.tenant_id = :'ten' and r.scope = 'project' and r.code = 'observer'
on conflict do nothing;

-- задача с подзадачей, комментарием и уведомлением
select pg_temp.act_as('pm1@demo.test');
select (public.create_task(:'zk7', 'Тест удаления', 'task', null, null, 'normal', null, null, null, null)).id as t1 \gset
select (public.create_task(:'zk7', 'Тест удаления: подзадача', 'task', null, null, 'normal', null, null, null, :'t1')).id as t2 \gset
insert into public.comments (entity_type, entity_id, body)
values ('task', :'t1', '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"тест"}]}]}');
select pg_temp.back();
insert into public.notifications (tenant_id, user_id, project_id, event_type, entity_type, entity_id, priority, category, title)
values (:'ten', :'pm1', :'zk7', 'assigned', 'task', :'t2', 'normal', 'assigned', 'тест');

select pg_temp.act_as('foreman1@demo.test');
select throws_ok(format('select public.task_delete(%L)', :'t1'), '42501', null, 'прораб задачу не удаляет');
select pg_temp.back();

select pg_temp.act_as('admin@demo.test');
select is(public.task_delete(:'t1'), 2, 'администратор удаляет задачу вместе с подзадачей');
select pg_temp.back();
select is((select count(*)::int from public.tasks where id in (:'t1', :'t2')), 0, 'задач больше нет');
select is((select count(*)::int from public.comments where entity_type = 'task' and entity_id = :'t1'), 0, 'комментарии задачи удалены');
select is((select count(*)::int from public.notifications where entity_type = 'task' and entity_id = :'t2'), 0, 'уведомления о подзадаче удалены');

-- заявка с обязательством в бюджете и уведомлением
select pg_temp.act_as('pm1@demo.test');
select public.material_request_save(:'zk7', 'Тест удаления заявки', null, null, null, '', '[{"name":"Гвозди","unit":"кг","qty":5}]') as r1 \gset
select public.material_request_transition(:'r1', 'submitted');
select pg_temp.back();
select key as rkey from public.material_requests where id = :'r1' \gset
insert into public.budget_commitments (tenant_id, project_id, item_id, title, amount, note)
select :'ten', :'zk7', id, 'Заказ ' || :'rkey', 100, 'По заявке ' || :'rkey' from public.cbs_items where project_id = :'zk7' and deleted_at is null limit 1
returning id as com \gset
-- кому уйдут уведомления при подаче, зависит от закупщиков и руководителей в базе; добавляем своё, чтобы проверить удаление
insert into public.notifications (tenant_id, user_id, project_id, event_type, entity_type, entity_id, priority, category, title)
values (:'ten', :'pm1', :'zk7', 'assigned', 'material_request', :'r1', 'normal', 'assigned', 'тест');
select ok(exists (select 1 from public.notifications where entity_type = 'material_request' and entity_id = :'r1'), 'по заявке есть уведомления');

select pg_temp.act_as('pm1@demo.test');
select throws_ok(format('select public.material_request_delete(%L)', :'r1'), '42501', null, 'руководитель проекта без права заявку не удаляет');
select pg_temp.back();

select pg_temp.act_as('admin@demo.test');
select is(public.procurement_request(:'r1') ->> 'key', :'rkey', 'администратор видит заявку');
select lives_ok(format('select public.material_request_delete(%L)', :'r1'), 'администратор удаляет заявку');
select pg_temp.back();
select is((select count(*)::int from public.material_requests where id = :'r1'), 0, 'заявки больше нет');
select is((select count(*)::int from public.material_request_lines where request_id = :'r1'), 0, 'позиций больше нет');
select is((select count(*)::int from public.notifications where entity_type = 'material_request' and entity_id = :'r1'), 0, 'уведомления о заявке удалены');
select ok((select deleted_at is not null from public.budget_commitments where id = :'com'), 'обязательство заказа снято из бюджета');

select * from finish();
rollback;
