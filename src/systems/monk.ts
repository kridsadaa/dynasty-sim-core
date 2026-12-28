import { ageOf, isAlive, yearOf, type Ctx } from '../core/ctx';
import type { Character } from '../core/types';
import { prepareEvent, type PreparedEvent } from './events';
import { joinHousehold, livingChildren, livingSpouse } from './factory';
import { leaveHousehold } from './handover';
import { activeIntent } from './intent';
import { bandEffects } from './stress';

// ============================================================================
// บวชไม่สึก (PLAN ข้อ 5) — ฐานะเป็น 'monk' จนกว่าจะลาสิกขา ที่อยู่คือวัด (whereabouts.ts)
//  พระไม่มีตำแหน่ง อาชีพ หรือเรือนของตัว ไม่แต่งงาน ไม่ถูกเกณฑ์ และรับมรดกเป็นคนท้ายสุด
//  โอกาสและอายุเป็นตัวเลขของเกม (balance.ordination.life*)
// ============================================================================

export const isMonk = (ch: Character) => ch.social.estate === 'monk';

export function ordainForLife(ctx: Ctx, ch: Character): string[] {
  if (isMonk(ch)) return [];
  const kids = livingChildren(ctx, ch).filter((k) => ageOf(ctx, k) >= 15);
  const out = [`${ch.name}บวชโดยตั้งใจว่าจะไม่สึก`];
  // ทรัพย์แบ่งให้ลูกที่โตแล้ว ไม่มีลูกก็ถวายวัด
  const wealth = Math.max(0, ch.social.wealth);
  for (const k of kids) k.social.wealth += wealth / kids.length;
  if (wealth >= 1) out.push(kids.length ? `แบ่งทรัพย์ ${Math.round(wealth)} ตำลึงให้ลูกๆ` : `ถวายทรัพย์ ${Math.round(wealth)} ตำลึงให้วัด`);
  ch.social.wealth = 0;
  ch.layLife = { estate: ch.social.estate, householdId: ch.householdId };
  ch.social.estate = 'monk';
  ch.ordainedYear ??= yearOf(ctx, ctx.state.meta.day);
  ch.skills['literacy'] = Math.max(ch.skills['literacy'] ?? 0, ctx.content.balance.ordination.literacy);
  delete ch.office;
  delete ch.occupation;
  delete ch.goal;
  leaveHousehold(ctx, ch, kids);
  ch.householdId = null;
  return out;
}

/** ลาสิกขากลับเรือนเดิม — เรือนเดิมไม่มีแล้วไปอยู่กับลูก */
export function leaveMonkhood(ctx: Ctx, ch: Character): string[] {
  if (!isMonk(ch)) return [];
  const S = ctx.state;
  ch.social.estate = ch.layLife?.estate ?? 'phrai_som';
  const home = ch.layLife?.householdId ? S.households[ch.layLife.householdId] : undefined;
  delete ch.layLife;
  const kid = livingChildren(ctx, ch).find((k) => k.householdId);
  const hh = home ?? (kid?.householdId ? S.households[kid.householdId] : undefined);
  if (hh) joinHousehold(ctx, ch, hh);
  return [`${ch.name}ลาสิกขากลับมาอยู่เรือน`];
}

/** ญาติชายที่พ้นวัยแต่งงานแล้วยังไม่มีคู่ บางคนบวชไม่สึก ยิ่งใจหนักยิ่งอยากบวช — เรียกปีละครั้ง */
export function kinMonkYearTick(ctx: Ctx): string[] {
  const O = ctx.content.balance.ordination;
  const S = ctx.state;
  const out: string[] = [];
  for (const ch of Object.values(S.characters)) {
    if (!isAlive(ch) || ch.sex !== 'm' || !ch.dynastyId || ch.id === S.meta.playerCharacterId || isMonk(ch) || ch.office) continue;
    if (ageOf(ctx, ch) < O.lifeKinAge || livingSpouse(ctx, ch) || ch.betrothal || ch.eloped || S.familyNodes[ch.familyNodeId]?.spouseIds.length) continue;
    if (S.dynasties[ch.dynastyId]?.headNodeId === ch.familyNodeId) continue;
    if (ctx.rng.chance(O.lifeKinChance * bandEffects(ctx, ch).ordain)) out.push(ordainForLife(ctx, ch)[0]!);
  }
  return out;
}

/** ผู้เล่นชายวัยปลายที่ไม่มีเมียอยู่แล้ว และมีผู้ใหญ่คนอื่นดูแลเรือนต่อได้ */
export function lateOrdinationEvent(ctx: Ctx): PreparedEvent | null {
  const O = ctx.content.balance.ordination;
  const S = ctx.state;
  const me = S.characters[S.meta.playerCharacterId];
  if (!me || !isAlive(me) || me.sex !== 'm' || isMonk(me) || ageOf(ctx, me) < O.lifeAge || livingSpouse(ctx, me)
    || me.betrothal || me.eloped || activeIntent(ctx, me.id)) return null;
  if (!livingChildren(ctx, me).some((k) => ageOf(ctx, k) >= 18)) return null;
  const year = yearOf(ctx, S.meta.day);
  if (year - (me.askedOrdainYear ?? -99) < O.lifeEveryYears || !ctx.rng.chance(O.lifeChance)) return null;
  me.askedOrdainYear = year;
  return prepareEvent(ctx, 'ritual.late_ordination', { actor: me.id });
}
