import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_ORIGIN = "https://juanvalenzuelaperu-jv.github.io";
const ADMIN_EMAIL = "juanvalenzuelaperu@gmail.com";
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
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

function getImageExtension(contentType: string, bytes: Uint8Array) {
  if (contentType === "image/jpeg" && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (contentType === "image/png" && bytes.length >= 8 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "png";
  if (contentType === "image/webp" && bytes.length >= 12 &&
      String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "webp";
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.headers.get("origin") !== ALLOWED_ORIGIN) {
    return json({ error: "Origen no permitido." }, 403);
  }
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);

  const user = await authenticate(req);
  if (!user) return json({ error: "Debes iniciar sesión como administrador." }, 401);

  let storagePath = "";
  try {
    const body = await req.json();
    const imageId = Number(body.imageId);
    const imageUrl = new URL(String(body.imageUrl || ""));
    const pageUrl = new URL(String(body.pageUrl || ""));
    const tags = String(body.tags || "").slice(0, 500);
    const pixabayUser = String(body.user || "").slice(0, 100);

    if (!Number.isSafeInteger(imageId) || imageId <= 0) {
      return json({ error: "Identificador de imagen no válido." }, 400);
    }
    if (imageUrl.protocol !== "https:" ||
        !["pixabay.com", "cdn.pixabay.com"].includes(imageUrl.hostname) ||
        !imageUrl.pathname.startsWith("/get/")) {
      return json({ error: "La imagen no pertenece a una dirección válida de Pixabay." }, 400);
    }
    if (pageUrl.protocol !== "https:" ||
        pageUrl.hostname !== "pixabay.com" ||
        !pageUrl.pathname.startsWith("/")) {
      return json({ error: "La página de atribución no es válida." }, 400);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    let imageResponse: Response;
    try {
      imageResponse = await fetch(imageUrl, { redirect: "error", signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }

    if (!imageResponse.ok) return json({ error: "No se pudo descargar la imagen de Pixabay." }, 502);
    const contentType = (imageResponse.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!["image/jpeg", "image/png", "image/webp"].includes(contentType)) {
      return json({ error: "Pixabay devolvió un formato de imagen no permitido." }, 415);
    }
    const lengthHeader = Number(imageResponse.headers.get("content-length") || 0);
    if (lengthHeader > MAX_IMAGE_BYTES) return json({ error: "La imagen supera el límite de 8 MB." }, 413);

    const bytes = new Uint8Array(await imageResponse.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) {
      return json({ error: "La imagen está vacía o supera el límite de 8 MB." }, 413);
    }
    const extension = getImageExtension(contentType, bytes);
    if (!extension) return json({ error: "El archivo descargado no coincide con un formato de imagen válido." }, 415);

    storagePath = `preguntas/pixabay/${imageId}-${crypto.randomUUID()}.${extension}`;
    const { error: uploadError } = await admin.storage
      .from("evidencias")
      .upload(storagePath, bytes, {
        contentType,
        cacheControl: "31536000",
        upsert: false,
      });
    if (uploadError) {
      console.error("Storage upload error:", uploadError.message);
      return json({ error: "No se pudo guardar la imagen en la biblioteca escolar." }, 500);
    }

    const { data: publicData } = admin.storage.from("evidencias").getPublicUrl(storagePath);
    const { error: metadataError } = await admin.from("pixabay_imports").insert({
      pixabay_image_id: imageId,
      storage_path: storagePath,
      public_url: publicData.publicUrl,
      source_page_url: pageUrl.toString(),
      source_image_url: imageUrl.toString(),
      tags,
      pixabay_user: pixabayUser,
      imported_by: user.id,
      imported_email: (user.email || ADMIN_EMAIL).toLowerCase(),
    });

    if (metadataError) {
      console.error("Pixabay metadata insert error:", metadataError.message);
      await admin.storage.from("evidencias").remove([storagePath]);
      storagePath = "";
      return json({ error: "No se pudo guardar la información de atribución de la imagen." }, 500);
    }

    return json({
      ok: true,
      path: storagePath,
      publicUrl: publicData.publicUrl,
      source: "Pixabay",
      sourcePageUrl: pageUrl.toString(),
      imageId,
      tags,
    });
  } catch (error) {
    console.error("pixabay-import error:", error);
    if (storagePath) {
      try { await admin.storage.from("evidencias").remove([storagePath]); } catch (_) {}
    }
    return json({ error: "No se pudo importar la imagen." }, 500);
  }
});
