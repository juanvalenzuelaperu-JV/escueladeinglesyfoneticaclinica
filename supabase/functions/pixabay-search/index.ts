import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_ORIGIN = "https://juanvalenzuelaperu-jv.github.io";
const ADMIN_EMAIL = "juanvalenzuelaperu@gmail.com";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const corsHeaders = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function getSecretKey() {
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) {
    const keys = JSON.parse(raw);
    if (keys.default) return keys.default as string;
  }
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  throw new Error("No está configurada la clave privada de Supabase.");
}

const supabaseUrl = Deno.env.get("SUPABASE_URL");
if (!supabaseUrl) throw new Error("Falta SUPABASE_URL.");
const admin = createClient(supabaseUrl, getSecretKey(), {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function authenticate(req: Request) {
  const header = req.headers.get("Authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const { data, error } = await admin.auth.getUser(match[1]);
  if (error || !data.user) return null;
  const email = (data.user.email || "").trim().toLowerCase();
  if (email !== ADMIN_EMAIL || !data.user.email_confirmed_at) return null;
  return data.user;
}

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  if (req.headers.get("origin") !== ALLOWED_ORIGIN) {
    return json({ error: "Origen no permitido." }, 403);
  }
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);

  const user = await authenticate(req);
  if (!user) return json({ error: "Debes iniciar sesión como administrador." }, 401);

  try {
    const body = await req.json();
    const query = String(body.query || "").trim().replace(/\s+/g, " ");
    if (query.length < 2 || query.length > 100) {
      return json({ error: "Escribe una búsqueda de entre 2 y 100 caracteres." }, 400);
    }

    const imageType = ["photo", "illustration", "vector"].includes(body.imageType)
      ? body.imageType
      : "photo";
    const orientation = ["all", "horizontal", "vertical"].includes(body.orientation)
      ? body.orientation
      : "all";
    const filters = { imageType, orientation, safesearch: true, perPage: 24, page: 1 };
    const cacheKey = await sha256(JSON.stringify({ query: query.toLowerCase(), filters }));

    const { data: cached, error: cacheReadError } = await admin
      .from("pixabay_search_cache")
      .select("results,total_hits,expires_at")
      .eq("cache_key", cacheKey)
      .maybeSingle();

    if (cacheReadError) {
      console.error("Cache read error:", cacheReadError.message);
      return json({ error: "No se pudo consultar la caché de imágenes." }, 503);
    }

    if (cached && Date.parse(cached.expires_at) > Date.now()) {
      return json({
        ok: true,
        cached: true,
        totalHits: cached.total_hits,
        hits: cached.results,
      });
    }

    const pixabayKey = Deno.env.get("PIXABAY_API_KEY");
    if (!pixabayKey) return json({ error: "La clave de Pixabay no está configurada." }, 500);

    const url = new URL("https://pixabay.com/api/");
    url.searchParams.set("key", pixabayKey);
    url.searchParams.set("q", query);
    url.searchParams.set("image_type", imageType);
    url.searchParams.set("safesearch", "true");
    url.searchParams.set("per_page", "24");
    url.searchParams.set("page", "1");
    url.searchParams.set("order", "popular");
    if (orientation !== "all") url.searchParams.set("orientation", orientation);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let apiResponse: Response;
    try {
      apiResponse = await fetch(url, { signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }

    if (!apiResponse.ok) {
      console.error("Pixabay API status:", apiResponse.status);
      return json({ error: "Pixabay no pudo completar la búsqueda. Inténtalo más tarde." }, 502);
    }

    const payload = await apiResponse.json();
    const hits = (Array.isArray(payload.hits) ? payload.hits : []).map((item: any) => ({
      id: Number(item.id),
      pageURL: String(item.pageURL || ""),
      type: String(item.type || ""),
      tags: String(item.tags || ""),
      previewURL: String(item.previewURL || ""),
      webformatURL: String(item.webformatURL || ""),
      largeImageURL: String(item.largeImageURL || item.webformatURL || ""),
      imageWidth: Number(item.imageWidth || 0),
      imageHeight: Number(item.imageHeight || 0),
      user: String(item.user || ""),
      userImageURL: String(item.userImageURL || ""),
      views: Number(item.views || 0),
      downloads: Number(item.downloads || 0),
      likes: Number(item.likes || 0),
    }));

    const totalHits = Math.max(0, Number(payload.totalHits || 0));
    const expiresAt = new Date(Date.now() + CACHE_TTL_MS).toISOString();
    const { error: cacheWriteError } = await admin
      .from("pixabay_search_cache")
      .upsert({
        cache_key: cacheKey,
        query,
        filters,
        results: hits,
        total_hits: totalHits,
        expires_at: expiresAt,
        created_at: new Date().toISOString(),
      }, { onConflict: "cache_key" });

    if (cacheWriteError) {
      console.error("Cache write error:", cacheWriteError.message);
      return json({ error: "La búsqueda se realizó, pero no se pudo guardar la caché." }, 503);
    }

    return json({ ok: true, cached: false, totalHits, hits });
  } catch (error) {
    console.error("pixabay-search error:", error);
    return json({ error: "No se pudo completar la búsqueda de imágenes." }, 500);
  }
});
