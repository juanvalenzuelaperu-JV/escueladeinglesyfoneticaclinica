const ORIGIN = "https://juanvalenzuelaperu-jv.github.io";
const cors = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Headers": "apikey, authorization, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "Vary": "Origin"
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.headers.get("origin") !== ORIGIN) return json({ error: "Solicitud no permitida." }, 403);
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);
  try {
    const configuredCode = Deno.env.get("PORTAL_ADMIN_CODE") ?? "";
    if (!/^[0-9]{6}$/.test(configuredCode)) {
      console.error("PORTAL_ADMIN_CODE no está configurado correctamente.");
      return json({ error: "El acceso administrativo aún no está configurado." }, 503);
    }
    const body = await req.json();
    const suppliedCode = String(body.code ?? "").trim();
    if (!/^[0-9]{6}$/.test(suppliedCode) || suppliedCode !== configuredCode) {
      return json({ error: "La clave administrativa no es válida." }, 401);
    }
    return json({ ok: true });
  } catch {
    return json({ error: "No se pudo verificar la clave administrativa." }, 400);
  }
});