-- Заметка с площадки: автор может поправить текст в течение часа после создания, потом заметка «застывает».
-- Обычные комментарии автор правит без ограничения, как и раньше. Смена адресата и статуса идёт своими RPC и сюда не относится.

create or replace function private.comments_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.tenant_id  := private.tenant_id();
    new.author_id  := auth.uid();
    new.project_id := private.entity_project_id(new.entity_type, new.entity_id);
    if new.project_id is null then
      raise exception 'entity not found' using errcode = '23503';
    end if;
  else
    -- Удалённый комментарий не возвращается и не правится
    if old.deleted_at is not null and (new.deleted_at is null or new.body is distinct from old.body) then
      raise exception 'comment is deleted' using errcode = '42501';
    end if;
    -- Текст правит только автор; модератор (comment.delete.any) может лишь скрыть комментарий
    if new.body is distinct from old.body then
      if old.author_id <> auth.uid() then
        raise exception 'only the author can edit a comment' using errcode = '42501';
      end if;
      -- Заметку с площадки — только первый час: на неё уже могли отреагировать, задним числом её не переписывают
      if old.is_note and old.created_at < now() - interval '1 hour' then
        raise exception 'note edit window closed' using errcode = '42501';
      end if;
      new.edited_at := now();
    end if;
  end if;

  -- Производные поля считаем на сервере: клиенту не доверяем
  new.body_text := coalesce((
    select string_agg(t #>> '{}', ' ') from (
      select t from jsonb_path_query(new.body, 'strict $.**.text') t
      union all
      select to_jsonb('@' || (m #>> '{attrs,label}')) from jsonb_path_query(new.body, 'strict $.** ? (@.type == "mention")') m
    ) s
  ), '');

  new.mentions := coalesce((
    select jsonb_agg(jsonb_build_object('type', 'user', 'id', u.id))
    from (
      select distinct (m #>> '{attrs,id}') as uid
      from jsonb_path_query(new.body, 'strict $.** ? (@.type == "mention")') m
      where (m #>> '{attrs,id}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ) x
    join public.users u on u.id = x.uid::uuid and u.tenant_id = new.tenant_id
  ), '[]');

  return new;
end;
$$;

notify pgrst, 'reload schema';
