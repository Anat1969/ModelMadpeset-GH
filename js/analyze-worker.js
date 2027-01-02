// הניתוח רץ ברקע, כדי שהתצוגה לא תיתקע במודלים גדולים
import { analyze } from "./analyze.js";
self.onmessage = (e) => {
  const { id, pos, opt } = e.data;
  try {
    const r = analyze(pos, opt);
    self.postMessage({ id, r }, [r.flags.buffer, r.compOf.buffer]);
  } catch (err) { self.postMessage({ id, error: String(err?.message || err) }); }
};
