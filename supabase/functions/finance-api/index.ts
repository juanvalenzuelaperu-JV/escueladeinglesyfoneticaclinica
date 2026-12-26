import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigin = "https://juanvalenzuelaperu-jv.github.io";
const bucket = "cobros-privados";
const corsHeaders = {
  "Access-Control-Allow-Origin": allowedOrigin,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin"
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" }
});

async function digestHex(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes)).map(b => b.toString(16).padStart(2, "0")).join("");
}
function safeSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80) || "item";
}
function decodeBase64(value: string): Uint8Array {
  const clean = value.includes(",") ? value.slice(value.indexOf(",") + 1) : value;
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
function fileExt(mime: string, name: string): string {
  const byMime: Record<string, string> = {
    "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf"
  };
  if (byMime[mime]) return byMime[mime];
  const ext = name.split(".").pop()?.toLowerCase() || "";
  return ["jpg", "jpeg", "png", "webp", "pdf"].includes(ext) ? (ext === "jpeg" ? "jpg" : ext) : "";
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (origin && origin !== allowedOrigin) return json({ error: "Origen no autorizado." }, 403);
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !serviceKey) return json({ error: "Servicio financiero no configurado." }, 500);

  try {
    const body = await req.json();
    const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ error: "Sesión inválida o vencida." }, 401);
    const lookup = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const action = String(body?.action || "");

    async function attachPrivateFiles(row: any) {
      for (const kind of ["voucher", "sunat"]) {
        const file = row?.[kind];
        if (!file || typeof file !== "object" || !file.path) continue;
        const path = String(file.path);
        if (!path.startsWith("cobros/") || path.includes("..")) continue;
        const { data: signed, error: signedError } = await lookup.storage.from(bucket).createSignedUrl(path, 300);
        if (signedError) throw signedError;
        file.url = signed.signedUrl;
        delete file.legacyPublicPath;
      }
      return row;
    }


    /* Lectura limitada por identidad de portal: el token JWT se valida
       en Supabase Auth y el código nunca se acepta desde el cuerpo. */
    if (action === "student_list") {
      const { data: authData, error: authError } = await lookup.auth.getUser(token);
      if (authError || !authData?.user) return json({ error: "Sesión de portal inválida o vencida." }, 401);
      const role = String(authData.user.app_metadata?.role || "");
      const portalCode = String(authData.user.app_metadata?.portal_code || "").trim().toUpperCase();
      if (!portalCode || role !== "student") {
        return json({ error: "No tienes autorización para consultar estos cobros." }, 403);
      }
      const allowedCodes = [portalCode];
      // El conjunto es pequeño; se filtra en servidor para contemplar filas
      // históricas byGroup cuyo student_code no refleja todos los códigos asignados.
      const { data: records, error: recordsError } = await lookup.from("finance_cobros")
        .select("legacy_source,legacy_key,legacy_row_id,student_code,raw_data,mes")
        .order("legacy_source").order("legacy_key").order("legacy_row_id");
      if (recordsError) throw recordsError;

      const byStudent: Record<string, { rows: any[] }> = { [portalCode]: { rows: [] } };
      const priorities = new Map<string, number>();
      for (const item of records || []) {
        const rawRow = item.legacy_source === "byStudent" ? item.raw_data : item.raw_data?.row;
        if (!rawRow || typeof rawRow !== "object") continue;
        const listedCodes = Array.isArray(rawRow.studentCodes) ? rawRow.studentCodes.map((x: unknown) => String(x).toUpperCase()) : [];
        const belongs = portalCode === String(item.student_code || "").toUpperCase() ||
          portalCode === String(item.legacy_key || "").toUpperCase() || listedCodes.includes(portalCode);
        if (!belongs) continue;
        const row = { ...rawRow, mes: rawRow.mes || item.mes || null, studentCodes: [portalCode] };
        await attachPrivateFiles(row);
        for (const kind of ["voucher", "sunat"]) {
          if (row[kind]?.url && !row[kind]?.path) {
            delete row[kind].url;
            row[kind].migrationPending = true;
          }
        }
        const key = String(row.id || item.legacy_row_id);
        const bucketRows = byStudent[portalCode].rows;
        const oldIndex = bucketRows.findIndex((x: any) => String(x.id || "") === key);
        const priority = item.legacy_source === "byStudent" ? 2 : 1;
        if (oldIndex < 0) {
          bucketRows.push(row);
          priorities.set(key, priority);
        } else if (priority > (priorities.get(key) || 0)) {
          bucketRows[oldIndex] = row;
          priorities.set(key, priority);
        }
      }
      byStudent[portalCode].rows.sort((a, b) => String(a.mes || "").localeCompare(String(b.mes || "")));
      return json({ byStudent, byGroup: {}, loaded_at: new Date().toISOString() });
    }

    if (token.length < 40 || token.length > 200) return json({ error: "Sesión financiera inválida o vencida." }, 401);
    const tokenHash = await digestHex(token);
    const { data: session, error: sessionError } = await lookup.from("finance_access_sessions")
      .select("id,expires_at,revoked_at,actor_label,actor_source")
      .eq("token_hash", tokenHash).maybeSingle();
    if (sessionError) throw sessionError;
    if (!session || session.revoked_at || new Date(session.expires_at).getTime() <= Date.now()) {
      return json({ error: "Sesión inválida o vencida." }, 401);
    }
    await lookup.from("finance_access_sessions").update({ last_seen_at: new Date().toISOString() }).eq("id", session.id);

    const actorLabel = String(session.actor_label || "Contabilidad y Finanzas (código compartido)").slice(0, 120);
    const actorSource = String(session.actor_source || "shared_access_code").slice(0, 80);
    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { "x-finance-actor-label": actorLabel, "x-finance-actor-source": actorSource } }
    });

    if (action === "migrate_legacy_files") {
      const { data: records, error: recordsError } = await admin.from("finance_cobros")
        .select("id,legacy_source,legacy_key,legacy_row_id,raw_data")
        .order("legacy_source").order("legacy_key").order("legacy_row_id");
      if (recordsError) throw recordsError;
      const reused = new Map<string, { path: string; mime: string; name: string }>();
      const oldPublicPaths = new Set<string>();
      const failures: string[] = [];
      let migrated = 0, alreadyPrivate = 0, legacyBase64 = 0;
      for (const item of records || []) {
        const raw = JSON.parse(JSON.stringify(item.raw_data || {}));
        const createdForRecord: string[] = [];
        const row = item.legacy_source === "byStudent" ? raw : raw?.row;
        if (!row || typeof row !== "object") continue;
        let changed = false;
        for (const kind of ["voucher", "sunat"]) {
          const file = row[kind];
          if (!file || typeof file !== "object") continue;
          if (file.path) {
            alreadyPrivate++;
            if (file.legacyPublicPath) oldPublicPaths.add(String(file.legacyPublicPath));
            if (file.url) {
              delete file.url;
              changed = true;
            }
            continue;
          }
          if (!file.url) continue;
          const originalUrl = String(file.url);
          let bytes: Uint8Array;
          let mime = String(file.mime || "");
          let oldPath = "";
          try {
            if (originalUrl.startsWith("data:")) {
              const match = originalUrl.match(/^data:([^;,]+);base64,/i);
              if (!match) throw new Error("data URI no compatible");
              mime = mime || match[1];
              bytes = decodeBase64(originalUrl);
              legacyBase64++;
            } else {
              const parsed = new URL(originalUrl);
              const prefix = "/storage/v1/object/public/evidencias/";
              if (parsed.hostname !== "clkbwhyqpuiegwnpcntn.supabase.co" || !parsed.pathname.startsWith(prefix)) {
                throw new Error("URL pública fuera del bucket histórico autorizado");
              }
              oldPath = decodeURIComponent(parsed.pathname.slice(prefix.length));
              oldPublicPaths.add(oldPath);
              const cached = reused.get(oldPath);
              if (cached) {
                file.path = cached.path;
                file.mime = cached.mime;
                file.legacyPublicPath = oldPath;
                delete file.url;
                changed = true;
                migrated++;
                continue;
              }
              const { data: blob, error: downloadError } = await admin.storage.from("evidencias").download(oldPath);
              if (downloadError || !blob) throw downloadError || new Error("No se pudo descargar el archivo histórico");
              mime = mime || blob.type || "application/octet-stream";
              bytes = new Uint8Array(await blob.arrayBuffer());
            }
            if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error("archivo vacío o superior a 10 MB");
            const name = String(file.name || "comprobante");
            const ext = fileExt(mime, name);
            if (!ext) throw new Error("tipo de archivo no admitido");
            const safeMime = ["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(mime)
              ? mime
              : ext === "pdf" ? "application/pdf" : ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
            const newPath = `cobros/${safeSegment(item.legacy_key)}/${safeSegment(item.legacy_row_id)}/${crypto.randomUUID()}.${ext}`;
            const { error: uploadError } = await admin.storage.from(bucket).upload(newPath, bytes, {
              contentType: safeMime, upsert: false, cacheControl: "0"
            });
            if (uploadError) throw uploadError;
            createdForRecord.push(newPath);
            const privateFile: Record<string, unknown> = { path: newPath, name: name.slice(0, 180), mime: safeMime, at: file.at || new Date().toISOString() };
            if (oldPath) privateFile.legacyPublicPath = oldPath;
            if (oldPath) reused.set(oldPath, { path: newPath, mime, name });
            row[kind] = privateFile;
            changed = true;
            migrated++;
          } catch (error) {
            failures.push(`${item.legacy_source}/${item.legacy_key}/${item.legacy_row_id}/${kind}: ${error instanceof Error ? error.message : "error"}`);
          }
        }
        if (changed) {
          if (item.legacy_source === "byGroup" && raw.groupRecord && Array.isArray(raw.groupRecord.rows)) {
            raw.groupRecord.rows = raw.groupRecord.rows.map((oldRow: any) =>
              String(oldRow?.id || "") === String(row.id || "") ? { ...oldRow, voucher: row.voucher || null, sunat: row.sunat || null } : oldRow
            );
          }
          const { error: updateError } = await admin.from("finance_cobros").update({ raw_data: raw }).eq("id", item.id);
          if (updateError) {
            if (createdForRecord.length) {
              await admin.storage.from(bucket).remove(createdForRecord);
              for (const [sourcePath, cached] of reused.entries()) {
                if (createdForRecord.includes(cached.path)) reused.delete(sourcePath);
              }
            }
            failures.push(`${item.legacy_source}/${item.legacy_key}/${item.legacy_row_id}: no se pudo actualizar el registro`);
          }
        }
      }
      const { data: refreshedRecords, error: refreshedError } = await admin.from("finance_cobros")
        .select("legacy_source,raw_data");
      if (refreshedError) throw refreshedError;
      const remaining = new Set<string>();
      for (const item of refreshedRecords || []) {
        const raw = item.legacy_source === "byStudent" ? item.raw_data : item.raw_data?.row;
        for (const kind of ["voucher", "sunat"]) {
          const urlValue = raw?.[kind]?.url;
          if (!urlValue || String(urlValue).startsWith("data:")) continue;
          try {
            const parsed = new URL(String(urlValue));
            const prefix = "/storage/v1/object/public/evidencias/";
            if (parsed.hostname === "clkbwhyqpuiegwnpcntn.supabase.co" && parsed.pathname.startsWith(prefix)) remaining.add(decodeURIComponent(parsed.pathname.slice(prefix.length)));
          } catch (_) {}
        }
      }
      const removedPublic: string[] = [];
      for (const oldPath of oldPublicPaths) {
        if (remaining.has(oldPath)) continue;
        const { error: removeError } = await admin.storage.from("evidencias").remove([oldPath]);
        if (!removeError) removedPublic.push(oldPath);
        else failures.push("No se pudo retirar una copia pública antigua: " + oldPath);
      }
      if (removedPublic.length) {
        const removedSet = new Set(removedPublic);
        for (const item of refreshedRecords || []) {
          const raw = JSON.parse(JSON.stringify(item.raw_data || {}));
          const row = item.legacy_source === "byStudent" ? raw : raw?.row;
          if (!row || typeof row !== "object") continue;
          let changed = false;
          for (const kind of ["voucher", "sunat"]) {
            if (row[kind]?.legacyPublicPath && removedSet.has(String(row[kind].legacyPublicPath))) {
              delete row[kind].legacyPublicPath;
              changed = true;
            }
          }
          if (changed) {
            if (item.legacy_source === "byGroup" && raw.groupRecord && Array.isArray(raw.groupRecord.rows)) {
              raw.groupRecord.rows = raw.groupRecord.rows.map((oldRow: any) => {
                const updated = { ...oldRow };
                for (const kind of ["voucher", "sunat"]) {
                  if (updated[kind]?.legacyPublicPath && removedSet.has(String(updated[kind].legacyPublicPath))) {
                    delete updated[kind].legacyPublicPath;
                  }
                }
                return updated;
              });
            }
            const { error: markerError } = await admin.from("finance_cobros").update({ raw_data: raw }).eq("id", item.id);
            if (markerError) failures.push("No se pudo limpiar la referencia pública histórica en un cobro.");
          }
        }
      }
      return json({
        ok: failures.length === 0,
        migrated, alreadyPrivate, legacyBase64,
        publicCopiesRemoved: removedPublic.length,
        remainingPublicCopies: remaining.size,
        failures
      });
    }

    if (action === "archive_orphaned_public_files") {
      const { data: records, error: refsError } = await admin.from("finance_cobros")
        .select("legacy_source,raw_data");
      if (refsError) throw refsError;
      const activePaths = new Set<string>();
      for (const item of records || []) {
        const row = item.legacy_source === "byStudent" ? item.raw_data : item.raw_data?.row;
        for (const kind of ["voucher", "sunat"]) {
          const urlValue = row?.[kind]?.url;
          if (!urlValue || String(urlValue).startsWith("data:")) continue;
          try {
            const parsed = new URL(String(urlValue));
            const prefix = "/storage/v1/object/public/evidencias/";
            if (parsed.hostname === "clkbwhyqpuiegwnpcntn.supabase.co" && parsed.pathname.startsWith(prefix)) {
              activePaths.add(decodeURIComponent(parsed.pathname.slice(prefix.length)));
            }
          } catch (_) {}
        }
      }
      let archived = 0, removed = 0, skippedActive = 0;
      const failures: string[] = [];
      for (const folder of ["cobros", "cobros-voucher", "cobros-sunat"]) {
        const { data: objects, error: listError } = await admin.storage.from("evidencias").list(folder, {
          limit: 1000, offset: 0, sortBy: { column: "name", order: "asc" }
        });
        if (listError) {
          failures.push("No se pudo revisar el archivo público " + folder);
          continue;
        }
        for (const object of objects || []) {
          if (!object?.id || !object.name) continue;
          const oldPath = folder + "/" + object.name;
          if (activePaths.has(oldPath)) { skippedActive++; continue; }
          try {
            const { data: blob, error: downloadError } = await admin.storage.from("evidencias").download(oldPath);
            if (downloadError || !blob) throw downloadError || new Error("descarga no disponible");
            const bytes = new Uint8Array(await blob.arrayBuffer());
            if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error("archivo vacío o superior a 10 MB");
            const name = String(object.name);
            let mime = String(object.metadata?.mimetype || blob.type || "");
            const ext = fileExt(mime, name);
            if (!ext) throw new Error("extensión no admitida");
            if (!["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(mime)) {
              mime = ext === "pdf" ? "application/pdf" : ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
            }
            const privatePath = "legacy-archive/" + oldPath;
            const { error: uploadError } = await admin.storage.from(bucket).upload(privatePath, bytes, {
              contentType: mime, upsert: true, cacheControl: "0"
            });
            if (uploadError) throw uploadError;
            archived++;
            const { error: removeError } = await admin.storage.from("evidencias").remove([oldPath]);
            if (removeError) throw removeError;
            removed++;
          } catch (error) {
            failures.push(oldPath + ": " + (error instanceof Error ? error.message : "error"));
          }
        }
      }
      return json({ ok: failures.length === 0, archived, publicCopiesRemoved: removed, skippedActive, failures });
    }

    if (action === "list") {
      const { data, error } = await admin.from("finance_cobros")
        .select("legacy_source,legacy_key,legacy_row_id,raw_data,mes")
        .order("legacy_source").order("legacy_key").order("legacy_row_id");
      if (error) throw error;
      const byStudent: Record<string, { rows: any[] }> = {};
      const priorities = new Map<string, number>();
      const addRow = async (code: string, raw: any, meta: any, priority: number) => {
        if (!code || !raw || typeof raw !== "object") return;
        if (!byStudent[code]) byStudent[code] = { rows: [] };
        const row = await attachPrivateFiles({
          ...raw,
          mes: raw.mes || meta.mes || null,
          __financeSource: meta.source,
          __financeKey: meta.key,
          __financeRowId: meta.rowId
        });
        const key = String(row.id || meta.rowId);
        const bucketRows = byStudent[code].rows;
        const oldIndex = bucketRows.findIndex((x: any) => String(x.id || "") === key);
        const priorityKey = code + ":" + key;
        if (oldIndex < 0) {
          bucketRows.push(row);
          priorities.set(priorityKey, priority);
        } else if (priority > (priorities.get(priorityKey) || 0)) {
          bucketRows[oldIndex] = row;
          priorities.set(priorityKey, priority);
        }
      };
      for (const item of data || []) {
        if (item.legacy_source === "byStudent") {
          await addRow(String(item.legacy_key), item.raw_data, {
            source: item.legacy_source, key: item.legacy_key, rowId: item.legacy_row_id, mes: item.mes
          }, 2);
        } else {
          const groupRecord = item.raw_data?.groupRecord || {};
          const row = item.raw_data?.row;
          const codes = Array.isArray(row?.studentCodes) ? row.studentCodes.map((x: unknown) => String(x).toUpperCase()) : [];
          for (const code of codes) {
            await addRow(code, row, {
              source: item.legacy_source, key: item.legacy_key, rowId: item.legacy_row_id,
              mes: row?.mes || groupRecord.mes || item.mes
            }, 1);
          }
        }
      }
      for (const value of Object.values(byStudent)) value.rows.sort((a, b) => String(a.mes || "").localeCompare(String(b.mes || "")));
      return json({ byStudent, byGroup: {}, loaded_at: new Date().toISOString() });
    }

    if (action === "upsert") {
      const source = String(body?.source || "");
      const key = String(body?.key || "");
      const rowId = String(body?.row_id || "");
      const row = body?.row;
      if (!["byStudent", "byGroup"].includes(source) || !key || !rowId ||
          !row || typeof row !== "object" || Array.isArray(row) || String(row.id || "") !== rowId) {
        return json({ error: "Datos del cobro inválidos." }, 400);
      }
      if (row.mes && !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(row.mes))) return json({ error: "Periodo inválido." }, 400);
      const cleanRow = { ...row };
      delete cleanRow.__financeSource;
      delete cleanRow.__financeKey;
      delete cleanRow.__financeRowId;
      let rawData: any = cleanRow;
      if (source === "byGroup") {
        const { data: oldRecord, error: oldError } = await admin.from("finance_cobros")
          .select("raw_data").eq("legacy_source", source).eq("legacy_key", key)
          .eq("legacy_row_id", rowId).maybeSingle();
        if (oldError) throw oldError;
        const groupRecord = oldRecord?.raw_data?.groupRecord || null;
        if (groupRecord && Array.isArray(groupRecord.rows)) {
          groupRecord.rows = groupRecord.rows.map((existing: any) =>
            String(existing?.id || "") === rowId ? cleanRow : existing
          );
        }
        rawData = { row: cleanRow, groupRecord };
      }
      const payload: Record<string, unknown> = {
        legacy_source: source, legacy_key: key, legacy_row_id: rowId,
        student_code: Array.isArray(cleanRow.studentCodes) ? String(cleanRow.studentCodes[0] || "") || null : (source === "byStudent" ? key : null),
        group_id: source === "byGroup" ? key : null,
        mes: cleanRow.mes || null, tipo: cleanRow.tipo || null, concepto: cleanRow.concepto || null,
        monto: Number.isFinite(Number(cleanRow.monto)) ? Number(cleanRow.monto) : null,
        estado: cleanRow.estado || null, raw_data: rawData
      };
      const { error } = await admin.from("finance_cobros").upsert(payload, { onConflict: "legacy_source,legacy_key,legacy_row_id" });
      if (error) throw error;
      return json({ ok: true });
    }

    if (action === "delete") {
      const source = String(body?.source || "");
      const key = String(body?.key || "");
      const rowId = String(body?.row_id || "");
      if (!["byStudent", "byGroup"].includes(source) || !key || !rowId) return json({ error: "Referencia inválida." }, 400);
      const { data: existing, error: readError } = await admin.from("finance_cobros")
        .select("raw_data").eq("legacy_source", source).eq("legacy_key", key)
        .eq("legacy_row_id", rowId).maybeSingle();
      if (readError) throw readError;
      const row = source === "byStudent" ? existing?.raw_data : existing?.raw_data?.row;
      const privatePaths = ["voucher", "sunat"].map(kind => row?.[kind]?.path)
        .filter((path: unknown) => typeof path === "string" && path.startsWith("cobros/") && !path.includes(".."));
      const { error } = await admin.from("finance_cobros").delete()
        .eq("legacy_source", source).eq("legacy_key", key).eq("legacy_row_id", rowId);
      if (error) throw error;
      let filesRemoved = true;
      if (privatePaths.length) {
        const { error: fileError } = await admin.storage.from(bucket).remove(privatePaths);
        filesRemoved = !fileError;
        if (fileError) console.warn("No se pudieron retirar todos los comprobantes privados de una fila eliminada.");
      }
      return json({ ok: true, files_removed: filesRemoved });
    }

    if (action === "upload") {
      const mime = String(body?.mime || "");
      const name = String(body?.name || "comprobante");
      const key = String(body?.key || "");
      const rowId = String(body?.row_id || "");
      const kind = String(body?.kind || "");
      const base64 = String(body?.base64 || "");
      const ext = fileExt(mime, name);
      if (!["voucher", "sunat"].includes(kind) || !key || !rowId || !ext ||
          !["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(mime)) {
        return json({ error: "Archivo o referencia no permitidos." }, 400);
      }
      const bytes = decodeBase64(base64);
      if (!bytes.length || bytes.length > 10 * 1024 * 1024) return json({ error: "El archivo supera el límite de 10 MB." }, 413);
      const path = `cobros/${safeSegment(key)}/${safeSegment(rowId)}/${crypto.randomUUID()}.${ext}`;
      const { error } = await admin.storage.from(bucket).upload(path, bytes, {
        contentType: mime, upsert: false, cacheControl: "0"
      });
      if (error) throw error;
      return json({ ok: true, path, name: name.slice(0, 180), mime, at: new Date().toISOString() });
    }

    if (action === "signed_url") {
      const path = String(body?.path || "");
      if (!path.startsWith("cobros/") || path.includes("..")) return json({ error: "Ruta inválida." }, 400);
      const { data, error } = await admin.storage.from(bucket).createSignedUrl(path, 300);
      if (error) throw error;
      return json({ url: data.signedUrl, expires_in: 300 });
    }

    if (action === "delete_file") {
      const path = String(body?.path || "");
      if (!path.startsWith("cobros/") || path.includes("..")) return json({ error: "Ruta inválida." }, 400);
      const { error } = await admin.storage.from(bucket).remove([path]);
      if (error) throw error;
      return json({ ok: true });
    }

    return json({ error: "Acción no permitida." }, 400);
  } catch (error) {
    console.error("finance-api error:", error instanceof Error ? error.message : "unknown");
    return json({ error: "No se pudo completar la operación financiera." }, 500);
  }
});
