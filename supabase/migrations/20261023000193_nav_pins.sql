-- Закреплённые разделы меню: в профиле, чтобы на компьютере и телефоне были одни и те же. См. docs: 04-modules/34-navigation.md.
alter table public.users add column nav_pins text[];
comment on column public.users.nav_pins is 'Закреплённые разделы меню (ключи из project-nav.ts) по порядку; null — набор по умолчанию';

create or replace function public.set_my_nav_pins(p_pins text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'permission denied' using errcode = '42501'; end if;
  if p_pins is null or cardinality(p_pins) > 12 or array_ndims(p_pins) > 1
     or exists (select 1 from unnest(p_pins) k where k is null or k !~ '^[a-z0-9]{1,30}$')
     or (select count(distinct k) from unnest(p_pins) k) <> cardinality(p_pins)
  then raise exception 'invalid pins' using errcode = '22023'; end if;
  update public.users set nav_pins = p_pins where id = auth.uid() and tenant_id = private.tenant_id();
end;
$$;
revoke execute on function public.set_my_nav_pins(text[]) from public, anon;
grant  execute on function public.set_my_nav_pins(text[]) to authenticated;
