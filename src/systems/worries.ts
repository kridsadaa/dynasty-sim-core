import { ageOf, isAlive, yearOf, type Ctx } from '../core/ctx';
import type { Character, Household, Trouble, TroubleCause } from '../core/types';
import { seriousWound } from './body';
import { ownPlots } from './branching';
import { isHut, stateOf } from './house';
import { HOUSE_TIERS, houseCapacity, houseMembersCount, houseTierOf, landOf } from './servants';
import { topTrouble, TROUBLE_TH } from './stress';
import { besieged } from './war';
import { bond } from './will';
import { livingWives } from './wives';

// ============================================================================
// ต้นเหตุของความหนักใจตอนนี้ยังอยู่ไหม — ตัวเพิ่มความหนักใจรายปี (lifeEvents.ts) หน้าจอ และข้อความใน event ถามที่เดียวกัน
//  ต้นเหตุหมดแล้วแต่ใจยังไม่คลาย → เรียกเป็นเรื่องที่ผ่านมา และไม่แนะนำให้แก้สิ่งที่แก้ไปแล้ว
// ============================================================================

const houseOf = (ctx: Ctx, ch: Character): Household | undefined => (ch.householdId ? ctx.state.households[ch.householdId] : undefined);

/** เงินของทุกคนในเรือนรวมกัน ไม่ว่าใครเป็นหัวเรือน — เรื่องที่พูดแทนทั้งเรือนต้องดูค่านี้ ไม่ใช่เงินที่ผู้เล่นใช้ได้ (purse) */
export const houseMoney = (ctx: Ctx, hh: Household): number =>
  hh.memberIds.map((id) => ctx.state.characters[id]).filter(isAlive).reduce((sum, c) => sum + Math.max(0, c.social.wealth), 0);

/** เรือนไม่มีเงินสดเหลือ (อาจยังมีนา) */
export const houseShort = (ctx: Ctx, hh: Household): boolean => houseMoney(ctx, hh) < ctx.content.balance.stress.poorBelow;

/** เรือนขัดสนจริง: เงินหมดทั้งเรือน ไม่มีทาส และมีนาไม่เกินที่คนในเรือนทำเอง */
export const housePoor = (ctx: Ctx, hh: Household): boolean =>
  houseShort(ctx, hh) && !hh.retainers?.that && landOf(ctx, hh) <= ownPlots(ctx, hh);

/** คนใกล้ชิดในเรือนที่ป่วยหนักในปีนั้น */
export function sickKin(ctx: Ctx, ch: Character, year: number): number {
  const node = ctx.state.familyNodes[ch.familyNodeId];
  const near = new Set([...(node?.spouseIds ?? []), ...(node?.childIds ?? []), node?.fatherId, node?.motherId]);
  return (houseOf(ctx, ch)?.memberIds ?? []).map((id) => ctx.state.characters[id]).filter(isAlive).filter((c) => c.illYear === year && near.has(c.familyNodeId)).length;
}

/** เมียของผู้เล่นหมางใจกับผู้เล่น — ถามได้จากทั้งสองฝั่ง */
function coldMarriage(ctx: Ctx, ch: Character): boolean {
  const player = ctx.state.characters[ctx.state.meta.playerCharacterId];
  if (!isAlive(player)) return false;
  const cold = (w: Character) => bond(ctx, w, player, 'affection') < ctx.content.balance.interactions.visitColdAt;
  if (ch.id === player.id) return player.sex === 'm' && livingWives(ctx, player).some(cold);
  return !!ctx.state.familyNodes[ch.familyNodeId]?.spouseIds.includes(player.familyNodeId) && cold(ch);
}

export function troubleNow(ctx: Ctx, ch: Character, cause: TroubleCause): boolean {
  const hh = houseOf(ctx, ch);
  const year = yearOf(ctx, ctx.state.meta.day);
  switch (cause) {
    case 'money': return !!hh && houseShort(ctx, hh);
    case 'crowded': return !!hh && houseMembersCount(ctx, hh) > houseCapacity(ctx, hh);
    case 'house': return !!hh && (isHut(hh) || stateOf(ctx, hh).wear > ctx.content.balance.house.bands[1]);
    case 'spouse': return coldMarriage(ctx, ch);
    case 'ill': return ch.illYear === year;
    case 'kin_ill': return sickKin(ctx, ch, year) > 0;
    case 'wound': return ch.woundIds.some((id) => ctx.state.wounds[id] && seriousWound(ctx.state.wounds[id]!));
    default: return true; // เรื่องที่เกิดแล้วจบในตัว คำเรียกใช้ได้เสมอ
  }
}

/** เรือนใหญ่สุดแล้วขยายไม่ได้อีก เหลือทางเดียวคือแยกเรือน */
const crowdedFix = (ctx: Ctx, ch: Character): string => {
  const hh = houseOf(ctx, ch);
  return hh && houseTierOf(hh).tier >= HOUSE_TIERS.length ? 'ปลูกเรือนแยกให้ลูกหลาน' : TROUBLE_TH.crowded.fix;
};

/** คำเรียกและคำแนะนำของเรื่องหนึ่งข้อ ตามที่เป็นจริงตอนนี้ */
export function troubleText(ctx: Ctx, ch: Character, t: Trouble | undefined): { label: string; fix: string } {
  const T = TROUBLE_TH[t?.cause ?? 'event'];
  return t && T.past && !troubleNow(ctx, ch, t.cause) ? { label: T.past, fix: 'ผ่านไปแล้ว จะค่อยๆ จางไปเอง' }
    : t?.cause === 'crowded' ? { label: T.label, fix: crowdedFix(ctx, ch) }
    : t?.cause === 'house' && isHut(houseOf(ctx, ch)!) ? { label: 'เรื่องเรือนไม้ไผ่ที่กันฝนไม่อยู่', fix: 'ปลูกเรือนไม้' } : T;
}

/** เรื่องที่หนักที่สุดของคนนี้ เป็นคำ */
export const worstWorry = (ctx: Ctx, ch: Character): string => troubleText(ctx, ch, topTrouble(ch)).label;

/** ไปนอนวัดเจ็ดวันไม่ได้เพราะอะไร — ใช้ร่วมกันทั้งปุ่มคลายใจ ปุ่มให้คนอื่นไปพัก และตัวเลือกใน event · แขนขาที่เสียถาวรไม่ห้าม */
export function templeStayProblem(ctx: Ctx, ch: Character): string | undefined {
  if (besieged(ctx, ch)) return 'กรุงถูกล้อมอยู่';
  if (ch.pregnancy || (ch.pregnantUntilDay !== undefined && ctx.state.meta.day <= ch.pregnantUntilDay)) return 'ท้องอยู่';
  if (troubleNow(ctx, ch, 'ill')) return 'ป่วยหนักอยู่';
  if (troubleNow(ctx, ch, 'wound')) return 'แผลหนักยังไม่หาย';
  return undefined;
}

/** คนที่ต้องดูแลเงินของเรือน: หัวเรือนกับคู่ */
export function runsHouse(ctx: Ctx, ch: Character): boolean {
  const hh = houseOf(ctx, ch);
  const head = hh && ctx.state.characters[hh.headId];
  return !!hh && ageOf(ctx, ch) >= 15 && (hh.headId === ch.id || (!!head && !!ctx.state.familyNodes[ch.familyNodeId]?.spouseIds.includes(head.familyNodeId)));
}
