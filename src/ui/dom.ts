// ตัวช่วยสร้างหน้าจอที่หลายไฟล์ใช้ร่วมกัน

export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
export const el = (tag: string, text?: string, cls?: string) => {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text; // textContent เสมอ: content มาจาก JSON ที่ modder แก้ได้
  if (cls) e.className = cls;
  return e;
};
export const button = (text: string, onclick: () => void, cls?: string) => {
  const b = el('button', text, cls) as HTMLButtonElement;
  b.type = 'button';
  b.onclick = onclick;
  return b;
};
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** localStorage อาจโยน (private mode / ปิด storage) — เป็นแค่ความสะดวก ไม่ใช่ state ของเกม */
export const prefs = {
  get<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(`dynasty-sim:${key}`);
      return raw === null ? fallback : (JSON.parse(raw) as T);
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown): void {
    try {
      localStorage.setItem(`dynasty-sim:${key}`, JSON.stringify(value));
    } catch {
      /* ไม่เป็นไร */
    }
  },
};
