import { ageOf, isAlive, yearOf, type Ctx } from '../core/ctx';
import type { Character, TagId } from '../core/types';
import { knownLocals, relationStrength, setRelation, spawnLocal } from './acquaintance';
import { atWar, SOLDIER_AGES } from './campaign';
import { officeRank } from './career';
import { prepareEvent, type PreparedEvent } from './events';

// ============================================================================
// ทางเล่นสายมืด (docs/design-dark-paths.md) — ทุกทางเป็นตัวเลือกของผู้เล่น ไม่มีทางไหนบังคับ และทุกทางมีโอกาสถูกจับ
//  ขายข่าวให้ข้าศึก   event dark.sell_news  — ตามตาราง historyEvents ในปีศึก
//  คบคิดขับเสนาบดี   event dark.plot       — ขุนนาง ก่อน พ.ศ. 2435 (เป้าหมายเป็นเสนาบดีเสมอ ไม่ใช่พระเจ้าแผ่นดิน)
//  อริกลางสนามรบ     event dark.battlefield — ระหว่างไปทัพเอง ศึกละครั้ง
//  เล่นชู้ / ใส่ร้าย    เมนูตัวละคร (interactions.ts) → dark.affair, dark.affair_f, dark.slander
//  บัญชีหลวง          event dark.ledger     — ขุนนางมีตำแหน่ง
//  คนรู้ความลับ        event dark.blackmail  — ตามมาหลังทำข้อใดข้อหนึ่งสำเร็จ (mark dark:secret)
//  โทษอ้างตัวบทใน lore: social.treason_law_dark_paths, kinship.adultery_law_three_seals — ตัวเลขทั้งหมดเป็นของเกม
// ============================================================================

export const SECRET = 'dark:secret';
export const QUIET = 'dark:quiet';
/** ปีสุดท้ายที่ชวนคบคิด — หลังตั้งกระทรวงแล้วโครงเรื่องเสนาบดีแบบเก่าใช้ไม่ได้ */
export const PLOT_UNTIL = 2434;
const CHANCE = { plot: 0.03, ledger: 0.05, blackmail: 0.12, foe: 0.5 } as const;

/** มีความลับที่ยังไม่ได้ปิด (ทำเรื่องลับครั้งล่าสุดหลังจากปิดเรื่องครั้งก่อน) */
export const hasSecret = (ch: Character): boolean => (ch.marks?.[SECRET] ?? -1) > (ch.marks?.[QUIET] ?? -1);

/** เรื่องลับที่คนมาขู่พูดถึง — เรื่องล่าสุดที่ทำ (mark dark:did:*) */
const DID: Record<string, string> = {
  spy: 'เงินห่อหนึ่งที่ได้จากคนแปลกหน้าในปีศึก', plot: 'วงสุราหลังวัดร้าง', field: 'คนที่ตายในควันวันนั้น',
  affair: 'ประตูที่เปิดตอนดึก', forge: 'หนังสือปลอมแผ่นหนึ่ง', ledger: 'บัญชีสองเล่ม',
};
export function secretName(ch: Character): string {
  const last = Object.entries(ch.marks ?? {}).filter(([k]) => k.startsWith('dark:did:')).sort((a, b) => b[1] - a[1])[0];
  return (last && DID[last[0].slice('dark:did:'.length)]) ?? 'ที่ทำไว้ในที่ลับตา';
}

const adultMan = (ctx: Ctx, c: Character) =>
  c.sex === 'm' && isAlive(c) && ageOf(ctx, c) >= SOLDIER_AGES[0] && ageOf(ctx, c) <= SOLDIER_AGES[1];

/** ระหว่างไปทัพเอง: อริอยู่หมู่ใกล้กัน — คนที่แค้นกันอยู่แล้วก่อน ไม่มีก็เป็นคนที่เพิ่งขัดกันในทัพ (ศึกละครั้ง) */
export function battlefieldFoeEvent(ctx: Ctx, me: Character): PreparedEvent | null {
  const key = atWar(ctx, me);
  if (!key || ageOf(ctx, me) < 18) return null;
  const mark = `dark:foe:${key}`;
  if (me.marks?.[mark] !== undefined) return null;
  me.marks = { ...me.marks, [mark]: ctx.state.meta.day };
  if (!ctx.rng.chance(CHANCE.foe)) return null;
  let foe = knownLocals(ctx, me).find((c) => adultMan(ctx, c)
    && (relationStrength(ctx, c.id, me.id, 'grudge') > 0.3 || relationStrength(ctx, me.id, c.id, 'rival') > 0));
  const known = !!foe;
  if (!foe) {
    foe = spawnLocal(ctx, me, { sex: 'm', age: Math.round(ctx.rng.range(24, 42)), distance: 'far' });
    setRelation(ctx, foe.id, me.id, 'grudge', 0.5);
  }
  return prepareEvent(ctx, 'dark.battlefield', { actor: me.id, foe: foe.id },
    { feud: (known ? 'ที่แค้นเคืองกันอยู่' : 'ที่ผิดใจกันมาตั้งแต่ออกเดินทัพ') as TagId });
}

/** ปีละครั้ง (อยู่เรือน): คบคิด บัญชีหลวง คนรู้ความลับ — ไม่เกินหนึ่งเรื่องต่อปี */
export function darkYearEvent(ctx: Ctx, me: Character): PreparedEvent | null {
  if (!isAlive(me) || ageOf(ctx, me) < 25) return null;
  if (hasSecret(me) && ctx.rng.chance(CHANCE.blackmail)) {
    const knower = spawnLocal(ctx, me, { sex: ctx.rng.chance(0.5) ? 'm' : 'f', age: Math.round(ctx.rng.range(25, 55)), distance: 'near' });
    return prepareEvent(ctx, 'dark.blackmail', { actor: me.id, knower: knower.id }, { secret: secretName(me) as TagId });
  }
  if ((officeRank(ctx, me) ?? 0) < 1) return null;
  if (yearOf(ctx, ctx.state.meta.day) <= PLOT_UNTIL && me.marks?.['dark:plot'] === undefined && ctx.rng.chance(CHANCE.plot)) {
    me.marks = { ...me.marks, 'dark:plot': ctx.state.meta.day }; // ชวนครั้งเดียวต่อชีวิต
    return prepareEvent(ctx, 'dark.plot', { actor: me.id });
  }
  const last = me.marks?.['dark:ledger'];
  if ((last === undefined || ctx.state.meta.day - last > 8 * 365) && ctx.rng.chance(CHANCE.ledger)) {
    me.marks = { ...me.marks, 'dark:ledger': ctx.state.meta.day };
    return prepareEvent(ctx, 'dark.ledger', { actor: me.id });
  }
  return null;
}
