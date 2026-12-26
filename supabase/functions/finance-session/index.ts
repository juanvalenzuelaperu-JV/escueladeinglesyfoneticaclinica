import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigin = "https://juanvalenzuelaperu-jv.github.io";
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

async function digestHex(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes)).map(b => b.toString(16).padStart(2, "0")).join("");
}
async function hmacHex(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, "0")).join("");
}
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (origin && origin !== allowedOrigin) return json({ error: "Origen no autorizado." }, 403);
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !serviceKey) return json({ error: "Servicio financiero no configurado." }, 500);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const body = await req.json();
    const action = String(body?.action ?? "");
    if (!["login", "verify", "logout"].includes(action)) return json({ error: "Acción inválida." }, 400);

    if (action === "login") {
      const rawCode = String(body?.code ?? "");
      const normalizedCode = rawCode.toUpperCase().replace(/[\s-]/g, "");
      if (normalizedCode.length !== 24 || !/^[A-HJ-NP-Z2-9]{24}$/.test(normalizedCode)) {
        return json({ error: "Código inválido." }, 401);
      }
      const ip = req.headers.get("cf-connecting-ip") ||
        req.headers.get("x-real-ip") ||
        req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
      const rateKey = await hmacHex(serviceKey, "finance:" + ip);
      const { data: allowed, error: rateError } = await admin.rpc("register_portal_login_attempt", {
        p_key_hash: rateKey, p_success: false, p_check_only: true
      });
      if (rateError) throw rateError;
      if (allowed !== true) return json({ error: "Demasiados intentos. Espera 15 minutos." }, 429);

      const { data: credential, error: credentialError } = await admin
        .from("finance_access_credentials")
        .select("code_salt,code_hash,enabled")
        .eq("id", 1).maybeSingle();
      if (credentialError) throw credentialError;
      const suppliedHash = credential
        ? await digestHex(String(credential.code_salt) + ":" + normalizedCode)
        : "";
      if (!credential?.enabled || !constantTimeEqual(suppliedHash, String(credential.code_hash ?? ""))) {
        await admin.rpc("register_portal_login_attempt", {
          p_key_hash: rateKey, p_success: false, p_check_only: false
        });
        return json({ error: "Código incorrecto." }, 401);
      }

      await admin.rpc("register_portal_login_attempt", {
        p_key_hash: rateKey, p_success: true, p_check_only: false
      });
      const token = randomToken();
      const tokenHash = await digestHex(token);
      const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
      const { error: insertError } = await admin.from("finance_access_sessions").insert({
        token_hash: tokenHash,
        expires_at: expiresAt,
        actor_label: "Contabilidad y Finanzas (código compartido)",
        actor_source: "shared_access_code"
      });
      if (insertError) throw insertError;
      return json({
        session_token: token,
        expires_at: expiresAt,
        actor_label: "Contabilidad y Finanzas"
      });
    }

    const bearer = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (bearer.length < 40 || bearer.length > 200) return json({ error: "Sesión inválida o vencida." }, 401);
    const tokenHash = await digestHex(bearer);
    const { data: session, error: sessionError } = await admin
      .from("finance_access_sessions")
      .select("id,expires_at,revoked_at,actor_label")
      .eq("token_hash", tokenHash).maybeSingle();
    if (sessionError) throw sessionError;
    if (!session || session.revoked_at || new Date(session.expires_at).getTime() <= Date.now()) {
      return json({ error: "Sesión inválida o vencida." }, 401);
    }

    if (action === "logout") {
      const { error } = await admin.from("finance_access_sessions")
        .update({ revoked_at: new Date().toISOString() }).eq("id", session.id);
      if (error) throw error;
      return json({ ok: true });
    }

    await admin.from("finance_access_sessions")
      .update({ last_seen_at: new Date().toISOString() }).eq("id", session.id);
    return json({ valid: true, expires_at: session.expires_at, actor_label: session.actor_label });
  } catch (error) {
    console.error("finance-session error:", error instanceof Error ? error.message : "unknown");
    return json({ error: "No se pudo completar la operación. Inténtalo nuevamente." }, 500);
  }
});