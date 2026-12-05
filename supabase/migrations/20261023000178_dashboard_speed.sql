-- Скорость обзора проекта (project_dashboard) и «Разреза здания» на больших проектах.
-- После импорта сводки по этажам у RTG1 стало ~1 700 работ, и обзор проекта падал по таймауту (57014): права
-- (RLS work_items → can_see_project / can_see_internal, work_progress → снова work_items) проверялись на каждой строке,
-- а кривая «план/факт» пересчитывала факт отдельно для каждой пары «неделя × работа».
-- Теперь progress_items проверяет права один раз на проект (те же правила, что в RLS work_items и work_checks),
-- а утверждённый факт отдаёт approved_progress одним проходом.

-- ---------------------------------------------------------------------------
-- Позиции с весами и долями выполнения. Права вызывающего — как в RLS:
--   work_items: своя организация-арендатор, проект виден, и (внутренний участник или работа своей организации-подрядчика);
--   work_checks (сверки): только внутренним — внешнему все позиции «не проверено».
-- p — принято, pr — заявлено (с ожидающим), pv — проверено независимо; всё как доля позиции 0..1
-- ---------------------------------------------------------------------------
create or replace function private.progress_items(p_project uuid)
returns table (
  id uuid, location_id uuid, location_path text, discipline_id uuid, contractor_org_id uuid,
  planned_start date, planned_finish date, planned_qty numeric,
  w numeric, p numeric, pr numeric, pv numeric, verification text)
language sql stable security definer set search_path = '' as $$
  with acc as materialized (
    select private.tenant_id() as tenant,
           private.can_see_project(p_project) as see,
           private.can_see_internal(p_project) as internal,
           private.my_org_id() as org
  ), wi as materialized (
    select w.id, w.location_id, w.location_path, w.discipline_id, w.contractor_org_id,
           w.planned_start, w.planned_finish, w.planned_qty, w.weight
      from public.work_items w, acc
     where w.project_id = p_project and w.tenant_id = acc.tenant and acc.see
       and w.deleted_at is null and w.status = 'active' and w.planned_qty > 0
       and (acc.internal or (w.contractor_org_id is not null and w.contractor_org_id = acc.org))
  ), pr as (
    select wp.work_item_id,
           coalesce(sum(wp.qty) filter (where wp.approved_at is not null), 0) as done_qty,
           coalesce(sum(wp.qty) filter (where wp.approved_at is null), 0) as pending_qty
      from public.work_progress wp
      join wi on wi.id = wp.work_item_id
     group by wp.work_item_id
  ), ck as (
    select distinct on (c.work_item_id) c.work_item_id, c.verdict, c.independent, c.resolution, c.observed_qty
      from public.work_checks c
      join wi on wi.id = c.work_item_id
      cross join acc
     where acc.internal and c.tenant_id = acc.tenant
     order by c.work_item_id, c.checked_at desc, c.id desc
  ), base as (
    select wi.*, coalesce(pr.done_qty, 0) as done_qty, coalesce(pr.pending_qty, 0) as pending_qty,
           case when ck.work_item_id is null then 'unchecked'
                when ck.verdict = 'match' and ck.independent or ck.resolution = 'accept_observed' then 'verified'
                when ck.verdict = 'match' then 'unchecked'
                when ck.resolution is not null then 'accepted'
                else 'disputed' end as verification,
           case when ck.work_item_id is not null and (ck.verdict = 'match' and ck.independent or ck.resolution = 'accept_observed')
                then greatest(least(coalesce(pr.done_qty, 0) + coalesce(pr.pending_qty, 0), ck.observed_qty), 0)
                else 0 end as verified_qty
      from wi
      left join pr on pr.work_item_id = wi.id
      left join ck on ck.work_item_id = wi.id
  ), avgw as (select avg(weight) as a from base where weight is not null)
  select b.id, b.location_id, b.location_path, b.discipline_id, b.contractor_org_id, b.planned_start, b.planned_finish, b.planned_qty,
         coalesce(b.weight, (select a from avgw), 1),
         least(1, greatest(0, b.done_qty / b.planned_qty)),
         least(1, greatest(0, (b.done_qty + b.pending_qty) / b.planned_qty)),
         least(1, greatest(0, b.verified_qty / b.planned_qty)),
         b.verification
    from base b;
$$;

-- Утверждённый факт по позициям, которые видит вызывающий (те же правила, что у progress_items) — для кривой «план/факт».
create or replace function private.approved_progress(p_project uuid)
returns table (work_item_id uuid, entry_date date, qty numeric)
language sql stable security definer set search_path = '' as $$
  select wp.work_item_id, wp.entry_date, wp.qty
    from public.work_progress wp
    join private.progress_items(p_project) i on i.id = wp.work_item_id
   where wp.approved_at is not null;
$$;

revoke all on function private.approved_progress(uuid) from public;
grant execute on function private.approved_progress(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Сводка для главной проекта — изменена только «динамика» (series)
-- ---------------------------------------------------------------------------
create or replace function public.project_dashboard(p_project uuid) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_internal   boolean;
  v_stale_days integer;
  v_totals     jsonb;
  v_plan       jsonb;
  v_loc        jsonb;
  v_disc       jsonb;
  v_con        jsonb;
  v_series     jsonb;
  v_attn       jsonb;
  v_forecast   jsonb := 'null';
  v_now        numeric;
  v_before     numeric;
  v_rate       numeric;
  v_cover      numeric;
begin
  if auth.uid() is null or not private.can_see_project(p_project) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  v_internal := private.can_see_internal(p_project);
  select coalesce((settings ->> 'walk_stale_days')::integer, 7) into v_stale_days from public.projects where id = p_project;

  -- итоги
  select jsonb_build_object(
           'items',        count(*),
           'items_done',   count(*) filter (where p >= 1),
           'percent',      round(100 * sum(w * p) / nullif(sum(w), 0), 1),
           'reported',     round(100 * sum(w * pr) / nullif(sum(w), 0), 1),
           'verified',     round(100 * sum(w * pv) / nullif(sum(w), 0), 1),
           'verified_share', round(100 * sum(w * pv) / nullif(sum(w * pr), 0), 1),
           'weights_set',  (select count(*) > 0 from public.work_items x
                             where x.project_id = p_project and x.weight is not null and x.status = 'active' and x.deleted_at is null),
           'states', jsonb_build_object(
              'verified',  count(*) filter (where pr > 0 and verification = 'verified'),
              'accepted',  count(*) filter (where pr > 0 and verification = 'accepted'),
              'disputed',  count(*) filter (where pr > 0 and verification = 'disputed'),
              'unchecked', count(*) filter (where pr > 0 and verification = 'unchecked')))
    into v_totals
    from private.progress_items(p_project);

  -- план на сегодня по позициям со сроками
  select jsonb_build_object(
           'coverage', round(100 * coalesce(sum(w) filter (where dated), 0) / nullif(sum(w), 0), 0),
           'plan',     round(100 * sum(w * share) filter (where dated) / nullif(sum(w) filter (where dated), 0), 1),
           'fact',     round(100 * sum(w * p)     filter (where dated) / nullif(sum(w) filter (where dated), 0), 1))
    into v_plan
    from (select i.w, i.p,
                 (i.planned_start is not null and i.planned_finish is not null and i.planned_finish >= i.planned_start) as dated,
                 case when i.planned_start is null or i.planned_finish is null then 0
                      when current_date <= i.planned_start then 0
                      when current_date >= i.planned_finish then 1
                      else (current_date - i.planned_start)::numeric / (i.planned_finish - i.planned_start) end as share
            from private.progress_items(p_project) i) s;
  v_cover := coalesce((v_plan ->> 'coverage')::numeric, 0);

  -- динамика: 12 точек раз в неделю, последняя — сегодня. Факт по работам считается одним проходом по записям
  -- (раньше — отдельным подзапросом на каждую пару «неделя × работа», на тысячах работ это не укладывалось в таймаут)
  with i as (select * from private.progress_items(p_project)),
       g as (select (current_date - 7 * s)::date as d from generate_series(0, 11) s),
       wp as (select wp.work_item_id, wp.entry_date, wp.qty
                from private.approved_progress(p_project) wp),
       c as (select g.d, wp.work_item_id, sum(wp.qty) as q
               from g join wp on wp.entry_date <= g.d
              group by g.d, wp.work_item_id)
  select coalesce(jsonb_agg(jsonb_build_object('date', s.d, 'fact', s.fact, 'plan', s.plan) order by s.d), '[]') into v_series
    from (
      select g.d,
             round(100 * sum(i.w * least(1, greatest(0, coalesce(c.q, 0) / i.planned_qty))) / nullif(sum(i.w), 0), 1) as fact,
             case when v_cover >= 50 then
               round(100 * sum(i.w * case when i.planned_start is null or i.planned_finish is null or i.planned_finish < i.planned_start then 0
                                          when g.d <= i.planned_start then 0
                                          when g.d >= i.planned_finish then 1
                                          else (g.d - i.planned_start)::numeric / (i.planned_finish - i.planned_start) end)
                           filter (where i.planned_start is not null and i.planned_finish is not null and i.planned_finish >= i.planned_start)
                     / nullif(sum(i.w) filter (where i.planned_start is not null and i.planned_finish is not null and i.planned_finish >= i.planned_start), 0), 1)
             end as plan
        from g
       cross join i
        left join c on c.d = g.d and c.work_item_id = i.id
       group by g.d) s;

  -- прогноз по скорости последних 4 недель
  if jsonb_array_length(v_series) = 12 then
    v_now    := (v_series -> 11 ->> 'fact')::numeric;
    v_before := (v_series -> 7 ->> 'fact')::numeric;
    if v_now is not null and v_before is not null then
      v_rate := (v_now - v_before) / 4;
      v_forecast := jsonb_build_object(
        'rate_per_week', round(v_rate, 2),
        'finish_date', case when v_now >= 100 then to_jsonb(current_date)
                            when v_rate > 0 and (100 - v_now) / v_rate * 7 < 1825
                              then to_jsonb((current_date + ceil((100 - v_now) / v_rate * 7)::integer))
                            else 'null'::jsonb end);
    end if;
  end if;

  -- по месту: корпуса, секции, этажи (помещения не раскрываем)
  select coalesce(jsonb_agg(jsonb_build_object(
           'path', l.path::text, 'name', l.name, 'kind', l.kind, 'depth', array_length(string_to_array(l.path::text, '.'), 1),
           'items', b.items, 'percent', b.pct, 'reported', b.pct_rep) order by l.path), '[]')
    into v_loc
    from (
      select a.apath, count(*) as items,
             round(100 * sum(a.w * a.p) / nullif(sum(a.w), 0), 1) as pct,
             round(100 * sum(a.w * a.pr) / nullif(sum(a.w), 0), 1) as pct_rep
        from (select i.w, i.p, i.pr,
                     array_to_string((string_to_array(i.location_path, '.'))[1:n], '.') as apath
                from private.progress_items(p_project) i
               cross join lateral generate_series(1, array_length(string_to_array(i.location_path, '.'), 1)) n) a
       group by a.apath) b
    join public.locations l on l.project_id = p_project and l.path::text = b.apath and l.deleted_at is null and l.kind <> 'room';

  -- по направлениям (с поднаправлениями), «без направления» — отдельной строкой
  select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x.sort_key), '[]') into v_disc
    from (
      select d.id as discipline_id, d.parent_id, d.code, d.name, d.color, d.sort as sort_key,
             t.items, t.pct as percent
        from (
          with recursive r(id, anc) as (
            select d0.id, d0.id from public.disciplines d0 where d0.project_id = p_project and d0.deleted_at is null
            union all
            select r.id, d1.parent_id from r join public.disciplines d1 on d1.id = r.anc where d1.parent_id is not null)
          select r.anc as discipline_id, count(*) as items,
                 round(100 * sum(i.w * i.p) / nullif(sum(i.w), 0), 1) as pct
            from private.progress_items(p_project) i join r on r.id = i.discipline_id
           group by r.anc) t
        join public.disciplines d on d.id = t.discipline_id) x;

  -- по подрядчикам
  select coalesce(jsonb_agg(jsonb_build_object(
           'org_id', t.contractor_org_id, 'name', coalesce(o.name, 'Без подрядчика'), 'items', t.items, 'percent', t.pct)
           order by t.pct nulls last), '[]')
    into v_con
    from (select i.contractor_org_id, count(*) as items,
                 round(100 * sum(i.w * i.p) / nullif(sum(i.w), 0), 1) as pct
            from private.progress_items(p_project) i group by i.contractor_org_id) t
    left join public.organizations o on o.id = t.contractor_org_id;

  -- внимание — только внутренним участникам
  if v_internal then
    select jsonb_build_object(
      'discrepancies', jsonb_build_object(
         'minor', (select count(*) from public.work_checks c where c.project_id = p_project and c.verdict = 'minor' and c.resolution is null),
         'major', (select count(*) from public.work_checks c where c.project_id = p_project and c.verdict = 'major' and c.resolution is null)),
      'walks_pending', (select count(*) from public.site_walks w where w.project_id = p_project and w.status = 'submitted'),
      'last_walk_at',  (select max(w.submitted_at) from public.site_walks w where w.project_id = p_project and w.status <> 'draft'),
      'stale_days',    v_stale_days,
      'stale', coalesce((
        select jsonb_agg(jsonb_build_object('path', s.path, 'name', s.name, 'kind', s.kind, 'last_walk', s.last_walk,
                                            'days', case when s.last_walk is null then null
                                                         else floor(extract(epoch from now() - s.last_walk) / 86400) end)
                         order by s.last_walk nulls first, s.path)
        from (
          select * from (
            select l.path::text as path, l.name, l.kind,
                   (select max(w.submitted_at) from public.site_walks w
                     where w.project_id = p_project and w.status <> 'draft'
                       and private.path_in_subtree(l.path::text, w.location_path)) as last_walk
              from public.locations l
             where l.project_id = p_project and l.deleted_at is null
               and exists (select 1 from private.progress_items(p_project) i where i.location_id = l.id and i.p < 1)) q
           where q.last_walk is null or q.last_walk < now() - make_interval(days => v_stale_days)
           order by q.last_walk nulls first, q.path limit 8) s), '[]'),
      'blocked', coalesce((
        select jsonb_agg(jsonb_build_object('code', z.reason_code, 'name', coalesce(rc.name, z.reason_code), 'count', z.n) order by z.n desc)
          from (
            select l.reason_code, count(*) as n
              from (select distinct on (r.work_item_id) r.work_item_id, r.result, r.reason_code
                      from public.site_walk_results r
                      join public.site_walks w on w.id = r.walk_id
                     where w.project_id = p_project and w.status <> 'draft' and w.kind = 'report'
                     order by r.work_item_id, w.submitted_at desc) l
              join private.progress_items(p_project) i on i.id = l.work_item_id
             where l.result = 'blocked'
             group by l.reason_code) z
          left join public.reason_codes rc on rc.code = z.reason_code and rc.tenant_id = private.tenant_id()), '[]'))
    into v_attn;
  end if;

  return jsonb_build_object(
    'totals', v_totals, 'plan', v_plan, 'series', v_series, 'forecast', v_forecast,
    'by_location', v_loc, 'by_discipline', v_disc, 'by_contractor', v_con,
    'attention', v_attn);
end;
$$;
