import { ageOf, isAlive, type Ctx } from '../core/ctx';
import type { Character, Effect } from '../core/types';
import { institutionActive } from './eras';
import { prepareEvent, type PreparedEvent } from './events';
import { createHousehold, joinHousehold } from './factory';
import { isBound, raisedFromSlave, sharedChildren } from './facts';
import { standing } from './standing';
import { isHeavy } from './stress';
import { besieged } from './war';
import { adjustBond, bond } from './will';
import { livingWives, partCouple } from './wives';
import { addPrestige, dynastyOf } from './prestige';

// ============================================================================
// เมียที่เคยเป็นทาสในเรือน อยู่ต่อไม่ได้ — ขอลา (slavewife.beg) หรือหายไป (slavewife.fled)
//  ต่างจากเมียที่เป็นไทขอหย่า (wives.ts divorceEvent): ต้องมีเหตุจริง เกิดยากกว่า และถามคนละเรื่อง
//  ใจต้องห่างถึงเส้นเดียวกับที่เมียที่เป็นไทขอหย่า (balance.wives.divorceAt) แล้วยังต้องมีเหตุ และโอกาสต่อปีต่ำกว่า
//  เหตุ: เมียหลวงข่มแล้วผัวไม่ช่วย · ไม่มีใครไปหามานาน · ใจหนัก — ความรักต่ำอย่างเดียวไม่พอ และไม่บอกว่านางสุขเพราะได้เป็นเมีย
//  lore: social.slave_wife_leave_price (attested: ไม่มีลูกกับเจ้าเงินต้องส่งค่าตัวให้ครบ) · social.slavery_as_strategy (นายเดิมเอาคืนไม่ได้ถ้าเจ้าของเรือนที่พึ่งไม่ยอมคืน)
//        event.raised_wife_leaving (invented: โอกาส ตัวเลือก เรื่องลูก) — เลิกทาสแล้ว (2448) ไม่มีเรื่องนี้ ทุกคนใช้ทางหย่า
// ============================================================================

type Act = Extract<Effect, { op: 'raisedWife' }>['action'];
export const CAUSES = ['bullied', 'neglected', 'heavy'] as const;
export type Cause = (typeof CAUSES)[number];

/** กี่ครั้งที่ผัวเลือกทางนี้ตอนเมียหลวงกีดกันนาง */
const spoke = (man: Character, option: string, wife: Character): number =>
  ['marriage.wife_jealousy', 'marriage.wife_jealousy_slave'].reduce((n, e) => n + (man.seen?.[`${e}.${option}@${wife.id}`] ?? 0), 0);
const answered = (man: Character, option: string, wife: Character): number => man.seen?.[`slavewife.beg.${option}@${wife.id}`] ?? 0;

/** เหตุจริงที่ทำให้อยู่ไม่ได้ — ไม่มีเลย = ไม่เกิดเรื่อง */
export function leavingCauses(ctx: Ctx, man: Character, wife: Character): Cause[] {
  const B = ctx.content.balance.raisedWife;
  const day = ctx.state.meta.day;
  const out: Cause[] = [];
  const principal = livingWives(ctx, man).find((w) => w.wifeRank !== 'minor');
  if (principal && spoke(man, 'principal', wife) + spoke(man, 'ignore', wife) > spoke(man, 'minor', wife) + spoke(man, 'separate', wife) + answered(man, 'mend', wife)) out.push('bullied');
  const last = Math.max(man.lastActs?.[`visit@${wife.id}`] ?? -Infinity, wife.marriedDay ?? -Infinity);
  if (day - last > B.neglectYears * 365) out.push('neglected');
  if (isHeavy(wife)) out.push('heavy');
  return out;
}

/** เรื่องของปีนี้ (วันเดียวกับที่เมียที่เป็นไทขอหย่า) — ท้องอยู่ กรุงถูกล้อม หรือเพิ่งถามไปไม่กี่ปี ไม่เกิด */
export function raisedWifeEvent(ctx: Ctx): PreparedEvent | null {
  const B = ctx.content.balance.raisedWife;
  const S = ctx.state;
  const man = S.characters[S.meta.playerCharacterId];
  if (!isAlive(man) || man.sex !== 'm' || !institutionActive(ctx, 'slavery') || besieged(ctx, man)) return null;
  for (const wife of livingWives(ctx, man)) {
    const asked = man.lastActs?.[`raised_ask@${wife.id}`];
    if (!raisedFromSlave(ctx, wife, man) || wife.pregnancy || wife.householdId !== man.householdId) continue;
    if (asked !== undefined && S.meta.day - asked < B.askYears * 365) continue;
    if (bond(ctx, wife, man, 'affection') > ctx.content.balance.wives.divorceAt) continue; // เส้นเดียวกับเมียที่เป็นไท แล้วยังต้องมีเหตุ
    const causes = leavingCauses(ctx, man, wife);
    if (!causes.length) continue;
    const s = standing(ctx, wife, man);
    // ไม่กล้าเอ่ยปาก หรือเอ่ยแล้วไม่ได้ → หนี แต่ต้องมีทางไปด้วย
    const flees = answered(man, 'refuse', wife) > 0 || answered(man, 'redeem', wife) > 0 || (causes.includes('bullied') && s.voice < B.speakAt);
    const chance = B.chance * Math.min(1, causes.length * 0.5) * (flees ? 0.5 + s.away : 1);
    if (!ctx.rng.chance(chance)) continue;
    (man.lastActs ??= {})[`raised_ask@${wife.id}`] = S.meta.day;
    const principal = livingWives(ctx, man).find((w) => w.wifeRank !== 'minor' && w.id !== wife.id);
    return prepareEvent(ctx, flees ? 'slavewife.fled' : 'slavewife.beg', {
      actor: man.id, spouse: wife.id, ...(principal && causes.includes('bullied') ? { principal: principal.id } : {}),
    }, { tell: causes[0]! } as never);
  }
  return null;
}

export interface Leaving {
  leaves: boolean;
  withMother: Character[];
  withFather: Character[];
  /** ลูกที่รู้ความแล้วและไม่ได้ไปกับแม่ — รู้สึกต่อพ่อแย่ลง */
  hurt: Character[];
  prestige: number;
  money: number;
  /** พ้นค่าตัวเป็นไท */
  freed: boolean;
}

/** ผลของแต่ละทาง — ใช้ทั้งบอกล่วงหน้า (views.ts) และทำจริง */
export function planLeaving(ctx: Ctx, man: Character, wife: Character, act: Act): Leaving {
  const B = ctx.content.balance.raisedWife;
  const kids = sharedChildren(ctx, man, wife).filter((k) => k.householdId === man.householdId);
  const leaves = act !== 'broughtBack';
  const withMother = act === 'releaseWithChild' ? kids.filter((k) => ageOf(ctx, k) < B.smallChild) : [];
  const withFather = leaves ? kids.filter((k) => !withMother.includes(k)) : [];
  return {
    leaves, withMother, withFather,
    hurt: withFather.filter((k) => ageOf(ctx, k) >= B.childKnows),
    prestige: act === 'gone' ? -B.talkPrestige : 0,
    money: act === 'redeemed' ? ctx.content.balance.servants.slavePrice : 0,
    freed: isBound(ctx, wife) && (act === 'release' || act === 'releaseWithChild' || act === 'redeemed'),
  };
}

/** effect raisedWife */
export function applyRaisedWife(ctx: Ctx, man: Character, wife: Character, act: Act): string[] {
  const B = ctx.content.balance.raisedWife;
  const p = planLeaving(ctx, man, wife, act);
  if (!p.leaves) return [`${wife.name}กลับมาอยู่เรือน`];
  if (!partCouple(ctx, man, wife)) return [];
  if (p.freed) wife.social.estate = 'phrai_som';
  man.social.wealth += p.money;
  const home = createHousehold(ctx, wife);
  for (const k of p.withMother) joinHousehold(ctx, k, home);
  for (const k of p.hurt) adjustBond(ctx, k, man, 'affection', -B.childHurt);
  addPrestige(ctx, dynastyOf(ctx, man), p.prestige, 'home', `${wife.name}ออกจากเรือน`);
  const lines = [act === 'gone' ? `${wife.name}ไม่ได้อยู่ในเรือนแล้ว`
    : act === 'redeemed' ? `มีคนเอาค่าตัวของ${wife.name}มาส่งครบ ${p.money} ตำลึง นางออกจากเรือนไป`
    : `${wife.name}ออกจากเรือนไป${p.freed ? ' ค่าตัวเป็นอันยกให้' : ''}`];
  if (p.withMother.length) lines.push(`${p.withMother.map((k) => k.name).join(', ')}ไปกับแม่`);
  if (p.withFather.length) lines.push(`${p.withFather.map((k) => k.name).join(', ')}อยู่กับพ่อ`);
  return lines;
}
