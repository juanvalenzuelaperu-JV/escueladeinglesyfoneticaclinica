import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigin = "https://juanvalenzuelaperu-jv.github.io";
const ADMIN_AUTH_USER_ID = "1e0f7a7a-5d02-4fa6-9fd6-9bdf01bcd4b4";
const corsHeaders = {
  "Access-Control-Allow-Origin": allowedOrigin,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin"
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" }
  });

function peruDate(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Lima", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(new Date());
}

function validateAnswers(raw: unknown, total: number): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Respuestas inválidas.");
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d+$/.test(key)) throw new Error("Índice de respuesta inválido.");
    const index = Number(key);
    const choice = Number(value);
    if (!Number.isInteger(index) || index < 0 || index >= total ||
        !Number.isInteger(choice) || choice < 0 || choice > 3) {
      throw new Error("Respuesta fuera del rango permitido.");
    }
    result[String(index)] = choice;
  }
  return result;
}



function examGroupIds(exam: any): string[] {
  const raw = Array.isArray(exam?.grupoIds) ? exam.grupoIds : (exam?.grupoId ? [exam.grupoId] : []);
  return [...new Set(raw.filter(Boolean).map(String))];
}

function examAssignmentIdsForStudent(state: any, exam: any, studentCode: string): string[] {
  const groupIds = examGroupIds(exam);
  if (!groupIds.length) return exam?.assignmentId ? [String(exam.assignmentId)] : [];
  const studentGroups = (state.groups ?? []).filter((group: any) =>
    groupIds.includes(String(group.id)) &&
    Array.isArray(group.studentCodes) &&
    group.studentCodes.includes(studentCode)
  );
  const ids = studentGroups.map((group: any) => {
    const groupId = String(group.id);
    const mapped = exam.assignmentIds?.[groupId];
    if (mapped) return String(mapped);
    if (String(exam.grupoId ?? "") === groupId && exam.assignmentId) return String(exam.assignmentId);
    const linked = (state.assignments ?? []).find((assignment: any) =>
      assignment.examId === exam.id && String(assignment.grupoId) === groupId
    );
    return linked?.id ? String(linked.id) : null;
  }).filter(Boolean) as string[];
  return [...new Set(ids)];
}

function studentBelongsToExam(state: any, exam: any, studentCode: string): boolean {
  const groupIds = examGroupIds(exam);
  if (!groupIds.length) return true;
  return (state.groups ?? []).some((group: any) =>
    groupIds.includes(String(group.id)) &&
    Array.isArray(group.studentCodes) &&
    group.studentCodes.includes(studentCode)
  );
}

async function persistExamGrade(admin: any, examId: string, studentCode: string) {
  const { data: stateRow, error: stateError } = await admin
    .from("app_state").select("data").eq("id", "main").single();
  if (stateError || !stateRow?.data) throw stateError ?? new Error("Estado oficial no disponible.");
  const state = stateRow.data;
  const exam = (state.exams ?? []).find((item: any) => item.id === examId);
  if (!exam || !["final_exam", "readers", "online_workbook"].includes(exam.tipoExamen)) {
    throw new Error("Evaluación segura no encontrada en el estado oficial.");
  }

  const { data: attempts, error: attemptsError } = await admin
    .from("exam_attempts")
    .select("attempt_number,score,correct_answers,total_questions,unanswered,started_at,submitted_at,timezone")
    .eq("exam_id", examId).eq("student_code", studentCode).eq("status", "submitted")
    .order("attempt_number", { ascending: true });
  if (attemptsError) throw attemptsError;
  if (!attempts?.length) return null;

  const last = attempts[attempts.length - 1];
  const previous = state.examResults?.[examId]?.[studentCode] ?? {};
  const assignmentIds = examAssignmentIdsForStudent(state, exam, studentCode);
  const historial = attempts.map((row: any) => ({
    nota: Number(row.score ?? 0),
    correctas: Number(row.correct_answers ?? 0),
    total: Number(row.total_questions ?? 0),
    sinResp: Number(row.unanswered ?? 0),
    fecha: row.submitted_at ? String(row.submitted_at).slice(0, 10) : "",
    horaInicioOficial: row.started_at || "",
    horaFinOficial: row.submitted_at || "",
    zonaHoraria: row.timezone || "America/Lima"
  }));
  const result = {
    ...previous,
    nota: Number(last.score ?? 0),
    correctas: Number(last.correct_answers ?? 0),
    total: Number(last.total_questions ?? 0),
    sinResp: Number(last.unanswered ?? 0),
    fecha: last.submitted_at ? String(last.submitted_at).slice(0, 10) : "",
    horaInicioOficial: last.started_at || "",
    horaFinOficial: last.submitted_at || "",
    zonaHoraria: last.timezone || "America/Lima",
    intentos: attempts.length,
    historial,
    origen: previous.origen || "portal_seguro"
  };

  const sameHistory = JSON.stringify(previous.historial || []) === JSON.stringify(historial);
  const sameOfficialGrade = !assignmentIds.length ||
    assignmentIds.every((assignmentId: string) =>
      Number(state.grades?.[studentCode]?.[assignmentId]) === Number(previous.nota)
    );
  const sameResult = Number(previous.intentos || 0) === attempts.length &&
    sameHistory &&
    Number(previous.correctas || 0) === Number(result.correctas) &&
    Number(previous.total || 0) === Number(result.total) &&
    sameOfficialGrade;
  if (sameResult) return previous;

  const targets: Array<string> = assignmentIds.length
    ? assignmentIds
    : (exam.assignmentId ? [String(exam.assignmentId)] : []);
  const { data, error } = await admin.rpc("persist_exam_grades_with_override", {
    p_exam_id: examId,
    p_student_code: studentCode,
    p_assignment_ids: targets,
    p_result: result,
    p_automatic_score: Number(last.score ?? 0),
    p_operation_id: `auto:${examId}:${studentCode}:${last.attempt_number}`
  });
  if (error) throw error;
  if (!data?.ok) throw new Error("No se confirmó la sincronización atómica de las notas.");
  return data.result ?? result;
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (origin && origin !== allowedOrigin) return json({ error: "Origen no autorizado." }, 403);
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!url || !serviceKey || !anonKey || !token) return json({ error: "Sesión no válida." }, 401);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false }
  });

  try {
    const { data: userData, error: userError } = await admin.auth.getUser(token);
    const user = userData?.user;
    if (userError || !user) return json({ error: "Sesión vencida. Vuelve a ingresar." }, 401);

    const body = await req.json();
    const action = String(body?.action ?? "");

    if (action === "admin_update_published_exam") {
      if (user.id !== ADMIN_AUTH_USER_ID || !user.email_confirmed_at) {
        return json({ error: "Solo Coordinación puede actualizar una publicación." }, 403);
      }

      const examId = String(body?.examId ?? "");
      const preguntas = body?.preguntas;
      if (!examId || examId.length > 160) return json({ error: "Identificador de examen no válido." }, 400);
      if (!Array.isArray(preguntas) || !preguntas.length || preguntas.length > 500) {
        return json({ error: "La publicación debe conservar al menos una pregunta válida." }, 400);
      }
      for (const [index, question] of preguntas.entries()) {
        if (!question || typeof question !== "object" || !Array.isArray(question.opciones) ||
            question.opciones.length < 2) {
          return json({ error: "La pregunta " + (index + 1) + " necesita al menos dos alternativas." }, 400);
        }
        const correct = Number(question.correcta);
        if (!Number.isInteger(correct) || correct < 0 || correct >= question.opciones.length) {
          return json({ error: "La respuesta correcta de la pregunta " + (index + 1) + " no es válida." }, 400);
        }
      }

      // Las entregas finalizadas son registros históricos individuales.
      // No bloquean la actualización para los alumnos que aún no han entregado.
      // Sus respuestas y calificaciones permanecen guardadas en exam_attempts
      // y app_state; la acción submit es idempotente para intentos ya entregados.

      const { data: stateRow, error: stateError } = await admin
        .from("app_state").select("data,updated_at").eq("id", "main").single();
      if (stateError || !stateRow?.data) throw stateError ?? new Error("Estado oficial no disponible.");
      const state = typeof stateRow.data === "string" ? JSON.parse(stateRow.data) : stateRow.data;
      const exam = (state.exams ?? []).find((item: any) => String(item.id) === examId);
      if (!exam || !["final_exam", "readers", "online_workbook"].includes(exam.tipoExamen || "final_exam")) {
        return json({ error: "No se encontró una publicación compatible para actualizar." }, 404);
      }

      if (exam.tipoExamen === "readers" &&
          (!String(body?.readerCover ?? "").trim() || !String(body?.readerText ?? "").trim())) {
        return json({ error: "Readers necesita conservar una portada y un texto de lectura." }, 400);
      }

      // Solo se sustituyen los contenidos editables. ID, grupos, asignaciones,
      // fechas, visibilidad, intentos permitidos y resultados quedan intactos.
      exam.preguntas = preguntas;
      exam.descripcion = typeof body?.descripcion === "string" && body.descripcion.trim()
        ? body.descripcion.trim() : null;
      if (exam.tipoExamen === "readers") {
        exam.readerCover = String(body.readerCover);
        exam.readerText = String(body.readerText);
      }
      exam.updatedAt = new Date().toISOString();

      const { data: saved, error: saveError } = await admin
        .from("app_state")
        .update({ data: state, updated_at: exam.updatedAt })
        .eq("id", "main")
        .eq("updated_at", stateRow.updated_at)
        .select("id")
        .maybeSingle();
      if (saveError) throw saveError;
      if (!saved || saved.id !== "main") {
        return json({ error: "El estado del portal cambió durante la actualización. Recarga y vuelve a intentarlo." }, 409);
      }
      return json({ ok: true, examId, updatedAt: exam.updatedAt });
    }

    const role = user.app_metadata?.role;
    const code = String(user.app_metadata?.portal_code ?? "");
    if (!code || !["student", "teacher"].includes(role)) return json({ error: "Rol no autorizado." }, 403);

    if (action === "list") {
      if (role !== "student") return json({ error: "Acción no autorizada." }, 403);
      const { data, error } = await userClient.from("exam_attempts")
        .select("exam_id,student_code,attempt_number,answers,exam_snapshot,status,started_at,submitted_at,score,correct_answers,total_questions,unanswered,timezone,updated_at")
        .eq("student_code", code)
        .order("attempt_number", { ascending: true });
      if (error) throw error;
      return json({ attempts: data ?? [] });
    }

    if (action === "teacher_list") {
      if (role !== "teacher") return json({ error: "Acción no autorizada." }, 403);
      const { data: stateRow, error: stateError } = await admin.from("app_state").select("data").eq("id", "main").single();
      if (stateError || !stateRow?.data) throw stateError ?? new Error("Estado no disponible.");
      const state = stateRow.data;
      const groups = (state.groups ?? []).filter((g: any) => g.teacherCode === code && !g.cerrado);
      const groupIds = new Set(groups.map((g: any) => String(g.id)));
      const studentCodes = new Set(groups.flatMap((g: any) => g.studentCodes ?? []));
      const examIds = new Set((state.exams ?? []).filter((exam: any) => {
        const assignedGroups = examGroupIds(exam);
        return !assignedGroups.length || assignedGroups.some((groupId: string) => groupIds.has(groupId));
      }).map((exam: any) => exam.id));
      if (!studentCodes.size || !examIds.size) return json({ attempts: [] });
      const { data, error } = await admin.from("exam_attempts")
        .select("exam_id,student_code,attempt_number,status,started_at,submitted_at,score,correct_answers,total_questions,unanswered,timezone,updated_at")
        .in("student_code", [...studentCodes]);
      if (error) throw error;
      return json({ attempts: (data ?? []).filter((a: any) => examIds.has(a.exam_id)) });
    }

    if (role !== "student") return json({ error: "Solo los alumnos pueden modificar intentos." }, 403);
    const examId = String(body?.examId ?? "");
    if (!examId || examId.length > 160) return json({ error: "Examen no válido." }, 400);

    const { data: stateRow, error: stateError } = await admin.from("app_state").select("data").eq("id", "main").single();
    if (stateError || !stateRow?.data) throw stateError ?? new Error("Estado no disponible.");
    const state = stateRow.data;
    const exam = (state.exams ?? []).find((item: any) => item.id === examId);
    if (!exam || !Array.isArray(exam.preguntas) || !exam.preguntas.length) {
      return json({ error: "El examen ya no está disponible." }, 404);
    }

    if (!studentBelongsToExam(state, exam, code)) {
      return json({ error: "No perteneces a ninguno de los grupos asignados a este examen." }, 403);
    }

    const today = peruDate();
    if (exam.fechaPublicacion && exam.fechaPublicacion > today) return json({ error: "Este examen aún no está disponible." }, 403);
    if (exam.fechaFin && exam.fechaFin < today) return json({ error: "El plazo de este examen ha vencido." }, 403);

    const { data: existing, error: existingError } = await admin.from("exam_attempts")
      .select("*").eq("exam_id", examId).eq("student_code", code).order("attempt_number", { ascending: true });
    if (existingError) throw existingError;
    const attempts = existing ?? [];
    const submitted = attempts.filter((a: any) => a.status === "submitted");
    const active = attempts.find((a: any) => a.status === "in_progress");
    const maxAttempts = Math.max(1, Number(exam.intentosPermitidos) || 1);
    const requestedAttempt = Number(body?.attemptNumber);
    const prior = attempts.find((a: any) => a.attempt_number === requestedAttempt);

    // Envío idempotente: si el servidor guardó el intento pero la respuesta
    // HTTP se perdió, repetir exactamente las mismas respuestas confirma
    // el envío existente en lugar de mostrar un falso error.
    if (action === "submit" && prior?.status === "submitted") {
      // La entrega histórica se confirma usando el registro guardado, aunque
      // Coordinación haya cambiado después el número de preguntas.
      const retryAnswers = body?.answers && typeof body.answers === "object" && !Array.isArray(body.answers)
        ? body.answers as Record<string, unknown> : {};
      const savedAnswers = prior.answers ?? {};
      const sameAnswers =
        Object.keys(retryAnswers).length === Object.keys(savedAnswers).length &&
        Object.entries(retryAnswers).every(([key, value]) =>
          /^\\d+$/.test(key) && Number.isInteger(Number(value)) &&
          Number(savedAnswers[key]) === Number(value)
        );
      if (sameAnswers) {
        if (["final_exam", "readers", "online_workbook"].includes(exam.tipoExamen)) await persistExamGrade(admin, examId, code);
        return json({ attempt: prior, alreadySubmitted: true });
      }
      return json({ error: "Este intento ya fue entregado con respuestas diferentes." }, 409);
    }

    // Las entregas finalizadas ya quedaron protegidas arriba. Solo se valida
    // la versión para los intentos que todavía están en desarrollo.
    if (["save", "submit"].includes(action) && body?.examUpdatedAt &&
        String(body.examUpdatedAt) !== String(exam.updatedAt || "")) {
      return json({
        error: "Coordinación acaba de actualizar este examen. Espera la sincronización de las nuevas preguntas y vuelve a intentarlo."
      }, 409);
    }

    const legacyResult = state.examResults?.[examId]?.[code] ?? null;
    const legacyAssignmentIds = examAssignmentIdsForStudent(state, exam, code);
    const legacyGrade = legacyAssignmentIds
      .map((assignmentId: string) => state.grades?.[code]?.[assignmentId])
      .find((grade: any) => grade !== undefined && grade !== null && grade !== "") ??
      (legacyAssignmentIds.length ? null : (exam.assignmentId ? state.grades?.[code]?.[exam.assignmentId] : null));
    const legacyAttempts = legacyResult
      ? Math.max(1, Number(legacyResult.intentos) || 1)
      : (legacyGrade !== null && legacyGrade !== undefined && legacyGrade !== "" ? 1 : 0);
    const effectiveSubmittedCount = Math.max(submitted.length, legacyAttempts);
    const expectedAttempt = effectiveSubmittedCount + 1;

    if (!Number.isInteger(requestedAttempt) || requestedAttempt < 1 || requestedAttempt > maxAttempts) {
      return json({ error: "Número de intento no válido." }, 400);
    }
    if (requestedAttempt !== expectedAttempt && !(active && active.attempt_number === requestedAttempt)) {
      return json({ error: "El número de intento no coincide con el historial guardado." }, 409);
    }
    if (effectiveSubmittedCount >= maxAttempts) return json({ error: "Ya utilizaste todos los intentos permitidos." }, 403);
    if (effectiveSubmittedCount === 1 && maxAttempts > 1) {
      const firstSubmittedAtValue =
        submitted[0]?.submitted_at ||
        legacyResult?.historial?.[0]?.horaFinOficial ||
        legacyResult?.horaFinOficial ||
        null;
      const firstSubmittedAt = firstSubmittedAtValue ? new Date(firstSubmittedAtValue).getTime() : NaN;
      if (!Number.isFinite(firstSubmittedAt) || Date.now() - firstSubmittedAt >= 24 * 60 * 60 * 1000) {
        return json({ error: "El plazo de 24 horas para el segundo intento ha vencido." }, 403);
      }
    }
    if (effectiveSubmittedCount > 1) return json({ error: "No quedan intentos disponibles." }, 403);

    const answers = validateAnswers(body?.answers ?? {}, exam.preguntas.length);
    const now = new Date().toISOString();
    const startedAt = prior?.started_at ?? now;

    if (action === "save") {
      if (prior?.status === "submitted") return json({ error: "Este intento ya fue entregado." }, 409);
      const { data, error } = await admin.from("exam_attempts").upsert({
        exam_id: examId,
        student_code: code,
        attempt_number: requestedAttempt,
        answers,
        status: "in_progress",
        started_at: startedAt,
        updated_at: now,
        timezone: "America/Lima"
      }, { onConflict: "exam_id,student_code,attempt_number" }).select().single();
      if (error) throw error;
      return json({ attempt: data });
    }

    if (action === "submit") {
      if (prior?.status === "submitted") return json({ error: "Este intento ya fue entregado." }, 409);
      let correct = 0;
      let unanswered = 0;
      exam.preguntas.forEach((question: any, index: number) => {
        if (answers[String(index)] === undefined) unanswered++;
        else if (answers[String(index)] === Number(question.correcta)) correct++;
      });
      const total = exam.preguntas.length;
      const score = Math.round((correct / total) * 20);
      // Snapshot histórico: conserva exactamente el contenido evaluado al entregar.
      const examSnapshot = {
        examId,
        examName: String(exam.nombre || exam.titulo || "Evaluación"),
        examType: String(exam.tipoExamen || "final_exam"),
        description: String(exam.descripcion || ""),
        groupNames: examGroupIds(exam).map((groupId: string) => (state.groups ?? []).find((g: any) => String(g.id) === groupId)?.nombre).filter(Boolean),
        readerCover: exam.readerCover ?? null,
        readerText: exam.readerText ?? null,
        examUpdatedAt: exam.updatedAt ?? null,
        questions: exam.preguntas
      };
      const { data, error } = await admin.from("exam_attempts").upsert({
        exam_id: examId,
        student_code: code,
        attempt_number: requestedAttempt,
        answers,
        exam_snapshot: examSnapshot,
        status: "submitted",
        started_at: startedAt,
        submitted_at: now,
        score,
        correct_answers: correct,
        total_questions: total,
        unanswered,
        timezone: "America/Lima",
        updated_at: now
      }, { onConflict: "exam_id,student_code,attempt_number" }).select().single();
      if (error) throw error;
      if (["final_exam", "readers", "online_workbook"].includes(exam.tipoExamen)) await persistExamGrade(admin, examId, code);
      return json({ attempt: data });
    }

    return json({ error: "Acción no reconocida." }, 400);
  } catch (error) {
    console.error("exam-attempt error:", error instanceof Error ? error.message : "unknown");
    return json({ error: "No se pudo guardar o recuperar el intento." }, 500);
  }
});
