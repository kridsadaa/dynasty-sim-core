import { ageOf, isAlive, yearOf, type Ctx } from '../core/ctx';
import type { Character, SkillTrackId } from '../core/types';
import { hasPerk, perkState, SKILL_TRACKS } from './perks';

// ============================================================================
// แต้มวิชา (PLAN ข้อ 18b ขั้น 2) — หลอดความชำนาญของสายเต็มแล้วเป็นแต้มเก็บไว้ ส่วนที่เกินทบไปหลอดถัดไป ใช้เรียนวิชาเมื่อไรก็ได้
//
//  ราคาแต้มถัดไปคิดแยกรายสาย: firstPoint + pointStep × แต้มที่เคยได้ในสายนั้น (balance.skills — ตัวเลขของเกม)
//   แต้มออกจากที่เก็บได้ทางเดียวคือเรียนวิชา แต้มที่เคยได้จึง = วิชาที่ได้แล้ว + แต้มที่ยังเก็บไว้ ไม่ต้องจดแยก และดองแต้มหนีราคาไม่ได้
//  ทางได้ความชำนาญ: ฝึกประจำเดือน (skills.ts) · เรื่องของสายที่กำลังเรียน (effect 'train') · การกระทำที่ตรงสาย (practice มีเพดานต่อปี)
//  ไม่ใช้ RNG
// ============================================================================

/** อายุที่เริ่มเลือกสายฝึกวิชาและสะสมความชำนาญได้ */
export const FOCUS_AGE = 12;

/** ทักษะที่การกระทำตรงกับสายวิชา (การจับคู่เป็นของเกม) */
const TRACK_OF_SKILL: Record<string, SkillTrackId> = {
  combat: 'martial', speech: 'diplomacy', stewardship: 'stewardship', trade: 'stewardship', farming: 'stewardship', literacy: 'learning', medicine: 'learning',
};

const round = (n: number) => Math.round(n * 10) / 10;
const trackDef = (track: SkillTrackId) => SKILL_TRACKS.find((t) => t.id === track)!;

export const skillPoints = (ch: Character, track: SkillTrackId): number => ch.skillPoints?.[track] ?? 0;

/** แต้มที่เคยได้ในสายนี้: ใช้ไปแล้ว (วิชา) + ที่เก็บไว้ */
export const pointsEarned = (ch: Character, track: SkillTrackId): number =>
  trackDef(track).perks.filter((p) => hasPerk(ch, p.id)).length + skillPoints(ch, track);

const priceAt = (ctx: Ctx, earned: number): number => ctx.content.balance.skills.firstPoint + ctx.content.balance.skills.pointStep * earned;
/** ความชำนาญที่ต้องใช้สำหรับแต้มถัดไปของสายนี้ */
export const pointPrice = (ctx: Ctx, ch: Character, track: SkillTrackId): number => priceAt(ctx, pointsEarned(ch, track));

/** วิชาในสายที่ยังมีทางเรียนได้ รวมที่รอวิชาอื่นอยู่ — ทางแยกที่ยังไม่เลือกนับเป็นหนึ่ง */
function learnable(ch: Character, track: SkillTrackId): number {
  const left = trackDef(track).perks.filter((p) => !['owned', 'closed'].includes(perkState(ch, p)));
  return left.filter((p, i) => !left.slice(0, i).some((q) => q.id === p.excludes)).length;
}
/** ยังสะสมแต้มในสายนี้ได้ไหม (ไม่ได้ = แต้มที่มีพอเรียนวิชาที่เหลือครบแล้ว) */
export const canProgress = (ch: Character, track: SkillTrackId): boolean => learnable(ch, track) > skillPoints(ch, track);

/** กำลังเรียนสายนี้อยู่ และยังสะสมแต้มได้ */
export const studying = (ch: Character, track: SkillTrackId): boolean => ch.focus === track && canProgress(ch, track);

/** ความชำนาญทั้งหมดที่เคยสะสมในสาย (ราคาทุกแต้มที่ได้แล้ว + ในหลอด) — ใช้เทียบก่อน/หลังเลือก */
export function totalXp(ctx: Ctx, ch: Character, track: SkillTrackId): number {
  let sum = ch.skillXp?.[track] ?? 0;
  for (let i = 0; i < pointsEarned(ch, track); i++) sum += priceAt(ctx, i);
  return round(sum);
}

/** เพิ่มหรือลดความชำนาญในหลอด คืนจำนวนแต้มที่เพิ่งได้ — ลดได้แค่ในหลอด ไม่กินแต้มที่เก็บไว้ */
export function addSkillXp(ctx: Ctx, ch: Character, track: SkillTrackId, delta: number): number {
  if (delta > 0 && !canProgress(ch, track)) return 0;
  let xp = Math.max(0, round((ch.skillXp?.[track] ?? 0) + delta));
  let won = 0;
  while (delta > 0 && xp >= pointPrice(ctx, ch, track)) {
    xp = round(xp - pointPrice(ctx, ch, track));
    ch.skillPoints = { ...ch.skillPoints, [track]: skillPoints(ch, track) + 1 };
    won++;
    if (!canProgress(ch, track)) xp = 0; // พอเรียนครบสายแล้ว
  }
  ch.skillXp = { ...ch.skillXp, [track]: xp };
  return won;
}

/** ผลจริงของ effect 'train' (ลดได้ไม่เกินที่มีในหลอด) — ใช้ทั้งตอนบอกก่อนเลือกและตอนเกิดผล */
export const trainGain = (ctx: Ctx, ch: Character, track: SkillTrackId, delta: number): number =>
  delta > 0 ? round(Math.min(delta, room(ctx, ch, track))) : 0 - Math.min(-delta, ch.skillXp?.[track] ?? 0);

/** ความชำนาญที่ยังรับได้: แต้มสุดท้ายของสายไม่มีที่ให้ส่วนเกินทบไปต่อ */
function room(ctx: Ctx, ch: Character, track: SkillTrackId): number {
  const left = learnable(ch, track) - skillPoints(ch, track);
  return left <= 0 ? 0 : left > 1 ? Infinity : pointPrice(ctx, ch, track) - (ch.skillXp?.[track] ?? 0);
}

/** ได้แต้มนอกรอบฝึกประจำเดือน → world.ts ขึ้นบรรทัด "ได้แต้มวิชา" วันถัดไป */
const tell = (ch: Character, track: SkillTrackId, won: number) => {
  for (let i = 0; i < won; i++) (ch.skillNews ??= []).push(track);
};

export function train(ctx: Ctx, ch: Character, track: SkillTrackId, delta: number): void {
  tell(ch, track, addSkillXp(ctx, ch, track, trainGain(ctx, ch, track, delta)));
}

/** ความชำนาญที่จะได้จากการกระทำที่ตรงสาย หลังหักเพดานของปีนี้ (ผู้เล่นเท่านั้น) */
export function practiceGain(ctx: Ctx, ch: Character, track: SkillTrackId | undefined, amount: number): number {
  const B = ctx.content.balance.skills;
  if (!track || amount <= 0 || ch.id !== ctx.state.meta.playerCharacterId || !isAlive(ch) || ageOf(ctx, ch) < FOCUS_AGE || !canProgress(ch, track)) return 0;
  const year = yearOf(ctx, ctx.state.meta.day);
  const used = ch.practice?.year === year ? ch.practice.xp[track] ?? 0 : 0;
  return round(Math.max(0, Math.min(amount * B.practiceShare, B.practiceYearCap - used, room(ctx, ch, track))));
}

/** ทำเรื่องที่ตรงสาย: ได้ความชำนาญนิดหน่อยแม้ไม่ได้เรียนสายนั้นอยู่ ทำซ้ำกี่ครั้งก็ไม่เกินเพดานต่อปีของสาย */
export function practice(ctx: Ctx, ch: Character, track: SkillTrackId | undefined, amount: number): number {
  const gain = practiceGain(ctx, ch, track, amount);
  if (!gain) return 0;
  const year = yearOf(ctx, ctx.state.meta.day);
  const xp = ch.practice?.year === year ? ch.practice.xp : {};
  ch.practice = { year, xp: { ...xp, [track!]: round((xp[track!] ?? 0) + gain) } };
  tell(ch, track!, addSkillXp(ctx, ch, track!, gain));
  return gain;
}

export const trackOfSkill = (skill: string): SkillTrackId | undefined => TRACK_OF_SKILL[skill];

/** บรรทัดบอกว่ามีแต้มให้ใช้ */
export function pointLine(ch: Character, track: SkillTrackId): string {
  const def = trackDef(track);
  const open = def.perks.filter((p) => perkState(ch, p) === 'open');
  const has = `${ch.name}ชำนาญ${def.name}ขึ้นจนได้แต้มวิชา 1 แต้ม`;
  if (!open.length) return `${has} เก็บไว้ก่อน วิชาที่เหลือต้องได้วิชาจากสายอื่นด้วย`;
  return `${has} ${open.length === 1 ? `เรียน "${open[0]!.name}" ได้` : `เลือกเรียนได้ ${open.length} วิชา`} (เปิดหน้าวิชา)`;
}
