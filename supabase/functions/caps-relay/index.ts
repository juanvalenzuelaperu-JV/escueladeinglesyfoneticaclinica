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

    const declaredLength = Number(req.headers.get("Content-Length") ?? "0");
    if (declaredLength > 5 * 1024 * 1024) return json({ error: "La muestra supera el tamaño permitido." }, 413, origin);
    const form = await req.formData();
    const captureId = String(form.get("capture_id") ?? "").trim();
    const durationMs = Number(form.get("duration_ms") ?? 0);
    const audio = form.get("audio");
    const image = form.get("spectrogram");
    if (!validUuid(captureId)) return json({ error: "Identificador de captura inválido." }, 400, origin);
    if (durationMs !== 1500) return json({ error: "La captura debe durar exactamente 1.5 segundos." }, 400, origin);
    if (!(audio instanceof File) || !(image instanceof File)) return json({ error: "Se necesitan el audio y su espectrograma." }, 400, origin);
    if (audio.size < 1 || audio.size > MAX_FILE_SIZE) return json({ error: "El audio debe pesar como máximo 2 MB." }, 413, origin);
    if (image.size < 1 || image.size > MAX_FILE_SIZE || image.type.toLowerCase() !== "image/png") {
      return json({ error: "El espectrograma debe ser una imagen PNG de máximo 2 MB." }, 400, origin);
    }
    const audioMime = mimeBase(audio.type);
    const audioExt = audioExtension(audioMime);
    if (!audioExt) return json({ error: "El formato de audio no es compatible." }, 400, origin);

    // CAPS receives a stable pseudonymous participant code, never the student's portal code or name.
    const participantCode = "S-" + (await hmacHex(ingestKey, "school-student:" + portalCode)).slice(0, 24);
    const payload = new FormData();
    payload.append("capture_id", captureId);
    payload.append("participant_code", participantCode);
    payload.append("duration_ms", "1500");
    payload.append("capture_source", "school_portal");
    payload.append("recorded_at", limaDate());
    payload.append("language", "es-PE");
    payload.append("audio", new File([audio], "voice." + audioExt, { type: audioMime }));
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
