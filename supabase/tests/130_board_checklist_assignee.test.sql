-- Требует сид-данных. Исполнитель пункта чек-листа (миграция 181): если он выбран, отметить пункт и снять отметку
-- может только он; сменить исполнителя — он сам, автор карточки или управляющий доской; исполнитель, который не видит
-- карточку, становится её участником; ему приходит уведомление «назначено».
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

create function pg_temp.act_as(p_email text) returns void language plpgsql as $$
declare u record;
begin
  select id, tenant_id, is_external into u from public.users where email = p_email;
  perform set_config('request.jwt.claims',
    json_build_object('sub', u.id, 'role', 'authenticated', 'tenant_id', u.tenant_id, 'is_external', u.is_external)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.back() returns void language plpgsql as $$ begin execute 'reset role'; end $$;

select tenant_id as tenant from public.users where email = 'pm1@demo.test' \gset
select id as zk7 from public.projects where code = 'ZK7' and tenant_id = :'tenant' \gset
select id as pm1 from public.users where email = 'pm1@demo.test' \gset
select id as master from public.users where email = 'master@demo.test' \gset
select id as foreman1 from public.users where email = 'foreman1@demo.test' \gset
select id as pto from public.users where email = 'pto@demo.test' \gset

delete from public.notifications;

-- Общая доска pm1, участники — мастер и прораб. Карточку создаёт мастер.
select pg_temp.act_as('pm1@demo.test');
select public.board_create(:'zk7', 'shared', 'Чек-листы', 'blue', false, array['А']) as board \gset
insert into public.board_members (board_id, user_id) values (:'board', :'master'), (:'board', :'foreman1');
select pg_temp.back();

select pg_temp.act_as('master@demo.test');
insert into public.board_cards (board_id, list_id, title)
select :'board', id, 'Отделка' from public.board_lists where board_id = :'board' returning id as card \gset
insert into public.board_checklists (board_id, card_id, title) values (:'board', :'card', 'Проверить') returning id as cl \gset
insert into public.board_checklist_items (board_id, card_id, checklist_id, title) values (:'board', :'card', :'cl', 'Без исполнителя') returning id as free \gset
insert into public.board_checklist_items (board_id, card_id, checklist_id, title, assignee_id)
values (:'board', :'card', :'cl', 'Замер   стен', :'foreman1') returning id as item \gset
select pg_temp.back();

select is((select assignee_id from public.board_checklist_items where id = :'item'), :'foreman1'::uuid, 'исполнитель сохранён');
select is((select count(*)::int from public.notifications where user_id = :'foreman1' and event_type = 'board_card.assigned'), 1, 'исполнителю — уведомление');
select is((select body from public.notifications where user_id = :'foreman1' and event_type = 'board_card.assigned'),
          'Вам назначили пункт чек-листа «Замер стен» (' || (select full_name from public.users where id = :'master') || ')', 'текст уведомления');
select is((select category from public.notifications where user_id = :'foreman1' and event_type = 'board_card.assigned'), 'assigned', 'категория «назначено»');

-- без исполнителя — отмечает любой, как раньше
select pg_temp.act_as('foreman1@demo.test');
select lives_ok(format($$update public.board_checklist_items set done = true where id = %L$$, :'free'), 'пункт без исполнителя отмечает любой');
select pg_temp.back();

-- чужой пункт не отметить: ни автору карточки, ни руководителю, ни другому участнику
select pg_temp.act_as('master@demo.test');
select throws_ok(format($$update public.board_checklist_items set done = true where id = %L$$, :'item'), 'P0001', 'only_assignee_checks_item', 'автор карточки не отмечает чужой пункт');
select throws_ok(format($$insert into public.board_checklist_items (board_id, card_id, checklist_id, title, done, assignee_id) values (%L, %L, %L, 'Сразу', true, %L)$$, :'board', :'card', :'cl', :'foreman1'),
                 'P0001', 'only_assignee_checks_item', 'и не создаёт пункт для другого сразу отмеченным');
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test');
select throws_ok(format($$update public.board_checklist_items set done = true where id = %L$$, :'item'), 'P0001', 'only_assignee_checks_item', 'руководитель доски — тоже');
select throws_ok(format($$update public.board_checklist_items set done = true, assignee_id = %L where id = %L$$, :'pm1', :'item'), 'P0001', 'only_assignee_checks_item',
                 'нельзя в одном запросе взять пункт себе и отметить');
select pg_temp.back();

-- исполнитель отмечает и снимает отметку
select pg_temp.act_as('foreman1@demo.test');
select lives_ok(format($$update public.board_checklist_items set done = true where id = %L$$, :'item'), 'исполнитель отмечает пункт');
select lives_ok(format($$update public.board_checklist_items set done = false where id = %L$$, :'item'), 'и снимает отметку');
select lives_ok(format($$update public.board_checklist_items set title = 'Замер стен и потолков' where id = %L$$, :'item'), 'текст пункта правят как раньше');
select pg_temp.back();

-- переназначить может исполнитель, автор карточки, управляющий доской — но не другой участник
select pg_temp.act_as('pm1@demo.test');
insert into public.board_members (board_id, user_id) values (:'board', :'pto');
select pg_temp.back();
select pg_temp.act_as('pto@demo.test');
select throws_ok(format($$update public.board_checklist_items set assignee_id = %L where id = %L$$, :'pto', :'item'), 'P0001', 'only_assignee_or_author_reassigns',
                 'другой участник не забирает чужой пункт себе');
select pg_temp.back();
select pg_temp.act_as('master@demo.test');
select lives_ok(format($$update public.board_checklist_items set assignee_id = %L where id = %L$$, :'pto', :'item'), 'автор карточки переназначает');
select pg_temp.back();
select is((select count(*)::int from public.notifications where user_id = :'pto' and event_type = 'board_card.assigned'), 1, 'новому исполнителю — уведомление');

-- исполнитель, который не видит скрытую карточку, становится её участником (без «Вас добавили в карточку»)
select pg_temp.act_as('master@demo.test');
update public.board_cards set visibility = 'selected' where id = :'card';
select lives_ok(format($$update public.board_checklist_items set assignee_id = %L where id = %L$$, :'pm1', :'free'), 'автор назначает того, кто не видит скрытую карточку');
select pg_temp.back();
select ok(exists (select 1 from public.board_card_members where card_id = :'card' and user_id = :'pm1'), 'и тот становится участником карточки');

-- на чужой личной доске исполнителя нет
select pg_temp.act_as('master@demo.test');
select public.board_create(:'zk7', 'personal', 'Моя', 'blue', false, array['Дела']) as mine \gset
insert into public.board_cards (board_id, list_id, title) select :'mine', id, 'Личное' from public.board_lists where board_id = :'mine' returning id as pcard \gset
insert into public.board_checklists (board_id, card_id, title) values (:'mine', :'pcard', 'Список') returning id as pcl \gset
select throws_ok(format($$insert into public.board_checklist_items (board_id, card_id, checklist_id, title, assignee_id) values (%L, %L, %L, 'Кому-то', %L)$$, :'mine', :'pcard', :'pcl', :'foreman1'),
                 'P0001', 'user_cannot_view_board', 'на личной доске исполнителем может быть только владелец');
select pg_temp.back();

-- исполнитель потерял доступ: пункт снова может отметить тот, кто видит карточку
select pg_temp.act_as('pm1@demo.test');
delete from public.board_members where board_id = :'board' and user_id = :'pto';
select pg_temp.back();
select pg_temp.act_as('master@demo.test');
select lives_ok(format($$update public.board_checklist_items set done = true where id = %L$$, :'item'), 'пункт исполнителя без доступа отмечается');
select pg_temp.back();

-- обойти через прямую запись колонки done нельзя никому, кроме исполнителя: проверка в базе, а не в интерфейсе
select pg_temp.act_as('master@demo.test');
update public.board_checklist_items set assignee_id = :'foreman1', done = false where id = :'item';
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test');
select throws_ok(format($$update public.board_checklist_items set done = true where card_id = %L$$, :'card'), 'P0001', 'only_assignee_checks_item',
                 'массовое обновление тоже упирается в запрет');
select pg_temp.back();

select * from finish();
rollback;
