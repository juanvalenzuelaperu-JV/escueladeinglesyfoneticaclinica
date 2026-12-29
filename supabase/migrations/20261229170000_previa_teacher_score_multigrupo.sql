-- Previa: sincronizar ediciones manuales entre asignaciones del mismo examen compartido.
-- Reemplaza la función transaccional; no se ejecuta automáticamente.
begin;

CREATE OR REPLACE FUNCTION public.teacher_apply_score_changes(p_teacher_code text, p_changes jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_state jsonb;
  v_change jsonb;
  v_group jsonb;
  v_event jsonb;
  v_assignment jsonb;
  v_exam jsonb;
  v_exam_id text;
  v_student text;
  v_group_id text;
  v_assignment_id text;
  v_event_id text;
  v_operation_id text;
  v_new_score numeric;
  v_previous_score numeric;
  v_action text;
  v_result jsonb := '[]'::jsonb;
  v_result_entry jsonb;
  v_grade_map jsonb;
  v_event_type text;
  v_event_name text;
  v_event_date text;
  v_unlock jsonb;
  v_horario text;
  v_match text[];
  v_start_hour integer;
  v_start_minute integer;
  v_end_hour integer;
  v_end_minute integer;
  v_start_total integer;
  v_end_total integer;
  v_now_total integer;
  v_link record;
  v_link_previous_score numeric;
  v_link_grade_map jsonb;
begin
  if p_teacher_code is null or length(trim(p_teacher_code)) = 0 then
    raise exception 'Docente no identificado.';
  end if;
  if jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) < 1 or jsonb_array_length(p_changes) > 300 then
    raise exception 'Lote de cambios inválido.';
  end if;

  select s.data into v_state
  from public.app_state s
  where s.id='main'
  for update;
  if v_state is null then raise exception 'No existe el estado oficial.'; end if;

  for v_change in select value from jsonb_array_elements(p_changes)
  loop
    v_student := nullif(v_change->>'student_code','');
    v_group_id := nullif(v_change->>'group_id','');
    v_assignment_id := nullif(v_change->>'assignment_id','');
    v_event_id := nullif(v_change->>'event_id','');
    v_operation_id := nullif(v_change->>'operation_id','');

    if v_student is null or v_group_id is null or v_assignment_id is null or v_event_id is null or v_operation_id is null then
      raise exception 'Faltan identificadores de una calificación.';
    end if;

    if exists(select 1 from public.teacher_student_score_attempts a where a.operation_id=v_operation_id) then
      v_result := v_result || jsonb_build_array(jsonb_build_object('operation_id',v_operation_id,'status','already_recorded'));
      continue;
    end if;

    select g into v_group
    from jsonb_array_elements(coalesce(v_state->'groups','[]'::jsonb)) g
    where g->>'id'=v_group_id
      and g->>'teacherCode'=p_teacher_code
      and coalesce(g->>'cerrado','false') <> 'true'
      and coalesce(g->'studentCodes','[]'::jsonb) ? v_student
    limit 1;
    if v_group is null then
      raise exception 'No tienes autorización para modificar notas de este alumno o grupo.';
    end if;

    select ev into v_event
    from jsonb_each(coalesce(v_state->'calendarEvents','{}'::jsonb)) ce
    cross join lateral jsonb_array_elements(ce.value) ev
    where ev->>'id'=v_event_id
      and ev->>'grupoId'=v_group_id
      and ev->>'tipo' in ('class_participation','online_workbook','online_homework','readers','writing','speaking','final_exam')
    limit 1;
    if v_event is null then
      raise exception 'La evaluación ya no coincide con la calendarización oficial.';
    end if;

    v_event_type := v_event->>'tipo';
    v_event_name := coalesce(v_event->>'nombre',v_event_type);

    select ce.key into v_event_date
    from jsonb_each(coalesce(v_state->'calendarEvents','{}'::jsonb)) ce
    cross join lateral jsonb_array_elements(ce.value) ev
    where ev->>'id'=v_event_id and ev->>'grupoId'=v_group_id
    limit 1;

    -- Class Participation y Speaking: solo durante el horario de clase
    -- o mediante un desbloqueo vigente y específico de Coordinación.
    if v_event_type in ('class_participation','speaking') then
      select u into v_unlock
      from jsonb_array_elements(coalesce(v_state->'eventUnlocks','[]'::jsonb)) u
      where u->>'grupoId'=v_group_id
        and u->>'fecha'=v_event_date
        and u->>'tipo'=v_event_type
        and coalesce(u->>'eventId','')=v_event_id
        and nullif(u->>'expiresAt','')::timestamptz > clock_timestamp()
      order by nullif(u->>'expiresAt','')::timestamptz desc
      limit 1;

      if v_unlock is null then
        if v_event_date <> to_char(clock_timestamp() at time zone 'America/Lima','YYYY-MM-DD') then
          raise exception 'El horario de esta clase terminó. Se requiere un desbloqueo aprobado por Coordinación Académica.';
        end if;

        v_horario := coalesce(v_group->>'horario','');
        v_match := regexp_match(
          lower(regexp_replace(v_horario, '[ .]', '', 'g')),
          '([0-9]{1,2}):([0-9]{2})(am|pm)?(a|to|-)([0-9]{1,2}):([0-9]{2})(am|pm)?'
        );
        if v_match is null then
          raise exception 'No se pudo interpretar el horario oficial del grupo.';
        end if;

        v_start_hour := v_match[1]::integer;
        v_start_minute := v_match[2]::integer;
        v_end_hour := v_match[5]::integer;
        v_end_minute := v_match[6]::integer;

        if v_start_hour > 23 or v_end_hour > 23 or v_start_minute > 59 or v_end_minute > 59 then
          raise exception 'El horario oficial del grupo no es válido.';
        end if;

        if v_start_hour <= 12 and v_match[3]='pm' and v_start_hour > 0 and v_start_hour < 12 then
          v_start_hour := v_start_hour + 12;
        elsif v_start_hour=12 and v_match[3]='am' then
          v_start_hour := 0;
        elsif v_start_hour <= 12 and v_match[3] is null and v_match[7]='pm' and v_start_hour > 0 and v_start_hour < 12 then
          v_start_hour := v_start_hour + 12;
        elsif v_start_hour <= 12 and v_match[3] is null and v_match[7] is null and v_end_hour > 12 and v_start_hour > 0 and v_start_hour < 12 then
          v_start_hour := v_start_hour + 12;
        end if;

        if v_end_hour <= 12 and v_match[7]='pm' and v_end_hour < 12 then
          v_end_hour := v_end_hour + 12;
        elsif v_end_hour=12 and v_match[7]='am' then
          v_end_hour := 0;
        elsif v_end_hour <= 12 and v_match[7] is null and v_match[3]='pm' and v_end_hour < 12 then
          v_end_hour := v_end_hour + 12;
        end if;

        v_start_total := v_start_hour * 60 + v_start_minute;
        v_end_total := v_end_hour * 60 + v_end_minute;
        v_now_total :=
          extract(hour from clock_timestamp() at time zone 'America/Lima')::integer * 60
          + extract(minute from clock_timestamp() at time zone 'America/Lima')::integer;

        if v_end_total <= v_start_total then
          raise exception 'El horario oficial del grupo no es válido.';
        end if;
        if v_now_total < v_start_total or v_now_total >= v_end_total then
          raise exception 'La edición de Class Participation y Speaking solo está permitida dentro del horario de clases o mediante desbloqueo aprobado.';
        end if;
      end if;
    end if;

    select a into v_assignment
    from jsonb_array_elements(coalesce(v_state->'assignments','[]'::jsonb)) a
    where a->>'id'=v_assignment_id and a->>'grupoId'=v_group_id
    limit 1;

    if v_assignment is null then
      v_assignment := jsonb_build_object(
        'id',v_assignment_id,'grupoId',v_group_id,
        'criterio',case when v_event_type='online_workbook' then 'online_homework' else v_event_type end,
        'nombre',v_event_name,'fechaInicio',v_event_date,'fechaFin',v_event_date,
        'calendarEventId',v_event_id,'teacherCode',p_teacher_code,'createdBy','calendarizacion'
      );
      v_state := jsonb_set(v_state,'{assignments}',coalesce(v_state->'assignments','[]'::jsonb)||jsonb_build_array(v_assignment),true);
    elsif v_assignment->>'calendarEventId' is not null and v_assignment->>'calendarEventId' <> v_event_id then
      raise exception 'La asignación no corresponde a esta evaluación.';
    elsif v_assignment->>'calendarEventId' is null
      and v_assignment_id <> ('asg_cal_' || regexp_replace(v_event_id,'^cev_',''))
      and left(v_assignment_id,length('asg_' || v_group_id || '_' || v_event_date || '_')) <>
          ('asg_' || v_group_id || '_' || v_event_date || '_') then
      raise exception 'La asignación no coincide con la evaluación calendarizada.';
    end if;

    select e into v_exam
    from jsonb_array_elements(coalesce(v_state->'exams','[]'::jsonb)) e
    where (e->>'grupoId'=v_group_id or coalesce(e->'grupoIds','[]'::jsonb) ? v_group_id)
      and (
        e->>'calendarEventId'=v_event_id
        or e->>'assignmentId'=v_assignment_id
        or coalesce(e->'assignmentIds','{}'::jsonb)->>v_group_id=v_assignment_id
      )
    limit 1;
    v_exam_id := case when v_exam is null then null else v_exam->>'id' end;
    if v_exam_id is not null
      and coalesce(v_exam->>'assignmentId','') <> ''
      and v_exam->>'assignmentId' <> v_assignment_id
      and coalesce(v_exam->'assignmentIds'->>v_group_id,'') <> v_assignment_id then
      raise exception 'La celda y el examen vinculado no comparten la misma asignación oficial.';
    end if;

    v_previous_score := nullif(v_state #>> array['grades',v_student,v_assignment_id],'')::numeric;
    if v_previous_score is null and v_exam_id is not null then
      v_previous_score := nullif(v_state #>> array['examResults',v_exam_id,v_student,'nota'],'')::numeric;
    end if;
    v_new_score := case
      when v_change->'new_score' is null or v_change->'new_score'='null'::jsonb then null
      else (v_change->>'new_score')::numeric
    end;
    if v_new_score is not null and (v_new_score<0 or v_new_score>20) then
      raise exception 'La nota debe estar entre 0 y 20.';
    end if;

    if v_new_score is not distinct from v_previous_score then
      v_result := v_result || jsonb_build_array(jsonb_build_object('operation_id',v_operation_id,'status','unchanged'));
      continue;
    end if;

    -- No hay liberación de una sola edición: las cuatro evaluaciones
    -- de edición libre admiten correcciones sucesivas y eliminaciones.
    if v_new_score is null then
      if v_previous_score is null then
        v_result := v_result || jsonb_build_array(jsonb_build_object('operation_id',v_operation_id,'status','unchanged'));
        continue;
      end if;

      v_action := 'teacher_grade_cleared';
      v_grade_map := coalesce(v_state #> array['grades',v_student], '{}'::jsonb) - v_assignment_id;
      v_state := jsonb_set(v_state,array['grades',v_student],v_grade_map,true);

      if v_exam_id is not null then
        v_result_entry := coalesce(v_state #> array['examResults',v_exam_id,v_student], '{}'::jsonb);
        v_result_entry := jsonb_set(v_result_entry,'{nota}','null'::jsonb,true);
        v_result_entry := jsonb_set(v_result_entry,'{ultimaModificacion}',to_jsonb('docente_manual'::text),true);
        v_result_entry := jsonb_set(v_result_entry,'{origen}',to_jsonb(coalesce(v_result_entry->>'origen','docente_manual')),true);
        v_result_entry := v_result_entry - 'notaLiberada';
        v_state := jsonb_set(v_state,array['examResults',v_exam_id,v_student],v_result_entry,true);

        -- Propagar la nota/eliminación a las demás asignaciones del examen
        -- compartido cuando el alumno pertenece a esos grupos.
        for v_link in
          select kv.key as group_id, kv.value as assignment_id
          from jsonb_each_text(coalesce(v_exam->'assignmentIds','{}'::jsonb)) kv
          join lateral jsonb_array_elements(coalesce(v_state->'groups','[]'::jsonb)) as group_json(group_data)
            on group_json.group_data->>'id'=kv.key
          where kv.value <> v_assignment_id
            and coalesce(group_json.group_data->'studentCodes','[]'::jsonb) ? v_student
        loop
          v_link_previous_score := nullif(v_state #>> array['grades',v_student,v_link.assignment_id],'')::numeric;
          if v_new_score is null then
            v_link_grade_map := coalesce(v_state #> array['grades',v_student], '{}'::jsonb) - v_link.assignment_id;
          else
            v_link_grade_map := jsonb_set(
              coalesce(v_state #> array['grades',v_student], '{}'::jsonb),
              array[v_link.assignment_id],
              to_jsonb(v_new_score),
              true
            );
          end if;
          v_state := jsonb_set(v_state,array['grades',v_student],v_link_grade_map,true);

          insert into public.teacher_student_score_attempts(
            operation_id,student_code,group_id,assignment_id,exam_id,teacher_code,
            source,action,previous_score,new_score,details
          )
          values(
            v_operation_id || ':shared:' || v_link.group_id,
            v_student,v_link.group_id,v_link.assignment_id,v_exam_id,p_teacher_code,
            'teacher',v_action,v_link_previous_score,v_new_score,
            jsonb_build_object(
              'event_id',v_event_id,'event_type',v_event_type,'event_name',v_event_name,
              'shared_exam',true,'shared_from_assignment',v_assignment_id
            )
          )
          on conflict(operation_id) do nothing;
        end loop;

      end if;
    else
      v_action := 'teacher_grade_set';
      v_grade_map := jsonb_set(coalesce(v_state #> array['grades',v_student], '{}'::jsonb),array[v_assignment_id],to_jsonb(v_new_score),true);
      v_state := jsonb_set(v_state,array['grades',v_student],v_grade_map,true);

      if v_exam_id is not null then
        v_result_entry := coalesce(v_state #> array['examResults',v_exam_id,v_student], '{}'::jsonb);
        if v_result_entry->>'origen'='portal_alumno' and v_result_entry ? 'nota' and not (v_result_entry ? 'notaOriginalPortal') then
          v_result_entry := jsonb_set(v_result_entry,'{notaOriginalPortal}',v_result_entry->'nota',true);
        end if;
        v_result_entry := jsonb_set(v_result_entry,'{nota}',to_jsonb(v_new_score),true);
        v_result_entry := jsonb_set(v_result_entry,'{fecha}',to_jsonb(to_char(clock_timestamp() at time zone 'America/Lima','YYYY-MM-DD')),true);
        v_result_entry := jsonb_set(v_result_entry,'{origen}',to_jsonb(coalesce(v_result_entry->>'origen','docente_manual')),true);
        v_result_entry := jsonb_set(v_result_entry,'{ultimaModificacion}',to_jsonb('docente_manual'::text),true);
        v_result_entry := v_result_entry - 'notaLiberada';
        v_state := jsonb_set(v_state,array['examResults',v_exam_id,v_student],v_result_entry,true);

        -- Propagar la nota/eliminación a las demás asignaciones del examen
        -- compartido cuando el alumno pertenece a esos grupos.
        for v_link in
          select kv.key as group_id, kv.value as assignment_id
          from jsonb_each_text(coalesce(v_exam->'assignmentIds','{}'::jsonb)) kv
          join lateral jsonb_array_elements(coalesce(v_state->'groups','[]'::jsonb)) as group_json(group_data)
            on group_json.group_data->>'id'=kv.key
          where kv.value <> v_assignment_id
            and coalesce(group_json.group_data->'studentCodes','[]'::jsonb) ? v_student
        loop
          v_link_previous_score := nullif(v_state #>> array['grades',v_student,v_link.assignment_id],'')::numeric;
          if v_new_score is null then
            v_link_grade_map := coalesce(v_state #> array['grades',v_student], '{}'::jsonb) - v_link.assignment_id;
          else
            v_link_grade_map := jsonb_set(
              coalesce(v_state #> array['grades',v_student], '{}'::jsonb),
              array[v_link.assignment_id],
              to_jsonb(v_new_score),
              true
            );
          end if;
          v_state := jsonb_set(v_state,array['grades',v_student],v_link_grade_map,true);

          insert into public.teacher_student_score_attempts(
            operation_id,student_code,group_id,assignment_id,exam_id,teacher_code,
            source,action,previous_score,new_score,details
          )
          values(
            v_operation_id || ':shared:' || v_link.group_id,
            v_student,v_link.group_id,v_link.assignment_id,v_exam_id,p_teacher_code,
            'teacher',v_action,v_link_previous_score,v_new_score,
            jsonb_build_object(
              'event_id',v_event_id,'event_type',v_event_type,'event_name',v_event_name,
              'shared_exam',true,'shared_from_assignment',v_assignment_id
            )
          )
          on conflict(operation_id) do nothing;
        end loop;

      end if;
    end if;

    insert into public.teacher_student_score_attempts(
      operation_id,student_code,group_id,assignment_id,exam_id,teacher_code,
      source,action,previous_score,new_score,details
    )
    values(
      v_operation_id,v_student,v_group_id,v_assignment_id,v_exam_id,p_teacher_code,
      'teacher',v_action,v_previous_score,v_new_score,
      jsonb_build_object('event_id',v_event_id,'event_type',v_event_type,'event_name',v_event_name)
    );

    v_result := v_result || jsonb_build_array(jsonb_build_object('operation_id',v_operation_id,'status',v_action));
  end loop;

  perform set_config('jv.teacher_score_write','1',true);
  update public.app_state set data=v_state,updated_at=clock_timestamp() where id='main';
  return jsonb_build_object('ok',true,'results',v_result);
end;
$function$
;

commit;
