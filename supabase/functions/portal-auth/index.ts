import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://juanvalenzuelaperu-jv.github.io",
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
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return Array.from(new Uint8Array(signature)).map(b => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (origin && origin !== corsHeaders["Access-Control-Allow-Origin"]) {
    return json({ error: "Origen no autorizado." }, 403);
  }
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  if (!url || !serviceKey || !anonKey) {
    return json({ error: "Servicio de autenticación no configurado." }, 500);
  }

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const publicClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });

  try {
    const body = await req.json();
    const role = body?.role === "teacher" ? "teacher" : body?.role === "student" ? "student" : body?.role === "parent" ? "parent" : null;
    const code = String(body?.code ?? "").trim().toUpperCase();
    const password = String(body?.password ?? "");
    if (!role || !code || !password || code.length > 80 || password.length > 256) {
      return json({ error: "Credenciales inválidas." }, 400);
    }

    const forwarded = req.headers.get("cf-connecting-ip") ||
      req.headers.get("x-real-ip") ||
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    const rateKey = await hmacHex(serviceKey, forwarded + ":" + role + ":" + code);
    const { data: rateAllowed, error: rateError } = await admin.rpc("register_portal_login_attempt", {
      p_key_hash: rateKey, p_success: false, p_check_only: true
    });
    if (rateError) throw rateError;
    if (rateAllowed !== true) return json({ error: "Demasiados intentos. Espera 15 minutos antes de volver a intentarlo." }, 429);

    const { data: stateRow, error: stateError } = await admin
      .from("app_state").select("data").eq("id", "main").single();
    if (stateError || !stateRow?.data) throw stateError ?? new Error("Estado oficial no disponible.");

    const records = role === "student" ? stateRow.data.students : role === "teacher" ? stateRow.data.teachers : stateRow.data.padres;
    const account = records?.[code];
    if (!account || String(account.password ?? "") !== password) {
      await admin.rpc("register_portal_login_attempt", {
        p_key_hash: rateKey, p_success: false, p_check_only: false
      });
      return json({ error: "Usuario o contraseña incorrectos." }, 401);
    }

    await admin.rpc("register_portal_login_attempt", {
      p_key_hash: rateKey, p_success: true, p_check_only: false
    });

    const authEmail = `${role}-${(await digestHex(role + ":" + code)).slice(0, 40)}@portal.jotavalenzuela.invalid`;
    const authPassword = "JVp_" + await hmacHex(serviceKey, role + ":" + code + ":" + password);
    const appMetadata = { role, portal_code: code };

    let authUserId: string | null = null;
    const { data: accountRow, error: accountLookupError } = await admin
      .from("portal_accounts")
      .select("auth_user_id")
      .eq("role", role)
      .eq("portal_code", code)
      .maybeSingle();
    if (accountLookupError) throw accountLookupError;
    authUserId = accountRow?.auth_user_id ?? null;

    if (authUserId) {
      const { data: updated, error: updateError } = await admin.auth.admin.updateUserById(authUserId, {
        password: authPassword,
        email: authEmail,
        email_confirm: true,
        app_metadata: appMetadata
      });
      if (updateError) throw updateError;
      authUserId = updated.user.id;
    } else {
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email: authEmail,
        password: authPassword,
        email_confirm: true,
        app_metadata: appMetadata
      });
      if (createError) {
        const { data: listed, error: listError } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
        if (listError) throw createError;
        const existing = listed.users.find((u: { email?: string }) => u.email === authEmail);
        if (!existing) throw createError;
        const { data: updated, error: updateError } = await admin.auth.admin.updateUserById(existing.id, {
          password: authPassword, email_confirm: true, app_metadata: appMetadata
        });
        if (updateError) throw updateError;
        authUserId = updated.user.id;
      } else {
        authUserId = created.user.id;
      }
      const { error: mapError } = await admin.from("portal_accounts").upsert({
        role, portal_code: code, auth_user_id: authUserId, updated_at: new Date().toISOString()
      }, { onConflict: "role,portal_code" });
      if (mapError) throw mapError;
    }

    const { data: signedIn, error: signInError } = await publicClient.auth.signInWithPassword({
      email: authEmail, password: authPassword
    });
    if (signInError || !signedIn.session) throw signInError ?? new Error("No se pudo crear la sesión segura.");

    return json({ session: signedIn.session, role, code });
  } catch (error) {
    console.error("portal-auth error:", error instanceof Error ? error.message : "unknown");
    return json({ error: "No se pudo completar el inicio de sesión. Inténtalo nuevamente." }, 500);
  }
});
