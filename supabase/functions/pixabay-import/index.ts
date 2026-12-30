import { createClient } from "npm:@supabase/supabase-js@2";

const ADMIN_UID = "1e0f7a7a-5d02-4fa6-9fd6-9bdf01bcd4b4";
const ORIGIN = "https://juanvalenzuelaperu-jv.github.io";
const BUCKET = "evidencias";
const MAX_BYTES = 12 * 1024 * 1024;
const corsHeaders = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin"
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
function publicKey() {
  const keys = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}");
  return keys.default ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
}
function secretKey() {
  const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
  return keys.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}
function isPixabayHost(hostname: string) {
  return hostname === "pixabay.com" || hostname === "cdn.pixabay.com";
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (origin && origin !== ORIGIN) return json({ error: "Origen no autorizado." }, 403);
  if (req.method === "OPTIONS") return new Response("ok", { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = publicKey();
  const serviceKey = secretKey();
  const pixabayKey = Deno.env.get("PIXABAY_API_KEY") ?? "";
  if (!url || !anonKey || !serviceKey) return json({ error: "Servicio de importación no configurado." }, 500);
  if (!pixabayKey) return json({ error: "Falta configurar la clave privada de Pixabay en los secretos de Supabase." }, 503);

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Sesión administrativa requerida." }, 401);
  const authClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await authClient.auth.getUser(token);
  if (authError || authData.user?.id !== ADMIN_UID || !authData.user.email_confirmed_at) {
    return json({ error: "No tienes autorización para importar imágenes." }, 403);
  }

  try {
    const body = await req.json();
    const imageId = Number(body?.imageId);
    if (!Number.isSafeInteger(imageId) || imageId <= 0) return json({ error: "La imagen seleccionada no es válida." }, 400);

    const apiUrl = new URL("https://pixabay.com/api/");
    apiUrl.searchParams.set("key", pixabayKey);
    apiUrl.searchParams.set("id", String(imageId));
    apiUrl.searchParams.set("image_type", "photo");
    apiUrl.searchParams.set("safesearch", "true");
    const lookup = await fetch(apiUrl, { signal: AbortSignal.timeout(15000) });
    if (!lookup.ok) return json({ error: "No se pudo verificar la imagen en Pixabay." }, 502);
    const lookupData = await lookup.json();
    const item = Array.isArray(lookupData?.hits)
      ? lookupData.hits.find((hit: Record<string, unknown>) => Number(hit.id) === imageId)
      : null;
    if (!item?.largeImageURL || !item?.pageURL) return json({ error: "Pixabay ya no ofrece esa imagen." }, 404);

    const sourceUrl = new URL(String(item.largeImageURL));
    const pageUrl = new URL(String(item.pageURL));
    if (sourceUrl.protocol !== "https:" || !isPixabayHost(sourceUrl.hostname) ||
        pageUrl.protocol !== "https:" || pageUrl.hostname !== "pixabay.com") {
      return json({ error: "La fuente de la imagen no es válida." }, 400);
    }

    const imageResponse = await fetch(sourceUrl, { redirect: "error", signal: AbortSignal.timeout(20000) });
    if (!imageResponse.ok) return json({ error: "No se pudo descargar la imagen desde Pixabay." }, 502);
    const mime = (imageResponse.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const extensions: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
    const extension = extensions[mime];
    if (!extension) return json({ error: "Pixabay devolvió un formato de imagen no permitido." }, 415);

    const reader = imageResponse.body?.getReader();
    if (!reader) return json({ error: "No se pudo leer el archivo de imagen." }, 502);
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.length;
      if (total > MAX_BYTES) {
        await reader.cancel();
        return json({ error: "La imagen supera el límite de 12 MB." }, 413);
      }
      chunks.push(part.value);
    }
    if (!total) return json({ error: "Pixabay devolvió una imagen vacía." }, 502);
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const storagePath = "examenes-contexto/pixabay/" + imageId + "." + extension;
    const { error: uploadError } = await admin.storage.from(BUCKET).upload(storagePath, bytes, {
      contentType: mime, cacheControl: "31536000", upsert: true
    });
    if (uploadError) throw uploadError;
    const { data: publicData } = admin.storage.from(BUCKET).getPublicUrl(storagePath);
    return json({
      ok: true, publicUrl: publicData.publicUrl, sourcePageUrl: String(item.pageURL),
      attribution: "Pixabay · " + String(item.user ?? "colaborador")
    });
  } catch (error) {
    console.error("pixabay-import:", error instanceof Error ? error.message : "unknown");
    return json({ error: "No se pudo importar la imagen. Inténtalo nuevamente." }, 500);
  }
});
