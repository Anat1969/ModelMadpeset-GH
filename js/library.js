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

// ---------- ממשק אחיד ----------
export class Library {
  constructor() { this.mode = "checking"; }

  async init() {
    try {
      await rest("madpeset_folders?select=id&limit=1");
      this.mode = "cloud";
    } catch {
      this.mode = "local";
      const n = await tx("folders", "readonly", (s) => s.count());
      if (!n) await tx("folders", "readwrite", (s) => s.put({ id: uid(), name: "כללי", sort: 1 }));
    }
    try { this.builtin = await (await fetch("models/index.json")).json(); } catch { this.builtin = null; }
    return this.mode;
  }

  async folders() {
    const list = this.mode === "cloud"
      ? await rest("madpeset_folders?select=id,name,sort&order=sort,created_at")
      : (await tx("folders", "readonly", (s) => s.getAll())).sort((a, b) => a.sort - b.sort);
    const files = await this.allFiles();
    const count = (id) => files.filter((f) => f.folder_id === id).length;
    const out = list.map((f) => ({ ...f, count: count(f.id) }));
    if (this.builtin) out.unshift({ id: BUILTIN, name: this.builtin.folder, builtin: true, count: this.builtin.files.length });
    return out;
  }

  async allFiles() {
    if (this.mode === "cloud") {
      return rest("madpeset_files?select=id,folder_id,name,path,format,size_bytes,meta,note,created_at&order=created_at.desc");
    }
    const all = await tx("files", "readonly", (s) => s.getAll());
    return all.map(({ blob, ...f }) => f).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  }

  async files(folderId) {
    if (folderId === BUILTIN) {
      return this.builtin.files.map((f) => ({
        id: `builtin:${f.file}`, name: f.name, note: f.note, format: (/\.(stl|3mf|obj|ply)$/i.exec(f.file)?.[1] || "stl").toLowerCase(), builtin: true, url: `models/${f.file}`,
      }));
    }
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
    if (folderId === BUILTIN) throw new Error("זו ספרייה מובנית. בחרי ספרייה אחרת לשמירה");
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

  async deleteFile(id) {
    if (this.mode === "cloud") return api({ action: "file_delete", id });
    await tx("files", "readwrite", (s) => s.delete(id));
  }
}
