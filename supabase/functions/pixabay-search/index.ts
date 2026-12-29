const ORIGIN = "https://juanvalenzuelaperu-jv.github.io";
const ADMIN_EMAIL = "juanvalenzuelaperu@gmail.com";
const ADMIN_USER_ID = "1e0f7a7a-5d02-4fa6-9fd6-9bdf01bcd4b4";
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
async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(v => v.toString(16).padStart(2, "0")).join("");
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.headers.get("origin") !== ORIGIN) return json({ error: "Solicitud no permitida." }, 403);
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);
  try {
    const user = await adminUser(req);
    if (!user) return json({ error: "Debes iniciar sesión con la cuenta administrativa autorizada." }, 401);
    const body = await req.json();
    const query = String(body.query ?? "").trim().replace(/\s+/g, " ");
    if (query.length < 2 || query.length > 80) return json({ error: "La búsqueda debe tener entre 2 y 80 caracteres." }, 400);
    const imageType = "photo";
    const orientation = ["all", "horizontal", "vertical"].includes(body.orientation) ? body.orientation : "all";
    const filters = { imageType, orientation, safesearch: true, perPage: 30 };
    const cacheKey = await sha256(JSON.stringify({ query: query.toLowerCase(), filters }));
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = secretKey();
    const pixabayKey = Deno.env.get("PIXABAY_API_KEY");
    if (!url || !serviceKey || !pixabayKey) return json({ error: "La conexión de búsqueda no está configurada." }, 500);
    const headers = { apikey: serviceKey, Authorization: "Bearer " + serviceKey };
    const now = new Date().toISOString();
    const cachedResponse = await fetch(
      url + "/rest/v1/pixabay_search_cache?cache_key=eq." + cacheKey + "&expires_at=gt." + encodeURIComponent(now) + "&select=results,total_hits",
      { headers }
    );
    if (cachedResponse.ok) {
      const rows = await cachedResponse.json();
      if (Array.isArray(rows) && rows.length) return json({ ok: true, cached: true, totalHits: rows[0].total_hits, hits: rows[0].results });
    }
    const apiUrl = new URL("https://pixabay.com/api/");
    apiUrl.searchParams.set("key", pixabayKey);
    apiUrl.searchParams.set("q", query);
    apiUrl.searchParams.set("image_type", imageType);
    apiUrl.searchParams.set("orientation", orientation);
    apiUrl.searchParams.set("safesearch", "true");
    apiUrl.searchParams.set("per_page", "30");
    const apiResponse = await fetch(apiUrl);
    if (!apiResponse.ok) return json({ error: "Pixabay no pudo completar la búsqueda." }, 502);
    const apiData = await apiResponse.json();
    const hits = (Array.isArray(apiData.hits) ? apiData.hits : []).map((item: any) => ({
      id: Number(item.id), previewURL: String(item.previewURL ?? ""),
      largeImageURL: String(item.largeImageURL ?? ""), pageURL: String(item.pageURL ?? ""),
      tags: String(item.tags ?? ""), user: String(item.user ?? "")
    })).filter((item: any) => Number.isSafeInteger(item.id) && item.id > 0 && item.previewURL && item.largeImageURL && item.pageURL);
    const totalHits = Math.max(0, Number(apiData.totalHits) || 0);
    await fetch(url + "/rest/v1/pixabay_search_cache?on_conflict=cache_key", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify([{
        cache_key: cacheKey, query, filters, results: hits, total_hits: totalHits,
        expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
      }])
    });
    return json({ ok: true, cached: false, totalHits, hits });
  } catch (error) {
    console.error("pixabay-search:", error);
    return json({ error: "No se pudo realizar la búsqueda. Inténtalo nuevamente." }, 500);
  }
});