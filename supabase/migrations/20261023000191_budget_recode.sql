-- Загрузка раскладки бюджета с новой нумерацией статей. См. docs: 04-modules/09-budget-progress-evm.md (0.3).
--
-- Файл «Pontus Gonio CAPEX Budget 1 DEC 2026» перенумеровал бюджет: 2.1 стало 04.01, 9.10 стало 11.10, а прежнее 11.10
-- было другой статьёй. Загрузка по одному коду перепутала бы статьи, поэтому import_budget_lookahead получает ещё:
--   recode: [{from, to}] — прежняя статья получает новый код и сохраняет всё, что на неё ссылается;
--   missing: [код] — статьи проекта, которых нет в новом файле (коды прежние); remove_missing: true — убрать их.
-- Без этих полей функция работает как раньше.

create or replace function public.import_budget_lookahead(p_version uuid, p_payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.budget_versions;
  v_items jsonb := coalesce(p_payload -> 'items', '[]'::jsonb);
  v_actuals jsonb := coalesce(p_payload -> 'actuals', '[]'::jsonb);
  v_forecast jsonb := coalesce(p_payload -> 'forecast', '[]'::jsonb);
  v_closed date := date_trunc('month', nullif(p_payload ->> 'closed_through', '')::date)::date;
  v_res jsonb;
  r jsonb;
  n integer := 0;
  v_item uuid;
  v_month date;
  v_amount numeric;
  v_act integer := 0;
  v_fc integer := 0;
  v_recode jsonb := coalesce(p_payload -> 'recode', '[]'::jsonb);
  v_missing jsonb := coalesce(p_payload -> 'missing', '[]'::jsonb);
  v_remove boolean := coalesce((p_payload ->> 'remove_missing')::boolean, false);
  v_moved integer := 0;
  v_removed integer := 0;
  v_kept text[] := '{}';
  v_missing_ids uuid[] := '{}';
  v_missing_codes text[] := '{}';
  v_recode_ids uuid[] := '{}';
  v_recode_codes text[] := '{}';
  v_code text;
  i integer;
begin
  select * into v from public.budget_versions where id = p_version and tenant_id = private.tenant_id();
  if not found then raise exception 'version_not_found' using errcode = 'P0002'; end if;
  perform private.week_guard(v.project_id, array['budget.edit', 'budget.approve']);
  if v.status <> 'draft' then raise exception 'version_locked' using errcode = '23514'; end if;
  if jsonb_typeof(v_items) <> 'array' or jsonb_typeof(v_actuals) <> 'array' or jsonb_typeof(v_forecast) <> 'array'
     or jsonb_array_length(v_actuals) > 20000 or jsonb_array_length(v_forecast) > 40000 then
    raise exception 'bad_rows' using errcode = '22023';
  end if;
  if v_closed is not null and v_closed >= date_trunc('month', current_date)::date then raise exception 'month_not_over' using errcode = '23514'; end if;

  -- новая нумерация: статьи остаются теми же (со всеми договорами, заявками и фактом), меняется только код.
  -- Новый код одной статьи бывает старым кодом другой, поэтому сначала все уходят на временные коды.
  if jsonb_typeof(v_recode) <> 'array' or jsonb_typeof(v_missing) <> 'array'
     or jsonb_array_length(v_recode) > 3000 or jsonb_array_length(v_missing) > 3000
     or (select count(*) <> count(distinct lower(btrim(x ->> 'from'))) or count(*) <> count(distinct lower(btrim(x ->> 'to')))
           from jsonb_array_elements(v_recode) x) then
    raise exception 'bad_rows' using errcode = '22023';
  end if;
  select coalesce(array_agg(c.id order by length(c.code) - length(replace(c.code, '.', '')) desc, c.sort desc), '{}'),
         coalesce(array_agg(c.code order by length(c.code) - length(replace(c.code, '.', '')) desc, c.sort desc), '{}')
    into v_missing_ids, v_missing_codes
    from public.cbs_items c
   where c.project_id = v.project_id and c.deleted_at is null
     and lower(c.code) in (select lower(btrim(x)) from jsonb_array_elements_text(v_missing) x)
     and lower(c.code) not in (select lower(btrim(x ->> 'from')) from jsonb_array_elements(v_recode) x);
  select coalesce(array_agg(c.id), '{}'), coalesce(array_agg(btrim(x ->> 'to')), '{}')
    into v_recode_ids, v_recode_codes
    from jsonb_array_elements(v_recode) x
    join public.cbs_items c on c.project_id = v.project_id and c.deleted_at is null and lower(c.code) = lower(btrim(x ->> 'from'));
  update public.cbs_items c set code = '~' || c.id::text
   where c.id = any (v_missing_ids) or c.id = any (v_recode_ids);
  if exists (select 1 from unnest(v_recode_codes) r(new_code) join public.cbs_items c on c.project_id = v.project_id and c.deleted_at is null and lower(c.code) = lower(r.new_code)) then
    raise exception 'code_taken' using errcode = '23505';
  end if;
  update public.cbs_items c set code = r.new_code from unnest(v_recode_ids, v_recode_codes) r(id, new_code) where r.id = c.id;
  get diagnostics v_moved = row_count;

  -- статьи и суммы версии
  v_res := public.import_budget(p_version, v_items);
  update public.cbs_items i
     -- в новом файле второго названия может не быть (у разделов) — прежнее остаётся
     set alt_name = coalesce(nullif(left(btrim(coalesce(x ->> 'alt_name', '')), 300), ''), i.alt_name),
         source_code = nullif(left(btrim(coalesce(x ->> 'source_code', '')), 40), '')
    from jsonb_array_elements(v_items) x
   where i.project_id = v.project_id and i.deleted_at is null and lower(i.code) = lower(btrim(x ->> 'code'));

  -- граница закрытых месяцев
  if p_payload ? 'closed_through' then
    insert into public.budget_settings (project_id, tenant_id, closed_through, updated_by)
    values (v.project_id, v.tenant_id, v_closed, auth.uid())
    on conflict (project_id) do update set closed_through = excluded.closed_through, updated_at = now(), updated_by = auth.uid();
  end if;
  v_closed := private.budget_closed_through(v.project_id);

  -- факт
  if coalesce((p_payload ->> 'replace_actuals')::boolean, false) then
    update public.budget_actuals set deleted_at = now() where project_id = v.project_id and source = 'lookahead_import' and deleted_at is null;
  end if;
  n := 0;
  for r in select * from jsonb_array_elements(v_actuals) loop
    n := n + 1;
    select id into v_item from public.cbs_items where project_id = v.project_id and lower(code) = lower(btrim(coalesce(r ->> 'item_code', ''))) and deleted_at is null;
    v_month := date_trunc('month', nullif(r ->> 'month', '')::date)::date;
    v_amount := private.budget_money(nullif(r ->> 'amount', '')::numeric);
    if v_item is null or v_month is null then raise exception 'row_invalid:%', n using errcode = '22023'; end if;
    continue when v_amount = 0;
    insert into public.budget_actuals (tenant_id, project_id, item_id, doc_type, doc_date, amount, note, source, created_by)
    values (v.tenant_id, v.project_id, v_item, 'other', (v_month + interval '1 month' - interval '1 day')::date, v_amount,
            'Перенесено из Excel', 'lookahead_import', auth.uid());
    v_act := v_act + 1;
  end loop;

  -- прогноз: у статей из файла прежний прогноз открытых месяцев заменяется
  delete from public.budget_forecast f
   using public.cbs_items i
   where f.item_id = i.id and i.project_id = v.project_id and f.month > coalesce(v_closed, '-infinity'::date)
     and lower(i.code) in (select lower(btrim(x ->> 'code')) from jsonb_array_elements(v_items) x);
  n := 0;
  for r in select * from jsonb_array_elements(v_forecast) loop
    n := n + 1;
    select id into v_item from public.cbs_items where project_id = v.project_id and lower(code) = lower(btrim(coalesce(r ->> 'item_code', ''))) and deleted_at is null;
    v_month := date_trunc('month', nullif(r ->> 'month', '')::date)::date;
    v_amount := private.budget_money(nullif(r ->> 'amount', '')::numeric);
    if v_item is null or v_month is null or v_amount < 0 then raise exception 'row_invalid:%', n using errcode = '22023'; end if;
    continue when v_amount = 0 or v_month <= coalesce(v_closed, '-infinity'::date);
    insert into public.budget_forecast (item_id, month, tenant_id, project_id, amount, updated_by)
    values (v_item, v_month, v.tenant_id, v.project_id, v_amount, auth.uid())
    on conflict (item_id, month) do update set amount = public.budget_forecast.amount + excluded.amount, updated_at = now();
    v_fc := v_fc + 1;
  end loop;

  -- статьи, которых нет в новом файле: из черновика и прогноза убираются, а сама статья удаляется, только если на неё
  -- ничего не ссылается; иначе остаётся со своим кодом (занятый код получает «-old»)
  for i in 1 .. coalesce(array_length(v_missing_ids, 1), 0) loop
    v_item := v_missing_ids[i];
    if v_remove then
      delete from public.budget_amounts where version_id = v.id and item_id = v_item;
      delete from public.budget_forecast where item_id = v_item and month > coalesce(v_closed, '-infinity'::date);
      if not exists (select 1 from public.cbs_items where parent_id = v_item and deleted_at is null)
         and not exists (select 1 from public.budget_commitments where item_id = v_item and deleted_at is null)
         and not exists (select 1 from public.budget_actuals where item_id = v_item and deleted_at is null)
         and not exists (select 1 from public.budget_etc where item_id = v_item)
         and not exists (select 1 from public.activity_budgets where item_id = v_item)
         and not exists (select 1 from public.ffe_contracts where cbs_item_id = v_item)
         and not exists (select 1 from public.material_requests where cbs_item_id = v_item)
         and not exists (select 1 from public.material_request_lines where cbs_item_id = v_item)
         and not exists (select 1 from public.budget_amounts where item_id = v_item and version_id <> v.id and amount > 0) then
        delete from public.budget_forecast where item_id = v_item;
        update public.cbs_items set deleted_at = now(), code = left(v_missing_codes[i], 30) || '~' || left(v_item::text, 8) where id = v_item;
        v_removed := v_removed + 1;
        continue;
      end if;
    end if;
    v_code := v_missing_codes[i];
    if exists (select 1 from public.cbs_items where project_id = v.project_id and deleted_at is null and lower(code) = lower(v_code)) then
      v_code := left(v_code, 30) || '-old';
      if exists (select 1 from public.cbs_items where project_id = v.project_id and deleted_at is null and lower(code) = lower(v_code)) then
        v_code := left(v_missing_codes[i], 26) || '-' || right(v_item::text, 8);
      end if;
    end if;
    update public.cbs_items set code = v_code, sort = 100000 + sort where id = v_item;
    v_kept := v_kept || v_code;
  end loop;

  return v_res || jsonb_build_object('actuals', v_act, 'forecast', v_fc, 'closed_through', v_closed,
                                     'recoded', v_moved, 'removed', v_removed, 'kept', to_jsonb(v_kept));
end;
$$;

revoke execute on function public.import_budget_lookahead(uuid, jsonb) from public, anon;
grant execute on function public.import_budget_lookahead(uuid, jsonb) to authenticated;
