-- Previa: permitir que un examen compartido sincronice su resultado
-- con cualquiera de sus asignaciones por grupo. Esta migración se prepara
-- para revisión; no se ejecuta automáticamente.
begin;

create or replace function public.persist_exam_grade_with_override(
  p_exam_id text,
  p_student_code text,
  p_assignment_id text,
  p_result jsonb,
  p_automatic_score numeric,
  p_operation_id text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_state jsonb;
  v_exam jsonb;
  v_previous jsonb;
  v_result jsonb;
  v_latest public.teacher_student_score_attempts%rowtype;
  v_apply boolean := true;
  v_released boolean := false;
  v_grade_map jsonb;
  v_submitted_at timestamptz;
begin
  select s.data into v_state from public.app_state s where s.id='main' for update;
  if v_state is null then raise exception 'Estado oficial no disponible.'; end if;

  select e into v_exam
  from jsonb_array_elements(coalesce(v_state->'exams','[]'::jsonb)) e
  where e->>'id'=p_exam_id and e->>'tipoExamen' in ('final_exam','readers','online_workbook')
  limit 1;
  if v_exam is null then raise exception 'Evaluación segura no encontrada.'; end if;

  if coalesce(v_exam->>'assignmentId','') <> coalesce(p_assignment_id,'')
     and not exists (
       select 1
       from jsonb_each_text(coalesce(v_exam->'assignmentIds','{}'::jsonb)) as assigned(group_id, assignment_id)
       where assigned.assignment_id = p_assignment_id
     ) then
    raise exception 'La asignación del examen no coincide.';
  end if;

  v_previous := coalesce(v_state #> array['examResults',p_exam_id,p_student_code], '{}'::jsonb);
  v_result := p_result;

  if p_assignment_id is not null then
    select * into v_latest
    from public.teacher_student_score_attempts a
    where a.student_code=p_student_code and a.assignment_id=p_assignment_id
    order by a.event_seq desc limit 1;

    if found then
      if v_latest.action='automatic_override_released' then
        v_released:=true;
        v_submitted_at := nullif(p_result->>'horaFinOficial','')::timestamptz;
        if v_submitted_at is null or v_submitted_at <= v_latest.created_at then
          v_apply:=false;
          v_released:=false;
        end if;
      elsif v_latest.action in ('teacher_grade_set','teacher_grade_cleared','override_consumed_manual','override_consumed_automatic') then
        v_apply:=false;
      end if;
    elsif v_previous->>'ultimaModificacion'='docente_manual' then
      v_apply:=false;
    end if;
  end if;

  if v_apply then
    v_result := jsonb_set(v_result,'{nota}',to_jsonb(p_automatic_score),true) - 'notaLiberada' - 'ultimaModificacion' - 'notaOriginalPortal';
    if p_assignment_id is not null then
      v_grade_map := jsonb_set(coalesce(v_state #> array['grades',p_student_code], '{}'::jsonb),array[p_assignment_id],to_jsonb(p_automatic_score),true);
      v_state := jsonb_set(v_state,array['grades',p_student_code],v_grade_map,true);
    end if;

    if v_released then
      insert into public.teacher_student_score_attempts(
        operation_id,student_code,group_id,assignment_id,exam_id,teacher_code,
        source,action,previous_score,new_score,details
      )
      values(
        p_operation_id,p_student_code,v_latest.group_id,p_assignment_id,p_exam_id,v_latest.teacher_code,
        'automatic','override_consumed_automatic',null,p_automatic_score,
        jsonb_build_object('released_by_operation',v_latest.operation_id,'submitted_at',v_submitted_at)
      )
      on conflict(operation_id) do nothing;
    end if;
  else
    if v_previous ? 'nota' and v_previous->'nota' <> 'null'::jsonb then
      v_result := jsonb_set(v_result,'{nota}',v_previous->'nota',true);
    else
      v_result := jsonb_set(v_result,'{nota}','null'::jsonb,true);
    end if;
    if v_previous->>'ultimaModificacion'='docente_manual' then
      v_result := jsonb_set(v_result,'{ultimaModificacion}',to_jsonb('docente_manual'::text),true);
    end if;
  end if;

  v_state := jsonb_set(v_state,array['examResults',p_exam_id,p_student_code],v_result,true);
  perform set_config('jv.teacher_score_write','1',true);
  update public.app_state set data=v_state,updated_at=clock_timestamp() where id='main';
  return jsonb_build_object('ok',true,'applied',v_apply,'released_consumed',v_released,'result',v_result);
end;
$function$;


-- Ejecuta la sincronización de todas las asignaciones del alumno en una sola
-- llamada RPC/una sola transacción. Si cualquier asignación falla, se revierte todo.
create or replace function public.persist_exam_grades_with_override(
  p_exam_id text,
  p_student_code text,
  p_assignment_ids text[],
  p_result jsonb,
  p_automatic_score numeric,
  p_operation_id text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_assignment_id text;
  v_result jsonb;
  v_ids text[] := coalesce(p_assignment_ids, array[null::text]);
  v_suffix text;
begin
  if cardinality(v_ids) = 0 then
    v_ids := array[null::text];
  end if;

  foreach v_assignment_id in array v_ids loop
    v_suffix := case when v_assignment_id is null then '' else ':' || v_assignment_id end;
    v_result := public.persist_exam_grade_with_override(
      p_exam_id,
      p_student_code,
      v_assignment_id,
      p_result,
      p_automatic_score,
      p_operation_id || v_suffix
    );
  end loop;

  return coalesce(v_result, jsonb_build_object('ok', true, 'result', p_result));
end;
$function$;

revoke all on function public.persist_exam_grades_with_override(text,text,text[],jsonb,numeric,text) from public, anon, authenticated;
grant execute on function public.persist_exam_grades_with_override(text,text,text[],jsonb,numeric,text) to service_role;

commit;
