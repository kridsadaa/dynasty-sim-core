import type { Ctx } from '../core/ctx';
import { clamp01 } from '../core/rng';
import type { Character, TroubleCause } from '../core/types';
import { restFactor } from './house';

// ============================================================================
// ความหนักใจ (PLAN 18b ขั้น 3) — ทางเข้าเดียวของความหนักใจทุกแหล่ง และระดับที่มีผลกับทุกคน
//
//  addStress(ctx, คน, +มาก, สาเหตุ) ──► Character.stress ขึ้น และจดสาเหตุไว้ใน Character.troubles
//  addStress(ctx, คน, −มาก) / easeStress ──► ใจคลาย สาเหตุทุกข้อจางลงตามสัดส่วนเดียวกัน
//  ระดับ (bandOf): สบายใจ < มีเรื่องในใจ < ใจหนัก < ใจหนักมาก — เกณฑ์เดียวกับป้ายบนหน้าจอ
//  ผลของแต่ละระดับอยู่ที่ balance.stress.bands ใช้กับผู้เล่นและคนอื่นเหมือนกัน:
//    work (ฝึกวิชา หากิน ทำนา) · risk (ตัวเลือกเสี่ยงพลาดง่ายขึ้น — will.ts riskChance) · sick/death (lifeEvents.ts, mortality.ts) · quarrel
//  ตัวเลขทั้งหมดเป็นของเกม
// ============================================================================

export type StressBand = 'calm' | 'troubled' | 'heavy' | 'breaking';
/** เรียงจากเบาไปหนัก — ค่าเริ่มของแต่ละระดับ */
export const BAND_FROM: Record<StressBand, number> = { calm: 0, troubled: 0.2, heavy: 0.45, breaking: 0.7 };

export const bandOf = (ch: Pick<Character, 'stress'>): StressBand =>
  ch.stress >= BAND_FROM.breaking ? 'breaking' : ch.stress >= BAND_FROM.heavy ? 'heavy' : ch.stress >= BAND_FROM.troubled ? 'troubled' : 'calm';
export const bandEffects = (ctx: Ctx, ch: Character) => ctx.content.balance.stress.bands[bandOf(ch)];
export const isHeavy = (ch: Pick<Character, 'stress'>) => ch.stress >= BAND_FROM.heavy;

/** สาเหตุที่น้ำหนักน้อยกว่านี้ถือว่าจางไปแล้ว */
const FADED = 0.015;
const KEEP = 5;

/**
 * ทำให้ใครหนักใจขึ้น (delta > 0 ต้องบอกสาเหตุ) หรือคลายลง (delta < 0)
 * ref = id ของ event ที่เป็นต้นเรื่อง — หน้าจอเอาไปบอกชื่อเรื่อง · คืนค่าที่เปลี่ยนจริง
 */
export function addStress(ctx: Ctx, ch: Character, delta: number, cause: TroubleCause, ref?: string): number {
  const before = ch.stress;
  ch.stress = clamp01(before + delta);
  const changed = ch.stress - before;
  if (changed > 0) {
    const list = (ch.troubles ??= []);
    const same = list.find((t) => t.cause === cause && t.ref === ref);
    if (same) {
      same.amount += changed;
      same.day = ctx.state.meta.day;
    } else list.push({ cause, amount: changed, day: ctx.state.meta.day, ...(ref ? { ref } : {}) });
    tidy(ch);
  } else if (changed < 0) fade(ch, before);
  return changed;
}

/** ใจคลายลง by (0..1) — สาเหตุไม่ได้หายไป แค่จางลง */
export const easeStress = (ctx: Ctx, ch: Character, by: number): number => -addStress(ctx, ch, -Math.abs(by), 'event');

function fade(ch: Character, before: number): void {
  if (!ch.troubles || before <= 0) return;
  for (const t of ch.troubles) t.amount *= ch.stress / before;
  tidy(ch);
}

function tidy(ch: Character): void {
  const left = (ch.troubles ?? []).filter((t) => t.amount >= FADED).sort((a, b) => b.amount - a.amount).slice(0, KEEP);
  if (left.length) ch.troubles = left;
  else delete ch.troubles;
}

/** เรื่องที่หนักใจที่สุดตอนนี้ */
export const topTrouble = (ch: Character) => ch.troubles?.[0];

/**
 * น้ำหนักของบุญ −1..1 — โค้งแบนเมื่อมาก บุญ 50 ได้ราวสามในสี่ของผลเต็ม บุญ 300 ก็ได้ไม่เกินเต็ม
 * ใช้ร่วมกันทุกที่ที่บุญมีผล (บารมี ใจที่คลาย งานศพ) — เป็นค่าของเกม
 */
export const meritWeight = (merit: number): number => Math.tanh(merit / 50);

/** รอบปี: ใจคลายเข้าหาระดับประจำตัว คนที่ทำบุญไว้มากคลายเร็วขึ้น คนที่มีบาปติดใจคลายช้าลง */
export function restYear(ctx: Ctx, ch: Character): void {
  const L = ctx.content.balance.life;
  const rest = ch.personality.neuroticism * L.stressRest;
  const speed = L.stressRecovery * restFactor(ctx, ch) * (1 + ctx.content.balance.stress.meritEase * meritWeight(ch.merit));
  if (ch.stress > rest) easeStress(ctx, ch, (ch.stress - rest) * speed);
  else ch.stress = clamp01(ch.stress + (rest - ch.stress) * speed); // นิสัยขี้กังวล ไม่ใช่เรื่องที่เกิดขึ้น จึงไม่มีสาเหตุ
}

/** past = คำเรียกเมื่อต้นเหตุหมดไปแล้ว (worries.ts troubleText เป็นคนเลือก อย่าอ่าน label ตรงๆ) · สาเหตุเป็นคำ (ต่อท้าย "หนักใจ…" หรือ "พูด…ออกมา") และทางแก้ที่ต้นเหตุ — ต้นเหตุที่ไม่มีทางแก้บอกแค่ว่าต้องใช้เวลา */
export const TROUBLE_TH: Record<TroubleCause, { label: string; fix: string; past?: string }> = {
  grief: { label: 'เรื่องคนที่จากไป', fix: 'ต้องใช้เวลา มีคนอยู่เป็นเพื่อนช่วยได้' },
  money: { label: 'เรื่องเงินในเรือน', fix: 'ให้เรือนมีเงินเหลือไว้บ้าง', past: 'เรื่องเงินที่ผ่านมา' },
  spouse: { label: 'เรื่องคู่ครอง', fix: 'ไปมาหาสู่และดูแลกันให้มากขึ้น', past: 'เรื่องคู่ครองที่ผ่านมา' },
  crowded: { label: 'เรื่องเรือนที่แน่นเกิน', fix: 'ขยายเรือน หรือปลูกเรือนแยกให้ลูกหลาน', past: 'เรื่องที่เรือนเคยแน่นเกิน' },
  house: { label: 'เรื่องเรือนที่ทรุด', fix: 'ซ่อมเรือน', past: 'เรื่องเรือนที่เคยทรุด' },
  ill: { label: 'เรื่องที่เจ็บป่วย', fix: 'รอให้หายไข้', past: 'เรื่องที่เคยเจ็บป่วย' },
  kin_ill: { label: 'เรื่องคนใกล้ตัวป่วย', fix: 'เบาลงเมื่อคนป่วยหาย', past: 'เรื่องที่คนใกล้ตัวเคยป่วย' },
  wound: { label: 'เรื่องแผลที่ยังไม่หาย', fix: 'รักษาแผลให้หาย', past: 'เรื่องแผลที่เคยเป็นหนัก' },
  history: { label: 'เรื่องบ้านเมือง', fix: 'จะค่อยๆ จางไปเอง' },
  labor: { label: 'เรื่องงานบ้านที่เคยค้าง', fix: 'จะค่อยๆ จางไปเอง' },
  listen: { label: 'เรื่องที่รับฟังมา', fix: 'จะค่อยๆ จางไปเอง' },
  strain: { label: 'เรื่องที่ฝืนใจทำ', fix: 'จะค่อยๆ จางไปเอง' },
  event: { label: 'เรื่องที่ผ่านมา', fix: 'จะค่อยๆ จางไปเอง' },
};
