-- Удаление задач и заявок на закупку (например, созданных для проверки).
--
-- Задачи: право «Удалять задачи» (task.delete) было в каталоге, но удалить задачу было нечем. Теперь его держит и
-- администратор компании; функция task_delete стирает задачу вместе с подзадачами, комментариями, файлами, чек-листами,
-- наблюдателями и уведомлениями. Стирание окончательное: восстановить нельзя.
-- Заявки: новое право компании «Удалять заявки на закупку» (procurement.delete), по умолчанию у администратора.
-- material_request_delete стирает заявку с позициями, согласованиями, запросом цен и предложениями, оплатами,
-- приёмками, файлами, историей и уведомлениями, а обязательства в бюджете, созданные заказом, снимает (deleted_at).
-- Поставщики из справочника остаются: справочник общий для компании.
-- Кто держит procurement.delete, видит заявки проекта (иначе удалять было бы нечего).

-- ---------------------------------------------------------------------------------------------------------------------
-- Право и выдача администратору
-- ---------------------------------------------------------------------------------------------------------------------
insert into public.permissions (code, module, sort, label, tenant_only, external_ok) values
  ('procurement.delete', 'Закупки', 1105, 'Удалять заявки на закупку (например, тестовые) — без возможности восстановить', true, false)
on conflict (code) do nothing;

create or replace function private.seed_admin_delete(p_tenant uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.role_permissions (tenant_id, role_id, permission)
  select r.tenant_id, r.id, p.code
    from public.roles r cross join (values ('task.delete'), ('procurement.delete')) p(code)
   where r.tenant_id = p_tenant and r.scope = 'tenant' and r.code = 'tenant_admin'
  on conflict do nothing;
$$;

do $$
declare t record;
begin
  for t in select id from public.tenants loop perform private.seed_admin_delete(t.id); end loop;
end $$;

-- новым компаниям: права появляются вместе с ролью администратора
create or replace function private.roles_admin_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.scope = 'tenant' and new.code = 'tenant_admin' then perform private.seed_admin_delete(new.tenant_id); end if;
  return null;
end;
$$;
create trigger roles_admin_delete after insert on public.roles for each row execute function private.roles_admin_delete();

-- ---------------------------------------------------------------------------------------------------------------------
-- Кто видит заявку: + держатели procurement.delete (не внешние)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function private.user_can_see_request(p_user uuid, p_request uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.material_requests r
      join public.users u on u.id = p_user and u.tenant_id = r.tenant_id and u.status <> 'blocked'
     where r.id = p_request and r.deleted_at is null
       and (r.requested_by = p_user
            or r.manager_id = p_user
            or exists (select 1 from public.material_request_approvals a where a.request_id = r.id and a.user_id = p_user)
            or (not u.is_external and private.user_has_tenant_permission(p_user, r.tenant_id, 'procurement.manage'))
            or (not u.is_external and private.user_holds(p_user, array['buyer', 'procurement_head', 'accountant', 'finance_director', 'projects_director', 'storekeeper', 'owner']))
            or (not u.is_external and private.user_has_pay_role(p_user, 'director'))
            or (not u.is_external and private.user_has_project_permission(p_user, r.project_id, 'procurement.delete'))
            or (not u.is_external and private.user_can_see_project(p_user, r.project_id)
                and (private.user_has_project_permission(p_user, r.project_id, 'procurement.view')
                     or private.user_has_project_permission(p_user, r.project_id, 'procurement.request')
                     or private.user_has_project_permission(p_user, r.project_id, 'procurement.approve'))))
  );
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Удаление задачи (с подзадачами)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.task_delete(p_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  t     public.tasks;
  v_ids uuid[];
begin
  select * into t from public.tasks where id = p_id and tenant_id = private.tenant_id();
  if not found or not private.task_visible(t.project_id, t.assignee_id, t.reporter_id, t.organization_id, t.visibility) then
    raise exception 'task_not_found' using errcode = 'P0002';
  end if;
  if not private.has_project_permission(t.project_id, 'task.delete') then
    raise exception 'permission denied: task.delete' using errcode = '42501';
  end if;

  with recursive down as (
    select id from public.tasks where id = t.id
    union all
    select c.id from public.tasks c join down on c.parent_id = down.id
  )
  select array_agg(id) into v_ids from down;

  delete from public.attachments    where entity_type = 'task' and entity_id = any(v_ids);
  delete from public.comments       where entity_type = 'task' and entity_id = any(v_ids);
  delete from public.checklists     where entity_type = 'task' and entity_id = any(v_ids);
  delete from public.document_links where entity_type = 'task' and entity_id = any(v_ids);
  delete from public.entity_images  where entity_type = 'task' and entity_id = any(v_ids);
  delete from public.watchers       where entity_type = 'task' and entity_id = any(v_ids);
  delete from public.notifications  where entity_type = 'task' and entity_id = any(v_ids);
  delete from public.entity_events  where entity_type = 'task' and entity_id = any(v_ids);
  delete from public.tasks          where id = any(v_ids);
  return coalesce(array_length(v_ids, 1), 0);
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Удаление заявки на закупку
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.material_request_delete(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r      public.material_requests;
  v_rfqs uuid[];
begin
  select * into r from public.material_requests where id = p_id and tenant_id = private.tenant_id();
  if not found then raise exception 'request_not_found' using errcode = 'P0002'; end if;
  if not private.has_project_permission(r.project_id, 'procurement.delete') then
    raise exception 'permission denied: procurement.delete' using errcode = '42501';
  end if;
  select coalesce(array_agg(id), '{}') into v_rfqs from public.rfqs where request_id = r.id;

  -- обязательства, которые заказ записал в бюджет
  update public.budget_commitments
     set deleted_at = now()
   where project_id = r.project_id and deleted_at is null
     and (id = r.commitment_id
          or note = 'По заявке ' || r.key
          or note in (select 'По запросу цен ' || q.key from public.rfqs q where q.id = any(v_rfqs)));

  delete from public.attachments    where (entity_type = 'material_request' and entity_id = r.id) or (entity_type = 'rfq' and entity_id = any(v_rfqs));
  delete from public.comments       where (entity_type = 'material_request' and entity_id = r.id) or (entity_type = 'rfq' and entity_id = any(v_rfqs));
  delete from public.document_links where (entity_type = 'material_request' and entity_id = r.id) or (entity_type = 'rfq' and entity_id = any(v_rfqs));
  delete from public.watchers       where (entity_type = 'material_request' and entity_id = r.id) or (entity_type = 'rfq' and entity_id = any(v_rfqs));
  delete from public.notifications  where (entity_type = 'material_request' and entity_id = r.id) or (entity_type = 'rfq' and entity_id = any(v_rfqs));
  delete from public.entity_events
   where (entity_type = 'material_request' and entity_id = r.id)
      or (entity_type = 'rfq' and entity_id = any(v_rfqs))
      or (entity_id = r.project_id and event_type like 'request\_%'
          and (changes ->> 'request_id' = r.id::text or (changes ->> 'request_id' is null and changes ->> 'key' = r.key)));

  delete from public.rfqs where id = any(v_rfqs);
  delete from public.material_requests where id = r.id;  -- позиции, согласования, оплаты, приёмки — каскадом
end;
$$;

revoke execute on function public.task_delete(uuid), public.material_request_delete(uuid) from public, anon;
grant execute on function public.task_delete(uuid), public.material_request_delete(uuid) to authenticated;
