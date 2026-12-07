// מדפסת: זיהוי בתים מתמונה. מקבלת תמונה של חזית (חנוכייה, רחוב, דגם),
// ומחזירה את הבתים משמאל לימין: גבולות, גגות, נישות, חלונות, מדרגות ואור, כשברים מגודל התמונה.
// הדפדפן ממיר אותם למידות במ"מ ובונה מהם את הגוף. המודל רק רואה, לא מחשב מידות.
// Gemini החינמי (GEMINI_API_KEY) קודם, Claude (ANTHROPIC_API_KEY) כגיבוי. פלט JSON מובנה, מגבלת קצב.
import Anthropic from 'npm:@anthropic-ai/sdk';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const hits = new Map<string, number[]>();
function limited(ip: string) {
  const now = Date.now();
  const list = (hits.get(ip) ?? []).filter((t) => now - t < 60000);
  list.push(now);
  hits.set(ip, list);
  return list.length > 8;
}

const SYSTEM = `You read a front-facing image of a row of small buildings: a house-shaped Hanukkah menorah, a street facade, a model or a sketch.
Find each building unit from LEFT to RIGHT, as seen in the image. A unit is one house, tower or block with its own roof line.
All coordinates are fractions of the IMAGE: x from the left edge (0..1), y from the top edge (0..1).
For each unit return:
- x0, x1: its left and right walls.
- ground: y of its base, where it meets the table or street.
- wall: y of the top of its side walls (the eaves). For a flat roof this is the roof.
- top: y of the highest point of its roof (peak, dome or arch top). Equal to wall for a flat roof.
- roof: flat, gable (two slopes, peak in the middle), shed (one slope), barrel (rounded arch over the whole width) or dome (a small dome on a flat roof).
- niche: the largest opening or recess in the front (rect, arch or gable shaped), or none. nx0, nx1, ny0 (top), ny1 (bottom) as image fractions. Zeros when none.
- stairs: none, left or right: stairs visible inside the niche, against which side wall.
- window: the most visible smaller opening above or beside the niche: none, rect, arch, round, or slot (a tall narrow opening).
- light: candle if a candle, flame or light sits in this unit's niche; shamash if this unit holds the distinct raised light (usually on top of the tallest tower); none otherwise.
Then write reading: one short Hebrew sentence (at most 20 words) that says what you found: how many units, which roofs, where the lights are. No exclamation marks.
Only what is clearly visible. If the image has no row of buildings, return an empty list and say so in reading.`;

const UNIT_PROPS = {
  x0: 'number', x1: 'number', ground: 'number', wall: 'number', top: 'number',
  roof: ['flat', 'gable', 'shed', 'barrel', 'dome'],
  niche: ['rect', 'arch', 'gable', 'none'], nx0: 'number', nx1: 'number', ny0: 'number', ny1: 'number',
  stairs: ['none', 'left', 'right'], window: ['none', 'rect', 'arch', 'round', 'slot'], light: ['candle', 'shamash', 'none'],
} as const;
const keys = Object.keys(UNIT_PROPS);
const prop = (v: unknown, g: boolean) =>
  Array.isArray(v) ? (g ? { type: 'STRING', enum: v } : { type: 'string', enum: v }) : (g ? { type: 'NUMBER' } : { type: 'number' });
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['units', 'reading'],
  properties: {
    reading: { type: 'string' },
    units: { type: 'array', items: { type: 'object', additionalProperties: false, required: keys,
      properties: Object.fromEntries(keys.map((k) => [k, prop(UNIT_PROPS[k as keyof typeof UNIT_PROPS], false)])) } },
  },
};
const G_SCHEMA = {
  type: 'OBJECT', required: ['units', 'reading'],
  properties: {
    reading: { type: 'STRING' },
    units: { type: 'ARRAY', items: { type: 'OBJECT', required: keys,
      properties: Object.fromEntries(keys.map((k) => [k, prop(UNIT_PROPS[k as keyof typeof UNIT_PROPS], true)])) } },
  },
};

const GEMINI_MODELS = [...new Set([Deno.env.get('GEMINI_MODEL') ?? 'gemini-flash-latest', 'gemini-2.5-flash', 'gemini-flash-lite-latest'])];

async function viaGemini(key: string, image: string) {
  let last: unknown;
  for (const model of GEMINI_MODELS) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM }] },
          contents: [{ role: 'user', parts: [{ inline_data: { mime_type: 'image/jpeg', data: image } }, { text: 'Find the building units, left to right.' }] }],
          generationConfig: { responseMimeType: 'application/json', responseSchema: G_SCHEMA, temperature: 0.2 },
        }),
        signal: AbortSignal.timeout(45000),
      });
      if (!r.ok) throw Object.assign(new Error(`Gemini ${model} ${r.status}`), { status: r.status });
      const j = await r.json();
      const text = j?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? '').join('') ?? '';
      return JSON.parse(text);
    } catch (err) {
      last = err;
      const st = (err as { status?: number }).status;
      if (st === 400 || st === 401 || st === 403) break;
    }
  }
  throw last;
}

async function viaClaude(key: string, image: string) {
  const client = new Anthropic({ apiKey: key });
  const response = await client.beta.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } },
      { type: 'text', text: 'Find the building units, left to right.' },
    ] }],
  } as never);
  if (response.stop_reason === 'refusal') throw new Error('הבקשה נדחתה');
  const text = response.content.filter((b: { type: string }) => b.type === 'text').map((b: { text: string }) => b.text).join('');
  return JSON.parse(text);
}

const c01 = (v: unknown) => Math.min(1, Math.max(0, Number(v) || 0));
const pick = (v: unknown, list: readonly string[], def: string) => (list.includes(String(v)) ? String(v) : def);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST בלבד' }, 405);
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'anon';
  if (limited(ip)) return json({ error: 'יותר מדי בקשות. נסי שוב בעוד דקה.' }, 429);

  let body: { image?: string };
  try { body = await req.json(); } catch { return json({ error: 'גוף הבקשה אינו JSON' }, 400); }
  const image = String(body.image ?? '');
  if (image.length < 100 || image.length > 3_000_000) return json({ error: 'התמונה חסרה או גדולה מדי.' }, 400);

  const gk = Deno.env.get('GEMINI_API_KEY');
  const ak = Deno.env.get('ANTHROPIC_API_KEY');
  const errors: string[] = [];
  let out: { units?: Record<string, unknown>[]; reading?: string } | null = null;
  let engine = '';
  if (gk) { try { out = await viaGemini(gk, image); engine = 'gemini'; } catch (e) { errors.push(String((e as Error).message ?? e)); } }
  if (!out && ak) { try { out = await viaClaude(ak, image); engine = 'claude'; } catch (e) { errors.push(String((e as Error).message ?? e)); } }
  if (!out) return json({ error: `אין מנוע זיהוי זמין כרגע (${errors.join('; ') || 'חסר מפתח'}).` }, 503);

  const units = (Array.isArray(out.units) ? out.units : []).slice(0, 14).map((u) => ({
    x0: c01(u.x0), x1: c01(u.x1), ground: c01(u.ground), wall: c01(u.wall), top: c01(u.top),
    roof: pick(u.roof, UNIT_PROPS.roof, 'flat'), niche: pick(u.niche, UNIT_PROPS.niche, 'none'),
    nx0: c01(u.nx0), nx1: c01(u.nx1), ny0: c01(u.ny0), ny1: c01(u.ny1),
    stairs: pick(u.stairs, UNIT_PROPS.stairs, 'none'), window: pick(u.window, UNIT_PROPS.window, 'none'), light: pick(u.light, UNIT_PROPS.light, 'none'),
  })).filter((u) => u.x1 - u.x0 > 0.005).sort((a, b) => a.x0 - b.x0);
  return json({ units, reading: String(out.reading ?? '').slice(0, 300), engine });
});
