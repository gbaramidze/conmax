-- Форматированный текст в досках: описание карточки и комментарии редактируются визуальным редактором (Tiptap).
-- Документ редактора хранится рядом с простым текстом: description / body остаются как есть — по ним сервер ищет
-- @упоминания (private.board_mentions), собирает текст уведомлений, ищет ИИ-помощник (MCP). Клиент пишет оба поля
-- разом; если простой текст поменяли без документа (автоматизация, старый клиент), документ сбрасывается,
-- чтобы на экране не остался прежний текст.

alter table public.board_cards
  add column description_doc jsonb
    constraint board_cards_description_doc_size check (description_doc is null or pg_column_size(description_doc) <= 262144);
alter table public.board_comments
  add column body_doc jsonb
    constraint board_comments_body_doc_size check (body_doc is null or pg_column_size(body_doc) <= 131072);

grant insert (description_doc), update (description_doc) on public.board_cards to authenticated;
grant insert (body_doc), update (body_doc) on public.board_comments to authenticated;

create or replace function private.board_cards_doc_sync()
returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.description is distinct from old.description and new.description_doc is not distinct from old.description_doc then
    new.description_doc := null;
  end if;
  return new;
end;
$$;
create trigger board_cards_doc_sync before update of description on public.board_cards
  for each row execute function private.board_cards_doc_sync();

create or replace function private.board_comments_doc_sync()
returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.body is distinct from old.body and new.body_doc is not distinct from old.body_doc then
    new.body_doc := null;
  end if;
  return new;
end;
$$;
create trigger board_comments_doc_sync before update of body on public.board_comments
  for each row execute function private.board_comments_doc_sync();

-- Копия карточки переносит и оформление описания (последняя версия функции — миграция 141)
create or replace function public.board_card_copy(p_card uuid, p_list uuid, p_title text, p_position double precision,
                                                  p_keep_checklists boolean default true, p_keep_labels boolean default true,
                                                  p_keep_members boolean default true)
returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  c public.board_cards;
  v_id uuid;
  cl record;
  v_cl uuid;
begin
  select * into c from public.board_cards where id = p_card;
  if not found then raise exception 'card_not_found' using errcode = 'P0001'; end if;

  insert into public.board_cards (board_id, list_id, title, description, description_doc, position, start_date, due_at, due_done, cover, completed, visibility)
  values (c.board_id, p_list, coalesce(nullif(btrim(p_title), ''), c.title), c.description, c.description_doc, p_position, c.start_date, c.due_at, c.due_done, c.cover, c.completed, c.visibility)
  returning id into v_id;

  if c.visibility = 'selected' then
    insert into public.board_card_viewers (card_id, user_id, board_id)
    select v_id, user_id, board_id from public.board_card_viewers where card_id = p_card and user_id is distinct from auth.uid();
    -- прежний автор тоже видит копию
    if c.created_by is not null and c.created_by is distinct from auth.uid() then
      insert into public.board_card_viewers (card_id, user_id, board_id) values (v_id, c.created_by, c.board_id) on conflict do nothing;
    end if;
  end if;
  if p_keep_labels then
    insert into public.board_card_labels (card_id, label_id, board_id)
    select v_id, label_id, board_id from public.board_card_labels where card_id = p_card;
  end if;
  if p_keep_members then
    insert into public.board_card_members (card_id, user_id, board_id)
    select v_id, user_id, board_id from public.board_card_members where card_id = p_card;
  end if;
  if p_keep_checklists then
    for cl in select * from public.board_checklists where card_id = p_card order by position loop
      insert into public.board_checklists (board_id, card_id, title, position) values (c.board_id, v_id, cl.title, cl.position)
      returning id into v_cl;
      insert into public.board_checklist_items (board_id, card_id, checklist_id, title, done, position)
      select c.board_id, v_id, v_cl, title, done, position from public.board_checklist_items where checklist_id = cl.id;
    end loop;
  end if;
  return v_id;
end;
$$;
