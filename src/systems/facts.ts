import { yearsToDays } from '../core/calendar';
import { ageOf, isAlive, yearOf, yearsBetween, type Ctx } from '../core/ctx';
import type { Character, ConditionFact, FamilyNode, HouseholdFact, Period, TieClass } from '../core/types';
import { livingChildren, livingSpouse } from './factory';
import { institutionActive } from './eras';
import { capitalAt, placeOf } from './places';
import { whereabouts } from './whereabouts';
import { bond } from './will';

// ============================================================================
// ข้อเท็จจริงจากชีวิตจริงของตัวละคร — ที่เดียวที่ตอบว่า "บทนี้พูดจริงไหม" (docs/design-event-context.md)
//  ใช้โดยเงื่อนไขใน events.json (events.ts checkCondition) และตัวตรวจบท (claims.ts)
//  ถามอย่างเดียว: ไม่แก้สภาพเกม ไม่ใช้ rng · ตัวเลขอยู่ใน balance.json › facts (ของเกม)
// ============================================================================

export const PERIODS: readonly Period[] = ['old', 'early', 'turn', 'modern'];

/** ช่วงของคำประจำยุค (docs/design-era-life.md ข2) — หยาบกว่ายุคใน rules.json โดยตั้งใจ */
export function periodOf(year: number): Period {
  return year <= 2324 ? 'old' : year <= 2410 ? 'early' : year <= 2453 ? 'turn' : 'modern';
}

export const canRead = (ctx: Ctx, ch: Character): boolean => (ch.skills['literacy'] ?? 0) >= ctx.content.balance.facts.readsAt;

/** อยู่ในเมืองหลวงวันนี้ — เรือนอยู่ที่นั่น หรือเดินทางเข้าไปดูงานเอง */
export function inCapital(ctx: Ctx, ch: Character): boolean {
  const visit = ctx.state.meta.visitCapitalUntil;
  return placeOf(ctx, ch) === capitalAt(ctx)
    || (ch.id === ctx.state.meta.playerCharacterId && visit !== undefined && ctx.state.meta.day <= visit);
}

export type PregnancyStage = 'early' | 'mid' | 'late';
export function pregnancyStage(ctx: Ctx, ch: Character): PregnancyStage | undefined {
  if (!ch.pregnancy) return undefined;
  const left = ch.pregnancy.dueDay - ctx.state.meta.day;
  const F = ctx.content.balance.facts;
  return left <= F.lateDays ? 'late' : left <= F.midDays ? 'mid' : 'early';
}

/** คนที่อยู่เรือนเดียวกันตอนนี้ ไม่นับตัวเอง */
export function housemates(ctx: Ctx, ch: Character): Character[] {
  const hh = ch.householdId ? ctx.state.households[ch.householdId] : undefined;
  return (hh?.memberIds ?? []).map((id) => ctx.state.characters[id]).filter((c): c is Character => isAlive(c) && c.id !== ch.id);
}

export function householdHas(ctx: Ctx, ch: Character, fact: HouseholdFact): boolean {
  const hh = ch.householdId ? ctx.state.households[ch.householdId] : undefined;
  const servants = (hh?.retainers?.that ?? 0) + (hh?.retainers?.phrai ?? 0) > 0;
  const F = ctx.content.balance.facts;
  switch (fact) {
    case 'servant': return servants;
    case 'others': return servants || housemates(ctx, ch).length > 0;
    case 'child': return housemates(ctx, ch).some((c) => ageOf(ctx, c) < F.childUnder);
    case 'runner': return housemates(ctx, ch).some((c) => ageOf(ctx, c) >= F.runsFrom && ageOf(ctx, c) < F.childUnder);
    case 'ownChild': return livingChildren(ctx, ch).some((c) => c.householdId !== null && c.householdId === ch.householdId);
    case 'elder': return housemates(ctx, ch).some((c) => ageOf(ctx, c) >= F.elderFrom);
  }
}

/** พ่อหรือแม่ที่ยังอยู่ */
export function parentOf(ctx: Ctx, ch: Character, who: 'mother' | 'father'): Character | undefined {
  const nodes = ctx.state.familyNodes;
  const node = nodes[ch.familyNodeId];
  const id = who === 'mother' ? node?.motherId : node?.fatherId;
  const cid = id ? nodes[id]?.characterId : undefined;
  const p = cid ? ctx.state.characters[cid] : undefined;
  return isAlive(p) ? p : undefined;
}

/** ลูกที่มีด้วยกันและยังอยู่ */
export function sharedChildren(ctx: Ctx, a: Character, b: Character): Character[] {
  const nodes = ctx.state.familyNodes;
  return livingChildren(ctx, a).filter((k) => {
    const n = nodes[k.familyNodeId];
    return n?.motherId === b.familyNodeId || n?.fatherId === b.familyNodeId;
  });
}

/**
 * เคยเป็นทาสในเรือนนี้ก่อนถูกยกเป็นเมีย — ประวัติ ไม่ใช่ฐานะวันนี้ (มีลูกกับนายแล้วพ้นค่าตัว แต่ยังเป็นคนที่เคยเป็นทาส)
 * เซฟเก่าไม่มี raisedBy: ดูฐานะทาสของเมียน้อย หรือลูกที่จดว่าเกิดจากเมียทาส
 */
export function raisedFromSlave(ctx: Ctx, wife: Character, man: Character): boolean {
  if (wife.raisedBy !== undefined) return wife.raisedBy === man.id;
  if (wife.wifeRank !== 'minor') return false;
  const nodes = ctx.state.familyNodes;
  return wife.social.estate === 'that'
    || (nodes[wife.familyNodeId]?.childIds ?? []).some((id) => nodes[id]?.fatherId === man.familyNodeId && nodes[id]?.parentage === 'slave_wife');
}

/** วันนี้ยังมีค่าตัวอยู่กับเรือน — เลิกทาสแล้ว (2448) ไม่มีใครเป็น */
export const isBound = (ctx: Ctx, ch: Character): boolean => ch.social.estate === 'that' && institutionActive(ctx, 'slavery');

/** other เป็นอะไรกับ me ตามผังตระกูล (node อยู่ต่อหลังตาย) — ไม่ใช่ญาติใกล้ = undefined */
export function tieClass(ctx: Ctx, me: Character, other: Character): TieClass | undefined {
  const nodes = ctx.state.familyNodes;
  const mine = nodes[me.familyNodeId];
  const theirs = nodes[other.familyNodeId];
  if (!mine || !theirs || mine === theirs) return undefined;
  const parents = (n: FamilyNode | undefined) => [n?.fatherId, n?.motherId].filter((x): x is FamilyNode['id'] => !!x);
  if (mine.spouseIds.includes(theirs.id)) return 'spouse';
  if (mine.childIds.includes(theirs.id)) return 'child';
  if (parents(mine).includes(theirs.id)) return 'parent';
  if (parents(theirs).some((p) => parents(mine).includes(p))) return 'sibling';
  if (mine.childIds.some((c) => nodes[c]?.childIds.includes(theirs.id))) return 'grandchild';
  return parents(mine).some((p) => parents(nodes[p]).includes(theirs.id)) ? 'grandparent' : undefined;
}

/** แต่งกันมากี่ปี — วันแต่งอยู่ที่ความสัมพันธ์ spouse ของคู่ (Character.marriedDay ถูกทับเมื่อแต่งใหม่) */
export function yearsWed(ctx: Ctx, a: Character, b: Character): number | undefined {
  const R = ctx.state.relations;
  const since = (R[`${a.id}|${b.id}|spouse`] ?? R[`${b.id}|${a.id}|spouse`])?.sinceDay;
  return since === undefined ? undefined : yearsBetween(ctx, since);
}

/** ลูกหรือหลานทั้งหมดที่เคยมี รวมคนที่ตายแล้ว */
export function offspringCount(ctx: Ctx, ch: Character, of: 'child' | 'grandchild'): number {
  const nodes = ctx.state.familyNodes;
  const kids = nodes[ch.familyNodeId]?.childIds ?? [];
  return of === 'child' ? kids.length : new Set(kids.flatMap((id) => nodes[id]?.childIds ?? [])).size;
}

/** เคยเสียลูก/หลานไปแล้วอย่างน้อยหนึ่งคน — ถามที่ผังตระกูล เพราะคนตายถูกตัดออกจาก characters (prune.ts) */
function offspringLost(ctx: Ctx, ch: Character, of: 'child' | 'grandchild'): boolean {
  const nodes = ctx.state.familyNodes;
  const kids = nodes[ch.familyNodeId]?.childIds ?? [];
  return (of === 'child' ? kids : kids.flatMap((k) => nodes[k]?.childIds ?? [])).some((id) => (nodes[id]?.deathYear ?? null) !== null);
}

const within = (n: number | undefined, c: { min?: number; max?: number }) => n !== undefined && n >= (c.min ?? -Infinity) && n <= (c.max ?? Infinity);

type FactOf<T extends ConditionFact['type']> = Extract<ConditionFact, { type: T }>;
type FactCondition = FactOf<'period' | 'raisedIn' | 'place' | 'at' | 'kin' | 'household' | 'pregnancy' | 'reads' | 'raisedWife' | 'motherOf' | 'sharedChild'
  | 'tie' | 'sameHome' | 'bond' | 'wedYears' | 'offspring'>;

/** ตอบเงื่อนไขกลุ่มข้อเท็จจริง — who คืนคนใน role (ไม่ใส่ role = actor) */
export function factHolds(ctx: Ctx, actor: Character, c: FactCondition, who: (role: string) => Character | undefined): boolean {
  switch (c.type) {
    case 'period': return c.in.includes(periodOf(yearOf(ctx, ctx.state.meta.day)));
    case 'raisedIn': {
      const of = c.role ? who(c.role) : actor;
      return !!of?.raisedIn && c.in.includes(of.raisedIn.manner);
    }
    case 'place': return inCapital(ctx, actor) && (c.visiting === undefined || c.visiting === (placeOf(ctx, actor) !== capitalAt(ctx)));
    case 'at': return c.in.includes(whereabouts(ctx, actor));
    case 'kin': {
      const of = c.role ? who(c.role) : actor;
      const k = of && (c.who === 'spouse' ? livingSpouse(ctx, of) : parentOf(ctx, of, c.who));
      return !!k && (!c.home || (k.householdId !== null && k.householdId === of!.householdId));
    }
    case 'household': return householdHas(ctx, actor, c.has);
    case 'pregnancy': {
      const of = c.role ? who(c.role) : actor;
      const stage = of && pregnancyStage(ctx, of);
      return !!stage && c.stage.includes(stage);
    }
    case 'reads': {
      const of = c.role ? who(c.role) : actor;
      return !!of && canRead(ctx, of);
    }
    case 'raisedWife': {
      const wife = who(c.role);
      return !!wife && raisedFromSlave(ctx, wife, actor) && (!c.bound || isBound(ctx, wife));
    }
    case 'motherOf': {
      const child = who(c.role);
      return !!child && ctx.state.familyNodes[child.familyNodeId]?.motherId === actor.familyNodeId;
    }
    case 'sharedChild': {
      const other = who(c.role);
      return !!other && sharedChildren(ctx, actor, other).some((k) => c.under === undefined || ageOf(ctx, k) < c.under);
    }
    case 'tie': {
      const other = who(c.role);
      const tie = other && tieClass(ctx, actor, other);
      return !!tie && c.in.includes(tie) && (c.within === undefined || Math.abs(actor.birthDay - other!.birthDay) <= yearsToDays(c.within));
    }
    case 'sameHome': {
      const other = who(c.role);
      return !!other && other.householdId !== null && other.householdId === actor.householdId;
    }
    case 'bond': {
      const other = who(c.role);
      return !!other && within(bond(ctx, actor, other, 'affection'), c);
    }
    case 'wedYears': {
      const other = who(c.role);
      return !!other && within(yearsWed(ctx, actor, other), c);
    }
    case 'offspring': return within(offspringCount(ctx, actor, c.of), c) && (!c.lost || offspringLost(ctx, actor, c.of));
  }
}
