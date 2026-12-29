const ORIGIN = "https://juanvalenzuelaperu-jv.github.io";
const ADMIN_EMAIL = "juanvalenzuelaperu@gmail.com";
const ADMIN_USER_ID = "1e0f7a7a-5d02-4fa6-9fd6-9bdf01bcd4b4";
const MAX_BYTES = 12 * 1024 * 1024;
const cors = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Vary": "Origin"
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: cors });
function publicKey() {
  const keys = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}");
  return keys.default ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
}
function secretKey() {
  const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
  return keys.default ?? "";
}
async function adminUser(req: Request) {
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return null;
  const url = Deno.env.get("SUPABASE_URL");
  const key = publicKey();
  if (!url || !key) throw new Error("Auth environment missing");
  const response = await fetch(url + "/auth/v1/user", { headers: { apikey: key, Authorization: auth } });
  if (!response.ok) return null;
  const user = await response.json();
  if (user.id !== ADMIN_USER_ID || (user.email ?? "").toLowerCase() !== ADMIN_EMAIL || !user.email_confirmed_at) return null;
  return user;
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.headers.get("origin") !== ORIGIN) return json({ error: "Solicitud no permitida." }, 403);
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);
  try {
    const user = await adminUser(req);
    if (!user) return json({ error: "Debes iniciar sesión con la cuenta administrativa autorizada." }, 401);
    const body = await req.json();
    const imageId = Number(body.imageId);
    if (!Number.isSafeInteger(imageId) || imageId <= 0) return json({ error: "La imagen seleccionada no es válida." }, 400);
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = secretKey();
    const pixabayKey = Deno.env.get("PIXABAY_API_KEY");
    if (!url || !serviceKey || !pixabayKey) return json({ error: "El servicio de importación no está configurado." }, 500);
    const pixabayUrl = new URL("https://pixabay.com/api/");
    pixabayUrl.searchParams.set("key", pixabayKey);
    pixabayUrl.searchParams.set("id", String(imageId));
    pixabayUrl.searchParams.set("image_type", "photo");
    pixabayUrl.searchParams.set("safesearch", "true");
    const lookup = await fetch(pixabayUrl);
    if (!lookup.ok) return json({ error: "No se pudo verificar la imagen en Pixabay." }, 502);
    const lookupData = await lookup.json();
    const item = Array.isArray(lookupData.hits) ? lookupData.hits.find((hit: any) => Number(hit.id) === imageId) : null;
    if (!item?.largeImageURL || !item?.pageURL) return json({ error: "Pixabay ya no ofrece esa imagen." }, 404);
    const sourceUrl = new URL(item.largeImageURL);
    const pageUrl = new URL(item.pageURL);
    if (sourceUrl.protocol !== "https:" || !["pixabay.com", "cdn.pixabay.com"].includes(sourceUrl.hostname) ||
        pageUrl.protocol !== "https:" || pageUrl.hostname !== "pixabay.com") {
      return json({ error: "La fuente de la imagen no es válida." }, 400);
    }
    const imageResponse = await fetch(sourceUrl, { redirect: "error" });
    if (!imageResponse.ok) return json({ error: "No se pudo descargar la imagen desde Pixabay." }, 502);
    const mime = (imageResponse.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const extensions: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
    const extension = extensions[mime];
    if (!extension) return json({ error: "Pixabay devolvió un formato de imagen no permitido." }, 415);
    const length = Number(imageResponse.headers.get("content-length") ?? 0);
    if (length > MAX_BYTES) return json({ error: "La imagen supera el límite de 12 MB." }, 413);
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
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const storagePath = "examenes-contexto/pixabay/" + imageId + "." + extension;
    const encodedPath = storagePath.split("/").map(encodeURIComponent).join("/");
    const storageUrl = url + "/storage/v1/object/evidencias/" + encodedPath;
    const storageResponse = await fetch(storageUrl, {
      method: "POST",
      headers: {
        apikey: serviceKey, Authorization: "Bearer " + serviceKey,
        "Content-Type": mime, "Cache-Control": "31536000", "x-upsert": "true"
      },
      body: bytes
    });
    if (!storageResponse.ok) {
      console.error("pixabay-import storage:", await storageResponse.text());
      return json({ error: "No se pudo guardar la imagen en el almacenamiento escolar." }, 502);
    }
    const publicUrl = url + "/storage/v1/object/public/evidencias/" + encodedPath;
    const metadata = [{
      pixabay_image_id: imageId, storage_path: storagePath, public_url: publicUrl,
      source_page_url: item.pageURL, source_image_url: item.largeImageURL,
      tags: String(item.tags ?? ""), pixabay_user: String(item.user ?? ""),
      imported_by: user.id, imported_email: ADMIN_EMAIL
    }];
    const dbResponse = await fetch(url + "/rest/v1/pixabay_imports?on_conflict=storage_path", {
      method: "POST",
      headers: {
        apikey: serviceKey, Authorization: "Bearer " + serviceKey,
        "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal"
      },
      body: JSON.stringify(metadata)
    });
    if (!dbResponse.ok) {
      console.error("pixabay-import metadata:", await dbResponse.text());
      await fetch(storageUrl, { method: "DELETE", headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey } });
      return json({ error: "No se pudo registrar la procedencia de la imagen." }, 500);
    }
    return json({
      ok: true, publicUrl, sourcePageUrl: item.pageURL,
      attribution: "Pixabay · " + String(item.user ?? "colaborador")
    });
  } catch (error) {
    console.error("pixabay-import:", error);
    return json({ error: "No se pudo importar la imagen. Inténtalo nuevamente." }, 500);
  }
});