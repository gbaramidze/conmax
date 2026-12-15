-- Требует сид-данных. Задача как пункт чек-листа (миграция 186): галочка повторяет статус «Выполнена», вручную не ставится;
-- привязать можно только видимую задачу этого проекта, в один чек-лист — один раз; удалили задачу — пункт исчез.
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

create function pg_temp.act_as(p_email text) returns void language plpgsql as $$
declare u record;
begin
  select id, tenant_id, is_external into u from public.users where email = p_email;
  perform set_config('request.jwt.claims',
    json_build_object('sub', u.id, 'role', 'authenticated', 'tenant_id', u.tenant_id, 'is_external', u.is_external)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.back() returns void language plpgsql as $$ begin execute 'reset role'; perform set_config('request.jwt.claims', '', true); end $$;
create function pg_temp.st(p_task uuid, p_category text) returns uuid language sql as $$
  select s.id from public.workflow_statuses s join public.tasks t on t.workflow_id = s.workflow_id where t.id = p_task and s.category = p_category limit 1
$$;

select tenant_id as tenant from public.users where email = 'pm1@demo.test' \gset
select id as zk7 from public.projects where code = 'ZK7' and tenant_id = :'tenant' \gset
select id as master from public.users where email = 'master@demo.test' \gset
select id as sub1 from public.users where email = 'sub1@demo.test' \gset

select pg_temp.act_as('pm1@demo.test');
select (public.create_task(:'zk7', 'Секретная штукатурка', 'task')).id as t1 \gset
select (public.create_task(:'zk7', 'Кабель', 'task')).id as t2 \gset
select public.board_create(:'zk7', 'shared', 'Задачи в чек-листе', 'blue', false, array['А']) as board \gset
insert into public.board_members (board_id, user_id) values (:'board', :'master'), (:'board', :'sub1');
insert into public.board_cards (board_id, list_id, title) select :'board', id, 'Этаж 5' from public.board_lists where board_id = :'board' returning id as card \gset
insert into public.board_checklists (board_id, card_id, title) values (:'board', :'card', 'Подготовка') returning id as cl \gset
select lives_ok(format($$insert into public.board_checklist_items (board_id, card_id, checklist_id, title, task_id) values (%L, %L, %L, 'x', %L)$$, :'board', :'card', :'cl', :'t1'), 'задача привязывается');
select id as item from public.board_checklist_items where task_id = :'t1' \gset
select is((select title from public.board_checklist_items where id = :'item'), (select key from public.tasks where id = :'t1'), 'в пункте хранится номер, а не название');
select is((select done from public.board_checklist_items where id = :'item'), false, 'открытая задача — без галочки');
select throws_ok(format($$insert into public.board_checklist_items (board_id, card_id, checklist_id, title, task_id) values (%L, %L, %L, 'x', %L)$$, :'board', :'card', :'cl', :'t1'), '23505', null, 'дважды в один чек-лист нельзя');
select throws_ok(format($$update public.board_checklist_items set done = true where id = %L$$, :'item'), 'P0001', 'task_item_follows_task', 'вручную галочку не поставить');
select throws_ok(format($$update public.board_checklist_items set assignee_id = %L where id = %L$$, :'master', :'item'), '23514', null, 'свой исполнитель пункту-задаче не нужен');
select lives_ok(format($$update public.board_checklist_items set position = 5, title = 'Другое' where id = %L$$, :'item'), 'порядок меняется');
select isnt((select title from public.board_checklist_items where id = :'item'), 'Другое', 'а текст остаётся номером задачи');

select public.transition_task(:'t1', pg_temp.st(:'t1', 'in_progress'));
select is((select done from public.board_checklist_items where id = :'item'), false, '«В работе» — без галочки');
select public.transition_task(:'t1', pg_temp.st(:'t1', 'done'));
select is((select done from public.board_checklist_items where id = :'item'), true, 'задача выполнена — галочка стоит');
select throws_ok(format($$update public.board_checklist_items set done = false where id = %L$$, :'item'), 'P0001', 'task_item_follows_task', 'и вручную не снимается');

insert into public.board_checklists (board_id, card_id, title) values (:'board', :'card', 'Второй') returning id as cl2 \gset
insert into public.board_checklist_items (board_id, card_id, checklist_id, title, task_id) values (:'board', :'card', :'cl2', 'x', :'t1');
select is((select done from public.board_checklist_items where checklist_id = :'cl2'), true, 'готовая задача добавляется сразу с галочкой');

select public.transition_task(:'t1', pg_temp.st(:'t1', 'in_progress'));
select is((select count(*)::int from public.board_checklist_items where task_id = :'t1' and done), 0, 'переоткрыли — галочки сняты везде');

select public.board_card_copy(:'card', (select list_id from public.board_cards where id = :'card'), 'Копия', 99999) as copy \gset
select is((select count(*)::int from public.board_checklist_items where card_id = :'copy' and task_id = :'t1'), 2, 'копия карточки сохраняет связь с задачей');
select pg_temp.back();

-- подрядчик видит карточку, но не задачу
select pg_temp.act_as('sub1@demo.test');
select is((select count(*)::int from public.tasks where id = :'t1'), 0, 'подрядчик задачу не видит');
select is((select count(*)::int from public.board_checklist_items where card_id = :'card'), 2, 'но пункты видит');
select throws_ok(format($$insert into public.board_checklist_items (board_id, card_id, checklist_id, title, task_id) values (%L, %L, %L, 'x', %L)$$, :'board', :'card', :'cl', :'t2'), 'P0001', 'task_not_found', 'невидимую задачу не привязать');
select pg_temp.back();

-- задача другого проекта
select id as other from public.tasks where project_id <> :'zk7' and tenant_id = :'tenant' and deleted_at is null limit 1 \gset
select throws_ok(format($$insert into public.board_checklist_items (tenant_id, board_id, card_id, checklist_id, title, task_id) values (%L, %L, %L, %L, 'x', %L)$$, :'tenant', :'board', :'card', :'cl', :'other'), 'P0001', 'task_not_found', 'задачу другого проекта не привязать');

-- удаление (админ видит задачи как участник проекта)
insert into public.project_members (tenant_id, project_id, user_id, role_id)
select :'tenant', :'zk7', u.id, r.id from public.users u, public.roles r
 where u.email = 'admin@demo.test' and r.tenant_id = :'tenant' and r.scope = 'project' and r.code = 'observer'
on conflict do nothing;
select pg_temp.act_as('admin@demo.test');
select public.task_delete(:'t1');
select pg_temp.back();
select is((select count(*)::int from public.board_checklist_items where task_id = :'t1'), 0, 'удалили задачу — пунктов нет');
select pg_temp.act_as('pm1@demo.test');
insert into public.board_checklist_items (board_id, card_id, checklist_id, title, task_id) values (:'board', :'card', :'cl', 'x', :'t2');
delete from public.board_checklist_items where task_id = :'t2';
select is((select count(*)::int from public.tasks where id = :'t2' and deleted_at is null), 1, 'убрали пункт — задача осталась');
insert into public.board_checklist_items (board_id, card_id, checklist_id, title, task_id) values (:'board', :'card', :'cl', 'x', :'t2');
select pg_temp.back();
select pg_temp.act_as('admin@demo.test');
reset role;  -- права админа, но без RLS: мягкое удаление проверяет право task.delete
update public.tasks set deleted_at = now() where id = :'t2';
select is((select count(*)::int from public.board_checklist_items where task_id = :'t2'), 0, 'мягкое удаление задачи тоже убирает пункт');

select * from finish();
rollback;
