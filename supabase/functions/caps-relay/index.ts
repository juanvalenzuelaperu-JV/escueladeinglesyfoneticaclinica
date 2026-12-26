import { createClient } from "npm:@supabase/supabase-js@2";

const SCHOOL_ORIGIN = "https://juanvalenzuelaperu-jv.github.io";
const CAPS_URL = "https://xuhrhlwsyjxqimaerhrj.supabase.co";
const CAPS_PUBLISHABLE_KEY = "sb_publishable_lZs6R6ZeHwEgaiMPqfqSkQ_dgDfA-ez";
const MAX_FILE_SIZE = 2 * 1024 * 1024;
const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const json = (body: unknown, status = 200, origin?: string | null) => {
  const headers = new Headers({ ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" });
  if (origin === SCHOOL_ORIGIN) headers.set("Access-Control-Allow-Origin", SCHOOL_ORIGIN);
  return new Response(JSON.stringify(body), { status, headers });
};
function getAdmin() {
  const url = Deno.env.get("SUPABASE_URL");
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  let key = legacy;
  if (raw) {
    try { key = JSON.parse(raw).default ?? key; } catch { /* fall back to legacy service role key */ }
  }
  if (!url || !key) throw new Error("School server credentials are unavailable");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
async function hmacHex(secret: string, value: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return Array.from(new Uint8Array(signature), b => b.toString(16).padStart(2, "0")).join("");
}
function validUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function mimeBase(value: string) {
  return value.split(";")[0].trim().toLowerCase();
}
function audioExtension(mime: string) {
  const map: Record<string, string> = {
    "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a",
    "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav",
    "audio/aac": "aac", "audio/flac": "flac", "audio/x-flac": "flac"
  };
  return map[mime] ?? null;
}
function limaDate() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Lima", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(new Date());
  const part = (type: string) => parts.find(p => p.type === type)?.value ?? "";
  return part("year") + "-" + part("month") + "-" + part("day");
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") {
    if (origin && origin !== SCHOOL_ORIGIN) return new Response("Forbidden", { status: 403 });
    const headers = new Headers(corsHeaders);
    if (origin === SCHOOL_ORIGIN) headers.set("Access-Control-Allow-Origin", SCHOOL_ORIGIN);
    return new Response("ok", { headers });
  }
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405, origin);
  if (origin !== SCHOOL_ORIGIN) return json({ error: "Origen no autorizado." }, 403, origin);

  try {
    const ingestKey = Deno.env.get("CAPS_INGEST_KEY");
    if (!ingestKey || ingestKey.length < 32) {
      return json({ error: "La recepción segura de CAPS aún no está configurada." }, 503, origin);
    }

    const authorization = req.headers.get("Authorization") ?? "";
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!token) return json({ error: "Inicia sesión nuevamente para enviar la muestra." }, 401, origin);

    const admin = getAdmin();
    const { data: authData, error: authError } = await admin.auth.getUser(token);
    const user = authData?.user;
    if (authError || !user) return json({ error: "La sesión del alumno no es válida." }, 401, origin);

    const app = user.app_metadata ?? {};
    const role = app.role;
    const portalCode = typeof app.portal_code === "string" ? app.portal_code.trim().toUpperCase() : "";
    if (role !== "student" || !portalCode || portalCode.length > 80) {
      return json({ error: "Esta función está disponible únicamente para alumnos con sesión activa." }, 403, origin);
    }

    const { data: mapping, error: mappingError } = await admin.from("portal_accounts")
      .select("id")
      .eq("role", "student")
      .eq("portal_code", portalCode)
      .eq("auth_user_id", user.id)
      .maybeSingle();
    if (mappingError || !mapping) {
      return json({ error: "La cuenta del alumno ya no está habilitada para esta operación." }, 403, origin);
    }


    if ((req.headers.get("Content-Type") ?? "").includes("application/json")) {
      const body = await req.json().catch(() => ({}));
      const action = typeof body?.action === "string" ? body.action : "";
      if (action !== "profile_get" && action !== "profile_save") return json({ error: "Acción de ficha técnica no reconocida." }, 400, origin);
      const { data: profileState, error: profileStateError } = await admin.from("app_state").select("data").eq("id", "main").maybeSingle();
      if (profileStateError) throw profileStateError;
      const students = profileState?.data?.students && typeof profileState.data.students === "object" ? profileState.data.students as Record<string, Record<string, unknown>> : {};
      const student = students[portalCode] ?? Object.entries(students).find(([code]) => code.trim().toUpperCase() === portalCode)?.[1];
      const officialName = typeof student?.nombre === "string" ? student.nombre.trim() : "";
      if (officialName.length < 2) return json({ error: "No se pudo verificar el nombre oficial de tu cuenta escolar." }, 403, origin);
      const participantCode = "S-" + (await hmacHex(ingestKey, "school-student:" + portalCode)).slice(0, 24);
      const gatewayBody = { action: action === "profile_get" ? "student_profile_get" : "student_profile_save", participant_code: participantCode, caps_id: "CAPS-" + portalCode, full_name: officialName, profile: body.profile ?? {} };
      const capsResponse = await fetch(CAPS_URL + "/functions/v1/caps-gateway", { method: "POST", headers: { "apikey": CAPS_PUBLISHABLE_KEY, "x-caps-ingest-key": ingestKey, "Content-Type": "application/json" }, body: JSON.stringify(gatewayBody), cache: "no-store" });
      const capsResult = await capsResponse.json().catch(() => ({}));
      if (!capsResponse.ok || capsResult?.ok !== true) return json({ error: capsResult?.error || "CAPS no confirmó la operación de la ficha técnica." }, capsResponse.status >= 400 && capsResponse.status < 600 ? capsResponse.status : 502, origin);
      return json({ ok: true, complete: capsResult.complete === true, profile: capsResult.profile ?? null }, 200, origin);
    }

    const declaredLength = Number(req.headers.get("Content-Length") ?? "0");
    if (declaredLength > 5 * 1024 * 1024) return json({ error: "La muestra supera el tamaño permitido." }, 413, origin);
    const form = await req.formData();
    const captureId = String(form.get("capture_id") ?? "").trim();
    const durationMs = Number(form.get("duration_ms") ?? 0);
    const category = String(form.get("category") ?? "").trim();
    const phoneme = String(form.get("phoneme") ?? "").trim();
    const capturedAt = String(form.get("captured_at") ?? "").trim();
    const rawTechnical = String(form.get("technical_metadata") ?? "{}");
    const audio = form.get("audio");
    const selectedAudio = form.get("selected_audio");
    const image = form.get("spectrogram");
        const rawProcessing = String(form.get("processing_metadata") ?? "{}");
    const allowedPhonemes: Record<string, string[]> = {
      vocales: ["ɪ","e","æ","ʌ","ɒ","ʊ","ə","iː","ɑː","ɔː","uː","ɜː"],
      diptongos: ["eɪ","aɪ","ɔɪ","əʊ","aʊ","ɪə","eə","ʊə"],
      consonantes: ["p","b","t","d","k","ɡ","f","v","θ","ð","s","z","ʃ","ʒ","h","tʃ","dʒ","m","n","ŋ","l","ɹ","j","w"]
    };
    if (!validUuid(captureId)) return json({ error: "Identificador de captura inválido." }, 400, origin);
    if (!Object.prototype.hasOwnProperty.call(allowedPhonemes, category) || !allowedPhonemes[category].includes(phoneme)) {
      return json({ error: "Selecciona una categoría y un fonema IPA válidos." }, 400, origin);
    }
    if (!Number.isInteger(durationMs) || durationMs < 20 || durationMs > 1200) return json({ error: "El segmento vocal debe durar entre 20 ms y 1.2 segundos." }, 400, origin);
    if (rawTechnical.length > 12000) return json({ error: "Los parámetros técnicos superan el tamaño permitido." }, 400, origin);
    let technical: Record<string, unknown>;
    try { technical = JSON.parse(rawTechnical); } catch { return json({ error: "Los parámetros técnicos no son válidos." }, 400, origin); }
    if (!technical || typeof technical !== "object" || Array.isArray(technical)) return json({ error: "Los parámetros técnicos no son válidos." }, 400, origin);
    if (rawProcessing.length > 20000) return json({ error: "Los datos del depurador superan el tamaño permitido." }, 400, origin);
    let processing: Record<string, unknown>;
    try { processing = JSON.parse(rawProcessing); } catch { return json({ error: "El informe del depurador no es válido." }, 400, origin); }
    const directImageCapture = processing?.captureMode === "direct_canvas_snapshot"
      && processing?.imageProcessing === "none"
      && Number(processing?.captureDurationMs) === 1200
      && Number((processing?.spectrogram as Record<string, unknown> | undefined)?.captureStartMs) === 0
      && Number((processing?.spectrogram as Record<string, unknown> | undefined)?.captureEndMs) === 1200;
    const quality = processing?.quality as Record<string, unknown> | undefined;
    if (!processing || typeof processing !== "object" || Array.isArray(processing)) return json({ error: "Los metadatos de captura no son válidos." }, 400, origin);
    if (!directImageCapture) {
      if (!quality || !["accepted","recoverable","repeat"].includes(String(quality.status))) return json({ error: "Falta un informe válido de depuración acústica." }, 400, origin);
      if (quality.status === "repeat") return json({ error: "La muestra no superó el control de calidad. Debe repetirse antes de enviarse." }, 422, origin);
      const selectedSegment = processing.selectedSegment as Record<string, unknown> | undefined;
      const signalTreatment = processing.signalTreatment as Record<string, unknown> | undefined;
      if (!selectedSegment || Number(selectedSegment.durationMs) !== durationMs || selectedSegment.fullTimelinePreserved !== false) return json({ error: "El intervalo vocal seleccionado no coincide con la duración enviada." }, 400, origin);
      if (!signalTreatment || signalTreatment.temporalTrimOnly !== true || signalTreatment.dcOffsetRemoved !== false || signalTreatment.noiseReductionApplied !== false || signalTreatment.filteringApplied !== false) return json({ error: "La muestra debe conservar la señal acústica sin filtros ni modificaciones." }, 400, origin);
    } else if (durationMs !== 1200) return json({ error: "La captura visual debe durar exactamente 1,2 segundos." }, 400, origin);
    const captureTimestamp = capturedAt && !Number.isNaN(Date.parse(capturedAt)) ? new Date(capturedAt).toISOString() : new Date().toISOString();
    if (!(audio instanceof File) || !(selectedAudio instanceof File) || !(image instanceof File)) return json({ error: "Se necesita el audio fuente, el segmento seleccionado y su espectrograma." }, 400, origin);
    if (audio.size < 1 || audio.size > MAX_FILE_SIZE || selectedAudio.size < 1 || selectedAudio.size > MAX_FILE_SIZE) return json({ error: "Los audios fuente y delimitado deben pesar como máximo 2 MB cada uno." }, 413, origin);
    if (image.size < 1 || image.size > MAX_FILE_SIZE || image.type.toLowerCase() !== "image/png") {
      return json({ error: "El espectrograma debe ser una imagen PNG de máximo 2 MB." }, 400, origin);
    }
    const audioMime = mimeBase(audio.type);
    const audioExt = audioExtension(audioMime);
    if (!audioExt) return json({ error: "El formato de audio fuente no es compatible." }, 400, origin);
    if (mimeBase(selectedAudio.type) !== audioMime) return json({ error: "El archivo de audio duplicado debe conservar el formato original." }, 400, origin);

    // CAPS receives pseudonymous student and group references, never names or portal codes.
    const participantCode = "S-" + (await hmacHex(ingestKey, "school-student:" + portalCode)).slice(0, 24);
    const { data: appState, error: appStateError } = await admin.from("app_state").select("data").eq("id", "main").maybeSingle();
    if (appStateError) throw appStateError;
    const schoolGroups = Array.isArray(appState?.data?.groups) ? appState.data.groups : [];
    const assignedGroups = schoolGroups.filter((group: Record<string, unknown>) =>
      group && group.cerrado !== true && Array.isArray(group.studentCodes) &&
      group.studentCodes.some((code: unknown) => String(code).trim().toUpperCase() === portalCode)
    );
    const groupCodes = await Promise.all(assignedGroups
      .filter((group: Record<string, unknown>) => typeof group.id === "string" && group.id.trim())
      .map(async (group: Record<string, unknown>) => "G-" + (await hmacHex(ingestKey, "school-group:" + String(group.id))).slice(0, 24)));
    const payload = new FormData();
    payload.append("capture_id", captureId);
    payload.append("participant_code", participantCode);
    payload.append("duration_ms", String(durationMs));
    payload.append("category", category);
    payload.append("phoneme", phoneme);
    payload.append("group_codes", JSON.stringify(groupCodes));
    payload.append("captured_at", captureTimestamp);
    payload.append("technical_metadata", JSON.stringify(technical));
        payload.append("processing_metadata", JSON.stringify(processing));
    payload.append("capture_source", "school_portal");
    payload.append("recorded_at", limaDate());
    payload.append("language", "en-GB");
    payload.append("audio", new File([audio], "voice_original." + audioExt, { type: audioMime }));
    payload.append("selected_audio", new File([selectedAudio], "audio_original_copy." + audioExt, { type: audioMime }));
    payload.append("spectrogram", new File([image], "spectrogram.png", { type: "image/png" }));

    const response = await fetch(CAPS_URL + "/functions/v1/caps-gateway", {
      method: "POST",
      headers: {
        "apikey": CAPS_PUBLISHABLE_KEY,
        "x-caps-ingest-key": ingestKey
      },
      body: payload
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result?.ok !== true || !result?.id) {
      console.error("CAPS intake rejected sample:", response.status);
      return json({ error: response.status === 503
        ? "CAPS todavía no tiene habilitada la recepción."
        : "CAPS no pudo guardar el par de archivos. No se confirmó el envío." }, response.status >= 400 && response.status < 600 ? response.status : 502, origin);
    }
    return json({ ok: true, research_id: result.id, duplicate: result.duplicate === true }, 201, origin);
  } catch (error) {
    console.error("School CAPS relay error:", error instanceof Error ? error.message : "unknown");
    return json({ error: "No se pudo completar la transferencia segura. Inténtalo nuevamente." }, 500, origin);
  }
});
