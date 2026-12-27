import type { VitalRow } from '../engine/protocol';

// ============================================================================
// เครื่องหมาย "เพิ่งเปลี่ยน" ของแถวสภาพ — เทียบกับสภาพตอนตัดสินใจครั้งก่อน
//  เทียบที่คำบอกระดับเท่านั้น แถวที่ไม่มีระดับ (เงิน อาชีพ ความตั้งใจ) ไม่ขึ้นเครื่องหมาย
// ============================================================================

export interface VitalChange { dir: 'up' | 'down' | 'same'; from: string }

/** ใครกำลังถูกเล่น และสภาพที่ใช้เทียบ */
export interface VitalsMemory { who: string; base: readonly VitalRow[]; now: readonly VitalRow[] }

/** จำสภาพล่าสุด — เปลี่ยนคนเล่น (สืบทอด/โหลดเซฟ) เริ่มเทียบใหม่ จึงไม่มีเครื่องหมาย */
export function remember(old: VitalsMemory | null, who: string, now: readonly VitalRow[]): VitalsMemory {
  return old?.who === who ? { who, base: old.base, now } : { who, base: now, now };
}

/** ผู้เล่นตัดสินใจแล้ว: เครื่องหมายเดิมหมดหน้าที่ เทียบใหม่จากตอนนี้ */
export const settle = (m: VitalsMemory | null): VitalsMemory | null => (m ? { ...m, base: m.now } : null);

export function changeOf(m: VitalsMemory, id: VitalRow['id']): VitalChange | null {
  const a = m.base.find((r) => r.id === id);
  const b = m.now.find((r) => r.id === id);
  if (!a || !b || a.word === b.word || a.rank === undefined || b.rank === undefined) return null;
  // มีญาติตายหรือย้ายออกไป ต่อให้คนอื่นหายป่วยพร้อมกันก็ไม่ใช่เรื่องดี
  const gone = a.here?.some((x) => !b.here?.includes(x)) ?? false;
  return { dir: b.rank < a.rank ? 'down' : b.rank > a.rank && !gone ? 'up' : 'same', from: a.word };
}

const DIR_TH: Record<VitalChange['dir'], string> = { up: 'ดีขึ้น จากเดิม', down: 'แย่ลง จากเดิม', same: 'เดิม' };
export const changeText = (c: VitalChange): string => `เพิ่งเปลี่ยน: ${DIR_TH[c.dir]}${c.from}`;
