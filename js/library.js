// ספרייה: בענן (Supabase) כשהטבלאות קיימות, אחרת במכשיר (IndexedDB). המודלים המובנים תמיד זמינים.

const URL_ = "https://ktqmwpbzcnzkhjskqisy.supabase.co";
const KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt0cW13cGJ6Y256a2hqc2txaXN5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAxODM4OTgsImV4cCI6MjEwNTc1OTg5OH0.uPKn4hrLk16jhDoajMjPl4OmV5j1b3bMIECVmOdhWGI";
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };
const BUCKET = "madpeset-files";

export const BUILTIN = "builtin";

// ---------- נושאים ----------
// כל קובץ שייך לנושא, לפי מה שנוצר או לפי השם. ספרייה ששמה מתאים לנושא מקבלת את הקבצים שלו.
export const TOPICS = [
  { id: "menorah", name: "חנוכיה", words: ["חנוכ", "חנוכיה", "חנוכייה", "menorah", "hanuk"] },
  { id: "israel", name: "ארץ ישראל", words: ["ארץ ישראל", "ישראל", "מפה", "מפת", "טופוגרפ", "israel", "topo"] },
  { id: "relief", name: "תבליטים", words: ["תבליט", "ליטופן", "relief", "litho"] },
  { id: "silhouette", name: "צלליות", words: ["צללית", "צלליות", "silhouette"] },
];
export function topicOf(text) {
  const t = String(text || "").toLowerCase();
  return TOPICS.find((x) => x.words.some((w) => t.includes(w)))?.id || null;
}
export const fileTopic = (f) => f.meta?.topic || topicOf(`${f.name} ${f.note || ""}`);
// תגיות: כל הנושאים שהקובץ שייך אליהם, לא רק הראשון. חנוכייה בצללית היא גם חנוכיה וגם צללית
export function topicsOf(text) {
  const t = String(text || "").toLowerCase();
  return TOPICS.filter((x) => x.words.some((w) => t.includes(w))).map((x) => x.id);
}
export function fileTopics(f) {
  const s = new Set(topicsOf(`${f.name} ${f.note || ""}`));
  if (f.meta?.topic) s.add(f.meta.topic);
  return TOPICS.map((x) => x.id).filter((id) => s.has(id));
}
export const topicName = (id) => TOPICS.find((x) => x.id === id)?.name || id;
// האם הקובץ שייך לספרייה: לפי הנושא, ואם לספרייה אין נושא מוכר, לפי מילה משותפת בשם
export function belongs(file, folderName) {
  const ft = topicOf(folderName);
  if (ft) return fileTopic(file) === ft;
  // שורש פשוט: בלי ו' החיבור ובלי סיומת רבים, כדי ש"גביעים" ימצא "גביע"
  const stem = (w) => w.replace(/^ו(?=.{3})/, "").replace(/(ים|ות)$/, (m, _, o, str) => (str.length >= 5 ? "" : m));
  const words = String(folderName).toLowerCase().split(/[\s,.:\-]+/).map(stem).filter((w) => w.length >= 3);
  const name = String(file.name).toLowerCase();
  return words.some((w) => name.includes(w));
}

async function rest(path) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { headers: H });
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}
async function api(body) {
  const r = await fetch(`${URL_}/functions/v1/madpeset-api`, {
    method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `שגיאה ${r.status}`);
  return j;
}

// ---------- IndexedDB ----------
function idb() {
  return new Promise((res, rej) => {
    const q = indexedDB.open("madpeset", 1);
    q.onupgradeneeded = () => {
      const d = q.result;
      d.createObjectStore("folders", { keyPath: "id" });
      d.createObjectStore("files", { keyPath: "id" });
    };
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
  });
}
async function tx(store, mode, fn) {
  const d = await idb();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    const out = fn(s);
    t.oncomplete = () => res(out && "result" in out ? out.result : undefined);
    t.onerror = () => rej(t.error);
  });
}
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());

// ---------- גרסאות ----------
// קובץ שנשמר שוב אחרי שינוי הוא גרסה חדשה של אותו מודל. כל הגרסאות חולקות meta.vgroup (המזהה של הגרסה הראשונה).
export const groupKey = (f) => f.meta?.vgroup || f.id;
export const versionOf = (f) => f.meta?.version || 1;
// מקבץ רשימת קבצים: לכל מודל שורה אחת, של הגרסה האחרונה, ומתחתיה כל הגרסאות
export function groupVersions(files) {
  const map = new Map();
  for (const f of files) { const k = groupKey(f); if (!map.has(k)) map.set(k, []); map.get(k).push(f); }
  return [...map.values()].map((list) => {
    list.sort((a, b) => versionOf(b) - versionOf(a) || (a.created_at < b.created_at ? 1 : -1));
    return { head: list[0], versions: list };
  });
}
// חיפוש: כל המילים צריכות להופיע, בשם, בהערה, במקור, בנושא או בתיקייה
export function matches(f, query, folderName = "") {
  const hay = `${f.name} ${f.note || ""} ${f.meta?.source?.label || ""} ${f.meta?.source?.url || ""} ${f.meta?.vnote || ""} ${fileTopics(f).map(topicName).join(" ")} ${folderName} ${f.format}`.toLowerCase();
  return String(query).toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

// ---------- ממשק אחיד ----------
export class Library {
  constructor() { this.mode = "checking"; this.builtins = []; }

  async init() {
    try {
      await rest("madpeset_folders?select=id&limit=1");
      this.mode = "cloud";
    } catch {
      this.mode = "local";
      const n = await tx("folders", "readonly", (s) => s.count());
      if (!n) await tx("folders", "readwrite", (s) => s.put({ id: uid(), name: "כללי", sort: 1 }));
    }
    try {
      const j = await (await fetch("models/index.json")).json();
      this.builtin = j;
      this.builtins = [{ id: BUILTIN, folder: j.folder, files: j.files }, ...(j.folders || []).map((x) => ({ id: `${BUILTIN}-${x.id}`, folder: x.folder, files: x.files }))];
    } catch { this.builtin = null; this.builtins = []; }
    return this.mode;
  }

  builtinFiles(folderId) {
    return this.builtins.filter((b) => !folderId || b.id === folderId).flatMap((b) => b.files.map((f) => ({
      id: `builtin:${f.file}`, folder_id: b.id, name: f.name, note: f.note, builtin: true, url: `models/${f.file}`,
      format: (/\.(stl|3mf|obj|ply)$/i.exec(f.file)?.[1] || "stl").toLowerCase(),
      meta: { source: { kind: "builtin", label: `ספרייה מובנית: ${b.folder}` }, ...(f.size ? { size: f.size } : {}) },
    })));
  }

  async folderRows() {
    return this.mode === "cloud"
      ? rest("madpeset_folders?select=id,name,sort&order=sort,created_at")
      : (await tx("folders", "readonly", (s) => s.getAll())).sort((a, b) => a.sort - b.sort);
  }

  // קריאה אחת לכל הספרייה: תיקיות וקבצים יחד
  async snapshot() {
    const [rows, files] = await Promise.all([this.folderRows(), this.allFiles()]);
    const count = (id) => new Set(files.filter((f) => f.folder_id === id).map(groupKey)).size;
    const folders = [
      ...this.builtins.map((b) => ({ id: b.id, name: b.folder, builtin: true, count: b.files.length })),
      ...rows.map((f) => ({ ...f, count: count(f.id) })),
    ];
    return { folders, files: [...this.builtinFiles(), ...files] };
  }

  async folders() { return (await this.snapshot()).folders; }

  async allFiles() {
    if (this.mode === "cloud") {
      return rest("madpeset_files?select=id,folder_id,name,path,format,size_bytes,meta,note,created_at&order=created_at.desc");
    }
    const all = await tx("files", "readonly", (s) => s.getAll());
    return all.map(({ blob, ...f }) => f).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  }

  async files(folderId) {
    if (String(folderId).startsWith(BUILTIN)) return this.builtinFiles(folderId);
    return (await this.allFiles()).filter((f) => f.folder_id === folderId);
  }

  async load(file) {
    if (file.builtin) return (await fetch(file.url)).arrayBuffer();
    if (this.mode === "cloud") {
      const r = await fetch(`${URL_}/storage/v1/object/public/${BUCKET}/${file.path}`);
      if (!r.ok) throw new Error("הקובץ לא נמצא באחסון");
      return r.arrayBuffer();
    }
    const f = await tx("files", "readonly", (s) => s.get(file.id));
    return f.blob.arrayBuffer();
  }

  async save(folderId, name, format, buffer, meta) {
    if (String(folderId).startsWith(BUILTIN)) throw new Error("זו תיקייה מובנית. בוחרים תיקייה אחרת לשמירה");
    if (this.mode === "cloud") {
      const s = await api({ action: "sign", folder_id: folderId, name, format, size: buffer.byteLength });
      const up = await fetch(`${URL_}/storage/v1/object/upload/sign/${BUCKET}/${s.path}?token=${encodeURIComponent(s.token)}`, {
        method: "PUT", headers: { "Content-Type": "application/octet-stream", "x-upsert": "false" }, body: buffer,
      });
      if (!up.ok) throw new Error("ההעלאה לאחסון נכשלה");
      await api({ action: "confirm", id: s.id, meta });
      return s.id;
    }
    const id = uid();
    await tx("files", "readwrite", (s) => s.put({
      id, folder_id: folderId, name, format, size_bytes: buffer.byteLength, meta,
      created_at: new Date().toISOString(), blob: new Blob([buffer]),
    }));
    return id;
  }

  async createFolder(name) {
    if (this.mode === "cloud") return (await api({ action: "folder_create", name })).id;
    const id = uid();
    await tx("folders", "readwrite", (s) => s.put({ id, name, sort: 100 + Date.now() / 1e13 }));
    return id;
  }

  async renameFile(id, name) {
    if (this.mode === "cloud") return api({ action: "file_rename", id, name });
    const f = await tx("files", "readonly", (s) => s.get(id));
    await tx("files", "readwrite", (s) => s.put({ ...f, name }));
  }

  async moveFile(id, folderId) {
    if (this.mode === "cloud") return api({ action: "file_move", id, folder_id: folderId });
    const f = await tx("files", "readonly", (s) => s.get(id));
    await tx("files", "readwrite", (s) => s.put({ ...f, folder_id: folderId }));
  }


  // עדכון חלקי של המטא: מקור, גרסה, תמונה ממוזערת
  async patchMeta(id, patch) {
    if (this.mode === "cloud") return api({ action: "file_meta", id, meta: patch });
    const f = await tx("files", "readonly", (s) => s.get(id));
    await tx("files", "readwrite", (s) => s.put({ ...f, meta: { ...(f.meta || {}), ...patch } }));
  }

  async setNote(id, note) {
    if (this.mode === "cloud") return api({ action: "file_note", id, note });
    const f = await tx("files", "readonly", (s) => s.get(id));
    await tx("files", "readwrite", (s) => s.put({ ...f, note }));
  }

  // מחיקה בענן היא רכה, ולכן אפשר לבטל אותה. במכשיר שומרים את הרשומה בצד עד לביטול
  async deleteFile(id) {
    if (this.mode === "cloud") return api({ action: "file_delete", id });
    const f = await tx("files", "readonly", (s) => s.get(id));
    (this._trash ||= new Map()).set(id, f);
    await tx("files", "readwrite", (s) => s.delete(id));
  }

  async restoreFile(id) {
    if (this.mode === "cloud") return api({ action: "file_restore", id });
    const f = this._trash?.get(id);
    if (f) await tx("files", "readwrite", (s) => s.put(f));
  }

  async renameFolder(id, name) {
    if (this.mode === "cloud") return api({ action: "folder_rename", id, name });
    const f = await tx("folders", "readonly", (s) => s.get(id));
    await tx("folders", "readwrite", (s) => s.put({ ...f, name }));
  }

  async deleteFolder(id) {
    if (this.mode === "cloud") return api({ action: "folder_delete", id });
    const files = (await tx("files", "readonly", (s) => s.getAll())).filter((f) => f.folder_id === id);
    const folder = await tx("folders", "readonly", (s) => s.get(id));
    (this._trashFolders ||= new Map()).set(id, { folder, files });
    for (const f of files) await tx("files", "readwrite", (s) => s.delete(f.id));
    await tx("folders", "readwrite", (s) => s.delete(id));
  }

  async restoreFolder(id) {
    if (this.mode === "cloud") return api({ action: "folder_restore", id });
    const t = this._trashFolders?.get(id); if (!t) return;
    await tx("folders", "readwrite", (s) => s.put(t.folder));
    for (const f of t.files) await tx("files", "readwrite", (s) => s.put(f));
  }
}
