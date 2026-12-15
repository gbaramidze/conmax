-- Требует сид-данных (ZK7). Формы: шаблон, обязательные поля, номер, согласование, рассылка по этажам, видимость подрядчика, закрытие.
begin;
create extension if not exists pgtap with schema extensions;
select plan(46);

create function pg_temp.act_as(p_email text) returns void language plpgsql as $$
declare u record;
begin
  select id, tenant_id, is_external into u from public.users where email = p_email;
  perform set_config('request.jwt.claims',
    json_build_object('sub', u.id, 'role', 'authenticated', 'tenant_id', u.tenant_id, 'is_external', u.is_external)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.back() returns void language plpgsql as $$ begin execute 'reset role'; end $$;

select id as zk7 from public.projects where code = 'ZK7' \gset
select id as master from public.users where email = 'master@demo.test' \gset
select id as foreman from public.users where email = 'foreman1@demo.test' \gset
select id as sub1, organization_id as sub_org from public.users where email = 'sub1@demo.test' \gset
select role_id as gip_role from public.project_members m join public.users u on u.id = m.user_id where u.email = 'gip@demo.test' and m.project_id = :'zk7' limit 1 \gset
select id as f1 from public.locations where project_id = :'zk7' and kind = 'floor' and deleted_at is null order by path limit 1 \gset
select id as f2 from public.locations where project_id = :'zk7' and kind = 'floor' and deleted_at is null order by path offset 1 limit 1 \gset
delete from public.floor_duties where project_id = :'zk7';
delete from public.form_records where project_id = :'zk7' and template_id in (select id from public.form_templates where prefix = 'TSI');
delete from public.form_templates where project_id = :'zk7' and prefix = 'TSI';

select json_build_object(
  'flow', 'execution',
  'fields', json_build_array(
    json_build_object('id', 'subj', 'type', 'subject', 'label', 'Тема'),
    json_build_object('id', 'kind', 'type', 'select', 'label', 'Тип', 'required', true, 'options', json_build_array(json_build_object('id', 'tech', 'label', 'Т'), json_build_object('id', 'plain', 'label', 'О'))),
    json_build_object('id', 'place', 'type', 'location', 'label', 'Место', 'required', true),
    json_build_object('id', 'prio', 'type', 'priority', 'label', 'Приоритет'),
    json_build_object('id', 'due', 'type', 'due', 'label', 'Срок'),
    json_build_object('id', 'who', 'type', 'recipients', 'label', 'Получатели')),
  'approval', json_build_object('mode', 'when', 'field', 'kind', 'options', json_build_array('tech')),
  'recipients', json_build_object('roles', json_build_array(:'gip_role')))::text as schema \gset
select json_build_object('subj', 'Перегородки', 'kind', 'plain', 'place', json_build_object('mode', 'floors', 'ids', json_build_array(:'f1')),
  'prio', 'urgent', 'due', '2027-01-15', 'who', json_build_object('orgs', json_build_array(:'sub_org'), 'users', json_build_array()))::text as data \gset

-- шаблон
select pg_temp.act_as('master@demo.test');
select throws_ok(format($q$select public.form_template_save(%L, null, 'SI', 'TSI', '', %L::jsonb, 'active')$q$, :'zk7', :'schema'), '42501', null, 'мастер форму не собирает');
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test');
select throws_ok(format($q$select public.form_template_save(%L, null, 'SI', 'tsi', '', %L::jsonb, 'active')$q$, :'zk7', :'schema'), '22023', 'form_prefix_invalid', 'приставка — заглавные латинские');
select throws_ok(format($q$select public.form_template_save(%L, null, 'SI', 'TSI', '', '{"fields":[{"id":"a","type":"text","label":"A"}]}'::jsonb, 'active')$q$, :'zk7'), '22023', 'form_subject_required', 'без темы форма не сохраняется');
select lives_ok(format($q$select public.form_template_save(%L, null, 'SI', 'TSI', '', %L::jsonb, 'active')$q$, :'zk7', :'schema'), 'руководитель собирает форму');
select throws_ok(format($q$select public.form_template_save(%L, null, 'SI 2', 'TSI', '', %L::jsonb, 'active')$q$, :'zk7', :'schema'), '23505', 'form_prefix_taken', 'приставка не повторяется');
-- этажи: подрядчик — этаж 1, прораб — этаж 1, мастер — этаж 2
select lives_ok(format($q$select public.floor_duty_save(%L, null, %L, null, null, false, array[%L]::uuid[])$q$, :'zk7', :'sub_org', :'f1'), 'подрядчик отвечает за этаж');
select lives_ok(format($q$select public.floor_duty_save(%L, null, null, %L, null, false, array[%L]::uuid[])$q$, :'zk7', :'foreman', :'f1'), 'прораб отвечает за этаж');
select lives_ok(format($q$select public.floor_duty_save(%L, null, null, %L, null, false, array[%L]::uuid[])$q$, :'zk7', :'master', :'f2'), 'мастер отвечает за соседний этаж');
select throws_ok(format($q$select public.floor_duty_save(%L, null, null, %L, null, false, '{}'::uuid[])$q$, :'zk7', :'master'), '22023', 'duty_place_required', 'без этажей нельзя');
select is((select count(*)::int from public.form_suggest(:'zk7', false, array[:'f1']::uuid[], null)), 2, 'по этажу 1 подсказаны подрядчик и прораб');
select is((select count(*)::int from public.form_suggest(:'zk7', true, '{}', null)), 3, 'весь проект касается всех');
select is((select count(*)::int from public.form_suggest(:'zk7', false, '{}', null)), 0, 'без места никого не подсказываем');
select pg_temp.back();
select id as tpl from public.form_templates where project_id = :'zk7' and prefix = 'TSI' \gset

-- черновик
select pg_temp.act_as('designer@demo.test');
select public.form_save(:'tpl', null, '{"subj":"Перегородки"}') as rec \gset
select throws_ok(format($q$select public.form_submit(%L)$q$, :'rec'), '22023', 'form_required: kind,place', 'незаполненное обязательное названо');
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test');
select is((select count(*)::int from public.form_records where id = :'rec'), 0, 'чужой черновик не виден');
select throws_ok(format($q$select public.form_save(null, %L, '{}')$q$, :'rec'), 'P0002', null, 'чужой черновик не правится');
select pg_temp.back();

-- обычное указание выдаётся сразу
select pg_temp.act_as('designer@demo.test');
select lives_ok(format($q$select public.form_save(null, %L, %L::jsonb)$q$, :'rec', :'data'), 'автор дополняет черновик');
select is(public.form_submit(:'rec'), 'issued', 'обычный тип выдаётся без согласования');
select is((select key from public.form_records where id = :'rec'), 'TSI-001', 'номер присвоен');
select is((select priority || due_date::text from public.form_records where id = :'rec'), 'urgent2027-01-15', 'приоритет и срок попали в реестр');
select pg_temp.back();
select is((select string_agg(u.email || ':' || x.source, ',' order by u.email) from public.form_recipients x join public.users u on u.id = x.user_id where x.record_id = :'rec'),
  'foreman1@demo.test:duty,gip@demo.test:role,sub1@demo.test:org', 'получатели: роль, ответственный за этаж, подрядчик; мастер с другого этажа — нет');
select is((select count(*)::int from public.notifications where entity_id = :'rec'), 3, 'каждому ушло уведомление');
select ok((select data -> 'who' is null from public.form_records where id = :'rec'), 'список получателей убран из ответов');

-- подрядчик
select pg_temp.act_as('sub1@demo.test');
select is((select count(*)::int from public.form_records where id = :'rec'), 1, 'подрядчик видит адресованную ему форму');
select is((select count(*)::int from public.form_recipients where record_id = :'rec'), 1, 'и только себя в получателях');
select is((select count(*)::int from public.form_templates), 0, 'шаблонов не видит');
select lives_ok(format($q$select public.form_step(%L, 'ack')$q$, :'rec'), 'отмечает ознакомление');
select lives_ok(format($q$select public.form_step(%L, 'done', 'Готово')$q$, :'rec'), 'отмечает выполнение');
select throws_ok(format($q$select public.form_step(%L, 'close', '', true)$q$, :'rec'), '42501', 'form_step_denied', 'закрыть сам не может');
select pg_temp.back();

-- закрытие
select pg_temp.act_as('designer@demo.test');
select throws_ok(format($q$select public.form_step(%L, 'close')$q$, :'rec'), '22023', 'form_check_required', 'без подтверждения проверки не закрывается');
select throws_ok(format($q$select public.form_step(%L, 'reopen')$q$, :'rec'), '22023', 'form_note_required', 'вернуть в работу — с причиной');
select lives_ok(format($q$select public.form_step(%L, 'close', '', true)$q$, :'rec'), 'автор закрывает после проверки');
select is((select status from public.form_records where id = :'rec'), 'closed', 'форма закрыта');

-- техническое изменение идёт через согласование
select public.form_save(:'tpl', null, (:'data'::jsonb || '{"kind":"tech"}')) as rec2 \gset
select is(public.form_submit(:'rec2'), 'approval', 'техническое изменение ждёт согласования');
select throws_ok(format($q$select public.form_step(%L, 'approve')$q$, :'rec2'), '42501', 'form_step_denied', 'автор без права не согласует');
select pg_temp.back();
select pg_temp.act_as('sub1@demo.test');
select is((select count(*)::int from public.form_records where id = :'rec2'), 0, 'до согласования подрядчик формы не видит');
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test');
select lives_ok(format($q$select public.form_step(%L, 'approve')$q$, :'rec2'), 'руководитель согласует');
select is((select status || key from public.form_records where id = :'rec2'), 'issuedTSI-002', 'после согласования выдана');
select pg_temp.back();
select pg_temp.act_as('sub1@demo.test');
select is((select string_agg(action, ',' order by created_at) from public.form_events where record_id = :'rec2'), 'issued', 'внутренние шаги подрядчику не видны');
select pg_temp.back();

-- блок «Позиция бюджета»
select id as cbs1, code as cbs1_code from public.cbs_items where project_id = :'zk7' and parent_id is not null and deleted_at is null order by code limit 1 \gset
select json_build_object('flow', 'register', 'fields', json_build_array(
    json_build_object('id', 'subj', 'type', 'subject', 'label', 'Тема'),
    json_build_object('id', 'bud', 'type', 'budget', 'label', 'Позиция бюджета', 'required', true),
    json_build_object('id', 'who', 'type', 'recipients', 'label', 'Получатели')),
  'approval', json_build_object('mode', 'none'), 'recipients', json_build_object('roles', json_build_array()))::text as bschema \gset
select json_build_object('subj', 'Бюджет', 'bud', json_build_array(), 'who', json_build_object('orgs', json_build_array(:'sub_org'), 'users', json_build_array(:'master')))::text as bempty \gset
select json_build_object('subj', 'Бюджет', 'bud', json_build_array(:'cbs1'), 'who', json_build_object('orgs', json_build_array(:'sub_org'), 'users', json_build_array(:'master')))::text as bdata \gset
select pg_temp.act_as('pm1@demo.test');
select lives_ok(format($q$select public.form_template_save(%L, null, 'B', 'TBU', '', %L::jsonb, 'active')$q$, :'zk7', :'bschema'), 'форма с позицией бюджета сохраняется');
select id as btpl from public.form_templates where project_id = :'zk7' and prefix = 'TBU' \gset
select public.form_save(:'btpl', null, :'bempty'::jsonb) as brec \gset
select throws_ok(format($q$select public.form_submit(%L)$q$, :'brec'), '22023', null, 'пустая обязательная позиция не проходит');
select public.form_save(null, :'brec', :'bdata'::jsonb);
select lives_ok(format($q$select public.form_submit(%L)$q$, :'brec'), 'с позицией форма выдаётся');
select pg_temp.back();
select pg_temp.act_as('designer@demo.test');
select is((select count(*)::int from public.cbs_items where project_id = :'zk7'), 0, 'проектировщик бюджет не видит');
select ok((select count(*) > 1 from public.form_budget_items(:'zk7')), 'но позицию для формы выбрать может');
select pg_temp.back();
delete from public.role_permissions where role_id in (select role_id from public.project_members where user_id = :'master' and project_id = :'zk7') and permission in ('form.create', 'form.manage', 'budget.view');
select pg_temp.act_as('master@demo.test');
select ok((select bool_or(id = :'cbs1') and count(*) < 4 from public.form_budget_items(:'zk7')), 'получатель без прав видит только позицию из своей формы');
select pg_temp.back();
select pg_temp.act_as('sub1@demo.test');
select is((select count(*)::int from public.form_records where id = :'brec'), 1, 'подрядчик форму видит');
select is((select count(*)::int from public.form_budget_items(:'zk7')), 0, 'а позицию бюджета — нет');
select pg_temp.back();

select * from finish();
rollback;
