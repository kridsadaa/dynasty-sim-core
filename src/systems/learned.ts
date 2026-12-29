import { ageOf, isAlive, type Ctx } from '../core/ctx';
import type { Character, SkillTrackId } from '../core/types';
import { familiarity, relationStrength } from './acquaintance';
import { careerSkill } from './career';
import { livingChildren } from './factory';
import { kinName, tieOf } from './kinfolk';
import { opinion } from './opinion';
import { openPerks, SKILL_TRACKS, type PerkDef } from './perks';
import { placeOf } from './places';
import { trackOfSkill } from './skillxp';

// ============================================================================
// วิชาในผังของคนที่ไม่ได้เล่น (PLAN ข้อ 20) — ปีละครั้ง ไล่ทีละคนรอบเดียวกับที่ทักษะโต (homelife.ts kinSkillsYearTick)
//
//  เรียนจากทักษะที่มีจริง ไม่มีแต้มไม่มีค่าครู ได้ไม่เกิน learnAt.length วิชา และไม่ลึกกว่าแถว learnTier
//  วิชาที่ลดโอกาสตายไม่อยู่ในทางเลือกเลย (longLife) — ทายาทที่ขึ้นมาเล่นต่อจึงไม่ได้ของแบบนั้นติดตัวมาเปล่าๆ
//  ประโยชน์ที่บอกผู้เล่นคิดจากสภาพของคนนั้นวันนี้ (perkUses) ไม่ใช่คำอธิบายของวิชาซึ่งเขียนไว้ให้ผู้เล่น
// ============================================================================

const K = (ctx: Ctx) => ctx.content.balance.kinfolk;

/** วิชาที่ทำให้คนอายุยืนขึ้น ทางใดทางหนึ่ง (skills.ts mortalityShield) */
export const longLife = (p: PerkDef): boolean => p.id === 'martial_4' || p.id === 'learning_2' || !!p.effects?.illness;

const topSkill = (ch: Character): [skill: string, track: SkillTrackId, value: number] | undefined => {
  let best: [string, SkillTrackId, number] | undefined;
  for (const [skill, v] of Object.entries(ch.skills)) {
    const track = trackOfSkill(skill);
    if (track && (!best || v > best[2])) best = [skill, track, v];
  }
  return best;
};

/** วิชาที่คนนี้จะเรียนได้ปีนี้ (ไม่ทอย) */
export function nextLearned(ctx: Ctx, ch: Character): PerkDef | undefined {
  const at = K(ctx).learnAt[ch.perks?.length ?? 0];
  if (at === undefined || ageOf(ctx, ch) < K(ctx).learnAges[0]) return undefined;
  const top = topSkill(ch);
  if (!top || top[2] < at) return undefined;
  const track = SKILL_TRACKS.find((t) => t.id === top[1])!;
  return openPerks(ch, track).filter((p) => p.tier <= K(ctx).learnTier && !longLife(p)).sort((a, b) => a.tier - b.tier || use(ctx, ch, b) - use(ctx, ch, a))[0];
}
/** วิชาที่เข้ากับชีวิตเขาตอนนี้มาก่อน */
const use = (ctx: Ctx, ch: Character, p: PerkDef): number =>
  (p.effects?.income && ch.occupation ? 2 : 0) + (p.effects?.children && livingChildren(ctx, ch).length ? 2 : 0)
  + ((p.id === 'martial_3' || p.id === 'diplomacy_3' || p.effects?.favorGain) && ch.office ? 2 : 0) + (Object.keys(p.skillBonus).length ? 1 : 0);

/** ปีละครั้งต่อคน — คืนวิชาที่เพิ่งได้ */
export function learnYear(ctx: Ctx, ch: Character): PerkDef | undefined {
  const p = ageOf(ctx, ch) <= K(ctx).learnAges[1] ? nextLearned(ctx, ch) : undefined;
  if (!p || !ctx.rng.chance(K(ctx).learnChance)) return undefined;
  take(ch, p);
  return p;
}

/** คนที่เข้าฉากมาตอนโตแล้วเรียนมาก่อนเจอเรา — ไม่ขึ้นบันทึก */
export function knewBefore(ctx: Ctx, ch: Character): void {
  for (const age of K(ctx).knewAt) {
    const p = ageOf(ctx, ch) >= age ? nextLearned(ctx, ch) : undefined;
    if (p) take(ch, p);
  }
}

function take(ch: Character, p: PerkDef): void {
  ch.perks = [...(ch.perks ?? []), p.id];
  for (const [sk, by] of Object.entries(p.skillBonus)) ch.skills[sk] = Math.min(100, (ch.skills[sk] ?? 0) + by);
}

const knowsTrack = (ch: Character, track: SkillTrackId) => (ch.perks ?? []).some((id) => SKILL_TRACKS.find((t) => t.id === track)!.perks.some((p) => p.id === id));

/** สนิทพอจะแนะวิชาให้ไหม: ญาติที่ชอบพอเรา หรือเพื่อนสนิท และอยู่เมืองเดียวกัน */
export function wouldGuide(ctx: Ctx, me: Character, c: Character): boolean {
  if (c.id === me.id || !isAlive(c) || ageOf(ctx, c) < 18 || placeOf(ctx, c) !== placeOf(ctx, me)) return false;
  if (relationStrength(ctx, me.id, c.id, 'friend') >= K(ctx).guideFriend) return true;
  return !c.local && !!tieOf(ctx, me, c) && opinion(ctx, c.id, me.id) >= K(ctx).guideOpinion;
}

/** คนที่ช่วยแนะสายนี้ให้ผู้เล่นได้ตอนนี้ — คนเดียวก็พอ มีหลายคนไม่ได้เร็วขึ้นอีก · เกมก่อน 0.26 ไม่มี */
export function guideOf(ctx: Ctx, me: Character, track: SkillTrackId): Character | undefined {
  if (!ctx.state.meta.origin) return undefined;
  return Object.values(ctx.state.characters).filter((c) => c.perks?.length && knowsTrack(c, track) && wouldGuide(ctx, me, c))
    .sort((a, b) => opinion(ctx, b.id, me.id) - opinion(ctx, a.id, me.id) || a.birthDay - b.birthDay)[0];
}

/** วิชานี้ของคนนี้มีผลอะไรจริงตอนนี้ — เรียงจากที่ถึงตัวผู้เล่น */
export function perkUses(ctx: Ctx, me: Character, c: Character, p: PerkDef): string[] {
  const S = ctx.state;
  const track = SKILL_TRACKS.find((t) => t.perks.includes(p))!;
  const hh = c.householdId ? S.households[c.householdId] : undefined;
  const ours = !!hh && c.householdId === me.householdId;
  const out: string[] = [];
  if (S.meta.origin && wouldGuide(ctx, me, c)) out.push(`ช่วยแนะให้${me.name}ฝึกสายนี้เร็วขึ้น ${Math.round(100 * K(ctx).guide)} ใน 100 ส่วน`);
  const teaches = Object.keys(p.skillBonus).some((k) => (c.skills[k] ?? 0) >= ctx.content.balance.raising.skill.teacherMin);
  if (ours && teaches) out.push('สอนลูกหลานในเรือนได้');
  if (c.office && (careerSkill(ctx, c).track.id === track.id || p.id === 'martial_3' || p.effects?.favorGain)) out.push('เจ้ากรมพอใจงานของเขามากขึ้น');
  if (c.occupation && p.effects?.income) out.push(`หาเงินได้มากขึ้น ${Math.round(100 * p.effects.income)} ใน 100 ส่วน`);
  if (hh?.headId === c.id && p.id === 'stewardship_1') out.push('ซื้อที่นาและปลูกเรือนใช้เงินน้อยลง');
  if (p.effects?.children && livingChildren(ctx, c).some((k) => k.householdId === c.householdId && c.householdId && ageOf(ctx, k) >= 7 && ageOf(ctx, k) <= 16)) out.push('ลูกของเขาเรียนตามพ่อแม่ได้เร็วขึ้น');
  if (!out.length) {
    out.push(placeOf(ctx, c) !== placeOf(ctx, me) ? 'อยู่คนละเมือง ยังช่วยแนะเราไม่ได้'
      : ageOf(ctx, c) < 18 ? 'อายุครบ 18 แล้วจึงช่วยแนะเราได้' : 'ถ้าสนิทกับเรากว่านี้ จะช่วยแนะวิชาสายนี้ให้ได้');
  }
  return out;
}

/** ขึ้นบันทึกเฉพาะคนที่ผู้เล่นนึกหน้าออก: คนในเรือน ญาติใกล้ คนที่คุ้นเคย */
export function learnedLine(ctx: Ctx, me: Character, c: Character, p: PerkDef): string | undefined {
  const close = (me.householdId && c.householdId === me.householdId) || (c.local ? familiarity(ctx, me.id, c.id) >= 0.3 : !!tieOf(ctx, me, c));
  return close ? `${kinName(ctx, c)}ได้วิชา "${p.name}" · ${perkUses(ctx, me, c, p)[0]}` : undefined;
}

/** ผู้เล่นฝึกเร็วขึ้นเพราะมีคนแนะ */
export const guideBonus = (ctx: Ctx, me: Character, track: SkillTrackId): number => (guideOf(ctx, me, track) ? K(ctx).guide : 0);
