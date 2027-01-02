import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { analyze } from "./analyze.js";
import { advise, mateFit } from "./advisor.js";
import { pack } from "./pack.js";
import { Library, BUILTIN, TOPICS, topicOf, belongs, fileTopics, topicName, groupKey, versionOf, groupVersions, matches } from "./library.js";

const VERSION = "2.0.1 · 02.01.2027";
const $ = (id) => document.getElementById(id);
const fmt = (x, d = 1) => Number(x).toLocaleString("he-IL", { maximumFractionDigits: d, minimumFractionDigits: d });
const int = (x) => Math.round(x).toLocaleString("he-IL");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("he-IL", { day: "2-digit", month: "2-digit", year: "numeric" }) : "");

// נפח הבנייה של X2D לפי המפרט שפורסם: 256 × 256 × 260 בנחיר הראשי, ו-235.5 רוחב כשמדפיסים בשני הנחירים
const PRINTERS = [
  { id: "x2d", name: "Bambu Lab X2D", w: 256, d: 256, h: 260, dualW: 235.5, slicer: "Bambu Studio" },
  { id: "p250", name: "פלטה 250 × 250 מ\"מ", w: 250, d: 250, h: 250 },
  { id: "bambu", name: "Bambu Lab X1 / P1 / A1", w: 256, d: 256, h: 256, slicer: "Bambu Studio" },
  { id: "mk4", name: "Prusa MK4", w: 250, d: 210, h: 220, slicer: "PrusaSlicer" },
  { id: "ender3", name: "Creality Ender 3", w: 220, d: 220, h: 250, slicer: "Cura" },
  { id: "mini", name: "Prusa Mini / A1 mini", w: 180, d: 180, h: 180, slicer: "PrusaSlicer" },
  { id: "k1max", name: "Creality K1 Max", w: 300, d: 300, h: 300, slicer: "Creality Print" },
];

// ---------- סצנה ----------
const canvas = $("view");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.localClippingEnabled = true;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xefefeb);
const camera = new THREE.PerspectiveCamera(35, 1, 0.5, 5000);
camera.up.set(0, 0, 1);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xffffff, 0xb9b4a8, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(-200, -260, 420);
scene.add(sun);
const fill = new THREE.DirectionalLight(0xffffff, 0.5);
fill.position.set(250, 200, 120);
scene.add(fill);

const cutPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 1e6); // משאיר את מה שמתחת ל-z
const ghostPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -1e6); // משאיר את מה שמעל

const uni = { zMin: { value: 0 }, zMax: { value: 1 }, heightMode: { value: 1 } };
const solidMat = new THREE.MeshStandardMaterial({ color: 0xd9d6cf, roughness: 0.78, metalness: 0, clippingPlanes: [cutPlane] });
solidMat.onBeforeCompile = (sh) => {
  Object.assign(sh.uniforms, uni);
  sh.vertexShader = sh.vertexShader
    .replace("#include <common>", "#include <common>\nvarying float vZ;")
    .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvZ = (modelMatrix * vec4(transformed, 1.0)).z;");
  sh.fragmentShader = sh.fragmentShader
    .replace("#include <common>", `#include <common>
varying float vZ; uniform float zMin; uniform float zMax; uniform float heightMode;
vec3 ramp(float t){
  // מכהה לבהיר: הבהירות עולה עם הגובה בלי נסיגה (L* 22, 33, 53, 69, 87, 98)
  vec3 c[6];
  c[0]=vec3(.122,.208,.329); c[1]=vec3(.141,.341,.310); c[2]=vec3(.361,.541,.290);
  c[3]=vec3(.761,.655,.353); c[4]=vec3(.918,.851,.659); c[5]=vec3(.984,.973,.941);
  float x=clamp(t,0.,1.)*5.; int i=int(min(floor(x),4.));
  return pow(mix(c[i],c[i+1],x-float(i)), vec3(2.2));
}`)
    .replace("#include <color_fragment>", `#include <color_fragment>
if(heightMode>.5){ diffuseColor.rgb = ramp(clamp((vZ-zMin)/max(zMax-zMin,1e-3),0.,1.)); }`);
};
const capMat = new THREE.MeshBasicMaterial({ color: 0xff7a1a, side: THREE.BackSide, clippingPlanes: [cutPlane] });
const ghostMat = new THREE.MeshBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.07, depthWrite: false, clippingPlanes: [ghostPlane] });
// שכבות סימון מעל המודל: אדום לבעיה, בורדו לבחירה
const overlay = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, clippingPlanes: [cutPlane] });
const hiMat = overlay(0xd32f2f, 0.92), selMat = overlay(0x7a1f3d, 0.88);
const hiGroup = new THREE.Group(), selGroup = new THREE.Group();
scene.add(hiGroup, selGroup);

let bed = null, model = null, current = null, stats = null, report = null, dims = null, viewNow = "iso", modelToken = 0;
const selected = new Set(); // חלקים שנבחרו בתצוגה
const undoStack = [];
let issueId = null;

function buildBed(p) {
  if (bed) scene.remove(bed);
  bed = new THREE.Group();
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.d), new THREE.MeshStandardMaterial({ color: 0x2b2b2b, roughness: 0.9 }));
  plate.position.z = -0.3;
  bed.add(plate);
  const pts = [];
  for (let x = -p.w / 2; x <= p.w / 2 + 1e-6; x += 10) pts.push(x, -p.d / 2, 0, x, p.d / 2, 0);
  for (let y = -p.d / 2; y <= p.d / 2 + 1e-6; y += 10) pts.push(-p.w / 2, y, 0, p.w / 2, y, 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  const grid = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x4a4a4a }));
  grid.position.z = -0.2;
  bed.add(grid);
  const box = new THREE.Box3(new THREE.Vector3(-p.w / 2, -p.d / 2, 0), new THREE.Vector3(p.w / 2, p.d / 2, p.h));
  bed.add(new THREE.Box3Helper(box, 0xbdbdb8));
  scene.add(bed);
}

function resize() {
  const r = canvas.parentElement.getBoundingClientRect();
  renderer.setSize(r.width, r.height, false);
  camera.aspect = r.width / Math.max(r.height, 1);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas.parentElement);
renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });

function frameCam(view) {
  const p = printer();
  const s = dims || [p.w, p.d, p.h / 3];
  const R = Math.max(s[0], s[1], s[2] * 2, 60);
  const cz = dims ? s[2] / 2 : 0;
  controls.target.set(0, 0, cz);
  const dist = R * 1.55 * Math.max(1, 1.1 / camera.aspect);
  if (view === "top") camera.position.set(0, -0.001, dist * 1.25);
  else if (view === "front") camera.position.set(0, -dist * 1.3, cz + R * 0.08);
  else camera.position.set(dist * 0.55, -dist * 0.9, dist * 0.75);
  camera.lookAt(controls.target);
}
function frame(view = "iso") {
  viewNow = view;
  frameCam(view);
  document.querySelectorAll("[data-view]").forEach((b) => b.classList.toggle("on", b.dataset.view === view));
}

// ---------- הניתוח רץ ברקע ----------
let worker = null, jobId = 0;
const jobs = new Map();
function analyzeAsync(pos, opt = {}) {
  return new Promise((res, rej) => {
    const id = ++jobId;
    jobs.set(id, { res, rej, pos, opt });
    try {
      if (!worker) {
        worker = new Worker(new URL("./analyze-worker.js", import.meta.url), { type: "module" });
        worker.onmessage = (e) => { const j = jobs.get(e.data.id); if (!j) return; jobs.delete(e.data.id); e.data.error ? j.rej(new Error(e.data.error)) : j.res(e.data.r); };
        worker.onerror = () => { worker = false; for (const [k, j] of jobs) { jobs.delete(k); try { j.res(analyze(j.pos, j.opt)); } catch (err) { j.rej(err); } } };
      }
      if (worker) worker.postMessage({ id, pos, opt }); else throw new Error("no worker");
    } catch { jobs.delete(id); try { res(analyze(pos, opt)); } catch (err) { rej(err); } }
  });
}

// ---------- טעינה ----------
async function parse(buffer, format) {
  let obj;
  if (format === "stl") {
    const { STLLoader } = await import("three/addons/loaders/STLLoader.js");
    obj = new THREE.Mesh(new STLLoader().parse(buffer));
  } else if (format === "3mf") {
    const { ThreeMFLoader } = await import("three/addons/loaders/3MFLoader.js");
    obj = new ThreeMFLoader().parse(buffer);
  } else if (format === "obj") {
    const { OBJLoader } = await import("three/addons/loaders/OBJLoader.js");
    obj = new OBJLoader().parse(new TextDecoder().decode(buffer));
  } else if (format === "ply") {
    const { PLYLoader } = await import("three/addons/loaders/PLYLoader.js");
    obj = new THREE.Mesh(new PLYLoader().parse(buffer));
  } else throw new Error("סוג קובץ לא נתמך. נתמכים: STL, 3MF, OBJ, PLY");
  // איחוד כל הרשתות לגאומטריה אחת, משולשים נפרדים, בקואורדינטות עולם
  obj.updateMatrixWorld(true);
  const parts = [];
  obj.traverse((m) => {
    if (!m.isMesh) return;
    let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    g.applyMatrix4(m.matrixWorld);
    parts.push(g.getAttribute("position").array);
  });
  if (!parts.length) throw new Error("לא נמצאו משולשים בקובץ");
  const total = parts.reduce((s, a) => s + a.length, 0);
  const pos = new Float32Array(total);
  let o = 0;
  for (const a of parts) { pos.set(a, o); o += a.length; }
  return pos;
}

// מעמיד את המודל במרכז המשטח, על הנקודה הנמוכה שלו. מחזיר את המידות
function place(pos) {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  for (let i = 0; i < pos.length; i += 3) { pos[i] -= cx; pos[i + 1] -= cy; pos[i + 2] -= minZ; }
  return [maxX - minX, maxY - minY, maxZ - minZ];
}

function disposeGroup(g) { for (const c of [...g.children]) { g.remove(c); c.geometry?.dispose(); } }

// מציג מערך משולשים כמודל הנוכחי, ומזמין ניתוח ברקע
function setModel(pos, opt = {}) {
  dims = place(pos);
  current.pos = pos;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  if (model) { scene.remove(model); model.children[0].geometry.dispose(); }
  model = new THREE.Group();
  model.add(new THREE.Mesh(geo, solidMat), new THREE.Mesh(geo, capMat), new THREE.Mesh(geo, ghostMat));
  scene.add(model);
  stats = null; report = null;
  selected.clear(); clearIssue(); disposeGroup(selGroup); $("selbar").hidden = true;
  uni.zMin.value = 0; uni.zMax.value = dims[2];
  $("drop").classList.add("hidden");
  ["deck", "legend", "layers"].forEach((id) => ($(id).hidden = false));
  setupLayers();
  renderLegend();
  renderTitle();
  renderChecks();
  updateTools();
  if (!opt.keepView) frame(opt.view || "iso");
  const token = ++modelToken;
  analyzeAsync(pos).then((r) => {
    if (token !== modelToken) return;
    stats = r;
    renderChecks(); updateTools(); autoMate(token); backfillThumb();
  }).catch((err) => { if (token === modelToken) { console.error(err); $("verdict").textContent = "הבדיקה נכשלה"; $("verdictSub").textContent = String(err.message || err); } });
}

async function openBuffer(buffer, name, format, from = {}, opt = {}) {
  if (!opt.quiet) toast("טוען…", 0);
  try {
    const pos = opt.pos ? Float32Array.from(opt.pos) : await parse(buffer, format);
    const origin = from.origin || null;
    current = {
      buffer, name, format, libId: from.libId || null, origin,
      base: { buffer, format, libId: from.libId || null },
      source: opt.source || origin?.meta?.source || null,
      extra: opt.extra, topic: opt.topic, design: opt.design, modified: false, ops: [], origPos: null, mate: undefined,
    };
    undoStack.length = 0;
    setModel(pos, { keepView: opt.keepView, view: opt.view });
    document.title = `מדפסת: ${name}`;
    markCurrent();
    $("dlPrint").disabled = false;
    if (stageNow !== "create") setStage("check");
    if (!opt.quiet) toast("נפתח. הבדיקה רצה", 1600);
  } catch (e) {
    console.error(e);
    toast(`לא הצלחתי לפתוח את הקובץ: ${e.message}. מייצאים מחדש כ-STL בינארי ומנסים שוב.`, 7000);
  }
}

function closeModel() {
  if (!current) return;
  stopPlay();
  modelToken++;
  if (model) { scene.remove(model); model.children[0].geometry.dispose(); model = null; }
  current = null; stats = null; report = null; dims = null; undoStack.length = 0;
  selected.clear(); clearIssue(); disposeGroup(selGroup);
  cutPlane.constant = 1e6; ghostPlane.constant = -1e6;
  ["deck", "legend", "layers", "selbar", "keyNums", "checkNext", "printSum", "prepH", "printNext"].forEach((id) => ($(id).hidden = true));
  $("drop").classList.remove("hidden");
  $("checksEmpty").hidden = false; $("printEmpty").hidden = false;
  $("checkList").innerHTML = ""; $("prepList").innerHTML = "";
  $("verdict").textContent = "בדיקה"; $("verdictSub").textContent = "חמש שאלות לפני שמדפיסים"; $("verdictBox").dataset.st = "";
  $("st-check").textContent = "אין קובץ פתוח"; delete $("st-check").closest("button").dataset.state;
  $("st-print").textContent = "הגדרות והורדה"; $("printTitle").textContent = "הדפסה";
  $("dlPrint").disabled = true;
  document.title = "מדפסת: בקרה לפני הדפסה";
  history.replaceState(null, "", "./");
  markCurrent(); frame("iso");
}

function formatOf(name) {
  const m = /\.(stl|3mf|obj|ply)$/i.exec(name || "");
  return m ? m[1].toLowerCase() : null;
}
const bare = (name) => name.replace(/\.[^.]+$/, "");
async function openFile(file) {
  const format = formatOf(file.name);
  if (!format) return toast("הקובץ צריך להיות STL, 3MF, OBJ או PLY", 4000);
  openBuffer(await file.arrayBuffer(), bare(file.name), format, {}, { source: { kind: "file", label: `מהמחשב: ${file.name}`, at: new Date(file.lastModified || Date.now()).toISOString() } });
}

// ---------- כותרת הקובץ: שם, מידות, מקור וגרסה ----------
function renderTitle() {
  if (!current) return;
  $("fileTitle").textContent = current.name;
  const bits = [`${fmt(dims[0])} × ${fmt(dims[1])} × ${fmt(dims[2])} מ"מ`];
  const o = current.origin;
  if (o && (o.meta?.version || 1) > 1) bits.push(`גרסה ${o.meta.version}`);
  if (current.source?.label) bits.push(`מקור: ${current.source.label}`);
  if (current.modified) bits.push(`שונה: ${current.ops.slice(-2).join(", ")}`);
  $("fileMeta").textContent = bits.join(" · ");
  $("fileMeta").title = bits.join("\n");
  const b = $("saveBtn");
  const saved = !!current.libId && !current.modified;
  b.disabled = saved || stageNow === "create" && !current.pos;
  b.textContent = saved ? "נשמר" : current.modified && o && !o.builtin ? "שמירה כגרסה חדשה" : "שמירה";
  $("scalePct").value = 100;
}

// ---------- שכבות ----------
const layerH = () => parseFloat($("layerH").value);
function setupLayers() {
  const n = Math.max(1, Math.ceil(dims[2] / layerH() - 1e-6));
  const r = $("layerRange");
  r.max = n; r.value = n;
  setLayer(n);
}
function setLayer(L) {
  const n = +$("layerRange").max;
  const z = L * layerH();
  const full = L >= n;
  cutPlane.constant = full ? 1e6 : z;
  ghostPlane.constant = full ? -1e6 : -z;
  $("layerNum").textContent = `שכבה ${L.toLocaleString("he-IL")} מתוך ${n.toLocaleString("he-IL")}`;
  $("layerZ").textContent = full ? `הגובה המלא: ${fmt(dims[2])} מ"מ` : `גובה ${fmt(z, 2)} מ"מ · הכתום הוא החתך שמודפס עכשיו`;
}
$("layerRange").addEventListener("input", (e) => { stopPlay(); setLayer(+e.target.value); });
let playing = null;
function stopPlay() { if (playing) cancelAnimationFrame(playing); playing = null; $("playBtn").classList.remove("on"); }
$("playBtn").addEventListener("click", () => {
  if (playing) return stopPlay();
  const r = $("layerRange"), n = +r.max, t0 = performance.now(), dur = Math.min(9000, 2500 + n * 25);
  $("playBtn").classList.add("on");
  const step = (t) => {
    const L = Math.max(1, Math.round(((t - t0) / dur) * n));
    r.value = Math.min(L, n); setLayer(+r.value);
    if (L < n) playing = requestAnimationFrame(step); else stopPlay();
  };
  playing = requestAnimationFrame(step);
});

// ---------- עוזר הבדיקות ----------
const printer = () => PRINTERS.find((p) => p.id === $("printer").value) || PRINTERS[0];
const groupOpen = new Map(); // מה המשתמשת פתחה או סגרה, נשמר בין רינדורים
const ctx = () => ({
  printer: printer(), layerH: layerH(), infill: parseFloat($("infill").value), bytes: current.base?.buffer?.byteLength,
  extra: current.extra, topic: current.topic || topicOf(current.name), mate: current.mate,
});
const COUNT = (g) => (g.bad ? `${g.bad === 1 ? "תקלה אחת" : g.bad + " תקלות"}` : g.warn ? `${g.warn === 1 ? "הערה אחת" : g.warn + " הערות"}` : g.tips ? `${g.tips === 1 ? "הצעה אחת" : g.tips + " הצעות"}` : "תקין");

function renderChecks() {
  if (!current) return;
  $("checksEmpty").hidden = true;
  const st = $("st-check"), stb = st.closest("button"), box = $("verdictBox");
  if (!stats) {
    box.dataset.st = "wait";
    $("verdict").textContent = "בודק את המודל…";
    $("verdictSub").textContent = `${fmt(dims[0])} × ${fmt(dims[1])} × ${fmt(dims[2])} מ"מ. חמש שאלות, כמה שניות.`;
    $("keyNums").hidden = true; $("checkNext").hidden = true;
    $("checkList").innerHTML = `<p class="wait">אטימות, חלקים, תליות, דפנות דקות, חיבורים.</p>`;
    st.textContent = "בודק…"; delete stb.dataset.state;
    return;
  }
  const r = (report = advise(stats, ctx()));
  box.dataset.st = r.verdict.st;
  $("verdict").textContent = r.verdict.text;
  const firstBad = r.groups.flatMap((g) => g.items).find((i) => i.st === "bad") || r.groups.flatMap((g) => g.items).find((i) => i.st === "warn");
  $("verdictSub").textContent = firstBad ? `הדבר הראשון: ${firstBad.k}, ${firstBad.v}.` : r.tips ? `אין תקלות. ${r.tips === 1 ? "יש הצעה אחת" : `יש ${r.tips} הצעות`} לחיסכון.` : "כל הבדיקות עברו.";
  $("keyNums").hidden = false;
  $("keyNums").innerHTML = [
    ["זמן", `כ-${r.est.hours < 1 ? int(r.est.hours * 60) : fmt(r.est.hours)}`, r.est.hours < 1 ? "דקות" : "שעות"],
    ["חומר", `כ-${int(r.est.grams)}`, "גרם"],
    ["שכבות", int(r.layers), `× ${layerH()}`],
    ["חלקים", int(Math.max(1, (stats.components || []).filter((c) => !c.dust).length)), "בקובץ"],
  ].map(([k, v, u]) => `<div><small>${k}</small><b>${v}</b><span>${u}</span></div>`).join("");
  st.textContent = r.bad ? `${r.bad} תקלות לתיקון` : r.warn ? `מוכן, ${r.warn} הערות` : "מוכן להדפסה";
  stb.dataset.state = r.verdict.st;
  $("checkNext").hidden = false;
  $("checkNextTxt").innerHTML = r.bad ? `<b>${r.bad} תקלות</b> יופיעו גם בשלב ההדפסה, עם מה לעשות.` : `<b>השלב הבא:</b> מה להגדיר בתוכנת החיתוך, והורדה.`;
  $("checkList").innerHTML = r.groups.map((g) => {
    const open = groupOpen.has(g.id) ? groupOpen.get(g.id) : g.st !== "ok" || g.tips > 0;
    return `<section class="grp${open ? " open" : ""}" data-st="${g.st}" data-g="${g.id}">
      <header role="button" tabindex="0" aria-expanded="${open}" title="לחיצה פותחת או סוגרת את הבדיקות של השאלה הזו"><i class="light"></i><h3>${g.title}</h3><small>${g.sub}</small><span class="cnt">${COUNT(g)}</span></header>
      <ol>${g.items.map((c) => {
        const loud = c.st === "bad" || c.st === "warn" || c.st === "tip";
        return `<li class="${c.st}${loud ? " open" : ""}" data-id="${c.id}">
          <span class="dot"></span><span class="k">${esc(c.k)}</span><span class="v">${esc(c.v)}</span>
          <p class="why">${esc(c.why || "")}</p>
          <div class="acts">${c.act ? `<button class="btn small primary" data-act="${c.act.id}" data-arg="${esc(c.act.arg ?? "")}">${esc(c.act.label)}</button>` : ""}${c.show ? `<button class="btn small${issueId === c.id ? " on" : ""}" data-show="${c.id}" title="צובע באדום על המודל את המקום המדויק">${issueId === c.id ? "הסתרה" : "הצגה על המודל"}</button>` : ""}<button class="link" data-how>איך נבדק</button></div>
          <p class="how" hidden>${esc(c.how || "")}</p></li>`;
      }).join("")}</ol></section>`;
  }).join("");
  renderPrint(r);
}
const itemById = (id) => report?.groups.flatMap((g) => g.items).find((i) => i.id === id);
$("checkList").addEventListener("click", (e) => {
  const act = e.target.closest("[data-act]");
  if (act) return runAct(act.dataset.act, act.dataset.arg);
  const show = e.target.closest("[data-show]");
  if (show) return toggleIssue(itemById(show.dataset.show));
  const how = e.target.closest("[data-how]");
  if (how) { const p = how.closest("li").querySelector(".how"); p.hidden = !p.hidden; return; }
  const head = e.target.closest(".grp > header");
  if (head) { const s = head.parentElement; const o = !s.classList.contains("open"); s.classList.toggle("open", o); head.setAttribute("aria-expanded", o); groupOpen.set(s.dataset.g, o); return; }
  e.target.closest("li")?.classList.toggle("open");
});
$("checkList").addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.matches(".grp > header")) { e.preventDefault(); e.target.click(); } });

function setSelect(id, value, label) {
  const s = $(id);
  if (![...s.options].some((o) => o.value === value)) s.add(new Option(label, value));
  s.value = value; s.dispatchEvent(new Event("change"));
}
function runAct(id, arg) {
  if (id === "orient") return orientTo(arg);
  if (id === "rot") return rotate(arg);
  if (id === "scale-fit") return scaleBy(+arg / 100, `הקטנה ל-${arg}%`);
  if (id === "drop") return dropFloating();
  if (id === "dust") return removeComps((stats.components || []).filter((c) => c.dust).map((c) => c.id), "מחיקת רסיסים");
  if (id === "infill") { setSelect("infill", arg, `מילוי ${Math.round(arg * 100)}%`); return toast(`המילוי עודכן ל-${Math.round(arg * 100)}%`, 2200); }
  if (id === "layer") { setSelect("layerH", arg, `שכבה ${arg}`); return toast(`גובה השכבה עודכן ל-${arg} מ"מ`, 2200); }
  if (id === "arrange") return arrangeParts();
  if (id === "mate") return findMate(true);
}

// ---------- הצגת הבעיה על המודל עצמו ----------
function subset(pred) {
  const pos = current.pos, n = pos.length / 9;
  let m = 0; for (let t = 0; t < n; t++) if (pred(t)) m++;
  const out = new Float32Array(m * 9);
  let o = 0; for (let t = 0; t < n; t++) if (pred(t)) { out.set(pos.subarray(t * 9, t * 9 + 9), o); o += 9; }
  return out;
}
function meshOf(arr, mat) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(arr, 3));
  return new THREE.Mesh(g, mat);
}
function clearIssue() { issueId = null; disposeGroup(hiGroup); $("issue").hidden = true; }
function toggleIssue(item) {
  if (!item || !stats) return;
  const same = issueId === item.id;
  clearIssue();
  if (!same) {
    const sh = item.show;
    if (sh.flag) hiGroup.add(meshOf(subset((t) => stats.flags[t] & sh.flag), hiMat));
    if (sh.comps) { const set = new Set(sh.comps); hiGroup.add(meshOf(subset((t) => set.has(stats.compOf[t])), hiMat)); }
    if (sh.points) {
      const r = Math.max(0.7, Math.max(...dims) / 110), geo = new THREE.SphereGeometry(r, 12, 8);
      for (const p of sh.points) { const m = new THREE.Mesh(geo, hiMat); m.position.set(p[0], p[1], p[2]); hiGroup.add(m); }
    }
    issueId = item.id;
    $("issueTxt").textContent = `מסומן באדום: ${item.k}, ${item.v}`;
    $("issue").hidden = false;
  }
  renderChecks();
}
$("issueClear").addEventListener("click", () => { clearIssue(); renderChecks(); });

// ---------- שלב ההדפסה: מה להגדיר בתוכנת החיתוך ----------
function renderPrint(r) {
  $("printEmpty").hidden = true;
  ["printSum", "prepH", "printNext"].forEach((id) => ($(id).hidden = false));
  $("printSum").innerHTML = [
    ["זמן", `כ-${fmt(r.est.hours)}`, "שעות"],
    ["פילמנט", `כ-${int(r.est.grams)}`, `גרם · ${fmt(r.meters, 0)} מ'`],
    ["שכבות", int(r.layers), `× ${layerH()} מ"מ`],
    ["גובה", fmt(dims[2]), 'מ"מ'],
  ].map(([k, v, u]) => `<div><small>${k}</small><b>${v}</b><span>${u}</span></div>`).join("");
  $("prepList").innerHTML = r.steps.map((c, i) => `<li class="${c.st}"><i>${i + 1}</i><span class="k">${esc(c.k)}</span><span class="v">${esc(c.v)}</span><span class="how">${esc(c.how)}</span></li>`).join("");
  const bad = r.steps.filter((c) => c.st === "bad").length;
  $("printTitle").textContent = bad ? `הדפסה: ${bad} דברים לפני` : "הדפסה: מוכן";
  $("st-print").textContent = `כ-${fmt(r.est.hours)} שעות · ${int(r.est.grams)} גרם`;
}

function renderLegend() {
  const h = $("colorMode").dataset.mode === "height";
  $("legend").innerHTML = (h ? `<div class="ramp" style="background:linear-gradient(to left,#1f3554,#24574f,#5c8a4a,#c2a75a,#ead9a8,#fbf8f0)"></div>
    <div class="row"><span>0 מ"מ: כהה</span><span>${fmt(dims[2])} מ"מ: בהיר</span></div>` : `<div><b>צבע אחיד</b>, כמו פילמנט אחד</div>`)
    + `<div class="keys"><span><i class="c-cut"></i>החתך בשכבה</span><span><i class="c-bad"></i>בעיה</span><span><i class="c-sel"></i>חלק שנבחר</span></div>
    <div class="mouse">גרירה מסובבת · גלגלת מקרבת · לחיצה ימנית מזיזה · לחיצה על חלק בוחרת</div>`;
}
$("colorMode").addEventListener("click", (e) => {
  const b = e.currentTarget, h = b.dataset.mode !== "height";
  b.dataset.mode = h ? "height" : "solid";
  b.querySelector("span").textContent = h ? "צבע: גובה" : "צבע: אחיד";
  uni.heightMode.value = h ? 1 : 0;
  if (dims) renderLegend();
});
document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => frame(b.dataset.view)));

// ---------- כלים למודל: כל פעולה נשמרת לביטול ----------
function pushUndo(label) {
  if (!current.origPos) current.origPos = current.pos.slice();
  undoStack.push({ pos: current.pos.slice(), label });
  let bytes = undoStack.reduce((s, u) => s + u.pos.byteLength, 0);
  while (undoStack.length > 1 && bytes > 160e6) bytes -= undoStack.shift().pos.byteLength;
}
function commit(pos, label, opt = {}) {
  current.modified = true; current.ops.push(label); current.libId = null; current.mate = undefined;
  setModel(pos, { keepView: true });
  if (opt.reframe !== false) frame(viewNow);
  markCurrent();
  toast(label, 5000, { label: "ביטול", fn: undo });
}
function undo() {
  const u = undoStack.pop();
  if (!u || !current) return;
  current.ops.pop();
  if (!undoStack.length) { current.modified = false; current.libId = current.base.libId; }
  setModel(u.pos, { keepView: true }); frame(viewNow); markCurrent();
  toast(`בוטל: ${u.label}`, 2200);
}
function resetModel() {
  if (!current?.origPos) return;
  const p = current.origPos.slice();
  undoStack.length = 0; current.ops = []; current.modified = false; current.libId = current.base.libId; current.origPos = null;
  setModel(p, { keepView: true }); frame(viewNow); markCurrent();
  toast("המודל חזר למצב שבו נפתח", 2500);
}
function mapPos(fn, label) {
  pushUndo(label);
  const pos = current.pos, out = new Float32Array(pos.length), v = [0, 0, 0];
  for (let i = 0; i < pos.length; i += 3) { fn(pos[i], pos[i + 1], pos[i + 2], v); out[i] = v[0]; out[i + 1] = v[1]; out[i + 2] = v[2]; }
  commit(out, label);
}
const ROT = {
  x: [(x, y, z, v) => { v[0] = x; v[1] = -z; v[2] = y; }, "הטיה קדימה ב-90°"],
  y: [(x, y, z, v) => { v[0] = z; v[1] = y; v[2] = -x; }, "הטיה הצידה ב-90°"],
  z: [(x, y, z, v) => { v[0] = -y; v[1] = x; v[2] = z; }, "סיבוב של 90° על המשטח"],
};
const rotate = (axis) => mapPos(...ROT[axis]);
// כל הנחה היא סיבוב טהור (דטרמיננטה 1), כדי שהפאות לא יתהפכו
const ORIENT = {
  "z-": (x, y, z, v) => { v[0] = x; v[1] = -y; v[2] = -z; },
  "x+": (x, y, z, v) => { v[0] = -z; v[1] = y; v[2] = x; },
  "x-": (x, y, z, v) => { v[0] = z; v[1] = y; v[2] = -x; },
  "y+": (x, y, z, v) => { v[0] = x; v[1] = -z; v[2] = y; },
  "y-": (x, y, z, v) => { v[0] = x; v[1] = z; v[2] = -y; },
};
function orientTo(id) { if (ORIENT[id]) mapPos(ORIENT[id], `הנחה חדשה: ${report?.bestOrient?.id === id ? report.bestOrient.name : id}`); }
function scaleBy(k, label) {
  if (!(k > 0) || Math.abs(k - 1) < 1e-4) return;
  mapPos((x, y, z, v) => { v[0] = x * k; v[1] = y * k; v[2] = z * k; }, label || `קנה מידה ${fmt(k * 100, 0)}%`);
}
function removeComps(ids, label) {
  if (!stats || !ids.length) return;
  const set = new Set(ids);
  const out = subset((t) => !set.has(stats.compOf[t]));
  if (!out.length) { closeModel(); return toast("כל החלקים נמחקו, והמודל נסגר", 3000); }
  pushUndo(label); commit(out, label);
}
function dropFloating() {
  const fl = new Map(stats.components.filter((c) => c.floating).map((c) => [c.id, c.min[2] - stats.min[2]]));
  if (!fl.size) return;
  pushUndo("הורדת חלקים למשטח");
  const out = current.pos.slice();
  for (let t = 0; t < out.length / 9; t++) { const d = fl.get(stats.compOf[t]); if (d) { out[t * 9 + 2] -= d; out[t * 9 + 5] -= d; out[t * 9 + 8] -= d; } }
  commit(out, "הורדת חלקים למשטח");
}
// חלקי המודל כרשימה: לכל חלק המשולשים שלו והתיבה שלו
function partsOfModel(extraCopies = []) {
  const n = current.pos.length / 9, C = stats.components;
  const arr = C.map((c) => new Float32Array(c.tris * 9)), fillAt = new Int32Array(C.length);
  for (let t = 0; t < n; t++) { const c = stats.compOf[t]; arr[c].set(current.pos.subarray(t * 9, t * 9 + 9), fillAt[c]); fillAt[c] += 9; }
  const parts = C.map((c, i) => ({ pos: arr[i], min: c.min, w: c.size[0], d: c.size[1] }));
  for (const id of extraCopies) parts.push({ ...parts[id] });
  return parts;
}
// מסדר רשימת חלקים על הפלטה ומחזיר מערך משולשים אחד
function layoutParts(parts, p) {
  const r = pack(parts.map((q, i) => ({ w: q.w, d: q.d, n: 1, ref: i })), p);
  const total = r.placed.reduce((s, q) => s + parts[q.ref].pos.length, 0), all = new Float32Array(total);
  let o = 0;
  for (const q of r.placed) {
    const part = parts[q.ref], dx = q.x - part.min[0], dy = q.y - part.min[1], dz = -part.min[2];
    for (let i = 0; i < part.pos.length; i += 3) { all[o++] = part.pos[i] + dx; all[o++] = part.pos[i + 1] + dy; all[o++] = part.pos[i + 2] + dz; }
  }
  return { pos: all, placed: r.placed.length, left: r.left };
}
function arrangeParts(copies = [], label = "סידור מחדש על הפלטה") {
  if (!stats) return;
  const p = printer(), r = layoutParts(partsOfModel(copies), p);
  if (r.left) return toast(`${r.left} חלקים לא נכנסים לפלטה של ${p.name}. הסידור לא שונה: בוחרים מדפסת גדולה יותר או מוחקים חלקים.`, 7000);
  pushUndo(label); commit(r.pos, label);
}

function updateTools() {
  const ready = !!stats, multi = ready && stats.components.length > 1;
  const set = (t, off) => { const b = document.querySelector(`[data-tool="${t}"]`); if (b) b.disabled = off; };
  set("best", !ready); set("arrange", !multi); set("undo", !undoStack.length); set("reset", !current?.origPos);
  ["sel-del", "sel-dup", "sel-solo", "sel-dl"].forEach((t) => set(t, !ready));
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-tool]"); if (!b || b.disabled || !current) return;
  const t = b.dataset.tool;
  if (t.startsWith("rot-")) return rotate(t.slice(4));
  if (t === "best") return report?.bestOrient ? orientTo(report.bestOrient.id) : toast("ההנחה הנוכחית כבר הטובה ביותר מבין שש ההנחות הישרות", 3500);
  if (t === "fit") {
    const p = printer(), k = Math.min(Math.max(p.w, p.d) / Math.max(dims[0], dims[1]), Math.min(p.w, p.d) / Math.min(dims[0], dims[1]), p.h / dims[2]);
    return k >= 1 ? toast(`המודל כבר נכנס ל-${p.name}. יש מקום להגדלה של עד ${int(Math.floor(k * 100))}%`, 4000) : scaleBy(Math.floor(k * 100) / 100, `הקטנה ל-${Math.floor(k * 100)}% כדי להיכנס למדפסת`);
  }
  if (t === "arrange") return arrangeParts();
  if (t === "undo") return undo();
  if (t === "reset") return resetModel();
  if (t === "sel-clear") return select([]);
  if (t === "sel-del") return removeComps([...selected], selected.size === 1 ? "מחיקת חלק" : `מחיקת ${selected.size} חלקים`);
  if (t === "sel-dup") return arrangeParts([...selected], selected.size === 1 ? "שכפול חלק" : `שכפול ${selected.size} חלקים`);
  if (t === "sel-solo") {
    if (selected.size === stats.components.length) return toast("אלה כל החלקים שבקובץ", 2500);
    const set = new Set(selected), out = subset((q) => set.has(stats.compOf[q]));
    pushUndo("השארת החלקים שנבחרו"); return commit(out, "נשארו רק החלקים שנבחרו");
  }
  if (t === "sel-dl") { const set = new Set(selected); return saveAs(subset((q) => set.has(stats.compOf[q])), `${current.name} - חלק`); }
});
$("scalePct").addEventListener("change", (e) => { const v = +e.target.value; if (current && v > 0) scaleBy(v / 100); });
$("scalePct").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.blur(); });
$("closeBtn").addEventListener("click", closeModel);

// ---------- בחירת חלק בלחיצה ----------
const ray = new THREE.Raycaster();
let downAt = null;
canvas.addEventListener("pointerdown", (e) => { downAt = e.button === 0 ? [e.clientX, e.clientY] : null; });
canvas.addEventListener("pointerup", (e) => {
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) return;
  downAt = null;
  if (!model || !stats || stageNow === "create") return;
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  const zCut = cutPlane.constant;
  const hit = ray.intersectObject(model.children[0]).find((h) => h.point.z <= zCut + 1e-6);
  if (!hit) return select([]);
  const c = stats.compOf[hit.faceIndex];
  if (e.shiftKey || e.ctrlKey || e.metaKey) { const s = new Set(selected); s.has(c) ? s.delete(c) : s.add(c); return select([...s]); }
  select(selected.size === 1 && selected.has(c) ? [] : [c]);
});
function select(ids) {
  selected.clear(); ids.forEach((i) => selected.add(i));
  disposeGroup(selGroup);
  const bar = $("selbar");
  if (!selected.size || !stats) { bar.hidden = true; return; }
  const set = new Set(selected);
  selGroup.add(meshOf(subset((t) => set.has(stats.compOf[t])), selMat));
  const C = stats.components, n = C.length;
  if (selected.size === 1) {
    const c = C[ids[0]];
    $("selName").textContent = n === 1 ? "המודל כולו" : `חלק ${ids[0] + 1} מתוך ${n}`;
    $("selDims").textContent = `${fmt(c.size[0])} × ${fmt(c.size[1])} × ${fmt(c.size[2])} מ"מ · ${fmt(Math.abs(c.volume) / 1000)} סמ"ק${n > 1 ? " · Shift בוחר עוד" : ""}`;
  } else {
    $("selName").textContent = `${selected.size} חלקים נבחרו`;
    $("selDims").textContent = `מתוך ${n} בקובץ`;
  }
  bar.hidden = false;
}
window.addEventListener("keydown", (e) => {
  if (e.target.closest("input, textarea, select, dialog[open]")) return;
  if ((e.key === "Delete" || e.key === "Backspace") && selected.size) { e.preventDefault(); document.querySelector('[data-tool="sel-del"]').click(); }
  else if (e.key === "Escape") { if (selected.size) select([]); else if (issueId) { clearIssue(); renderChecks(); } }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); }
});

// ---------- חיבור מול החלק השני: בסיס מול גוף ----------
const stem = (name) => String(name).split(/\s*[-–:|]\s*/)[0].trim();
function mateCandidate() {
  const me = current.name, key = stem(me);
  if (!key || key === me.trim()) return null;
  const list = allLib.filter((f) => f.name !== me && stem(f.name) === key && f.id !== current.base.libId);
  return list[0] || null;
}
async function autoMate(token) {
  if (!stats || current.mate !== undefined || stats.joints?.pairs.length) return;
  if (!stats.shapes?.some((s) => s.pin || (s.socket && !s.socket.through))) return;
  if (mateCandidate()) await findMate(false, token);
}
async function findMate(manual, token = modelToken) {
  const f = mateCandidate();
  if (!f) { current.mate = { missing: true }; renderChecks(); if (manual) toast("לא נמצא בספרייה חלק תואם לפי השם. מסדרים את שני החלקים על פלטה אחת, והחיבור ייבדק לבד.", 6000); return; }
  try {
    if (manual) toast(`בודק מול "${f.name}"…`, 0);
    const pos = await parse(await lib.load(f), f.format); place(pos);
    const other = await analyzeAsync(pos);
    if (token !== modelToken) return;
    const ft = mateFit(stats, other);
    current.mate = ft ? { name: f.name, fit: ft } : { missing: true };
    renderChecks();
    if (manual) toast(ft ? `מול "${f.name}": מרווח ${fmt(ft.clear, 2)} מ"מ לצד. ${ft.text}` : `ב"${f.name}" לא נמצא פין או שקע תואם`, 6000);
  } catch (err) { if (manual) toast(`הבדיקה נכשלה: ${err.message}`, 5000); }
}

// ---------- העדפות ----------
$("printer").innerHTML = PRINTERS.map((p) => `<option value="${p.id}">${p.name}</option>`).join("");
try {
  const pref = JSON.parse(localStorage.getItem("madpeset.pref") || "{}");
  if (pref.printer) $("printer").value = pref.printer;
  if (pref.layerH) $("layerH").value = pref.layerH;
  if (pref.infill) $("infill").value = pref.infill;
} catch {}
function savePref() {
  try { localStorage.setItem("madpeset.pref", JSON.stringify({ printer: $("printer").value, layerH: $("layerH").value, infill: $("infill").value })); } catch {}
}
$("printer").addEventListener("change", () => { savePref(); buildBed(printer()); renderChecks(); });
$("layerH").addEventListener("change", () => { savePref(); if (dims) { setupLayers(); renderChecks(); } });
$("infill").addEventListener("change", () => { savePref(); renderChecks(); });
buildBed(printer());
frame("iso");

// ---------- העלאה: לחיצה, גרירה, הדבקה ----------
$("pickBtn").addEventListener("click", () => $("fileInput").click());
$("fileInput").addEventListener("change", (e) => { const f = e.target.files[0]; if (f) openFile(f); e.target.value = ""; });
const stage = $("stage");
["dragenter", "dragover"].forEach((t) => stage.addEventListener(t, (e) => { e.preventDefault(); stage.classList.add("over"); }));
["dragleave", "drop"].forEach((t) => stage.addEventListener(t, (e) => { e.preventDefault(); if (t === "drop" || e.target === stage || e.target === canvas) stage.classList.remove("over"); }));
stage.addEventListener("drop", (e) => { const f = e.dataTransfer.files[0]; if (f) openFile(f); });
window.addEventListener("paste", async (e) => {
  if (e.target.closest("input, textarea")) return;
  const f = [...(e.clipboardData?.files || [])][0];
  if (f) return openFile(f);
  const t = e.clipboardData?.getData("text")?.trim();
  if (t && /^https?:\/\//.test(t)) {
    const u = new URL(t), format = formatOf(u.pathname);
    if (!format) return toast("הקישור צריך להסתיים ב-STL, 3MF, OBJ או PLY", 4000);
    try { openBuffer(await (await fetch(t)).arrayBuffer(), bare(decodeURIComponent(t.split("/").pop())), format, {}, { source: { kind: "url", label: u.hostname, url: t } }); }
    catch { toast("לא הצלחתי להוריד מהקישור. ייתכן שהאתר חוסם הורדה ישירה", 5000); }
  }
});

// ---------- ספרייה ----------
const lib = new Library();
let folderId = null, folderList = [], allLib = [], topicId = null, drawerId = null, query = "", barForm = null;
const sel = new Map(); // קבצים מסומנים לפלטה: id -> { f, qty }
const isBuiltin = (id) => String(id).startsWith(BUILTIN);
const folderName = (id) => folderList.find((f) => f.id === id)?.name || "";
const userFolders = () => folderList.filter((f) => !f.builtin);

async function refreshLibrary() {
  const snap = await lib.snapshot();
  folderList = snap.folders; allLib = snap.files;
  if (!folderList.some((f) => f.id === folderId)) folderId = (userFolders().find((f) => f.count) || folderList[0])?.id;
  renderLibrary();
}
const stOf = (f) => f.meta?.check?.st || (f.meta?.watertight === false ? "bad" : "");
const ST_RANK = { bad: 0, warn: 1, ok: 2, "": 3 };
function renderLibrary() {
  const count = (id) => new Set(allLib.filter((f) => fileTopics(f).includes(id)).map(groupKey)).size;
  const tl = TOPICS.map((t) => ({ ...t, n: count(t.id) })).filter((t) => t.n);
  $("topics").innerHTML = tl.length ? `<span>נושאים</span>` + tl.map((t) =>
    `<button class="chip ${t.id === topicId ? "on" : ""}" data-topic="${t.id}" title="כל הקבצים בנושא, מכל התיקיות">${t.name} <small>${t.n}</small></button>`).join("") : "";
  const dim = !!topicId || !!query;
  $("folders").classList.toggle("dim", dim);
  $("folders").innerHTML = folderList.map((f) =>
    `<button class="folder ${f.id === folderId ? "on" : ""}${f.builtin ? " builtin" : ""}" data-id="${f.id}" title="${f.builtin ? "תיקייה מובנית, לקריאה בלבד" : "אפשר לגרור לכאן קבצים"}">${esc(f.name)}<small>${f.count}</small></button>`).join("");
  const files = query ? allLib.filter((f) => matches(f, query, folderName(f.folder_id)))
    : topicId ? allLib.filter((f) => fileTopics(f).includes(topicId)) : allLib.filter((f) => f.folder_id === folderId);
  const groups = groupVersions(files);
  const sort = $("libSort").value;
  groups.sort((a, b) => sort === "name" ? a.head.name.localeCompare(b.head.name, "he")
    : sort === "big" ? Math.max(...(b.head.meta?.size || [0])) - Math.max(...(a.head.meta?.size || [0]))
    : sort === "state" ? ST_RANK[stOf(a.head)] - ST_RANK[stOf(b.head)]
    : (a.head.created_at || "") < (b.head.created_at || "") ? 1 : -1);
  libGroups = groups;
  $("st-library").textContent = `${lib.mode === "cloud" ? "בענן" : "במכשיר"} · ${int(new Set(allLib.map(groupKey)).size)} מודלים`;
  renderFolderBar(groups.length);
  $("files").innerHTML = groups.length ? groups.map(fileRow).join("")
    : `<li class="empty">${query ? `אין תוצאות ל"${esc(query)}". מחפשים לפי שם, נושא, מקור או הערה.` : "התיקייה ריקה. גוררים לכאן קבצים, או פותחים קובץ ולוחצים \"שמירה\"."}</li>`;
  renderPlateBar();
}
let libGroups = [];
const fileById = (id) => allLib.find((f) => f.id === id);
const groupOf = (id) => libGroups.find((g) => g.versions.some((v) => v.id === id));

function fileRow(g) {
  const f = g.head, on = sel.has(f.id), m = f.meta || {}, st = stOf(f);
  const bits = [f.format.toUpperCase()];
  if (f.size_bytes) bits.push(f.size_bytes < 1048576 ? `${int(Math.max(1, f.size_bytes / 1024))} ק"ב` : `${fmt(f.size_bytes / 1048576)} מ"ב`);
  if (m.size) bits.push(`${m.size.map((x) => Math.round(x)).join(" × ")} מ"מ`);
  if (query || topicId) bits.push(folderName(f.folder_id));
  if (f.created_at) bits.push(day(f.created_at));
  const src = m.source?.label ? `מקור: ${m.source.label}` : "";
  const stTxt = { bad: "יש תקלה לתיקון", warn: "אפשר להדפיס, עם הערות", ok: "מוכן להדפסה" }[st] || "";
  return `<li data-id="${f.id}" class="${current?.base?.libId === f.id ? "cur" : ""}${on ? " sel" : ""}${drawerId === f.id ? " open" : ""}">
    <span class="pick${on ? " on" : ""}" title="סימון לסידור על פלטה"><input type="checkbox" aria-label="סימון ${esc(f.name)} לפלטה" ${on ? "checked" : ""}><input class="qty" type="number" min="1" max="99" value="${sel.get(f.id)?.qty || 1}" aria-label="כמה מ${esc(f.name)}" title="כמה עותקים"></span>
    <span class="thumb">${m.thumb ? `<img src="${esc(m.thumb)}" alt="" loading="lazy">` : `<b>${f.format.toUpperCase()}</b>`}</span>
    <span class="n">${st ? `<i class="st ${st}" title="${stTxt}"></i>` : ""}<span class="nm">${esc(f.name)}</span>${g.versions.length > 1 ? `<em class="ver" title="${g.versions.length} גרסאות שמורות. הרשימה בפרטים">גרסה ${versionOf(f)}</em>` : ""}${fileTopics(f).map((t) => `<em class="tag">${topicName(t)}</em>`).join("")}</span>
    <span class="m">${bits.filter(Boolean).map(esc).join(" · ")}</span>
    ${src ? `<span class="src" title="${esc(m.source.url || src)}">${esc(src)}</span>` : ""}
    <span class="acts">${m.design ? `<button data-a="edit" title="פתיחה בעורך החנוכייה, עם אותן מידות">עריכה</button>` : ""}<button data-a="info" title="שם, תיקייה, מקור, הערה וגרסאות">פרטים</button>${f.builtin ? "" : `<button data-a="del" title="מחיקה מהספרייה. אפשר לבטל">מחיקה</button>`}</span>
    ${drawerId === f.id ? drawer(g) : ""}
  </li>`;
}
function drawer(g) {
  const f = g.head, m = f.meta || {}, srcTxt = m.source?.url || m.source?.label || "";
  const facts = [m.triangles ? `${int(m.triangles)} משולשים` : "", m.volume_cm3 ? `${fmt(m.volume_cm3)} סמ"ק` : "", m.watertight === false ? "לא אטום" : "", f.created_at ? `נשמר ${day(f.created_at)}` : ""].filter(Boolean).join(" · ");
  const versions = g.versions.length > 1 ? `<div class="vers"><b>גרסאות</b><ol>${g.versions.map((v) =>
    `<li data-v="${v.id}"><span><b>גרסה ${versionOf(v)}</b> · ${day(v.created_at)}${v.meta?.vnote ? ` · ${esc(v.meta.vnote)}` : ""}</span><span><button data-a="vopen">פתיחה</button>${v.builtin ? "" : `<button data-a="vdel">מחיקה</button>`}</span></li>`).join("")}</ol></div>` : "";
  if (f.builtin) return `<div class="drawer"><p class="fact">${esc(f.note || "")}</p><p class="fact">${esc(m.source?.label || "")}. קובץ מובנה: כדי לערוך את הפרטים שלו, פותחים ושומרים עותק בתיקייה שלך.</p></div>`;
  return `<form class="drawer" data-form="${f.id}">
    <label>שם<input name="name" value="${esc(f.name)}" maxlength="160" required></label>
    <label>תיקייה<select name="folder">${userFolders().map((x) => `<option value="${x.id}" ${x.id === f.folder_id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>
    <label class="wide">מקור<input name="source" value="${esc(srcTxt)}" maxlength="400" placeholder="מאיפה הקובץ: קישור לדף ההורדה, או תיאור קצר"></label>
    <label class="wide">הערה<textarea name="note" rows="2" maxlength="2000" placeholder="מה חשוב לזכור על הקובץ: הגדרות שעבדו, מה לתקן בגרסה הבאה">${esc(f.note || "")}</textarea></label>
    <div class="drawer-acts"><button class="btn small primary" type="submit">שמירת הפרטים</button>${/^https?:\/\//.test(srcTxt) ? `<a class="btn small" href="${esc(srcTxt)}" target="_blank" rel="noopener">פתיחת המקור</a>` : ""}<span class="fact">${esc(facts)}</span></div>
    ${versions}
  </form>`;
}
function renderFolderBar(n) {
  const el = $("folderBar"), f = folderList.find((x) => x.id === folderId);
  if (barForm) {
    el.innerHTML = `<form class="inline" data-bar="${barForm.kind}"><input name="v" value="${esc(barForm.value || "")}" placeholder="${barForm.placeholder}" maxlength="80" required><button class="btn small primary" type="submit">${barForm.ok}</button><button class="btn small ghost" type="button" data-bar-x>ביטול</button></form>`;
    el.querySelector("input").focus();
    return;
  }
  if (query) el.innerHTML = `<span><b>${int(n)} תוצאות</b> ל"${esc(query)}", מכל התיקיות</span><button class="link" data-bar-clear>ניקוי החיפוש</button>`;
  else if (topicId) el.innerHTML = `<span>נושא: <b>${topicName(topicId)}</b>, ${int(n)} מודלים מכל התיקיות</span><button class="link" data-bar-clear>חזרה לתיקייה</button>`;
  else if (!f) el.innerHTML = "";
  else if (f.builtin) el.innerHTML = `<span><b>${esc(f.name)}</b> · ${int(n)} מודלים · תיקייה מובנית, לקריאה בלבד</span>`;
  else el.innerHTML = `<span><b>${esc(f.name)}</b> · ${int(n)} מודלים</span><span class="bar-acts"><button class="link" data-bar-rename title="שינוי שם התיקייה">שינוי שם</button><button class="link" data-bar-del title="מחיקת התיקייה וכל הקבצים שבה. אפשר לבטל">מחיקת התיקייה</button></span>`;
}
function markCurrent() { document.querySelectorAll("#files > li[data-id]").forEach((li) => li.classList.toggle("cur", li.dataset.id === current?.base?.libId)); renderTitle(); }

let searchT;
$("libSearch").addEventListener("input", (e) => { clearTimeout(searchT); searchT = setTimeout(() => { query = e.target.value.trim(); drawerId = null; renderLibrary(); }, 120); });
$("libSort").addEventListener("change", renderLibrary);
$("topics").addEventListener("click", (e) => {
  const b = e.target.closest("[data-topic]"); if (!b) return;
  topicId = topicId === b.dataset.topic ? null : b.dataset.topic; drawerId = null; renderLibrary();
});
$("folders").addEventListener("click", (e) => {
  const b = e.target.closest(".folder"); if (!b) return;
  folderId = b.dataset.id; topicId = null; query = ""; $("libSearch").value = ""; drawerId = null; barForm = null; renderLibrary();
});
$("folderBar").addEventListener("click", async (e) => {
  if (e.target.closest("[data-bar-clear]")) { query = ""; topicId = null; $("libSearch").value = ""; return renderLibrary(); }
  if (e.target.closest("[data-bar-x]")) { barForm = null; return renderLibrary(); }
  if (e.target.closest("[data-bar-rename]")) { barForm = { kind: "rename", value: folderName(folderId), placeholder: "שם התיקייה", ok: "שמירה" }; return renderLibrary(); }
  if (e.target.closest("[data-bar-del]")) {
    const id = folderId, name = folderName(id), n = allLib.filter((f) => f.folder_id === id).length;
    try {
      await lib.deleteFolder(id); folderId = null; await refreshLibrary();
      toast(`התיקייה "${name}" נמחקה${n ? `, עם ${n} קבצים` : ""}`, 9000, { label: "ביטול", fn: async () => { await lib.restoreFolder(id); folderId = id; await refreshLibrary(); toast("התיקייה חזרה", 2200); } });
    } catch (err) { toast(`המחיקה נכשלה: ${err.message}`, 5000); }
  }
});
$("folderBar").addEventListener("submit", async (e) => {
  e.preventDefault();
  const kind = e.target.dataset.bar, name = new FormData(e.target).get("v").trim();
  if (!name) return;
  barForm = null;
  try {
    if (kind === "rename") { await lib.renameFolder(folderId, name); toast("שם התיקייה עודכן", 2200); }
    else {
      folderId = await lib.createFolder(name);
      const moved = await sortInto(folderId, name);
      toast(moved ? `התיקייה נוצרה, ו-${moved} קבצים בנושא שלה עברו אליה` : "התיקייה נוצרה", 3200);
    }
  } catch (err) { toast(`הפעולה נכשלה: ${err.message}`, 5000); }
  refreshLibrary();
});
$("newFolderBtn").addEventListener("click", () => { barForm = { kind: "new", value: "", placeholder: "שם התיקייה החדשה", ok: "יצירה" }; query = ""; topicId = null; $("libSearch").value = ""; renderLibrary(); });

async function openFromLibrary(f) {
  toast("טוען מהספרייה…", 0);
  const buf = await lib.load(f);
  await openBuffer(buf, f.name, f.format, { libId: f.id, origin: f });
  history.replaceState(null, "", `?file=${encodeURIComponent(f.id)}`);
}
$("files").addEventListener("click", async (e) => {
  const li = e.target.closest("#files > li[data-id]"); if (!li) return;
  const f = fileById(li.dataset.id), g = groupOf(f.id);
  if (e.target.closest(".pick")) {
    if (e.target.type === "checkbox") {
      if (e.target.checked) sel.set(f.id, { f, qty: +li.querySelector(".qty").value || 1 }); else sel.delete(f.id);
      li.classList.toggle("sel", e.target.checked); li.querySelector(".pick").classList.toggle("on", e.target.checked);
      renderPlateBar();
    }
    return;
  }
  const a = e.target.closest("button")?.dataset.a;
  if (e.target.closest(".drawer") && !a) return;
  try {
    if (a === "edit") { location.href = f.meta.design; return; }
    if (a === "info") { drawerId = drawerId === f.id ? null : f.id; return renderLibrary(); }
    if (a === "del") {
      const ids = g.versions.map((v) => v.id);
      for (const id of ids) await lib.deleteFile(id);
      ids.forEach((id) => sel.delete(id));
      await refreshLibrary();
      return toast(`"${f.name}" נמחק${ids.length > 1 ? `, עם ${ids.length} הגרסאות שלו` : ""}`, 9000, { label: "ביטול", fn: async () => { for (const id of ids) await lib.restoreFile(id); await refreshLibrary(); toast("הקובץ חזר לספרייה", 2200); } });
    }
    if (a === "vopen" || a === "vdel") {
      const v = fileById(e.target.closest("[data-v]").dataset.v);
      if (a === "vopen") return openFromLibrary(v);
      await lib.deleteFile(v.id); await refreshLibrary();
      return toast(`גרסה ${versionOf(v)} נמחקה`, 9000, { label: "ביטול", fn: async () => { await lib.restoreFile(v.id); await refreshLibrary(); } });
    }
    await openFromLibrary(f);
  } catch (err) { toast(`הפעולה נכשלה: ${err.message}`, 5000); }
});
// שמירת הפרטים של קובץ: שם, תיקייה, מקור והערה. שם ותיקייה חלים על כל הגרסאות
$("files").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = fileById(e.target.dataset.form), g = groupOf(f.id), d = new FormData(e.target);
  const name = d.get("name").trim(), folder = d.get("folder"), source = d.get("source").trim(), note = d.get("note").trim();
  try {
    toast("שומר…", 0);
    for (const v of g.versions) {
      if (name && name !== v.name) await lib.renameFile(v.id, name);
      if (folder && folder !== v.folder_id) await lib.moveFile(v.id, folder);
    }
    const old = f.meta?.source?.url || f.meta?.source?.label || "";
    if (source !== old) {
      let src = null;
      if (/^https?:\/\//.test(source)) { try { src = { kind: "url", label: new URL(source).hostname, url: source }; } catch { src = { kind: "note", label: source }; } }
      else if (source) src = { kind: "note", label: source };
      await lib.patchMeta(f.id, { source: src });
    }
    if (note !== (f.note || "")) await lib.setNote(f.id, note);
    if (folder !== f.folder_id) folderId = folder;
    await refreshLibrary();
    toast("הפרטים נשמרו", 2200);
  } catch (err) { toast(`השמירה נכשלה: ${err.message}`, 6000); }
});

const metaOf = (s) => ({
  size: s.size.map((x) => +x.toFixed(2)), triangles: s.triangles,
  watertight: s.open === 0 && s.nonManifold === 0, volume_cm3: +(Math.abs(s.volume) / 1000).toFixed(2),
});
// גרסה חדשה של מודל קיים: אותו vgroup, מספר גרסה עוקב
function nextVersion(head) {
  const key = groupKey(head), list = allLib.filter((x) => groupKey(x) === key);
  return { vgroup: key, version: Math.max(1, ...list.map(versionOf)) + 1 };
}

// העלאה ישירה לספרייה: כפתור, או גרירה לאזור הספרייה או על תיקייה מסוימת
async function uploadToFolder(fileList, targetId) {
  let target = targetId || folderId;
  if (isBuiltin(target)) target = userFolders()[0]?.id;
  if (!target) return toast("יוצרים תיקייה קודם", 3000);
  const fname = folderName(target);
  const files = [...fileList];
  const ok = files.filter((f) => formatOf(f.name));
  if (!ok.length) return toast("הקבצים צריכים להיות STL, 3MF, OBJ או PLY", 4000);
  let done = 0, failed = 0, versions = 0;
  for (const file of ok) {
    try {
      toast(`מעלה ל"${fname}": ${done + 1} מתוך ${ok.length}…`, 0);
      const format = formatOf(file.name), buf = await file.arrayBuffer(), name = bare(file.name);
      const pos = await parse(buf, format); place(pos);
      const meta = { ...metaOf(analyze(pos, { deep: false })), source: { kind: "file", label: `מהמחשב: ${file.name}`, at: new Date(file.lastModified || Date.now()).toISOString() } };
      const same = allLib.find((x) => x.folder_id === target && x.name === name);
      if (same) { Object.assign(meta, nextVersion(same)); versions++; }
      const id = await lib.save(target, name, format, buf, meta);
      allLib.push({ id, folder_id: target, name, format, meta });
      done++;
    } catch (err) { failed++; console.error(file.name, err); }
  }
  folderId = target; topicId = null; query = ""; $("libSearch").value = "";
  await refreshLibrary();
  const skipped = files.length - ok.length;
  toast(`הועלו ${done} קבצים ל"${fname}"${versions ? `. ${versions} נשמרו כגרסה חדשה של קובץ קיים` : ""}${failed ? `. נכשלו ${failed}` : ""}${skipped ? `. דולגו ${skipped} שאינם קבצי מודל` : ""}`, 5000);
}
$("uploadBtn").addEventListener("click", () => $("libInput").click());
$("libInput").addEventListener("change", (e) => { if (e.target.files.length) uploadToFolder(e.target.files); e.target.value = ""; });
const libEl = $("library");
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
libEl.addEventListener("dragover", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault(); libEl.classList.add("over");
  document.querySelectorAll(".folder.over").forEach((x) => x.classList.remove("over"));
  e.target.closest?.(".folder:not(.builtin)")?.classList.add("over");
});
libEl.addEventListener("dragleave", (e) => { if (!libEl.contains(e.relatedTarget)) { libEl.classList.remove("over"); document.querySelectorAll(".folder.over").forEach((x) => x.classList.remove("over")); } });
libEl.addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault(); e.stopPropagation();
  const b = e.target.closest?.(".folder:not(.builtin)");
  libEl.classList.remove("over"); document.querySelectorAll(".folder.over").forEach((x) => x.classList.remove("over"));
  uploadToFolder(e.dataTransfer.files, b?.dataset.id);
});
// למנוע מהדפדפן לפתוח את הקובץ בטעות כשמפספסים את היעד
["dragover", "drop"].forEach((t) => window.addEventListener(t, (e) => { if (hasFiles(e)) e.preventDefault(); }));

// תיקייה חדשה: כל קובץ שמתאים לנושא שלה ועדיין יושב בתיקייה בלי נושא, עובר אליה
async function sortInto(id, name) {
  const snap = await lib.snapshot();
  const topicFolder = new Map(snap.folders.filter((f) => !f.builtin).map((f) => [f.id, topicOf(f.name)]));
  let moved = 0;
  for (const f of snap.files) {
    if (f.builtin || f.folder_id === id || topicFolder.get(f.folder_id)) continue; // כבר מסודר בנושא אחר, לא נוגעים
    if (belongs(f, name)) { await lib.moveFile(f.id, id); moved++; }
  }
  return moved;
}
const folderFor = (topic) => (topic ? userFolders().find((f) => topicOf(f.name) === topic)?.id : null);

// תמונה ממוזערת של המודל, לשורה בספרייה
function snapshot() {
  try {
    const keep = { p: camera.position.clone(), t: controls.target.clone(), hi: hiGroup.visible, se: selGroup.visible, cut: cutPlane.constant, gh: ghostPlane.constant };
    hiGroup.visible = selGroup.visible = false; cutPlane.constant = 1e6; ghostPlane.constant = -1e6;
    frameCam("iso"); renderer.render(scene, camera);
    const c = document.createElement("canvas"); c.width = c.height = 128;
    const s = Math.min(canvas.width, canvas.height);
    c.getContext("2d").drawImage(canvas, (canvas.width - s) / 2, (canvas.height - s) / 2, s, s, 0, 0, 128, 128);
    camera.position.copy(keep.p); controls.target.copy(keep.t); camera.lookAt(keep.t);
    hiGroup.visible = keep.hi; selGroup.visible = keep.se; cutPlane.constant = keep.cut; ghostPlane.constant = keep.gh;
    let url = c.toDataURL("image/webp", 0.72);
    if (!url.startsWith("data:image/webp")) url = c.toDataURL("image/jpeg", 0.6);
    return url.length < 14000 ? url : null;
  } catch { return null; }
}
// קובץ ישן בספרייה בלי תמונה או בלי תוצאת בדיקה מקבל אותן בפתיחה הראשונה
async function backfillThumb() {
  const o = current?.origin;
  if (!o || o.builtin || current.modified || stageNow === "create" || !report) return;
  if (o.meta?.thumb && o.meta?.check) return;
  const patch = { thumb: o.meta?.thumb || snapshot(), check: { st: report.verdict.st, bad: report.bad, warn: report.warn } };
  try { await lib.patchMeta(o.id, patch); Object.assign((o.meta ||= {}), patch); const f = fileById(o.id); if (f) Object.assign((f.meta ||= {}), patch); if (stageNow === "library") renderLibrary(); } catch {}
}

async function exportBuffer(pos = null, title = current.name) {
  if (!pos && !current.modified && current.base.buffer) return { buffer: current.base.buffer, format: current.base.format };
  const { toSTL } = await import("./make.js");
  return { buffer: toSTL(pos || current.pos, title), format: "stl" };
}
$("saveBtn").addEventListener("click", async () => {
  if (!current) return;
  if (!stats) return toast("רגע, הבדיקה עוד רצה", 2200);
  const b = $("saveBtn"), o = current.origin && !current.origin.builtin ? current.origin : null;
  const topic = current.topic || topicOf(current.name);
  let target = o?.folder_id || folderFor(topic);
  if (!target && topic && lib.mode === "cloud") {
    // אין עדיין תיקייה לנושא: פותחים אותה, ומושכים אליה את הקבצים של הנושא
    try { target = await lib.createFolder(topicName(topic)); await sortInto(target, topicName(topic)); await refreshLibrary(); } catch { target = null; }
  }
  target = target || folderId;
  if (!target || isBuiltin(target)) target = userFolders()[0]?.id;
  if (!target) return toast("יוצרים תיקייה קודם", 3000);
  const fname = folderName(target);
  try {
    b.disabled = true;
    toast(`שומר ב"${fname}"…`, 0);
    const ver = o && current.modified ? nextVersion(o) : null;
    const source = ver ? { ...(o.meta?.source || {}), kind: o.meta?.source?.kind || "version", label: o.meta?.source?.label || `גרסה של "${o.name}"` } : current.source;
    const meta = {
      ...metaOf(stats), thumb: snapshot(), check: { st: report.verdict.st, bad: report.bad, warn: report.warn },
      ...(source ? { source } : {}), ...(topic ? { topic } : {}), ...(current.design ? { design: current.design } : {}),
      ...(ver ? { ...ver, vnote: [...new Set(current.ops)].slice(-4).join(", ") } : {}),
    };
    const { buffer, format } = await exportBuffer();
    const id = await lib.save(target, current.name, format, buffer, meta);
    const rec = { id, folder_id: target, name: current.name, format, meta };
    Object.assign(current, { libId: id, origin: rec, base: { buffer, format, libId: id }, modified: false, ops: [], origPos: null, source });
    undoStack.length = 0;
    folderId = target; topicId = null; query = ""; $("libSearch").value = "";
    await refreshLibrary(); markCurrent(); updateTools();
    history.replaceState(null, "", `?file=${encodeURIComponent(id)}`);
    toast(ver ? `נשמר כגרסה ${ver.version} ב"${fname}". הגרסאות הקודמות נשארו` : `נשמר ב"${fname}"${lib.mode === "local" ? " (במכשיר הזה)" : " (בענן)"}`, 3500);
  } catch (err) { b.disabled = false; toast(`השמירה נכשלה: ${err.message}`, 6000); }
});

// ---------- סידור כמה חלקים על פלטה אחת ----------
$("files").addEventListener("input", (e) => {
  if (!e.target.classList.contains("qty")) return;
  const id = e.target.closest("li").dataset.id, it = sel.get(id);
  if (it) { it.qty = Math.max(1, Math.min(99, +e.target.value || 1)); renderPlateBar(); }
});
// כבר בזמן הסימון: כמה חלקים ייכנסו לפלטה, לפי המידות השמורות
function renderPlateBar() {
  const parts = [...sel.values()].reduce((n, x) => n + x.qty, 0);
  $("plateGo").hidden = !sel.size; $("plateHint").hidden = !!sel.size;
  if (!sel.size) return;
  const p = printer(), items = [...sel.values()].map(({ f, qty }) => ({ w: f.meta?.size?.[0], d: f.meta?.size?.[1], n: qty }));
  let fitTxt = "";
  if (items.every((i) => i.w > 0 && i.d > 0)) {
    const r = pack(items, p);
    fitTxt = r.left ? ` · <b class="bad">נכנסים ${int(r.placed.length)}, ${int(r.left)} נשארים בחוץ</b>` : ` · <b class="ok">כולם נכנסים</b>, ${int(r.fill * 100)}% מהפלטה`;
  }
  $("plateSum").innerHTML = `${int(sel.size)} סוגים · ${int(parts)} חלקים${fitTxt}`;
}
$("platePrinter").innerHTML = PRINTERS.map((p) => `<option value="${p.id}">${p.name}</option>`).join("");
$("platePrinter").value = $("printer").value;
$("platePrinter").addEventListener("change", () => { $("printer").value = $("platePrinter").value; $("printer").dispatchEvent(new Event("change")); renderPlateBar(); });
$("printer").addEventListener("change", () => { $("platePrinter").value = $("printer").value; });
$("clearSel").addEventListener("click", () => { sel.clear(); renderLibrary(); });
$("plateBtn").addEventListener("click", () => {
  setStage("library");
  const chess = folderList.find((f) => f.id === `${BUILTIN}-chess`);
  if (!sel.size && chess && !userFolders().some((f) => f.count)) { folderId = chess.id; renderLibrary(); }
  toast("מסמנים חלקים בתיבה שמימין לכל שורה, וכותבים כמה מכל אחד", 5000);
});
$("arrangeBtn").addEventListener("click", async () => {
  const p = printer();
  try {
    $("arrangeBtn").disabled = true;
    toast("מסדר על הפלטה…", 0);
    const parts = [], names = [];
    for (const { f, qty } of sel.values()) {
      const pos = await parse(await lib.load(f), f.format);
      const s = place(pos);
      if (s[2] > p.h) { toast(`"${f.name}" גבוה מהמדפסת (${fmt(s[2], 0)} מ"מ מול ${p.h})`, 6000); return; }
      for (let k = 0; k < qty; k++) parts.push({ pos, min: [-s[0] / 2, -s[1] / 2, 0], w: s[0], d: s[1] });
      names.push(`${f.name} ×${qty}`);
    }
    const r = layoutParts(parts, p);
    if (!r.placed) { toast(`החלק הראשון גדול מהפלטה של ${p.name}`, 6000); return; }
    const { toSTL } = await import("./make.js");
    const name = `פלטה: ${r.placed} חלקים`;
    await openBuffer(toSTL(r.pos, "plate"), name, "stl", {}, { pos: r.pos, quiet: true, source: { kind: "plate", label: `סודר מ: ${names.join(", ")}`.slice(0, 300) } });
    toast(r.left ? `סודרו ${r.placed} חלקים. ${r.left} לא נכנסו: מורידים כמות או בוחרים מדפסת גדולה` : `סודרו ${r.placed} חלקים על ${p.name}. לוחצים על חלק כדי לבחור אותו`, r.left ? 8000 : 4500);
  } catch (err) { toast(`הסידור נכשל: ${err.message}`, 6000); }
  finally { $("arrangeBtn").disabled = false; }
});

// ---------- יצירה מתמונה ----------
let maker = null;
async function openMaker(tab) {
  if (stageNow !== "create") return setStage("create", tab);
  if (!maker) maker = (await import("./maker.js")).createMaker({ $, toast, fmt, openBuffer });
  maker.show(tab || maker.tab || "menorah");
}

// ---------- שלבי העבודה: יצירה, בדיקה, הדפסה, וספרייה ----------
const STAGES = { create: "maker", check: "checks", print: "print", library: "library" };
let stageNow = null;
function setStage(s, tab) {
  if (!STAGES[s]) s = "library";
  stageNow = s;
  for (const [k, id] of Object.entries(STAGES)) $(id).hidden = k !== s;
  document.querySelectorAll("#stages [data-stage]").forEach((b) => {
    b.classList.toggle("on", b.dataset.stage === s);
    if (b.dataset.stage === s) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current");
  });
  document.querySelector(".side").scrollTop = 0;
  if (s === "create") return openMaker(tab);
  if (s === "library" && folderList.length) renderLibrary(); // תמונות ותוצאות שהתעדכנו בזמן הבדיקה
  if (new URLSearchParams(location.search).get("make")) history.replaceState(null, "", current?.libId ? `?file=${encodeURIComponent(current.libId)}` : "./");
}
$("stages").addEventListener("click", (e) => { const b = e.target.closest("[data-stage]"); if (b) setStage(b.dataset.stage); });
document.addEventListener("click", (e) => {
  const g = e.target.closest("[data-go]")?.dataset.go; if (!g) return;
  if (g === "open") $("fileInput").click(); else setStage(g);
});
$("savePrint").addEventListener("click", () => $("saveBtn").click());
$("simBtn").addEventListener("click", () => $("playBtn").click());
function saveAs(pos, name) {
  import("./make.js").then(({ toSTL }) => trigger(toSTL(pos, "part"), `${name}.stl`));
}
function trigger(buffer, filename) {
  const l = document.createElement("a");
  l.download = filename;
  l.href = URL.createObjectURL(new Blob([buffer], { type: "application/octet-stream" }));
  l.click();
  setTimeout(() => URL.revokeObjectURL(l.href), 4000);
  toast(`ירד: ${filename}`, 2500);
}
async function download() {
  if (!current) return toast("אין קובץ פתוח", 2500);
  const { buffer, format } = await exportBuffer();
  trigger(buffer, `${current.name}.${format}`);
}
["dlPrint", "dlBtn", "dlTop"].forEach((id) => $(id).addEventListener("click", download));

// ---------- תפריט ----------
$("ver").textContent = VERSION;
$("menuBtn").addEventListener("click", (e) => { e.stopPropagation(); $("menu").hidden = !$("menu").hidden; });
document.addEventListener("click", () => ($("menu").hidden = true));
$("menu").addEventListener("click", (e) => {
  const a = e.target.closest("button")?.dataset.act;
  if (a === "open") $("fileInput").click();
  if (a === "about") $("about").showModal();
  if (a === "make") openMaker();
  if (a === "download") download();
  if (a === "close") closeModel();
  if (a === "shot") {
    const l = document.createElement("a");
    l.download = `${current?.name || "madpeset"}.png`; l.href = canvas.toDataURL("image/png"); l.click();
  }
});

// הודעה אחת, מתחת לסרגל העליון, שלא מכסה את הפלטה ואת סרגל השכבות. יכולה לשאת כפתור ביטול
let tt;
function toast(msg, ms = 2200, action = null) {
  const t = $("toast");
  t.textContent = msg;
  if (action) {
    const b = document.createElement("button");
    b.textContent = action.label;
    b.addEventListener("click", () => { t.classList.remove("show"); action.fn(); });
    t.append(b);
  }
  t.classList.toggle("busy", ms === 0);
  t.classList.add("show");
  clearTimeout(tt); if (ms) tt = setTimeout(() => t.classList.remove("show"), ms);
}

// ---------- אתחול ----------
async function openBuiltin(id) {
  const f = lib.builtinFiles().find((x) => x.id === id) || lib.builtinFiles()[0];
  if (!f) return;
  folderId = f.folder_id; renderLibrary();
  await openBuffer(await lib.load(f), f.name, f.format, { libId: f.id, origin: f });
}
$("makeBtn").addEventListener("click", () => openMaker("menorah"));
$("demoBtn").addEventListener("click", () => openBuiltin("builtin:eretz-diagonal-terraced.stl"));
$("demoChess").addEventListener("click", () => openBuiltin("builtin:chess/pawn-base.stl"));

(async () => {
  const mode = await lib.init();
  const c = $("cloudState");
  c.textContent = mode === "cloud" ? "ספרייה בענן" : "ספרייה במכשיר";
  c.className = `cloud ${mode === "cloud" ? "on" : "local"}`;
  c.title = mode === "cloud" ? "כל קובץ נשמר בענן ונפתח מכל מכשיר, בלי כניסה" : "הענן עוד לא חובר. הקבצים נשמרים בדפדפן הזה בלבד";
  if (!localStorage.getItem("madpeset.pref")) { $("printer").value = "x2d"; $("platePrinter").value = "x2d"; buildBed(printer()); frame("iso"); }
  await refreshLibrary();
  const sp = new URLSearchParams(location.search);
  if (!sp.get("make") && !sp.get("file")) setStage("library");
  const q = sp.get("file");
  if (sp.get("make")) setStage("create", sp.get("make"));
  else if (q?.startsWith("builtin:")) openBuiltin(q);
  else if (q) {
    const f = fileById(q);
    if (f) { folderId = f.folder_id; renderLibrary(); openFromLibrary(f); }
  }
})();
