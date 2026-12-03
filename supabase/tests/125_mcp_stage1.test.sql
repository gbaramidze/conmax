-- Требует сид-данных. ИИ-помощник (MCP), этап 1: список инструментов по модулям и правам, места, планы, доски, заметки,
-- инспекции и график. Данные и модули тест задаёт сам: в CI чистая база без RTG1, у ZK7 включён только reporting.
begin;
create extension if not exists pgtap with schema extensions;
select plan(26);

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
select pg_temp.back();
create function pg_temp.tool(p_tool text, p_args text) returns jsonb language sql as $$ select private.mcp_tool(p_tool, p_args::jsonb) $$;

select id as zk7, tenant_id as tenant from public.projects where code = 'ZK7' \gset
select id as pm from public.users where email = 'pm1@demo.test' \gset
select id as foreman from public.users where email = 'foreman1@demo.test' \gset

-- Свои места: этаж и два номера
insert into public.locations (tenant_id, project_id, kind, code, name, path)
values (:'tenant', :'zk7', 'floor', 'T125F', 'Этаж T125', 'T125F') returning id as floor \gset
insert into public.locations (tenant_id, project_id, parent_id, kind, code, name, path)
values (:'tenant', :'zk7', :'floor', 'room', 'R9125', 'Номер 9125', 'T125F.R9125') returning id as room \gset
insert into public.locations (tenant_id, project_id, parent_id, kind, code, name, path)
values (:'tenant', :'zk7', :'floor', 'room', 'R9126', 'Номер 9126', 'T125F.R9126') returning id as room2 \gset

-- Список инструментов: только включённые модули
select set_config('request.jwt.claims', '', true);
update public.projects set modules = array['reporting'] where tenant_id = :'tenant';
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test');
select pg_temp.tool('_available', '{}') as avail_off \gset
select pg_temp.back();
select ok(not (:'avail_off'::jsonb ?| array['schedule', 'plans', 'search_documents', 'find_budget_items']),
  'выключенные модули — их инструментов нет в списке');
select ok(:'avail_off'::jsonb ?& array['search_tasks', 'task', 'boards', 'place', 'meetings', 'inspections'], 'основа и отчётность в списке');
select set_config('request.jwt.claims', '', true);
update public.projects set modules = array['schedule', 'documents', 'reporting'] where id = :'zk7';
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test');
select ok(pg_temp.tool('_available', '{}') ?& array['schedule', 'plans', 'search_documents'], 'включили модули — инструменты появились');
select pg_temp.back();
select pg_temp.act_as('designer@demo.test');
select ok(not (pg_temp.tool('_available', '{}') ?| array['inspections', 'inspection']), 'без права на инспекции их нет в списке');
select throws_ok($$select pg_temp.tool('inspections', '{"project":"ZK7"}')$$, '42501', 'permission denied', 'и вызов — явный отказ');
select pg_temp.back();

-- Модуль выключен — отказ даже с правом
select set_config('request.jwt.claims', '', true);
update public.projects set modules = array['reporting'] where id = :'zk7';
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test');
select throws_ok($$select pg_temp.tool('schedule', '{"project":"ZK7"}')$$, '42501', 'permission denied', 'график: модуль выключен — отказ');
select throws_ok($$select pg_temp.tool('plans', '{"project":"ZK7"}')$$, '42501', 'permission denied', 'планы: модуль «Документы» выключен — отказ');
select pg_temp.back();
select set_config('request.jwt.claims', '', true);
update public.projects set modules = array['schedule', 'documents', 'reporting'] where id = :'zk7';
select pg_temp.back();

-- Место по словам человека
select pg_temp.act_as('pm1@demo.test');
select is(pg_temp.tool('place', '{"project":"ZK7","place":"9125"}') ->> 'code', 'R9125', 'номер помещения находится по числу');
select is(pg_temp.tool('place', '{"project":"ZK7","place":"номер 9126"}') ->> 'code', 'R9126', '…и по «номер 9126»');
select ok(pg_temp.tool('place', '{"project":"ZK7","place":"T125F"}') -> 'contains' ->> 'room' = '2', 'карточка этажа считает номера внутри');
select is(pg_temp.tool('place', '{"project":"ZK7","place":"Этаж T125"}') ->> 'kind', 'floor', 'место находится по названию целиком');
select throws_ok($$select pg_temp.tool('place', '{"project":"ZK7","place":"нет такого места T125"}')$$, 'P0002', 'place_not_found', 'нет места — понятная ошибка');
select throws_ok($$select pg_temp.tool('search_tasks', '{"project":"ZK7","status":"bogus"}')$$, '22023', 'argument_invalid', 'неверное значение — ошибка');
select pg_temp.back();

-- Планы: зона номера на листе. Для этажа лист — «места внутри», для номера — «само место»
insert into public.files (tenant_id, project_id, storage_key, name, mime, size_bytes)
values (:'tenant', :'zk7', :'tenant' || '/' || :'zk7' || '/t125/plan.pdf', 'plan.pdf', 'application/pdf', 1) returning id as file \gset
insert into public.documents (tenant_id, project_id, code, title, doc_type) values (:'tenant', :'zk7', 'T125-L01', 'План T125', 'drawing') returning id as doc \gset
insert into public.document_versions (tenant_id, project_id, document_id, version_no, revision, file_id, status)
values (:'tenant', :'zk7', :'doc', 1, 'A', :'file', 'published') returning id as ver \gset
update public.documents set current_version_id = :'ver' where id = :'doc';
insert into public.plan_zones (tenant_id, project_id, document_id, page, location_id, points)
values (:'tenant', :'zk7', :'doc', 2, :'room', '[[0.1,0.1],[0.2,0.1],[0.2,0.2]]');
select pg_temp.act_as('pm1@demo.test');
select pg_temp.tool('plans', '{"project":"ZK7","place":"T125F"}') as plans_floor \gset
select pg_temp.tool('plans', '{"project":"ZK7","place":"R9125"}') as plans_room \gset
select pg_temp.back();
select is(:'plans_floor'::jsonb #>> '{items,0,relation}', 'places_inside', 'для этажа — лист, где обведены его номера');
select ok(:'plans_floor'::jsonb #>> '{items,0,link}' like '/projects/ZK7/plan/' || :'doc' || '?page=2', 'ссылка открывает нужную страницу');
select is(:'plans_room'::jsonb #>> '{items,0,relation}', 'this_place', 'для номера — лист, где обведён он сам');

-- Планы, привязанные в документах: план этажа — к этажу, типовой план — к типу номера. Зон на них нет
insert into public.documents (tenant_id, project_id, code, title, doc_type) values (:'tenant', :'zk7', 'T125-FP', 'План этажа T125', 'drawing') returning id as doc_floor \gset
insert into public.document_versions (tenant_id, project_id, document_id, version_no, revision, file_id, status)
values (:'tenant', :'zk7', :'doc_floor', 1, 'A', :'file', 'published') returning id as ver_floor \gset
update public.documents set current_version_id = :'ver_floor' where id = :'doc_floor';
insert into public.documents (tenant_id, project_id, code, title, doc_type) values (:'tenant', :'zk7', 'T125-GAP', 'Типовой номер T125', 'drawing') returning id as doc_type \gset
insert into public.room_types (tenant_id, project_id, name) values (:'tenant', :'zk7', 'Тип T125') returning id as rtype \gset
insert into public.room_specs (tenant_id, project_id, location_id, type_id) values (:'tenant', :'zk7', :'room2', :'rtype');
insert into public.document_links (tenant_id, project_id, document_id, entity_type, entity_id)
values (:'tenant', :'zk7', :'doc_floor', 'location', :'floor'), (:'tenant', :'zk7', :'doc_type', 'room_type', :'rtype');
select pg_temp.act_as('pm1@demo.test');
select pg_temp.tool('plans', '{"project":"ZK7","place":"T125F"}') as linked_floor \gset
select pg_temp.tool('plans', '{"project":"ZK7","place":"R9126"}') as linked_room \gset
select pg_temp.back();
select ok(:'linked_floor'::jsonb #>> '{items,0,sheet}' = 'T125-FP План этажа T125' and :'linked_floor'::jsonb #>> '{items,0,relation}' = 'linked_to_place'
          and :'linked_floor'::jsonb #> '{items,0,linked_to}' = '["Этаж T125"]'::jsonb,
  'план, привязанный к этажу, — первым для этажа');
select ok(:'linked_floor'::jsonb -> 'items' @> '[{"sheet":"T125-GAP Типовой номер T125","relation":"room_types_inside"}]', 'для этажа — и типовые планы номеров на нём');
select ok(:'linked_room'::jsonb #>> '{items,0,relation}' = 'room_type_plan'
          and :'linked_room'::jsonb -> 'items' @> '[{"sheet":"T125-FP План этажа T125","relation":"linked_to_containing_place"}]',
  'для номера — его типовой план и план его этажа');

-- Доски: личная доска видна только владельцу
insert into public.boards (tenant_id, project_id, kind, owner_id, created_by, title)
values (:'tenant', :'zk7', 'personal', :'pm', :'pm', 'Личная T125') returning id as board \gset
insert into public.board_lists (tenant_id, board_id, title) values (:'tenant', :'board', 'Сделать') returning id as list \gset
insert into public.board_cards (board_id, list_id, title, created_by) values (:'board', :'list', 'Карточка T125', :'pm') returning id as card \gset
select pg_temp.act_as('pm1@demo.test');
select is(pg_temp.tool('boards', format('{"project":"ZK7","board":"%s"}', :'board')) ->> 'total', '1', 'владелец видит карточку своей доски');
select is(pg_temp.tool('board_card', format('{"card_id":"%s"}', :'card')) ->> 'title', 'Карточка T125', 'и саму карточку');
select pg_temp.back();
select pg_temp.act_as('foreman1@demo.test');
select ok(not (pg_temp.tool('boards', '{"project":"ZK7"}')::text like '%Личная T125%'), 'чужая личная доска не видна');
select throws_ok(format('select pg_temp.tool(%L, %L)', 'board_card', format('{"card_id":"%s"}', :'card')), 'P0002', 'card_not_found', 'и её карточка тоже');
select pg_temp.back();

-- Заметки с площадки: «мне» — только адресованные этому человеку
insert into public.comments (tenant_id, project_id, entity_type, entity_id, author_id, body)
values (:'tenant', :'zk7', 'location', :'room', :'pm', '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Заметка T125"}]}]}')
returning id as note \gset
insert into public.field_notes (comment_id, tenant_id, project_id, location_id, author_id, addressee_user_id)
values (:'note', :'tenant', :'zk7', :'room', :'pm', :'foreman');
select pg_temp.act_as('foreman1@demo.test');
select is(pg_temp.tool('field_notes', '{"project":"ZK7","to_me":true,"place":"T125F"}') ->> 'total', '1', 'заметка, адресованная прорабу, видна ему в «мне»');
select pg_temp.back();
select pg_temp.act_as('pm1@demo.test');
select is(pg_temp.tool('field_notes', '{"project":"ZK7","to_me":true,"place":"T125F"}') ->> 'total', '0', 'автору она не адресована');
select pg_temp.back();

-- Текст из документа редактора
select is(private.mcp_rich_text('{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"a"},{"type":"text","text":"b"}]}]}'), 'a b',
  'текст задачи собирается из документа редактора');

select * from finish();
rollback;
