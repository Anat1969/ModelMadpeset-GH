// MODELMADPESET-GH: הכתיבה היחידה לספרייה. בודקת כל שדה, מגבילה קצב, מחיקה רכה.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BUCKET = "madpeset-files";
const FORMATS = ["stl", "3mf", "obj", "ply"];
const MAX = 100 * 1024 * 1024;
const uuid = /^[0-9a-f-]{36}$/;
const META_MAX = 24000; // כולל תמונה ממוזערת של כמה ק"ב

const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const clean = (s: unknown, n: number) =>
  typeof s === "string" ? s.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n) : "";

async function recent(table: string, minutes: number) {
  const since = new Date(Date.now() - minutes * 60000).toISOString();
  const { count } = await db.from(table).select("id", { count: "exact", head: true }).gte("created_at", since);
  return count ?? 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "רק POST" }, 405);
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ error: "גוף הבקשה אינו JSON" }, 400); }
  const a = b.action;

  if (a === "sign") {
    const name = clean(b.name, 160);
    const size = Number(b.size);
    const format = clean(b.format, 4).toLowerCase();
    const folder = clean(b.folder_id, 36);
    if (!name) return json({ error: "חסר שם קובץ" }, 400);
    if (!FORMATS.includes(format)) return json({ error: "סוג קובץ לא נתמך. נתמכים: STL, 3MF, OBJ, PLY" }, 400);
    if (!(size > 0 && size <= MAX)) return json({ error: "הקובץ גדול מ-100 מ\"ב" }, 400);
    if (folder && !uuid.test(folder)) return json({ error: "ספרייה לא תקינה" }, 400);
    if ((await recent("madpeset_files", 60)) >= 120) return json({ error: "יותר מדי העלאות בשעה האחרונה. נסי שוב מאוחר יותר" }, 429);
    const path = `${crypto.randomUUID()}.${format}`;
    const { data: row, error } = await db.from("madpeset_files")
      .insert({ name, path, format, size_bytes: size, folder_id: folder || null }).select("id").single();
    if (error) return json({ error: error.message }, 400);
    const { data: s, error: e2 } = await db.storage.from(BUCKET).createSignedUploadUrl(path);
    if (e2) return json({ error: e2.message }, 500);
    return json({ id: row.id, path, token: s.token });
  }

  if (a === "confirm") {
    const id = clean(b.id, 36);
    if (!uuid.test(id)) return json({ error: "מזהה לא תקין" }, 400);
    const meta = typeof b.meta === "object" && b.meta && JSON.stringify(b.meta).length < META_MAX ? b.meta : {};
    const { data: f } = await db.from("madpeset_files").select("path").eq("id", id).single();
    if (!f) return json({ error: "לא נמצא" }, 404);
    const { data: list } = await db.storage.from(BUCKET).list("", { search: f.path });
    if (!list?.some((o) => o.name === f.path)) return json({ error: "הקובץ לא הגיע לאחסון" }, 400);
    const { error } = await db.from("madpeset_files").update({ status: "ready", meta }).eq("id", id);
    return error ? json({ error: error.message }, 400) : json({ ok: true });
  }

  if (a === "folder_create") {
    const name = clean(b.name, 80);
    if (!name) return json({ error: "חסר שם ספרייה" }, 400);
    if ((await recent("madpeset_folders", 60)) >= 30) return json({ error: "יותר מדי ספריות חדשות בשעה האחרונה" }, 429);
    const { data, error } = await db.from("madpeset_folders").insert({ name, sort: 100 }).select().single();
    return error ? json({ error: error.message }, 400) : json(data);
  }

  const id = clean(b.id, 36);
  if (!uuid.test(id)) return json({ error: "מזהה לא תקין" }, 400);
  const now = new Date().toISOString();
  const ops: Record<string, () => PromiseLike<{ error: unknown }>> = {
    folder_rename: () => db.from("madpeset_folders").update({ name: clean(b.name, 80) || "ספרייה" }).eq("id", id),
    folder_delete: async () => {
      await db.from("madpeset_files").update({ deleted_at: now }).eq("folder_id", id);
      return db.from("madpeset_folders").update({ deleted_at: now }).eq("id", id);
    },
    file_rename: () => db.from("madpeset_files").update({ name: clean(b.name, 160) || "קובץ" }).eq("id", id),
    file_note: () => db.from("madpeset_files").update({ note: clean(b.note, 2000) }).eq("id", id),
    file_move: () => {
      const f = clean(b.folder_id, 36);
      return db.from("madpeset_files").update({ folder_id: uuid.test(f) ? f : null }).eq("id", id);
    },
    file_delete: () => db.from("madpeset_files").update({ deleted_at: now }).eq("id", id),
    // ביטול מחיקה: המחיקה רכה, ולכן מספיק לנקות את deleted_at
    file_restore: () => db.from("madpeset_files").update({ deleted_at: null }).eq("id", id),
    folder_restore: async () => {
      const { data: f } = await db.from("madpeset_folders").select("deleted_at").eq("id", id).single();
      if (!f?.deleted_at) return { error: null };
      // רק הקבצים שנמחקו יחד עם התיקייה, לא קבצים שנמחקו בה קודם
      await db.from("madpeset_files").update({ deleted_at: null }).eq("folder_id", id).eq("deleted_at", f.deleted_at);
      return db.from("madpeset_folders").update({ deleted_at: null }).eq("id", id);
    },
    // עדכון חלקי של המטא: מקור הקובץ, גרסה, תמונה ממוזערת ותוצאת הבדיקה
    file_meta: async () => {
      const patch = b.meta;
      if (typeof patch !== "object" || !patch || Array.isArray(patch)) return { error: { message: "מטא לא תקין" } };
      const { data: f } = await db.from("madpeset_files").select("meta").eq("id", id).single();
      if (!f) return { error: { message: "לא נמצא" } };
      const meta = { ...(f.meta ?? {}), ...(patch as Record<string, unknown>) };
      if (JSON.stringify(meta).length >= META_MAX) return { error: { message: "המטא גדול מדי" } };
      return db.from("madpeset_files").update({ meta }).eq("id", id);
    },
  };
  const op = ops[String(a)];
  if (!op) return json({ error: "פעולה לא מוכרת" }, 400);
  const { error } = await op();
  return error ? json({ error: String((error as { message?: string }).message ?? error) }, 400) : json({ ok: true });
});
