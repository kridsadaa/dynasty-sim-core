import { yearOf, type Ctx } from '../core/ctx';

// ============================================================================
// หน่วยเงินที่แสดง (PLAN 16 ข) — ค่าในเกมและในเซฟเป็นตำลึงเสมอ เปลี่ยนเฉพาะคำที่ผู้เล่นเห็น
//  lore: material.baht_satang_accounts_2441 — พ.ศ. 2441 บัญชีเหลือช่องบาทกับสตางค์ · 1 ตำลึง = 4 บาท
//  แปลงที่เดียวตรงขอบ worker (ข้อความที่ส่งออกไปหน้าจอ) และใน main.ts สำหรับข้อความที่ประกอบเอง
//  ข้อความใหม่เขียน "N ตำลึง" ตามเดิมได้เลย — ตัวเลขต้องอยู่ติดหน้าคำว่าตำลึง
// ============================================================================

export const BAHT_FROM = 2441;
export const BAHT_PER_TAMLUENG = 4;

export const usesBaht = (year: number): boolean => year >= BAHT_FROM;
export const bahtNow = (ctx: Ctx): boolean => usesBaht(yearOf(ctx, ctx.state.meta.day));

const AMOUNT = /(\d[\d,]*(?:\.\d+)?)(?:( ?[–-] ?)(\d[\d,]*(?:\.\d+)?))?( ?)ตำลึง/g;

/** จำนวนในหน่วยบาท: ไม่เกินสองตำแหน่ง (สตางค์) */
export function toBaht(tamlueng: number): number {
  return Math.round(tamlueng * BAHT_PER_TAMLUENG * 100) / 100;
}
function convert(raw: string): string {
  const n = toBaht(Number(raw.replace(/,/g, '')));
  return raw.includes(',') || n >= 10000 ? n.toLocaleString('en-US') : String(n);
}

/** "5 ตำลึง" → "20 บาท" */
export function inBaht(text: string): string {
  return text.includes('ตำลึง')
    ? text.replace(AMOUNT, (_m, a: string, dash: string | undefined, b: string | undefined, gap: string) => `${convert(a)}${b ? `${dash}${convert(b)}` : ''}${gap}บาท`)
    : text;
}

/** แปลงทุกข้อความในค่าที่จะส่งออกไปหน้าจอ — คืนของเดิมถ้าไม่มีอะไรต้องแปลง (ไม่แก้ค่าเดิม) */
export function moneyWords<T>(value: T): T {
  if (typeof value === 'string') return inBaht(value) as T;
  if (Array.isArray(value)) {
    let changed = false;
    const out = value.map((v) => { const n = moneyWords(v); changed ||= n !== v; return n; });
    return changed ? (out as T) : value;
  }
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    let out: Record<string, unknown> | null = null;
    for (const [k, v] of Object.entries(value)) {
      const n = moneyWords(v);
      if (n !== v) (out ??= { ...value } as Record<string, unknown>)[k] = n;
    }
    return (out ?? value) as T;
  }
  return value;
}
