import { ageOf, inRobe, isAlive, yearOf, type Ctx } from '../core/ctx';
import type { Character } from '../core/types';
import { prepareEvent, type PreparedEvent } from './events';
import { createHousehold, joinHousehold, livingChildren, livingParents, livingSpouse } from './factory';
import { leaveHousehold } from './handover';
import { housemates } from './facts';
import { abandonIntent, activeIntent } from './intent';
import { startCloister } from './cloister';
import { bandEffects } from './stress';
import { askRobeProblem } from './vassa';
import { livingWives, partCouple } from './wives';

// ============================================================================
// บวชไม่สึก (PLAN ข้อ 5) — ฐานะเป็น 'monk' จนกว่าจะลาสิกขา ที่อยู่คือวัด (whereabouts.ts)
//  พระไม่มีตำแหน่ง อาชีพ หรือเรือนของตัว ไม่แต่งงาน ไม่ถูกเกณฑ์ และรับมรดกเป็นคนท้ายสุด
//  โอกาสและอายุเป็นตัวเลขของเกม (balance.ordination.life*)
// ============================================================================

export const isMonk = (ch: Character) => ch.social.estate === 'monk';

export function ordainForLife(ctx: Ctx, ch: Character, line = `${ch.name}บวชโดยตั้งใจว่าจะไม่สึก`): string[] {
  if (isMonk(ch)) return [];
  const kids = livingChildren(ctx, ch).filter((k) => ageOf(ctx, k) >= 15);
  const out = [line];
  const wives = livingWives(ctx, ch);
  const wife = livingSpouse(ctx, ch);
  // สินที่ไม่ได้แบ่งไว้ก่อนตกแก่เมีย (lore: kinship.marriage_law_three_seals ม.37) · แบ่งแล้วหรือไม่มีเมีย ให้ลูกที่โตแล้ว ไม่มีก็ให้ผู้ใหญ่ที่ดูแลเรือนต่อ ไม่มีก็ให้เมีย (นางเลี้ยงลูกเล็กอยู่) ไม่มีใครเลยจึงถวายวัด
  const keeper = wife && ch.splitWith !== wife.id ? wife : undefined;
  const elder = housemates(ctx, ch).filter((c) => ageOf(ctx, c) >= 18 && c.id !== wife?.id).sort((a, b) => a.birthDay - b.birthDay)[0] ?? wife;
  const heirs = keeper ? [keeper] : kids.length ? kids : elder ? [elder] : [];
  const wealth = Math.max(0, ch.social.wealth);
  for (const k of heirs) k.social.wealth += wealth / heirs.length;
  if (wealth >= 1) {
    const all = Math.round(wealth);
    out.push(keeper ? `สิน ${all} ตำลึงตกแก่${keeper.name}` : kids.length ? `แบ่งทรัพย์ ${all} ตำลึงให้ลูกๆ` : heirs[0] ? `ยกทรัพย์ ${all} ตำลึงให้${heirs[0].name}` : `ถวายทรัพย์ ${all} ตำลึงให้วัด`);
  }
  ch.social.wealth = 0;
  const was = ch.householdId ? ctx.state.households[ch.householdId] : undefined;
  ch.layLife = { estate: ch.social.estate, householdId: ch.householdId, ...(was?.headId === ch.id ? { head: true as const } : {}), ...(wife ? { wifeId: wife.id } : {}), ...(keeper && wealth >= 1 ? { kept: { by: keeper.id, amount: wealth } } : {}) };
  delete ch.splitWith;
  ch.social.estate = 'monk';
  ch.ordainedYear ??= yearOf(ctx, ctx.state.meta.day);
  // คนที่ผู้เล่นคุมได้เรียนจริงก่อน — นับตอนออกพรรษาแรก (cloister.ts countRains)
  if (ch.id !== ctx.state.meta.playerCharacterId) ch.skills['literacy'] = Math.max(ch.skills['literacy'] ?? 0, ctx.content.balance.ordination.literacy);
  delete ch.office;
  delete ch.occupation;
  delete ch.goal;
  delete ch.robeWish;
  out.push(...abandonIntent(ctx, ch));
  if (ch.betrothal) {
    const to = ctx.state.characters[ch.betrothal.toId];
    delete ch.betrothal;
    if (to) out.push(`การหมั้นกับ${to.name}เลิกกันไป ขันหมากที่หมั้นไว้ตกเป็นของบ้าน${to.name}`);
  }
  leaveHousehold(ctx, ch, kids);
  ch.householdId = null;
  // บวชแล้วการเป็นผัวเมียจบ (ม.38)
  for (const w of wives) partCouple(ctx, ch, w);
  if (wives.length) out.push(`${ch.name}กับ${wives.map((w) => w.name).join(' ')}พ้นจากการเป็นผัวเมียกัน`);
  if (ch.id === ctx.state.meta.playerCharacterId) startCloister(ctx, ch);
  return out;
}

/** ลาสิกขากลับเรือนเดิม — เรือนเดิมไม่มีแล้วไปอยู่กับลูก */
export function leaveMonkhood(ctx: Ctx, ch: Character): string[] {
  if (!isMonk(ch)) return [];
  const S = ctx.state;
  ch.social.estate = ch.layLife?.estate ?? 'phrai_som';
  const home = ch.layLife?.householdId ? S.households[ch.layLife.householdId] : undefined;
  const out = [`${ch.name}ลาสิกขากลับมาอยู่เรือน`];
  // เมียเดิมยังครองตัวอยู่ คืนสินที่รับไว้เท่าที่ยังเหลือ
  const kept = ch.layLife?.kept;
  const wife = kept && S.characters[kept.by];
  if (kept && isAlive(wife) && !livingSpouse(ctx, wife)) {
    const back = Math.min(kept.amount, Math.max(0, wife.social.wealth));
    wife.social.wealth -= back;
    ch.social.wealth += back;
    if (back >= 1) out.push(`${wife.name}คืนสินให้ ${Math.round(back)} ตำลึง`);
  }
  const former = ch.layLife?.wifeId ? S.characters[ch.layLife.wifeId] : undefined;
  // ม.37–38 ใช้ถึงก่อน 2478 — หลังนั้นการหย่าตามกฎหมายใหม่ยังไม่ได้ทำ จึงไม่ถาม
  if (ch.id === S.meta.playerCharacterId && isAlive(former) && !livingSpouse(ctx, former) && yearOf(ctx, S.meta.day) < 2478) ch.homecoming = { wifeId: former.id };
  delete ch.layLife;
  delete ch.cloister;
  const kid = livingChildren(ctx, ch).find((k) => k.householdId);
  const hh = home ?? (kid?.householdId ? S.households[kid.householdId] : undefined);
  const old = hh ?? livingParents(ctx, ch).map((p) => (p.householdId ? S.households[p.householdId] : undefined)).find((h) => !!h);
  if (old) joinHousehold(ctx, ch, old);
  else {
    // เคยอยู่คนเดียว เรือนเดิมไม่เหลือแล้ว
    createHousehold(ctx, ch);
    out[0] = `${ch.name}ลาสิกขา เรือนเดิมไม่เหลือแล้ว จึงตั้งเรือนใหม่`;
  }
  ch.disrobedYear = yearOf(ctx, S.meta.day);
  return out;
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

/** ผู้เล่นชายวัยปลายที่มีผู้ใหญ่คนอื่นดูแลเรือนต่อได้ — มีเมียอยู่ก็ถาม แต่ต้องไปพูดกับนางก่อน (ordain.wife) */
export function lateOrdinationEvent(ctx: Ctx): PreparedEvent | null {
  const O = ctx.content.balance.ordination;
  const S = ctx.state;
  const me = S.characters[S.meta.playerCharacterId];
  if (!me || !isAlive(me) || me.sex !== 'm' || inRobe(me) || ageOf(ctx, me) < O.lifeAge || me.robeWish
    || me.betrothal || me.eloped || activeIntent(ctx, me.id)) return null;
  if (!livingChildren(ctx, me).some((k) => ageOf(ctx, k) >= 18)) return null;
  const year = yearOf(ctx, S.meta.day);
  if (year - (me.askedOrdainYear ?? -99) < O.lifeEveryYears || !ctx.rng.chance(O.lifeChance)) return null;
  if (askRobeProblem(ctx, me, true) !== '') return null; // ศึก ลูกเล็ก เพิ่งสึก — กติกาเดียวกับเมนู
  me.askedOrdainYear = year;
  const wife = livingSpouse(ctx, me);
  return prepareEvent(ctx, 'ritual.late_ordination', { actor: me.id, ...(wife ? { wife: wife.id } : {}) });
}
