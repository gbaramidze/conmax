-- Размер объекта для показателей бюджета «цена за номер» и «цена за м²». См. docs: 04-modules/09-budget-progress-evm.md (0.3).
alter table public.budget_settings
  add column keys_count integer       check (keys_count > 0 and keys_count <= 100000),
  add column gross_area numeric(12,2) check (gross_area > 0);
comment on column public.budget_settings.keys_count is 'Число номеров (квартир) для цены за номер; null — показатель не считается';
comment on column public.budget_settings.gross_area is 'Общая площадь здания, м², для цены за м²; null — показатель не считается';

-- null убирает показатель
create or replace function public.set_budget_size(p_project uuid, p_keys integer default null, p_area numeric default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.week_guard(p_project, array['budget.edit', 'budget.approve']);
  if p_keys <= 0 or p_keys > 100000 or p_area <= 0 or p_area >= 10000000000 then raise exception 'bad_size' using errcode = '22023'; end if;
  insert into public.budget_settings (project_id, tenant_id, keys_count, gross_area, updated_by)
  values (p_project, private.tenant_id(), p_keys, round(p_area, 2), auth.uid())
  on conflict (project_id) do update set keys_count = excluded.keys_count, gross_area = excluded.gross_area, updated_at = now(), updated_by = auth.uid();
end;
$$;
revoke execute on function public.set_budget_size(uuid, integer, numeric) from public, anon;
grant execute on function public.set_budget_size(uuid, integer, numeric) to authenticated;
