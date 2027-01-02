import { DAYS_PER_YEAR } from '../core/calendar';
import { ageOf, isAlive, yearOf, type Ctx } from '../core/ctx';
import type { Character, CharacterId, Item } from '../core/types';
import { applyCareer, canServe, careerSkill, deptOf, incomeWord, mustRetire, officeIncome, officeRank, postOf, serviceMaxAge } from './career';
import { prepareEvent, type PreparedEvent } from './events';
import { livingChildren, livingParents, livingSpouse } from './factory';
import { livingSiblings } from './handover';
import { whereabouts } from './whereabouts';
import { isFictionYear } from './fiction';
import { kinHomeOf } from './kinfolk';
import { knewBefore, learnedLine, learnYear } from './learned';
import { placeOf } from './places';
import { perkSum } from './perks';

// ============================================================================
// เรื่องในเรือน: ราชการของผัว (ผู้เล่นหญิง) · สอนวิชาให้ลูก · วิชาของญาติโตตามวัย · รอยร้าวในเรือน
//  ตัวเลขทั้งหมดอยู่ใน balance.homelife เป็นของเกม (lore: event.household_life_options — invented)
// ============================================================================

const playerOf = (ctx: Ctx) => ctx.state.characters[ctx.state.meta.playerCharacterId];
const sameHouse = (a: Character, b: Character | undefined): b is Character => !!b && !!a.householdId && a.householdId === b.householdId;

// ---- ราชการของผัว ----------------------------------------------------------

/**
 * ผัวของผู้เล่นหญิงเดินราชการของตัวเอง — ผู้เล่นตัดสินใจในฐานะแม่เรือน (รับแขก รับของฝาก วิ่งเต้น เลี้ยงฉลอง)
 * ผลลงที่ผัว (role spouse) ผ่าน applyCareer เดียวกับผู้เล่นชาย · ปีละไม่เกินหนึ่งเรื่อง
 */
export function husbandYearTick(ctx: Ctx): { lines: string[]; event: PreparedEvent | null } {
  const lines: string[] = [];
  const me = playerOf(ctx);
  if (!isAlive(me) || me.sex !== 'f') return { lines, event: null };
  const him = livingSpouse(ctx, me);
  if (!sameHouse(me, him) || !canServe(him) || whereabouts(ctx, him) !== 'home') return { lines, event: null };
  const C = ctx.content.balance.career;
  const H = ctx.content.balance.homelife;
  const ask = (id: string) => prepareEvent(ctx, id, { actor: me.id, spouse: him.id });
  if (him.retired) {
    if (him.retired.pension) {
      him.social.wealth += him.retired.pension;
      lines.push(`${him.name}ได้เบี้ยบำนาญ ${him.retired.pension} ตำลึง`);
    }
    return { lines, event: null };
  }
  if (mustRetire(ctx, him)) {
    // ผัวเป็นคนตัดสินใจเอง: ยังเป็นที่โปรดปรานและยังไม่ถึงเพดานอายุก็ได้ต่อ (เกณฑ์ความโปรดปรานเป็นของเกม)
    const more = him.office!.favor >= C.retire.extendFavor && ageOf(ctx, him) < serviceMaxAge(ctx);
    lines.push(...applyCareer(ctx, him, more ? 'extend' : 'retire'));
    if (!more) return { lines, event: null };
  }
  if (!him.office) {
    const age = ageOf(ctx, him);
    const free = !him.disgrace && !him.formerOffice && age >= C.lateEntryAge[0] && age <= C.lateEntryAge[1];
    return { lines, event: free && ctx.rng.chance(C.lateEntryChance) ? ask('husband.office_offer') : null };
  }
  const post = postOf(ctx, him);
  if (!post) return { lines, event: null };
  const income = officeIncome(ctx, post.sakdina);
  if (income) {
    him.social.wealth += income;
    lines.push(`${him.name}ได้${incomeWord(ctx)} ${income} ตำลึง`);
  }
  him.serviceYears = (him.serviceYears ?? Math.floor((ctx.state.meta.day - him.office.sinceDay) / DAYS_PER_YEAR)) + 1;
  him.office.favor = Math.min(1, him.office.favor + ctx.rng.range(0, H.husbandFavor) + careerSkill(ctx, him).favor);
  const favor = him.office.favor;
  const years = Math.floor((ctx.state.meta.day - him.office.sinceDay) / DAYS_PER_YEAR);
  const next = deptOf(ctx, him).posts.find((p) => p.rank === post.rank + 1);
  him.office.favor *= C.favorDecay;
  if (favor <= C.punishAt) {
    him.offences = (him.offences ?? 0) + 1;
    return { lines, event: ask('husband.punished') };
  }
  // มหาดเล็กต้องเลือกกรมก่อนจึงเลื่อนได้ — ผัวของผู้เล่นที่ยังเป็นมหาดเล็กถูกส่งเข้ากรมเดิมที่ผูกไว้ (deptOf)
  if (post.rank > 0 && next && favor >= C.promoteAt && years >= Math.max(1, post.minYears) && (!next.unique || ctx.rng.chance(C.uniqueVacancyChance))) {
    return { lines, event: ask('husband.promoted') };
  }
  if (!ctx.rng.chance(H.husbandDutyChance)) return { lines, event: null };
  return { lines, event: ask(ctx.rng.chance(0.5) ? 'husband.gift_for_wife' : 'husband.superior_visits') };
}

// ---- วิชาในเรือน -----------------------------------------------------------

const TEACHABLE = ['combat', 'speech', 'stewardship', 'literacy', 'medicine'] as const;
/** วิชาที่ญาติฝึกเองตามวัย — แยกตามงานที่มักได้ทำ ไม่ใช่กฎตายตัว (kinship.child_chores_by_strength: สลับกันได้) */
const PURSUITS: Record<'m' | 'f', readonly string[]> = {
  m: ['combat', 'speech', 'stewardship', 'literacy', 'medicine'],
  f: ['stewardship', 'speech', 'medicine', 'cooking', 'handicraft'],
};

/** ความถนัดติดตัว 0..1 — คำนวณจาก id เสมอ ไม่ต้องเก็บในเซฟ */
function knack(ch: Character, salt: string): number {
  let h = 2166136261;
  for (const c of `${ch.id}|${salt}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** วิชาที่คนนี้ถนัดที่สุด */
export const aptitudeOf = (ch: Character): string =>
  [...PURSUITS[ch.sex]].sort((a, b) => knack(ch, b) - knack(ch, a))[0]!;

function gain(ch: Character, skill: string, by: number, cap: number): void {
  const now = ch.skills[skill] ?? 0;
  if (now < cap) ch.skills[skill] = Math.round(Math.min(cap, now + by) * 10) / 10;
}

/** ญาติรุ่นแรกที่อยู่เรือนของตัวเองและคนรู้จัก เข้าฉากมาตอนโตแล้ว — ครั้งแรกให้ทักษะเท่าที่คนวัยนี้ฝึกมา */
export function comeOfAge(ctx: Ctx, ch: Character, skill = aptitudeOf(ch)): void {
  const H = ctx.content.balance.homelife;
  const age = ageOf(ctx, ch);
  if (Object.keys(ch.skills).length) return;
  const years = Math.max(0, Math.min(age, H.kinSkillAges[1]) - H.kinSkillAges[0]);
  gain(ch, skill, years * H.kinSkillGain, H.kinSkillCap[0] + knack(ch, skill) * (H.kinSkillCap[1] - H.kinSkillCap[0]));
  knewBefore(ctx, ch);
}
/** วิชาที่คนเพศนี้มักได้ฝึก — สุ่มให้ญาติรุ่นแรกตอนสร้าง เพราะ id ของพวกเขาเหมือนกันทุกเกม */
export const pursuitOf = (ctx: Ctx, ch: Character): string => ctx.rng.pick(PURSUITS[ch.sex])!;

/**
 * ทุก 1 ม.ค.: ญาติในตระกูลผู้เล่นเก่งขึ้นในสิ่งที่ถนัด และเด็กในเรือนซึมซับวิชาที่พ่อแม่เก่ง (ไม่เกินที่พ่อแม่มี)
 * เกมตั้งแต่ 0.26: ญาติรุ่นแรกกับคนรู้จักก็โตด้วย และทุกคนเรียนวิชาในผังเองได้ (learned.ts) — คืนบรรทัดบันทึก ปีละไม่เกินหนึ่งคน
 */
export function kinSkillsYearTick(ctx: Ctx): string[] {
  const S = ctx.state;
  const H = ctx.content.balance.homelife;
  const me = playerOf(ctx);
  const news: Array<{ line: string; home: boolean }> = [];
  for (const ch of Object.values(S.characters)) {
    if (!isAlive(ch) || ch.id === S.meta.playerCharacterId) continue;
    const outside = !!ch.local || !!kinHomeOf(ctx, ch);
    if (outside ? !S.meta.origin : ch.dynastyId !== S.meta.playerDynastyId && !(me && sameHouse(me, ch))) continue;
    const age = ageOf(ctx, ch);
    if (outside) comeOfAge(ctx, ch);
    if (age >= H.kinSkillAges[0] && age <= H.kinSkillAges[1]) {
      const skill = aptitudeOf(ch);
      gain(ch, skill, H.kinSkillGain, H.kinSkillCap[0] + knack(ch, skill) * (H.kinSkillCap[1] - H.kinSkillCap[0]));
    }
    const learned = S.meta.origin ? learnYear(ctx, ch) : undefined;
    const line = learned && isAlive(me) ? learnedLine(ctx, me, ch, learned) : undefined;
    if (line) news.push({ line, home: sameHouse(me!, ch) });
    // วิชาที่เคยเรียนครบ ฝึกต่อเองได้ (raising.ts)
    const again = ctx.content.balance.raising.second;
    if (ch.secondSkill && age >= again.ages[0] && age <= again.ages[1]) gain(ch, ch.secondSkill, again.gain, again.cap);
    if (age < 7 || age > 16 || ch.raising?.kind === 'palace' || ch.raising?.kind === 'temple') continue;
    const parents = livingParents(ctx, ch).filter((p) => sameHouse(ch, p));
    const quick = 1 + Math.max(0, ...parents.map((p) => perkSum(p, 'children')));
    for (const skill of TEACHABLE) {
      const best = Math.max(0, ...parents.map((p) => p.skills[skill] ?? 0));
      if (ch.raising?.kind === 'skill' && ch.raising.what === skill) continue; // กำลังเรียนวิชานี้จริงจัง ไม่นับซ้ำ
      if (best >= H.teachMin) gain(ch, skill, H.parentGain * quick, best);
    }
  }
  return news.sort((a, b) => Number(b.home) - Number(a.home)).slice(0, 1).map((n) => n.line);
}

/**
 * ลูกในเรือนทำผิดเล็กๆ (0.26): ผู้เล่นเลือกเองว่าจะเลี้ยงอย่างไร บทนึกถึงเรือนที่ตัวเองโตมาจริง (raisedIn)
 * ครั้งเดียวต่อผู้เล่นหนึ่งคน — คนที่ไม่รู้ว่าโตมาอย่างไร (เซฟเก่า) ไม่มีเรื่องนี้
 */
export function childWrongEvent(ctx: Ctx): PreparedEvent | null {
  const K = ctx.content.balance.kinfolk;
  const me = playerOf(ctx);
  if (!isAlive(me) || !me.raisedIn || (me.seen?.['family.child_wrong'] ?? 0) > 0) return null;
  const kid = livingChildren(ctx, me).find((k) => sameHouse(me, k) && whereabouts(ctx, k) === 'home' && ageOf(ctx, k) >= K.wrongAges[0] && ageOf(ctx, k) <= K.wrongAges[1]);
  return kid && ctx.rng.chance(K.wrongChance) ? prepareEvent(ctx, 'family.child_wrong', { actor: me.id, child: kid.id }) : null;
}

/** ตำราประจำตระกูลที่ผู้นำตระกูลถืออยู่ (Item.teaches) */
export const familyManual = (ctx: Ctx, ch: Character): Item | undefined =>
  ch.dynastyId ? Object.values(ctx.state.items).find((i) => i.teaches && i.ownerDynastyId === ch.dynastyId) : undefined;

/** effect teach: ครูสอน ch — ไม่เกินระดับที่ครูมี · from = 'manual' เรียนจากตำราประจำตระกูล */
export function teach(ctx: Ctx, ch: Character, teacher: Character | undefined, skill: string): string | null {
  const H = ctx.content.balance.homelife;
  const before = ch.skills[skill] ?? 0;
  // ครูที่เคยสอบได้เปรียญสอนหนังสือได้มากกว่า (study.ts)
  if (teacher) gain(ch, skill, H.teachGain * (skill === 'literacy' && teacher.marks?.['monk:maha'] !== undefined ? ctx.content.balance.ordination.study.teachBonus : 1), teacher.skills[skill] ?? 0);
  else {
    const manual = familyManual(ctx, ch);
    if (manual?.teaches?.skill !== skill) return null;
    gain(ch, skill, H.teachGain * (1 + manual.teaches.learnBonus), H.manualCap);
  }
  return (ch.skills[skill] ?? 0) > before ? `${ch.name}เรียนรู้ได้มากขึ้น` : `${ch.name}รู้เท่าที่สอนได้แล้ว`;
}

/** ลูกวัยเรียนในเรือน: บางปีผู้เล่นเลือกว่าจะสอนอะไร — ต้องมีวิชาพอจะสอน หรือมีตำราประจำตระกูล */
export function teachChildEvent(ctx: Ctx): PreparedEvent | null {
  const H = ctx.content.balance.homelife;
  const me = playerOf(ctx);
  if (!isAlive(me)) return null;
  const year = yearOf(ctx, ctx.state.meta.day);
  const canTeach = (kid: Character) => !!familyManual(ctx, me) || TEACHABLE.some((s) => (me.skills[s] ?? 0) >= H.teachMin && (me.skills[s] ?? 0) > (kid.skills[s] ?? 0) + 3);
  const kid = livingChildren(ctx, me).find((k) => sameHouse(me, k) && !k.raising && whereabouts(ctx, k) === 'home'
    && ageOf(ctx, k) >= H.teachAges[0] && ageOf(ctx, k) <= H.teachAges[1] && year - (k.taughtYear ?? -99) >= H.teachEveryYears && canTeach(k));
  if (!kid || !ctx.rng.chance(H.teachChance)) return null;
  kid.taughtYear = year;
  return prepareEvent(ctx, 'family.teach_child', { actor: me.id, child: kid.id });
}

/** โรงเรียนหลวง (lore event.palace_school_2425): ลูกชายวัยเรียนของเรือนขุนนางในกรุงเทพฯ ถามครั้งเดียวต่อคน */
export function palaceSchoolEvent(ctx: Ctx): PreparedEvent | null {
  const me = playerOf(ctx);
  const year = yearOf(ctx, ctx.state.meta.day);
  if (!isAlive(me) || me.social.estate !== 'noble' || year < 2425 || isFictionYear(ctx, year) || placeOf(ctx, me) !== 'bangkok') return null;
  const kid = livingChildren(ctx, me).find((k) => k.sex === 'm' && sameHouse(me, k) && whereabouts(ctx, k) === 'home'
    && ageOf(ctx, k) >= 9 && ageOf(ctx, k) <= 13 && !k.raising && k.marks?.school === undefined);
  return kid ? prepareEvent(ctx, 'family.palace_school', { actor: me.id, child: kid.id }) : null;
}

// ---- รอยร้าวในเรือน --------------------------------------------------------

/** ปีถัดจากได้สืบตระกูล: พี่น้องที่ไม่ได้รับเลือกน้อยใจ หรือสงสัยว่ามีทรัพย์ที่ซ่อนไว้ */
function successionRift(ctx: Ctx, me: Character): PreparedEvent | null {
  if (me.succeededYear === undefined || yearOf(ctx, ctx.state.meta.day) !== me.succeededYear + 1) return null;
  const sib = livingSiblings(ctx, me).filter((s) => ageOf(ctx, s) >= 16).sort((a, b) => a.birthDay - b.birthDay)[0];
  if (!sib) return null;
  return prepareEvent(ctx, sib.birthDay < me.birthDay || ctx.rng.chance(0.5) ? 'family.heir_slighted' : 'family.hidden_estate', { actor: me.id, kin: sib.id });
}

/** แม่กับเมีย/ผัวของผู้เล่นอยู่เรือนเดียวกันแล้วไม่ลงรอย */
function inlawFriction(ctx: Ctx, me: Character): PreparedEvent | null {
  const spouse = livingSpouse(ctx, me);
  const mother = livingParents(ctx, me).find((p) => p.sex === 'f' && sameHouse(me, p));
  if (!sameHouse(me, spouse) || !mother || !ctx.rng.chance(ctx.content.balance.homelife.inlawChance)) return null;
  return prepareEvent(ctx, 'family.inlaw_friction', { actor: me.id, spouse: spouse.id, elder: mother.id } as Record<string, CharacterId>);
}

export function householdRiftEvent(ctx: Ctx): PreparedEvent | null {
  const me = playerOf(ctx);
  if (!isAlive(me)) return null;
  return successionRift(ctx, me) ?? inlawFriction(ctx, me);
}

/** ผัวของผู้เล่นหญิงมีตำแหน่งไหม (views ใช้แสดงในแผงตัวละคร) */
export function husbandInOffice(ctx: Ctx, me: Character): Character | undefined {
  const him = me.sex === 'f' ? livingSpouse(ctx, me) : undefined;
  return him && officeRank(ctx, him) !== undefined ? him : undefined;
}
