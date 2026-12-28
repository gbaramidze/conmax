-- Требует сид-данных (ZK7). Закрытые формы и блок «Отпуск»: кто видит, проверка дней, остаток за год, отказ, отмена.
begin;
create extension if not exists pgtap with schema extensions;
select plan(39);

create function pg_temp.act_as(p_email text) returns void language plpgsql as $$
declare u record;
begin
  select id, tenant_id, is_external into u from public.users where email = p_email;
  perform set_config('request.jwt.claims',
    json_build_object('sub', u.id, 'role', 'authenticated', 'tenant_id', u.tenant_id, 'is_external', u.is_external)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.back() returns void language plpgsql as $$ begin execute 'reset role'; end $$;
create function pg_temp.role_of(p_email text) returns uuid language sql as $$
  select m.role_id from public.project_members m join public.users u on u.id = m.user_id
   where u.email = p_email and m.project_id = (select id from public.projects where code = 'ZK7') and m.deleted_at is null limit 1 $$;

select id as zk7 from public.projects where code = 'ZK7' \gset
select id as foreman from public.users where email = 'foreman1@demo.test' \gset
select id as master from public.users where email = 'master@demo.test' \gset
select id as pm from public.users where email = 'pm1@demo.test' \gset
select id as observer from public.users where email = 'observer@demo.test' \gset
delete from public.floor_duties where project_id = :'zk7';
-- заявления, поданные в демо-проекте руками, не должны попасть в остаток
delete from public.form_records where created_by = :'foreman' and leave_from is not null;

-- согласует только руководитель проекта, копию получает экономист; у ГИП право form.approve есть, но в форме он не назван
select json_build_object('flow', 'register', 'private', true,
  'fields', json_build_array(
    json_build_object('id', 'subj', 'type', 'subject', 'label', 'Тема'),
    json_build_object('id', 'pid', 'type', 'text', 'label', 'Личный номер'),
    json_build_object('id', 'lv', 'type', 'leave', 'label', 'Отпуск', 'required', true, 'limits', json_build_object('paid', 24, 'unpaid', 15), 'logo', 'data:image/png;base64,AAAA')),
  'approval', json_build_object('mode', 'always', 'roles', json_build_array(pg_temp.role_of('pm1@demo.test'))),
  'recipients', json_build_object('roles', json_build_array(pg_temp.role_of('economist@demo.test'))))::text as schema \gset

create function pg_temp.answers(p_from text, p_to text, p_paid int, p_unpaid int) returns jsonb language sql as $$
  select jsonb_build_object('subj', 'Отпуск', 'pid', '01001000000', 'lv', jsonb_build_object('from', p_from, 'to', p_to, 'paid', p_paid, 'unpaid', p_unpaid)) $$;

-- шаблон
select pg_temp.act_as('pm1@demo.test');
select throws_ok(format($q$select public.form_template_save(%L, null, 'L', 'TLV', '', %L::jsonb || '{"private":"yes"}', 'active')$q$, :'zk7', :'schema'), '22023', 'form_schema_invalid', 'признак закрытой формы — только да или нет');
select throws_ok(format($q$select public.form_template_save(%L, null, 'L', 'TLV', '', jsonb_set(%L::jsonb, '{fields,2,limits,paid}', '-1'), 'active')$q$, :'zk7', :'schema'), '22023', 'form_schema_invalid', 'лимит не бывает отрицательным');
select throws_ok(format($q$select public.form_template_save(%L, null, 'L', 'TLV', '', jsonb_set(%L::jsonb, '{fields,2,limits}', '"24"'), 'active')$q$, :'zk7', :'schema'), '22023', 'form_schema_invalid', 'лимиты — объект с числами');
select throws_ok(format($q$select public.form_template_save(%L, null, 'L', 'TLV', '', jsonb_set(%L::jsonb, '{fields,2,logo}', '"https://example.com/x.png"'), 'active')$q$, :'zk7', :'schema'), '22023', 'form_schema_invalid', 'логотип — картинка внутри формы, не ссылка');
select public.form_template_save(:'zk7', null, 'Отпуск', 'TLV', '', :'schema'::jsonb, 'active') as tpl \gset
select ok(:'tpl' is not null, 'закрытая форма с блоком «Отпуск» сохраняется');
-- мастер отвечает за весь проект: обычные формы ему уходят сами
select public.floor_duty_save(:'zk7', null, null, :'master', null, true, '{}'::uuid[]);
select pg_temp.back();

-- проверка дней
select pg_temp.act_as('foreman1@demo.test');
select public.form_save(:'tpl', null, pg_temp.answers('2027-01-11', '2027-01-15', 0, 0)) as rec \gset
select throws_ok(format($q$select public.form_submit(%L)$q$, :'rec'), '22023', 'form_required: lv', 'без дней не отправить');
select public.form_save(null, :'rec', pg_temp.answers('2027-01-11', '2027-01-15', 4, 2));
select throws_ok(format($q$select public.form_submit(%L)$q$, :'rec'), '22023', 'form_required: lv', 'дней не больше, чем в периоде');
select public.form_save(null, :'rec', pg_temp.answers('2027-01-15', '2027-01-11', 1, 0));
select throws_ok(format($q$select public.form_submit(%L)$q$, :'rec'), '22023', 'form_required: lv', 'конец не раньше начала');
select public.form_save(null, :'rec', jsonb_set(pg_temp.answers('2027-01-11', '2027-01-15', 1, 0), '{lv,paid}', '"abc"'));
select throws_ok(format($q$select public.form_submit(%L)$q$, :'rec'), '22023', 'form_required: lv', 'дни — число');
select lives_ok(format($q$select public.form_save(null, %L, '{"subj":"Отпуск","lv":{"from":"2027-01-11"}}')$q$, :'rec'), 'черновик сохраняется недозаполненным');
select public.form_save(null, :'rec', pg_temp.answers('2027-01-11', '2027-01-15', 5, 0));
select is(public.form_submit(:'rec'), 'approval', 'заявление уходит на согласование');
select is((select leave_from || ' ' || leave_to || ' ' || leave_paid || '/' || leave_unpaid from public.form_records where id = :'rec'), '2027-01-11 2027-01-15 5/0', 'период и дни попали в служебные столбцы');
select results_eq($q$select * from public.form_leave_used(2027)$q$, $q$values (0, 0, 5, 0)$q$, 'сотрудник видит свои дни на согласовании');
select pg_temp.back();

-- кто видит заявление до решения
select pg_temp.act_as('observer@demo.test');
select is((select count(*)::int from public.form_records where id = :'rec'), 0, 'наблюдатель закрытую форму не видит');
select is((select count(*)::int from public.form_events where record_id = :'rec'), 0, 'и её ход');
select throws_ok(format($q$select * from public.form_leave_used(2027, %L)$q$, :'rec'), 'P0002', null, 'и чужой остаток');
select pg_temp.back();
select pg_temp.act_as('gip@demo.test');
select is((select count(*)::int from public.form_records where id = :'rec'), 0, 'согласующий других форм её не видит');
select throws_ok(format($q$select public.form_step(%L, 'approve')$q$, :'rec'), 'P0002', null, 'и согласовать не может');
select pg_temp.back();
select pg_temp.act_as('economist@demo.test');
select is((select count(*)::int from public.form_records where id = :'rec'), 0, 'получатель до решения не видит');
select pg_temp.back();
select ok(not private.user_can_view_entity(:'observer', 'form_record', :'rec'), 'комментарии и файлы закрыты вместе с формой');
select is((select string_agg(u.email, ',' order by u.email) from public.notifications n join public.users u on u.id = n.user_id where n.entity_id = :'rec'), 'pm1@demo.test', 'о заявлении знает только согласующий');

-- согласование
select pg_temp.act_as('pm1@demo.test');
select is((select data ->> 'pid' from public.form_records where id = :'rec'), '01001000000', 'согласующий видит заявление');
select results_eq(format($q$select * from public.form_leave_used(2027, %L)$q$, :'rec'), $q$values (0, 0, 0, 0)$q$, 'само заявление в использованные не входит');
select lives_ok(format($q$select public.form_step(%L, 'approve')$q$, :'rec'), 'согласующий согласует');
select pg_temp.back();
select is((select string_agg(u.email || ':' || x.source, ',') from public.form_recipients x join public.users u on u.id = x.user_id where x.record_id = :'rec'), 'economist@demo.test:role', 'ответственному за весь проект закрытая форма не уходит');
update public.form_records set issued_at = now() - interval '1 day' where id = :'rec';
select pg_temp.act_as('economist@demo.test');
select is((select count(*)::int from public.form_records where id = :'rec'), 1, 'получатель видит согласованное');
select pg_temp.back();
select pg_temp.act_as('observer@demo.test');
select is((select count(*)::int from public.form_records where id = :'rec'), 0, 'наблюдатель не видит и согласованное');
select pg_temp.back();

-- второе заявление: первое уже использовано
select pg_temp.act_as('foreman1@demo.test');
select public.form_save(:'tpl', null, pg_temp.answers('2027-03-01', '2027-03-05', 2, 3)) as rec2 \gset
select public.form_submit(:'rec2');
select public.form_save(:'tpl', null, pg_temp.answers('2028-01-10', '2028-01-10', 1, 0)) as rec3 \gset
select public.form_submit(:'rec3');
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test');
select results_eq(format($q$select * from public.form_leave_used(2027, %L)$q$, :'rec2'), $q$values (5, 0, 0, 0)$q$, 'прошлый отпуск года учтён');
select results_eq(format($q$select * from public.form_leave_used(2028, %L)$q$, :'rec3'), $q$values (0, 0, 0, 0)$q$, 'новый год начинается с нуля');
select public.form_step(:'rec2', 'approve');
select results_eq(format($q$select * from public.form_leave_used(2027, %L)$q$, :'rec'), $q$values (0, 0, 0, 0)$q$, 'в первом заявлении цифры не изменились');

-- отказ
select throws_ok(format($q$select public.form_step(%L, 'cancel')$q$, :'rec3'), '22023', 'form_note_required', 'отказать — с причиной');
select lives_ok(format($q$select public.form_step(%L, 'cancel', 'Сдача объекта')$q$, :'rec3'), 'согласующий отказывает');
select ok((select status = 'cancelled' and rejected_at is not null from public.form_records where id = :'rec3'), 'отказ отличается от отмены');
select pg_temp.back();
select is((select count(*)::int from public.notifications where entity_id = :'rec3' and user_id = :'foreman' and body = 'В согласовании отказано'), 1, 'сотрудник узнаёт об отказе');

-- отмена согласованного
select pg_temp.act_as('foreman1@demo.test');
select results_eq($q$select * from public.form_leave_used(2028)$q$, $q$values (0, 0, 0, 0)$q$, 'отказанное дней не занимает');
select lives_ok(format($q$select public.form_step(%L, 'cancel', 'Планы изменились')$q$, :'rec2'), 'сотрудник отменяет согласованный отпуск');
select ok((select rejected_at is null from public.form_records where id = :'rec2'), 'это не отказ');
select results_eq($q$select * from public.form_leave_used(2027)$q$, $q$values (5, 0, 0, 0)$q$, 'дни вернулись');
select pg_temp.back();
select is((select count(*)::int from public.notifications where entity_id = :'rec2' and user_id = :'pm' and body = 'Форма отменена'), 1, 'согласовавший узнаёт об отмене');

select * from finish();
rollback;
