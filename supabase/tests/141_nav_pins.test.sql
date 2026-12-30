-- Требует сид-данных. Закреплённые разделы меню: меняются только своей функцией, у каждого свои.
begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

create function pg_temp.act_as(p_email text) returns void language plpgsql as $$
declare u record;
begin
  select id, tenant_id, is_external into u from public.users where email = p_email;
  perform set_config('request.jwt.claims',
    json_build_object('sub', u.id, 'role', 'authenticated', 'tenant_id', u.tenant_id, 'is_external', u.is_external)::text, true);
  execute 'set local role authenticated';
end $$;

select id as pm from public.users where email = 'pm1@demo.test' \gset
select id as sub from public.users where email = 'sub1@demo.test' \gset
update public.users set nav_pins = null where id in (:'pm', :'sub');

select ok(not has_function_privilege('anon', 'public.set_my_nav_pins(text[])', 'execute'), 'без входа не вызвать');
select ok(not has_column_privilege('authenticated', 'public.users', 'nav_pins', 'update'), 'напрямую колонку не изменить');

select pg_temp.act_as('pm1@demo.test');
select lives_ok($$select public.set_my_nav_pins(array['tasks','budget','model'])$$, 'разделы закрепляются');
select is((select nav_pins from public.users where id = :'pm'), array['tasks','budget','model'], 'порядок сохранён');
select lives_ok($$select public.set_my_nav_pins('{}')$$, 'можно открепить всё');
select is((select nav_pins from public.users where id = :'pm'), '{}'::text[], 'пустой набор — не то же, что набор по умолчанию');
select throws_ok($$select public.set_my_nav_pins(null)$$, '22023', null, 'null нельзя');
select throws_ok($$select public.set_my_nav_pins(array['tasks','tasks'])$$, '22023', null, 'повторы нельзя');
select throws_ok($$select public.set_my_nav_pins(array['../people'])$$, '22023', null, 'посторонний текст нельзя');
select throws_ok($$select public.set_my_nav_pins(array(select 'k' || g from generate_series(1, 13) g))$$, '22023', null, 'не больше 12');
reset role;
select is((select nav_pins from public.users where id = :'sub'), null, 'у другого человека ничего не изменилось');

select * from finish();
rollback;
