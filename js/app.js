import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { analyze, estimate } from "./analyze.js";
import { Library, BUILTIN, TOPICS, topicOf, belongs, fileTopics, topicName } from "./library.js";

const VERSION = "1.9 · 17.12.2026";
const $ = (id) => document.getElementById(id);
const fmt = (x, d = 1) => Number(x).toLocaleString("he-IL", { maximumFractionDigits: d, minimumFractionDigits: d });

const PRINTERS = [
  { id: "p250", name: "פלטה 250 × 250 מ\"מ", w: 250, d: 250, h: 250 },
  { id: "bambu", name: "Bambu Lab X1 / P1 / A1", w: 256, d: 256, h: 256 },
  { id: "mk4", name: "Prusa MK4", w: 250, d: 210, h: 220 },
  { id: "ender3", name: "Creality Ender 3", w: 220, d: 220, h: 250 },
  { id: "mini", name: "Prusa Mini / A1 mini", w: 180, d: 180, h: 180 },
  { id: "k1max", name: "Creality K1 Max", w: 300, d: 300, h: 300 },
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

let bed = null, model = null, current = null, stats = null;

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

function frame(view = "iso") {
  const p = printer();
  const s = stats ? stats.size : [p.w, p.d, p.h / 3];
  const R = Math.max(s[0], s[1], s[2] * 2, 60);
  const cz = stats ? s[2] / 2 : 0;
  controls.target.set(0, 0, cz);
  const dist = R * 1.55 * Math.max(1, 1.1 / camera.aspect);
  if (view === "top") camera.position.set(0, -0.001, dist * 1.25);
  else if (view === "front") camera.position.set(0, -dist * 1.3, cz + R * 0.08);
  else camera.position.set(dist * 0.55, -dist * 0.9, dist * 0.75);
  camera.lookAt(controls.target);
  document.querySelectorAll("[data-view]").forEach((b) => b.classList.toggle("on", b.dataset.view === view));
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

function place(pos) {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    minX = Math.min(minX, pos[i]); maxX = Math.max(maxX, pos[i]);
    minY = Math.min(minY, pos[i + 1]); maxY = Math.max(maxY, pos[i + 1]);
    minZ = Math.min(minZ, pos[i + 2]);
  }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  for (let i = 0; i < pos.length; i += 3) { pos[i] -= cx; pos[i + 1] -= cy; pos[i + 2] -= minZ; }
  return pos;
}

async function openBuffer(buffer, name, format, from = {}, opt = {}) {
  if (!opt.quiet) toast("טוען…", 0);
  try {
    const pos = place(opt.pos ? Float32Array.from(opt.pos) : await parse(buffer, format));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    if (model) scene.remove(model);
    model = new THREE.Group();
    model.add(new THREE.Mesh(geo, solidMat), new THREE.Mesh(geo, capMat), new THREE.Mesh(geo, ghostMat));
    scene.add(model);
    stats = analyze(pos);
    current = { buffer, name, format, ...from, extra: opt.extra, topic: opt.topic, design: opt.design };
    uni.zMin.value = 0; uni.zMax.value = stats.size[2];
    $("drop").classList.add("hidden");
    $("hud").hidden = false; $("layers").hidden = false;
    $("fileTitle").textContent = name; $("fileTitle").hidden = false;
    document.title = `מדפסת: ${name}`;
    $("saveBtn").disabled = !!from.libId;
    setupLayers();
    renderChecks();
    renderLegend();
    if (!opt.keepView) frame(opt.view || "iso");
    markCurrent();
    $("dlPrint").disabled = false;
    if (stageNow !== "create") setStage("check");
    if (!opt.quiet) toast("נפתח. הבדיקה מוכנה", 1800);
  } catch (e) {
    console.error(e);
    toast(`לא הצלחתי לפתוח את הקובץ: ${e.message}. נסי לייצא מחדש כ-STL בינארי.`, 6000);
  }
}

function formatOf(name) {
  const m = /\.(stl|3mf|obj|ply)$/i.exec(name || "");
  return m ? m[1].toLowerCase() : null;
}
async function openFile(file) {
  const format = formatOf(file.name);
  if (!format) return toast("הקובץ צריך להיות STL, 3MF, OBJ או PLY", 4000);
  openBuffer(await file.arrayBuffer(), file.name.replace(/\.[^.]+$/, ""), format);
}

// ---------- שכבות ----------
const layerH = () => parseFloat($("layerH").value);
function setupLayers() {
  const n = Math.max(1, Math.ceil(stats.size[2] / layerH() - 1e-6));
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
  $("layerZ").textContent = full ? `הגובה המלא: ${fmt(stats.size[2])} מ"מ` : `גובה ${fmt(z, 2)} מ"מ · הכתום הוא החתך שמודפס עכשיו`;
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

// ---------- בקרה ----------
const printer = () => PRINTERS.find((p) => p.id === $("printer").value) || PRINTERS[0];
function renderChecks() {
  if (!stats) return;
  const p = printer(), s = stats.size, list = [];
  const fitA = s[0] <= p.w && s[1] <= p.d, fitB = s[1] <= p.w && s[0] <= p.d, fitH = s[2] <= p.h;
  const fits = (fitA || fitB) && fitH;
  const scale = Math.floor(100 * Math.min(Math.max(p.w, p.d) / Math.max(s[0], s[1]), Math.min(p.w, p.d) / Math.min(s[0], s[1]), p.h / s[2]));
  list.push({
    st: fits ? "ok" : "bad", k: "מידות מול המשטח",
    v: `${fmt(s[0])} × ${fmt(s[1])} × ${fmt(s[2])} מ"מ`,
    how: fits ? (fitA ? `נכנס ל-${p.name} (${p.w}×${p.d}×${p.h}).` : `נכנס ל-${p.name} רק בסיבוב של 90°.`)
      : `לא נכנס ל-${p.name} (${p.w}×${p.d}×${p.h}). כדי שייכנס: הקטנה ל-${scale}% או חלוקה לחלקים.`,
  });
  const watertight = stats.open === 0 && stats.nonManifold === 0;
  list.push({
    st: watertight ? "ok" : "bad", k: "אטימות",
    v: watertight ? "אטום" : `${stats.open.toLocaleString("he-IL")} פתוחים · ${stats.nonManifold.toLocaleString("he-IL")} כפולים`,
    how: "ריתוך קודקודים לפי מיקום וספירת משולשים לכל קצה. קצה עם משולש אחד הוא חור, עם יותר משניים הוא לא־יריעתי. תוכנת החיתוך עלולה לדלג על אזורים כאלה.",
  });
  const orient = stats.flipped === 0 && stats.volume > 0;
  list.push({
    st: orient ? "ok" : "warn", k: "כיוון פאות",
    v: orient ? "תקין" : `${stats.flipped.toLocaleString("he-IL")} קצוות הפוכים`,
    how: "כל קצה פנימי צריך להופיע פעם אחת בכל כיוון, והנפח המחושב צריך להיות חיובי. אחרת חלק מהפאות פונות פנימה.",
  });
  const contactCm = stats.contact / 100;
  list.push({
    st: stats.contact >= 100 ? "ok" : "warn", k: "מגע עם המשטח",
    v: `${fmt(contactCm)} סמ"ר`,
    how: "סכום שטח הפאות שפונות ישר למטה ויושבות על המשטח. מתחת ל-1 סמ\"ר ההדבקה חלשה: כדאי Brim או סיבוב המודל.",
  });
  const oh = stats.area ? (100 * stats.overhang) / stats.area : 0;
  list.push({
    st: oh < 3 ? "ok" : oh < 12 ? "warn" : "bad", k: "תליות",
    v: `${fmt(oh)}% מהשטח`,
    how: "פאות שפונות למטה בזווית של יותר מ-45° ולא יושבות על המשטח. עד 3% בלי תמיכות, מעל 12% חובה תמיכות.",
  });
  const n = Math.ceil(s[2] / layerH() - 1e-6);
  list.push({ st: "info", k: "שכבות", v: `${n.toLocaleString("he-IL")} × ${layerH()} מ"מ`, how: "גובה המודל חלקי גובה השכבה." });
  const est = estimate(stats, { infill: parseFloat($("infill").value) });
  list.push({
    st: "info", k: "משקל וזמן (הערכה)", v: `כ-${Math.round(est.grams)} גרם · כ-${fmt(est.hours)} שעות`,
    how: `נפח ${fmt(Math.abs(stats.volume) / 1000)} סמ"ק. הנחות: PLA 1.24 גרם לסמ"ק, קליפה 1.2 מ"מ, מילוי לפי הבחירה, ספיקה 12 מ"מ³ לשנייה. זו הערכה, לא תוכנת חיתוך.`,
  });
  list.push({
    st: stats.degenerate ? "warn" : "info", k: "משולשים",
    v: stats.triangles.toLocaleString("he-IL"),
    how: `${stats.vertices.toLocaleString("he-IL")} קודקודים ייחודיים, ${stats.degenerate.toLocaleString("he-IL")} משולשים בלי שטח. גודל הקובץ ${fmt(current.buffer.byteLength / 1048576)} מ"ב.`,
  });
  for (const c of current.extra || []) list.push(c);
  const bad = list.filter((c) => c.st === "bad").length, warn = list.filter((c) => c.st === "warn").length;
  const v = $("verdict");
  v.className = bad ? "bad" : warn ? "warn" : "ok";
  v.textContent = bad ? `דורש תיקון: ${bad} בעיות` : warn ? `אפשר להדפיס, עם ${warn} הערות` : "מוכן להדפסה";
  $("checksEmpty").hidden = true;
  const st = $("st-check"), stb = st.closest("button");
  st.textContent = bad ? `${bad} בעיות לתיקון` : warn ? `מוכן, ${warn} הערות` : "מוכן להדפסה";
  stb.dataset.state = bad ? "bad" : warn ? "warn" : "ok";
  $("checkNext").hidden = false;
  $("checkNextTxt").innerHTML = bad ? `<b>${bad} בעיות</b> יופיעו גם בשלב ההדפסה, עם מה לעשות.` : `<b>השלב הבא:</b> מה להגדיר בתוכנת החיתוך, והורדה.`;
  renderPrint({ p, s, n, oh, contactCm, est, watertight, orient, fits, scale, fitA });
  $("checkList").innerHTML = list.map((c) => `
    <li class="${c.st}"><span class="dot"></span><span class="k">${c.k}</span><span class="v">${c.v}</span><span class="how">איך נבדק: ${c.how}</span></li>`).join("");
}
$("checkList").addEventListener("click", (e) => e.target.closest("li")?.classList.toggle("open"));

// ---------- שלב ההדפסה: מה להגדיר בתוכנת החיתוך ----------
// הכללים נגזרים מהבדיקות. הספים הם כללי אצבע מקובלים להדפסת FDM ב-PLA, לא תוצאה של תוכנת חיתוך.
function renderPrint(r) {
  $("printEmpty").hidden = true;
  ["printSum", "prepH", "printNext"].forEach((id) => ($(id).hidden = false));
  const meters = r.est.grams / (1.24 * Math.PI * 0.0875 ** 2) / 100; // פילמנט 1.75 מ"מ
  $("printSum").innerHTML = [
    ["זמן", `כ-${fmt(r.est.hours)}`, "שעות"],
    ["פילמנט", `כ-${Math.round(r.est.grams)}`, `גרם · ${fmt(meters, 0)} מ'`],
    ["שכבות", r.n.toLocaleString("he-IL"), `× ${layerH()} מ"מ`],
    ["גובה", fmt(r.s[2]), 'מ"מ'],
  ].map(([k, v, u]) => `<div><small>${k}</small><b>${v}</b><span>${u}</span></div>`).join("");
  const L = layerH(), inf = Math.round(parseFloat($("infill").value) * 100);
  const steps = [];
  if (!r.watertight) steps.push({ st: "bad", k: "קודם לתקן", v: "הקובץ לא אטום", how: "תוכנת החיתוך עלולה לדלג על חלקים. מתקנים בתוכנת החיתוך (Repair) או ייצוא מחדש מהמקור." });
  if (!r.orient) steps.push({ st: "bad", k: "קודם לתקן", v: "פאות הפוכות", how: "רוב תוכנות החיתוך מתקנות לבד. אם החיתוך נראה חסר, מתקנים במקור." });
  if (!r.fits) steps.push({ st: "bad", k: "קנה מידה", v: `${r.scale}%`, how: `המודל גדול מ-${r.p.name}. מקטינים ל-${r.scale}% או מחלקים לחלקים.` });
  else steps.push({ st: "ok", k: "הנחה על המשטח", v: r.fitA ? "כמו שהוא" : "סיבוב 90°", how: `נכנס ל-${r.p.name}. התחתית בתצוגה היא מה שיושב על המשטח.` });
  steps.push(r.oh < 3 ? { st: "ok", k: "תמיכות", v: "בלי", how: `רק ${fmt(r.oh)}% מהשטח תלוי. אפשר בלי תמיכות.` }
    : r.oh < 12 ? { st: "warn", k: "תמיכות", v: "רק נוגעות במשטח", how: `${fmt(r.oh)}% מהשטח תלוי. בוחרים Supports: build plate only, ובודקים בתצוגה המקדימה של החיתוך.` }
    : { st: "bad", k: "תמיכות", v: "חובה, עץ", how: `${fmt(r.oh)}% מהשטח תלוי. בוחרים Tree supports. או מסובבים את המודל כך שפחות ממנו תלוי.` });
  steps.push(r.contactCm < 1 ? { st: "warn", k: "הדבקה", v: "Brim של 5 מ\"מ", how: `רק ${fmt(r.contactCm)} סמ"ר נוגעים במשטח. שוליים סביב הבסיס מונעים התנתקות.` }
    : { st: "ok", k: "הדבקה", v: "בלי תוספת", how: `${fmt(r.contactCm)} סמ"ר נוגעים במשטח. מספיק בלי Brim.` });
  steps.push({ st: "info", k: "גובה שכבה", v: `${L} מ"מ`, how: L <= 0.12 ? "פרטים עדינים, ההדפסה ארוכה בערך פי 1.6." : L >= 0.28 ? "מהיר, השכבות ייראו. מתאים לטיוטה." : "האיזון המקובל בין דיוק לזמן." });
  steps.push({ st: "info", k: "מילוי", v: `${inf}%`, how: inf >= 100 ? "מלא: כבד וחזק, לחלקים קטנים או נושאי משקל." : inf <= 10 ? "קל ומהיר, לחפץ נוי." : "מספיק לחפץ שמחזיקים ביד." });
  steps.push({ st: "info", k: "חומר", v: "PLA", how: current.topic === "menorah" || topicOf(current.name) === "menorah" ? "ההערכה מניחה PLA, שמתרכך מעל כ-60°. לנרות אמיתיים עדיף גביעי מתכת בשקעים, או נורות LED." : "ההערכה מניחה PLA, החומר הנפוץ והקל להדפסה." });
  steps.push({ st: "info", k: "אחרון", v: "הורדה וחיתוך", how: "מורידים את הקובץ, פותחים ב-Bambu Studio, PrusaSlicer או Cura, ומגדירים את אותם ערכים." });
  $("prepList").innerHTML = steps.map((c, i) => `<li class="${c.st}"><i>${i + 1}</i><span class="k">${c.k}</span><span class="v">${c.v}</span><span class="how">${c.how}</span></li>`).join("");
  const bad = steps.filter((c) => c.st === "bad").length;
  $("printTitle").textContent = bad ? `הדפסה: ${bad} דברים לפני` : "הדפסה: מוכן";
  $("st-print").textContent = `כ-${fmt(r.est.hours)} שעות · ${Math.round(r.est.grams)} גרם`;
}

function renderLegend() {
  const h = $("colorMode").dataset.mode === "height";
  $("legend").innerHTML = (h ? `<div><b>צבע לפי גובה ההדפסה</b></div>
    <div class="ramp" style="background:linear-gradient(to left,#1f3554,#24574f,#5c8a4a,#c2a75a,#ead9a8,#fbf8f0)"></div>
    <div class="row"><span>0 מ"מ</span><span>${fmt(stats.size[2])} מ"מ</span></div>
    <div class="row"><span>נמוך: כהה</span><span>גבוה: בהיר</span></div>` : `<div><b>צבע אחיד</b>: כמו פילמנט אחד</div>`)
    + `<div class="cutkey"><i></i>כתום: החתך בשכבה הנבחרת</div>`;
}
$("colorMode").addEventListener("click", (e) => {
  const b = e.currentTarget, h = b.dataset.mode !== "height";
  b.dataset.mode = h ? "height" : "solid";
  b.textContent = h ? "צבע: גובה" : "צבע: אחיד";
  uni.heightMode.value = h ? 1 : 0;
  if (stats) renderLegend();
});
document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => frame(b.dataset.view)));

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
$("layerH").addEventListener("change", () => { savePref(); if (stats) { setupLayers(); renderChecks(); } });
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
  const f = [...(e.clipboardData?.files || [])][0];
  if (f) return openFile(f);
  const t = e.clipboardData?.getData("text")?.trim();
  if (t && /^https?:\/\//.test(t)) {
    const format = formatOf(new URL(t).pathname);
    if (!format) return toast("הקישור צריך להסתיים ב-STL, 3MF, OBJ או PLY", 4000);
    try { openBuffer(await (await fetch(t)).arrayBuffer(), decodeURIComponent(t.split("/").pop()).replace(/\.[^.]+$/, ""), format); }
    catch { toast("לא הצלחתי להוריד מהקישור. ייתכן שהאתר חוסם הורדה ישירה", 5000); }
  }
});

// ---------- ספרייה ----------
const lib = new Library();
let folderId = null, folderList = [];
async function refreshLibrary() {
  folderList = await lib.folders();
  if (!folderList.some((f) => f.id === folderId)) folderId = folderList[0]?.id;
  await renderTopics();
  $("folders").classList.toggle("dim", !!topicId);
  $("folders").innerHTML = folderList.map((f) =>
    `<button class="folder ${f.id === folderId ? "on" : ""}" data-id="${f.id}">${esc(f.name)}<small>${f.count}</small></button>`).join("");
  const files = topicId ? allLib.filter((f) => fileTopics(f).includes(topicId)) : await lib.files(folderId);
  $("st-library").textContent = `${lib.mode === "cloud" ? "בענן" : "במכשיר"} · ${allLib.length.toLocaleString("he-IL")} קבצים`;
  $("files").innerHTML = files.length ? files.map((f) => `
    <li data-id="${f.id}" class="${current?.libId === f.id ? "cur" : ""}${sel.has(f.id) ? " sel" : ""}">
      <span class="pick${sel.has(f.id) ? " on" : ""}" title="סימון לסידור על פלטה"><input type="checkbox" aria-label="סימון ${esc(f.name)}" ${sel.has(f.id) ? "checked" : ""}><input class="qty" type="number" min="1" max="99" value="${sel.get(f.id)?.qty || 1}" aria-label="כמה מ${esc(f.name)}"></span>
      <span class="n">${esc(f.name)}${fileTopics(f).map((t) => `<em class="tag">${topicName(t)}</em>`).join("")}</span>
      <span class="m">${f.format.toUpperCase()}${f.size_bytes ? ` · ${fmt(f.size_bytes / 1048576)} מ"ב` : ""}${f.meta?.size ? ` · ${f.meta.size.map((x) => Math.round(x)).join("×")} מ"מ` : ""}${f.meta?.watertight === false ? " · לא אטום" : ""}${f.note ? ` · ${esc(f.note)}` : ""}</span>
      ${f.builtin ? "" : `<span class="acts">${f.meta?.design ? `<button data-a="edit" title="פתיחה בעורך החנוכייה, עם אותן מידות">עריכה</button>` : ""}<button data-a="rename">שם</button><button data-a="move">העברה</button><button data-a="del">מחיקה</button></span>`}
    </li>`).join("") : `<li class="empty">הספרייה ריקה. פותחים קובץ ולוחצים "שמירה בספרייה".</li>`;
  libFiles = files;
  renderPlateBar();
}
let libFiles = [], allLib = [], topicId = null;
const sel = new Map(); // קבצים מסומנים לפלטה: id -> { f, qty }
// תגיות: כל נושא הוא מבט על כל הספריות. קובץ יכול להופיע בכמה נושאים, בלי להעתיק אותו
async function renderTopics() {
  allLib = [...(await lib.files(BUILTIN).catch(() => [])), ...(await lib.allFiles())];
  const count = (id) => allLib.filter((f) => fileTopics(f).includes(id)).length;
  const list = TOPICS.map((t) => ({ ...t, n: count(t.id) })).filter((t) => t.n);
  $("topics").innerHTML = list.length ? `<span>נושאים</span>` + list.map((t) =>
    `<button class="chip ${t.id === topicId ? "on" : ""}" data-topic="${t.id}" title="כל הקבצים בנושא, מכל הספריות">${t.name} <small>${t.n}</small></button>`).join("") : "";
}
$("topics").addEventListener("click", (e) => {
  const b = e.target.closest("[data-topic]"); if (!b) return;
  topicId = topicId === b.dataset.topic ? null : b.dataset.topic; refreshLibrary();
});
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
function markCurrent() { document.querySelectorAll("#files li[data-id]").forEach((li) => li.classList.toggle("cur", li.dataset.id === current?.libId)); }

$("folders").addEventListener("click", (e) => {
  const b = e.target.closest(".folder"); if (!b) return;
  folderId = b.dataset.id; topicId = null; refreshLibrary();
});
$("files").addEventListener("click", async (e) => {
  const li = e.target.closest("li[data-id]"); if (!li) return;
  const f = libFiles.find((x) => x.id === li.dataset.id);
  if (e.target.closest(".pick")) {
    if (e.target.type === "checkbox") {
      if (e.target.checked) sel.set(f.id, { f, qty: +li.querySelector(".qty").value || 1 }); else sel.delete(f.id);
      li.classList.toggle("sel", e.target.checked); li.querySelector(".pick").classList.toggle("on", e.target.checked);
      renderPlateBar();
    }
    return;
  }
  const a = e.target.closest("button")?.dataset.a;
  try {
    if (a === "edit") { location.href = f.meta.design; return; }
    if (a === "rename") {
      const n = prompt("שם חדש לקובץ", f.name);
      if (n && n.trim()) { await lib.renameFile(f.id, n.trim()); toast("נשמר"); refreshLibrary(); }
    } else if (a === "move") {
      const targets = folderList.filter((x) => !x.builtin && x.id !== f.folder_id);
      if (!targets.length) return toast("אין ספרייה אחרת. צרי ספרייה חדשה קודם", 3500);
      const i = prompt("להעביר לאיזו ספרייה? הקלידי מספר:\n" + targets.map((t, k) => `${k + 1}. ${t.name}`).join("\n"));
      const t = targets[+i - 1];
      if (t) { await lib.moveFile(f.id, t.id); toast(`הועבר ל"${t.name}"`); refreshLibrary(); }
    } else if (a === "del") {
      if (confirm(`למחוק את "${f.name}" מהספרייה?`)) { await lib.deleteFile(f.id); toast("נמחק"); refreshLibrary(); }
    } else {
      toast("טוען מהספרייה…", 0);
      const buf = await lib.load(f);
      openBuffer(buf, f.name, f.format, { libId: f.id });
      history.replaceState(null, "", `?file=${encodeURIComponent(f.id)}`);
    }
  } catch (err) { toast(`הפעולה נכשלה: ${err.message}`, 5000); }
});
$("newFolderBtn").addEventListener("click", async () => {
  const n = prompt("שם הספרייה החדשה. קבצים שמתאימים לנושא שלה יעברו אליה");
  if (!n || !n.trim()) return;
  try {
    folderId = await lib.createFolder(n.trim());
    const moved = await sortInto(folderId, n.trim());
    toast(moved ? `הספרייה נוצרה, ו-${moved} קבצים בנושא שלה עברו אליה` : "הספרייה נוצרה", 3200);
    refreshLibrary();
  } catch (err) { toast(`לא נוצרה: ${err.message}`, 5000); }
});
const metaOf = (s) => ({
  size: s.size.map((x) => +x.toFixed(2)), triangles: s.triangles,
  watertight: s.open === 0 && s.nonManifold === 0, volume_cm3: +(Math.abs(s.volume) / 1000).toFixed(2),
});

// העלאה ישירה לספרייה: כפתור, או גרירה לאזור הספרייה או על תיקייה מסוימת
async function uploadToFolder(fileList, targetId) {
  let target = targetId || folderId;
  if (target === BUILTIN) target = folderList.find((f) => !f.builtin)?.id;
  if (!target) return toast("צרי ספרייה קודם", 3000);
  const fname = folderList.find((f) => f.id === target)?.name;
  const files = [...fileList];
  const ok = files.filter((f) => formatOf(f.name));
  if (!ok.length) return toast("הקבצים צריכים להיות STL, 3MF, OBJ או PLY", 4000);
  let done = 0, failed = 0;
  for (const file of ok) {
    try {
      toast(`מעלה ל"${fname}": ${done + 1} מתוך ${ok.length}…`, 0);
      const format = formatOf(file.name), buf = await file.arrayBuffer();
      const meta = metaOf(analyze(place(await parse(buf, format))));
      await lib.save(target, file.name.replace(/\.[^.]+$/, ""), format, buf, meta);
      done++;
    } catch (err) { failed++; console.error(file.name, err); }
  }
  folderId = target;
  await refreshLibrary();
  const skipped = files.length - ok.length;
  toast(`הועלו ${done} קבצים ל"${fname}"${failed ? `. נכשלו ${failed}` : ""}${skipped ? `. דולגו ${skipped} שאינם קבצי מודל` : ""}`, 4500);
}
$("uploadBtn").addEventListener("click", () => $("libInput").click());
$("libInput").addEventListener("change", (e) => { if (e.target.files.length) uploadToFolder(e.target.files); e.target.value = ""; });
const libEl = $("library");
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
libEl.addEventListener("dragover", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault(); libEl.classList.add("over");
  document.querySelectorAll(".folder.over").forEach((x) => x.classList.remove("over"));
  e.target.closest?.(".folder")?.classList.add("over");
});
libEl.addEventListener("dragleave", (e) => { if (!libEl.contains(e.relatedTarget)) { libEl.classList.remove("over"); document.querySelectorAll(".folder.over").forEach((x) => x.classList.remove("over")); } });
libEl.addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault(); e.stopPropagation();
  const b = e.target.closest?.(".folder");
  libEl.classList.remove("over"); document.querySelectorAll(".folder.over").forEach((x) => x.classList.remove("over"));
  uploadToFolder(e.dataTransfer.files, b?.dataset.id);
});
// למנוע מהדפדפן לפתוח את הקובץ בטעות כשמפספסים את היעד
["dragover", "drop"].forEach((t) => window.addEventListener(t, (e) => { if (hasFiles(e)) e.preventDefault(); }));

// ספרייה חדשה: כל קובץ שמתאים לנושא שלה ועדיין יושב בספרייה בלי נושא, עובר אליה
async function sortInto(id, name) {
  const folders = await lib.folders();
  const files = await lib.allFiles();
  const topicFolder = new Map(folders.filter((f) => !f.builtin).map((f) => [f.id, topicOf(f.name)]));
  let moved = 0;
  for (const f of files) {
    if (f.folder_id === id || topicFolder.get(f.folder_id)) continue; // כבר מסודר בנושא אחר, לא נוגעים
    if (belongs(f, name)) { await lib.moveFile(f.id, id); moved++; }
  }
  return moved;
}
// השמירה הולכת לספרייה של הנושא, אם יש כזו
function folderFor(topic) {
  return topic ? folderList.find((f) => !f.builtin && topicOf(f.name) === topic)?.id : null;
}
$("saveBtn").addEventListener("click", async () => {
  if (!current) return;
  const topic = current.topic || topicOf(current.name);
  let target = folderFor(topic);
  if (!target && topic && lib.mode === "cloud") {
    // אין עדיין תיקייה לנושא: פותחים אותה, ומושכים אליה את הקבצים של הנושא
    try { target = await lib.createFolder(topicName(topic)); await sortInto(target, topicName(topic)); folderList = await lib.folders(); } catch { target = null; }
  }
  target = target || folderId;
  if (target === BUILTIN) target = folderList.find((f) => !f.builtin)?.id;
  if (!target) return toast("צרי ספרייה קודם", 3000);
  const fname = folderList.find((f) => f.id === target)?.name;
  try {
    $("saveBtn").disabled = true;
    toast(`שומר ב"${fname}"…`, 0);
    const meta = {
      ...metaOf(stats),
      ...(topic ? { topic } : {}), ...(current.design ? { design: current.design } : {}),
    };
    const id = await lib.save(target, current.name, current.format, current.buffer, meta);
    current.libId = id; folderId = target;
    await refreshLibrary();
    toast(`נשמר ב"${fname}"${lib.mode === "local" ? " (במכשיר הזה)" : " (בענן)"}`, 2500);
  } catch (err) { $("saveBtn").disabled = false; toast(`השמירה נכשלה: ${err.message}`, 6000); }
});

// ---------- סידור כמה חלקים על פלטה אחת ----------
$("files").addEventListener("input", (e) => {
  if (!e.target.classList.contains("qty")) return;
  const id = e.target.closest("li").dataset.id, it = sel.get(id);
  if (it) { it.qty = Math.max(1, Math.min(99, +e.target.value || 1)); renderPlateBar(); }
});
function renderPlateBar() {
  const parts = [...sel.values()].reduce((n, x) => n + x.qty, 0);
  $("plateGo").hidden = !sel.size; $("plateHint").hidden = !!sel.size;
  if (sel.size) $("plateSum").textContent = `${sel.size.toLocaleString("he-IL")} סוגים · ${parts.toLocaleString("he-IL")} חלקים לסידור`;
}
$("platePrinter").innerHTML = PRINTERS.map((p) => `<option value="${p.id}">${p.name}</option>`).join("");
$("platePrinter").value = $("printer").value;
$("platePrinter").addEventListener("change", () => { $("printer").value = $("platePrinter").value; $("printer").dispatchEvent(new Event("change")); });
$("printer").addEventListener("change", () => { $("platePrinter").value = $("printer").value; });
$("clearSel").addEventListener("click", () => { sel.clear(); refreshLibrary(); });
$("plateBtn").addEventListener("click", () => {
  setStage("library");
  toast("מסמנים חלקים בספרייה, וכותבים כמה מכל אחד", 4000);
});
$("arrangeBtn").addEventListener("click", async () => {
  const p = printer(), GAP = 8, MARGIN = 15;
  try {
    $("arrangeBtn").disabled = true;
    toast("מסדר על הפלטה…", 0);
    const items = [];
    for (const { f, qty } of sel.values()) {
      const pos = place(await parse(await lib.load(f), f.format));
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z1 = 0;
      for (let i = 0; i < pos.length; i += 3) { x0 = Math.min(x0, pos[i]); x1 = Math.max(x1, pos[i]); y0 = Math.min(y0, pos[i + 1]); y1 = Math.max(y1, pos[i + 1]); z1 = Math.max(z1, pos[i + 2]); }
      if (z1 > p.h) { toast(`"${f.name}" גבוה מהמדפסת (${fmt(z1, 0)} מ"מ מול ${p.h})`, 6000); return; }
      for (let k = 0; k < qty; k++) items.push({ pos, w: x1 - x0, d: y1 - y0, name: f.name });
    }
    // סידור במדפים: מהעמוק לרדוד, ממלאים שורה ועוברים לבאה
    items.sort((a, b) => b.d - a.d);
    let x = MARGIN, y = MARGIN, shelf = 0; const placed = [];
    for (const it of items) {
      if (x + it.w > p.w - MARGIN) { x = MARGIN; y += shelf + GAP; shelf = 0; }
      if (y + it.d > p.d - MARGIN) break;
      placed.push({ it, cx: x + it.w / 2, cy: y + it.d / 2 });
      x += it.w + GAP; shelf = Math.max(shelf, it.d);
    }
    if (!placed.length) { toast(`החלק הראשון גדול מהפלטה של ${p.name}`, 6000); return; }
    const total = placed.reduce((n, q) => n + q.it.pos.length, 0), all = new Float32Array(total);
    let o = 0;
    for (const { it, cx, cy } of placed) {
      for (let i = 0; i < it.pos.length; i += 3) { all[o++] = it.pos[i] + cx - p.w / 2; all[o++] = it.pos[i + 1] + cy - p.d / 2; all[o++] = it.pos[i + 2]; }
    }
    const { toSTL } = await import("./make.js");
    const name = `פלטה: ${placed.length} חלקים`;
    await openBuffer(toSTL(all, "plate"), name, "stl", {}, { pos: all, keepView: false });
    const left = items.length - placed.length;
    toast(left ? `סודרו ${placed.length} חלקים. ${left} לא נכנסו: מורידים כמות או בוחרים מדפסת גדולה` : `סודרו ${placed.length} חלקים על ${p.name}. הבדיקה מוכנה`, left ? 7000 : 3500);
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
  if (new URLSearchParams(location.search).get("make")) history.replaceState(null, "", current?.libId ? `?file=${encodeURIComponent(current.libId)}` : "./");
}
$("stages").addEventListener("click", (e) => { const b = e.target.closest("[data-stage]"); if (b) setStage(b.dataset.stage); });
document.addEventListener("click", (e) => {
  const g = e.target.closest("[data-go]")?.dataset.go; if (!g) return;
  if (g === "open") $("fileInput").click(); else setStage(g);
});
$("dlPrint").addEventListener("click", download);
$("savePrint").addEventListener("click", () => $("saveBtn").click());
$("simBtn").addEventListener("click", () => $("playBtn").click());
function download() {
  if (!current) return toast("אין קובץ פתוח", 2500);
  const l = document.createElement("a");
  l.download = `${current.name}.${current.format}`;
  l.href = URL.createObjectURL(new Blob([current.buffer], { type: "application/octet-stream" }));
  l.click();
  setTimeout(() => URL.revokeObjectURL(l.href), 4000);
  toast(`ירד: ${current.name}.${current.format}`, 2500);
}
$("dlBtn").addEventListener("click", download);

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
  if (a === "shot") {
    const l = document.createElement("a");
    l.download = `${current?.name || "madpeset"}.png`; l.href = canvas.toDataURL("image/png"); l.click();
  }
});

let tt;
function toast(msg, ms = 2200) {
  const t = $("toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(tt); if (ms) tt = setTimeout(() => t.classList.remove("show"), ms);
}

// ---------- אתחול ----------
async function openBuiltin(file) {
  const files = await lib.files(BUILTIN);
  const f = files.find((x) => x.id === file) || files[0];
  folderId = BUILTIN; await refreshLibrary();
  openBuffer(await lib.load(f), f.name, f.format, { libId: f.id });
}
$("makeBtn").addEventListener("click", () => openMaker("menorah"));
$("demoBtn").addEventListener("click", () => openBuiltin("builtin:eretz-diagonal-terraced.stl"));

(async () => {
  const mode = await lib.init();
  const c = $("cloudState");
  c.textContent = mode === "cloud" ? "ספרייה בענן" : "ספרייה במכשיר";
  c.className = `cloud ${mode === "cloud" ? "on" : "local"}`;
  c.title = mode === "cloud" ? "כל קובץ נשמר בענן ונפתח מכל מכשיר, בלי כניסה" : "הענן עוד לא חובר. הקבצים נשמרים בדפדפן הזה בלבד";
  await refreshLibrary();
  const sp = new URLSearchParams(location.search);
  if (!sp.get("make") && !sp.get("file")) setStage("library");
  const q = sp.get("file");
  if (sp.get("make")) setStage("create", sp.get("make"));
  else if (q?.startsWith("builtin:")) openBuiltin(q);
  else if (q) {
    const f = (await lib.allFiles()).find((x) => x.id === q);
    if (f) { folderId = f.folder_id; await refreshLibrary(); openBuffer(await lib.load(f), f.name, f.format, { libId: f.id }); }
  }
})();
