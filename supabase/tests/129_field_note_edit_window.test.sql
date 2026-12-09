-- Требует сид-данных. Заметку с площадки автор правит (текст и место) только первый час; обычный комментарий — без ограничения.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

create function pg_temp.act_as(p_email text) returns void language plpgsql as $$
declare u record;
begin
  select id, tenant_id, is_external into u from public.users where email = p_email;
  perform set_config('request.jwt.claims',
    json_build_object('sub', u.id, 'role', 'authenticated', 'tenant_id', u.tenant_id, 'is_external', u.is_external)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.back() returns void language plpgsql as $$ begin execute 'reset role'; end $$;
create function pg_temp.doc(p_text text) returns jsonb language sql as $$
  select jsonb_build_object('type', 'doc', 'content', jsonb_build_array(jsonb_build_object('type', 'paragraph',
    'content', jsonb_build_array(jsonb_build_object('type', 'text', 'text', p_text)))));
$$;
-- правка «как клиент»: число изменённых строк или denied, если база отказала
create function pg_temp.try_edit(p_id uuid, p_text text) returns text language plpgsql as $$
declare n integer;
begin
  update public.comments set body = pg_temp.doc(p_text) where id = p_id;
  get diagnostics n = row_count;
  return n::text;
exception when others then
  return 'denied';
end $$;

select id as zk7 from public.projects where code = 'ZK7' \gset
select id as loc from public.locations where project_id = :'zk7' order by path limit 1 \gset
select id as loc2 from public.locations where project_id = :'zk7' order by path offset 1 limit 1 \gset
select id as other_loc from public.locations where project_id <> :'zk7' limit 1 \gset

select pg_temp.act_as('pm1@demo.test');
insert into public.comments (entity_type, entity_id, body, visibility, is_note)
values ('location', :'loc', pg_temp.doc('Трещина в стяжке'), 'internal', true) returning id as note \gset
select public.register_field_note(:'note');
insert into public.comments (entity_type, entity_id, body, visibility)
values ('location', :'loc', pg_temp.doc('Обычный комментарий'), 'internal') returning id as plain \gset

-- 1. Свежая заметка: автор правит
select is(pg_temp.try_edit(:'note', 'Трещина в стяжке у окна'), '1', 'автор правит заметку в первый час');
select pg_temp.back();
select is((select body_text from public.comments where id = :'note'), 'Трещина в стяжке у окна', 'новый текст сохранён');

-- 1б. Перевыбор места в первый час: меняется и комментарий, и заметка; чужой человек и место другого проекта — отказ
insert into public.files (tenant_id, project_id, storage_key, name, mime, size_bytes)
select tenant_id, :'zk7', tenant_id || '/' || :'zk7' || '/' || gen_random_uuid() || '.png', 'plan.png', 'image/png', 10
  from public.projects where id = :'zk7' returning id as scheme \gset
update public.field_notes set scheme_file_id = :'scheme', scheme_x = 0.5, scheme_y = 0.5 where comment_id = :'note';
select pg_temp.act_as('pm1@demo.test');
select lives_ok(format('select public.set_field_note_location(%L, %L)', :'note', :'loc2'), 'автор перевыбирает место');
select pg_temp.back();
select ok((select f.location_id = :'loc2' and c.entity_id = :'loc2' and f.scheme_x is null
             from public.field_notes f join public.comments c on c.id = f.comment_id where f.comment_id = :'note'),
          'место заметки и комментария сменилось, точка на старой схеме сброшена');
select pg_temp.act_as('pm1@demo.test');
select throws_ok(format('select public.set_field_note_location(%L, %L)', :'note', :'other_loc'), '42501', null, 'место из другого проекта не подходит');
select pg_temp.back();
select pg_temp.act_as('foreman1@demo.test');
select throws_ok(format('select public.set_field_note_location(%L, %L)', :'note', :'loc'), '42501', null, 'не автор место не меняет');
select pg_temp.back();

-- 2. Прошло больше часа: заметка уже не правится, обычный комментарий — правится
update public.comments set created_at = now() - interval '61 minutes' where id in (:'note', :'plain');

select pg_temp.act_as('pm1@demo.test');
select is(pg_temp.try_edit(:'note', 'Переписал задним числом'), 'denied', 'через час заметку не поправить');
select is(pg_temp.try_edit(:'plain', 'Уточнил комментарий'), '1', 'обычный комментарий автор правит и позже');
select throws_ok(format('select public.set_field_note_location(%L, %L)', :'note', :'loc'), '42501', 'note edit window closed', 'через час место не перевыбрать');
select pg_temp.back();
select is((select body_text from public.comments where id = :'note'), 'Трещина в стяжке у окна', 'текст заметки не изменился');

select * from finish();
rollback;
