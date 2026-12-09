-- Заметка с площадки: в первый час автор может перевыбрать место (этаж, помещение), если ошибся при съёмке.
-- Место заметки хранится в трёх местах — comments.entity_id, field_notes.location_id и attachments.entity_id фото, —
-- поэтому меняем их вместе одной функцией. Точку на схеме сбрасываем: она стояла на схеме старого места.

create or replace function public.set_field_note_location(p_comment uuid, p_location uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  n    record;
begin
  if v_me is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  select f.project_id, f.author_id, f.location_id, cm.created_at into n
    from public.field_notes f join public.comments cm on cm.id = f.comment_id
   where f.comment_id = p_comment and f.tenant_id = private.tenant_id() and cm.deleted_at is null;
  if not found or not private.can_see_project(n.project_id) then
    raise exception 'note not found' using errcode = '42501';
  end if;
  if n.author_id <> v_me then
    raise exception 'only the author can move a note' using errcode = '42501';
  end if;
  if n.created_at < now() - interval '1 hour' then
    raise exception 'note edit window closed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.locations l where l.id = p_location and l.project_id = n.project_id) then
    raise exception 'location not found' using errcode = '42501';
  end if;
  if p_location = n.location_id then
    return;
  end if;

  update public.comments    set entity_id = p_location where id = p_comment;
  update public.attachments set entity_id = p_location where comment_id = p_comment and entity_type = 'location';
  update public.field_notes
     set location_id = p_location, scheme_file_id = null, scheme_version_id = null, scheme_x = null, scheme_y = null
   where comment_id = p_comment;
  -- автор следит за новым местом, как если бы сразу написал туда
  perform private.add_watcher('location', p_location, v_me, 'participant');
end;
$$;

revoke execute on function public.set_field_note_location(uuid, uuid) from public, anon;
grant  execute on function public.set_field_note_location(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
