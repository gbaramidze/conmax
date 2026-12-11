-- Доски: исполнитель у пункта чек-листа.
--
-- `board_checklist_items.assignee_id` — человек, который выполняет пункт. Если исполнитель выбран, отметить пункт
-- выполненным и снять отметку может только он; без исполнителя — все, кто может править карточку, как раньше.
--  • Исполнителем может быть тот, кто видит доску (участник или гость). Если он не видит саму карточку, он становится её
--    участником — по тем же правилам, что и при добавлении участника (гостя зовёт только участник доски, в скрытую
--    карточку постороннего — только автор), но без отдельного «Вас добавили в карточку».
--  • Сменить или снять исполнителя, когда он уже выбран, может сам исполнитель, автор карточки и тот, кто управляет
--    доской (`board_can_manage`), иначе запрет на отметку обходился бы переназначением на себя.
--  • Если исполнитель потерял доступ к карточке (убрали с доски или из карточки), запреты снимаются: пункт можно
--    отметить и переназначить, иначе он навсегда остался бы ничьим.
--  • Исполнителю приходит уведомление «назначено» (assigned) через общий конвейер (колокольчик, push, письмо).
-- Копия карточки (`board_card_copy`) исполнителей не переносит.
-- См. docs: 04-modules/28-boards.md.

alter table public.board_checklist_items
  add column assignee_id uuid references public.users(id) on delete set null;
create index on public.board_checklist_items (assignee_id) where assignee_id is not null;

grant insert (assignee_id), update (assignee_id) on public.board_checklist_items to authenticated;

-- Видит ли исполнитель пункта карточку сейчас (доску и саму карточку)
create or replace function private.board_checklist_assignee_active(p_card uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.board_cards c
     where c.id = p_card
       and private.board_user_can_view(c.board_id, p_user)
       and private.board_card_user_visible(c.board_id, c.id, c.created_by, p_user)
  );
$$;
revoke execute on function private.board_checklist_assignee_active(uuid, uuid) from public, anon, authenticated;

-- Проверки: кто отмечает пункт, кто меняет исполнителя, кого можно назначить
create or replace function private.board_checklist_items_assignee() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_me    uuid := auth.uid();
  v_owner uuid;
  c       record;
begin
  select id, board_id, created_by into c from public.board_cards where id = new.card_id;

  -- отметить / снять отметку — только исполнитель (по исполнителю до изменения: нельзя в одном запросе взять пункт себе и отметить)
  v_owner := case when tg_op = 'INSERT' then new.assignee_id else old.assignee_id end;
  if v_me is not null and v_owner is not null and v_owner <> v_me
     and ((tg_op = 'INSERT' and new.done) or (tg_op = 'UPDATE' and new.done is distinct from old.done))
     and private.board_checklist_assignee_active(new.card_id, v_owner) then
    raise exception 'only_assignee_checks_item' using errcode = 'P0001';
  end if;

  -- сменить или снять выбранного исполнителя — он сам, автор карточки или управляющий доской
  if tg_op = 'UPDATE' and new.assignee_id is distinct from old.assignee_id
     and v_me is not null and old.assignee_id is not null and old.assignee_id <> v_me
     and v_me is distinct from c.created_by
     and not private.board_can_manage(new.board_id)
     and private.board_checklist_assignee_active(new.card_id, old.assignee_id) then
    raise exception 'only_assignee_or_author_reassigns' using errcode = 'P0001';
  end if;

  -- новый исполнитель видит доску; если не видит карточку — становится её участником (проверки участника карточки сработают там)
  if new.assignee_id is not null and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id) then
    if not private.board_user_can_view(new.board_id, new.assignee_id) then
      raise exception 'user_cannot_view_board' using errcode = 'P0001';
    end if;
    if not private.board_card_user_visible(new.board_id, new.card_id, c.created_by, new.assignee_id) then
      perform set_config('buildos.board_quiet_join', 'on', true);
      insert into public.board_card_members (card_id, user_id, board_id, tenant_id)
      values (new.card_id, new.assignee_id, new.board_id, new.tenant_id)
      on conflict do nothing;
      perform set_config('buildos.board_quiet_join', '', true);
    end if;
  end if;
  return new;
end;
$$;
create trigger board_checklist_items_assignee before insert or update of done, assignee_id on public.board_checklist_items
  for each row execute function private.board_checklist_items_assignee();

-- Уведомление новому исполнителю (себе не уведомляем — это делает private.notify)
create or replace function private.board_checklist_items_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.assignee_id is not null and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id) then
    perform private.notify(new.assignee_id, 'board_card', new.card_id, 'assigned', 'high', 'assigned',
                           'Вам назначили пункт чек-листа «' || left(regexp_replace(new.title, '\s+', ' ', 'g'), 140)
                           || '» (' || private.board_actor_name() || ')');
  end if;
  return null;
end;
$$;
create trigger board_checklist_items_notify after insert or update of assignee_id on public.board_checklist_items
  for each row execute function private.board_checklist_items_notify();
