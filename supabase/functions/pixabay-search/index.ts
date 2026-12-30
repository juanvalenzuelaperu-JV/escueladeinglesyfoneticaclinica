import { createClient } from "npm:@supabase/supabase-js@2";

const ADMIN_UID = "1e0f7a7a-5d02-4fa6-9fd6-9bdf01bcd4b4";
const ORIGIN = "https://juanvalenzuelaperu-jv.github.io";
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

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (origin && origin !== ORIGIN) return json({ error: "Origen no autorizado." }, 403);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = publicKey();
  const pixabayKey = Deno.env.get("PIXABAY_API_KEY") ?? "";
  if (!url || !anonKey) return json({ error: "Servicio de autorización no configurado." }, 500);
  if (!pixabayKey) return json({ error: "Falta configurar la clave privada de Pixabay en los secretos de Supabase." }, 503);

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Sesión administrativa requerida." }, 401);
  const client = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await client.auth.getUser(token);
  if (authError || authData.user?.id !== ADMIN_UID || !authData.user.email_confirmed_at) {
    return json({ error: "No tienes autorización para utilizar la biblioteca de imágenes." }, 403);
  }

  try {
    const body = await req.json();
    const query = String(body?.query ?? "").trim().replace(/\s+/g, " ");
    if (query.length < 2 || query.length > 80) return json({ error: "La búsqueda debe tener entre 2 y 80 caracteres." }, 400);
    const params = new URLSearchParams({
      key: pixabayKey, q: query, image_type: "photo", orientation: "all",
      safesearch: "true", per_page: "24"
    });
    const response = await fetch("https://pixabay.com/api/?" + params.toString(), {
      headers: { "Accept": "application/json" },
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) {
      console.error("Pixabay search returned HTTP", response.status);
      return json({ error: "Pixabay no pudo completar la búsqueda. Inténtalo nuevamente." }, 502);
    }
    const data = await response.json();
    const hits = (Array.isArray(data?.hits) ? data.hits : []).map((item: Record<string, unknown>) => ({
      id: Number(item.id), previewURL: String(item.previewURL ?? ""),
      largeImageURL: String(item.largeImageURL ?? ""), pageURL: String(item.pageURL ?? ""),
      tags: String(item.tags ?? ""), user: String(item.user ?? "")
    })).filter((item: {id:number;previewURL:string;largeImageURL:string;pageURL:string}) =>
      Number.isSafeInteger(item.id) && item.id > 0 && item.previewURL && item.largeImageURL && item.pageURL
    );
    return json({ ok: true, cached: false, totalHits: Math.max(0, Number(data?.totalHits) || 0), hits });
  } catch (error) {
    console.error("pixabay-search:", error instanceof Error ? error.message : "unknown");
    return json({ error: "No se pudo realizar la búsqueda. Inténtalo nuevamente." }, 500);
  }
});
