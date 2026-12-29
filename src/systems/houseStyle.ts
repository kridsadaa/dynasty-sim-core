import { ageOf, isAlive, yearOf, type Ctx } from '../core/ctx';
import type { Character, Household, HouseState, HouseStyle, PlaceId } from '../core/types';
import { tradeOf } from './acquaintance';
import { officeRank } from './career';
import { homeProblem, houseName, houseValue, isHut, saleOf, stateOf, tierName } from './house';
import { occupationOf } from './livelihood';
import { purse, spend } from './marriage';
import { capitalAt, placeName, refugeOf } from './places';
import { addPrestige } from './prestige';
import { canManage, houseCapacity, houseDiscountFactor, houseMembersCount, houseTierOf } from './servants';
import { practice } from './skillxp';
import { addStress } from './stress';
import { whereabouts } from './whereabouts';

// ============================================================================
// แบบเรือนตามยุค และคนมองเรือนอย่างไร (docs/design-era-life.md ค4 ค5)
//
//  stylesHere ──► แบบที่ปลูกได้ตามปีและเมือง · styleProblem ──► คนนี้ยังปลูกไม่ได้เพราะอะไร
//  startStyle ──► จ่ายแล้วรอช่าง (Household.building) ระหว่างนั้นเรือนเดิมคับลง ──► buildingTick (ทุก 30 วัน) ย้ายเข้า ขายเรือนเก่า
//  เรือนไทยปลูกได้ทุกปีจนจบเกมและไม่ถูกหักอะไร · บารมีได้ครั้งเดียวต่อแบบต่อตระกูล (Dynasty.homeStyles)
//  houseEyes ──► คนหนึ่งคนมองเรือนหนึ่งหลังแบบเดียว คำนวณจากอายุ ตำแหน่ง อาชีพ ฐานะ และนิสัยของเขาวันนี้ ไม่จดและไม่สะสม
//  npcStyle ──► เรือนคนอื่นเลือกแบบเฉพาะตอนตั้งเรือนหรือขยาย ไม่ใช้ rng และไม่มีรอบปีเพิ่ม
//  ปี ราคา และผลเป็นของเกม (balance.house.styles) ไม่ใช่หลักฐาน — lore: material.house_styles_game
// ============================================================================

const B = (ctx: Ctx) => ctx.content.balance.house;
const S = (ctx: Ctx, style: HouseStyle) => B(ctx).styles[style];
const today = (ctx: Ctx) => yearOf(ctx, ctx.state.meta.day);
const homeOf = (ctx: Ctx, ch: Character | undefined): Household | undefined => (ch?.householdId ? ctx.state.households[ch.householdId] : undefined);

const CHOICES: readonly HouseStyle[] = ['thai', 'raft', 'shop', 'panya', 'brick'];
const NEW_LOOK: readonly HouseStyle[] = ['brick', 'panya'];
const SHOP_FRONT: readonly HouseStyle[] = ['raft', 'shop'];

/** แบบที่ปลูกได้ในเมืองนี้ปีนี้ ไม่ว่าใคร */
export function openHere(ctx: Ctx, style: HouseStyle, place: PlaceId, year = today(ctx)): boolean {
  const s = S(ctx, style);
  const capital = place === capitalAt(ctx);
  if (style === 'shop' && !capital && ctx.content.places[place]?.kind !== 'town') return false;
  return year >= ((capital ? undefined : s.away) ?? s.from ?? 0) && year <= (s.until ?? Infinity);
}

/** คนก่อตึก: แต่ก่อนมีแต่ผู้ใหญ่ ต่อมาคนมีเงินก็ก่อได้ */
function brickProblem(ctx: Ctx, who: Character[], money: number): string | undefined {
  const s = S(ctx, 'brick');
  const rank = Math.max(-1, ...who.map((c) => officeRank(ctx, c) ?? -1));
  if (today(ctx) < (s.open ?? 0)) return rank >= s.rankOld! ? undefined : 'ตอนนี้มีแต่ผู้ใหญ่ในราชการที่ก่อตึกอยู่';
  return rank >= s.rank! || money >= s.money! ? undefined : `ช่างรับก่อตึกให้แต่คนมีตำแหน่งสูงหรือมีเงินถึง ${s.money} ตำลึง`;
}

// ---- ปลูกเรือนแบบอื่น ----

/** ขนาดที่จะปลูก: เท่าเดิม เว้นแต่แบบนั้นเล็กหรือใหญ่กว่า */
const tierFor = (ctx: Ctx, hh: Household, style: HouseStyle) => { const [lo, hi] = S(ctx, style).tiers; return Math.min(hi, Math.max(lo, houseTierOf(hh).tier)); };
/** เรือนหลังนี้ถ้าเป็นแบบใหม่และปลูกเสร็จวันนี้ */
const asStyle = (ctx: Ctx, hh: Household, style: HouseStyle, tier = tierFor(ctx, hh, style)): Household => {
  const { building: _, ...rest } = hh;
  return { ...rest, tier, house: { style, wear: 0, at: today(ctx), since: today(ctx), ...(hh.house?.care ? { care: hh.house.care } : {}) } };
};

export const stylesFor = (ctx: Ctx, hh: Household): HouseStyle[] =>
  CHOICES.filter((s) => s !== stateOf(ctx, hh).style && !(s === 'thai' && isHut(hh)) && openHere(ctx, s, hh.placeId));

export const styleCost = (ctx: Ctx, hh: Household, style: HouseStyle): number =>
  Math.max(1, Math.round(houseValue(ctx, tierFor(ctx, hh, style), style) * houseDiscountFactor(ctx, ctx.state.characters[hh.headId])));

export function styleProblem(ctx: Ctx, me: Character, style: HouseStyle): string | undefined {
  const hh = homeOf(ctx, me);
  if (!hh || canManage(ctx, me) !== hh) return 'ต้องเป็นหัวเรือนหรือแม่เรือน';
  const no = homeProblem(ctx, me, 'wait');
  if (no) return no;
  if (hh.building) return 'กำลังปลูกเรือนใหม่อยู่';
  if (!stylesFor(ctx, hh).includes(style)) return 'ที่นี่ยังปลูกแบบนี้ไม่ได้';
  const head = ctx.state.characters[hh.headId];
  return (style === 'brick' ? brickProblem(ctx, [me, ...(head ? [head] : [])], purse(ctx, me)) : undefined) ?? (purse(ctx, me) < styleCost(ctx, hh, style) ? 'เงินไม่พอ' : undefined);
}

export interface StylePlan { style: HouseStyle; tier: number; name: string; cost: number; sale: number; months: number; capacity: number; members: number; prestige: number }
export function stylePlan(ctx: Ctx, me: Character, hh: Household, style: HouseStyle): StylePlan {
  const tier = tierFor(ctx, hh, style);
  return {
    style, tier, name: tierName(tier, style), cost: styleCost(ctx, hh, style), sale: saleOf(ctx, hh), months: S(ctx, style).months,
    capacity: houseCapacity(ctx, asStyle(ctx, hh, style)), members: houseMembersCount(ctx, hh), prestige: prestigeOf(ctx, me, hh, style),
  };
}
export const styledHome = asStyle;

/** บารมีครั้งแรกของตระกูลสำหรับแบบนี้ — เคยได้แล้วไม่ได้อีก */
function prestigeOf(ctx: Ctx, ch: Character, hh: Household, style: HouseStyle): number {
  const dyn = ch.dynastyId ? ctx.state.dynasties[ch.dynastyId] : undefined;
  const s = S(ctx, style);
  return !dyn || dyn.homeStyles?.includes(style) ? 0 : (hh.placeId === capitalAt(ctx) ? undefined : s.prestigeAway) ?? s.prestige;
}

export function startStyle(ctx: Ctx, me: Character, style: HouseStyle): string {
  const problem = styleProblem(ctx, me, style);
  if (problem) throw new Error(problem);
  const hh = homeOf(ctx, me)!;
  const p = stylePlan(ctx, me, hh, style);
  spend(ctx, me, p.cost);
  hh.building = { style, tier: p.tier, ready: ctx.state.meta.day + p.months * 30, by: me.id, cost: p.cost };
  practice(ctx, me, 'stewardship', ctx.content.balance.skills.practiceAct);
  return `${me.name}ให้ช่างปลูก${p.name} จ่ายไป ${p.cost} ตำลึง อีกราว ${p.months} เดือนจึงจะได้ย้ายเข้า`;
}

/** ทุก 30 วัน: เรือนที่ปลูกเสร็จแล้วย้ายเข้า — คืนบรรทัดของเรือนผู้เล่น */
export function buildingTick(ctx: Ctx): string[] {
  const out: string[] = [];
  for (const hh of Object.values(ctx.state.households)) {
    const b = hh.building;
    if (!b || ctx.state.meta.day < b.ready || refugeOf(ctx, hh)) continue; // หนีไข้อยู่ต่างเมือง กลับมาแล้วจึงย้ายเข้า
    const old = houseName(hh);
    const got = saleOf(ctx, hh);
    const head = ctx.state.characters[hh.headId];
    if (head) head.social.wealth += got;
    const by = ctx.state.characters[b.by];
    const gain = by ? prestigeOf(ctx, by, hh, b.style) : 0;
    settle(ctx, hh, b.style, b.tier, b.by);
    // อยู่กับงานช่างมาหลายเดือนแล้วยังต้องขนย้าย
    for (const id of hh.memberIds) { const c = ctx.state.characters[id]; if (isAlive(c) && ageOf(ctx, c) >= 15 && whereabouts(ctx, c) === 'home') addStress(ctx, c, B(ctx).buildStress, 'labor'); }
    if (gain) {
      const dyn = ctx.state.dynasties[by!.dynastyId!]!;
      addPrestige(ctx, dyn, gain, 'house', `${houseName(hh)}หลังแรกของตระกูล`);
      dyn.homeStyles = [...(dyn.homeStyles ?? []), b.style];
    }
    if (!hh.memberIds.includes(ctx.state.meta.playerCharacterId)) continue;
    const grumbler = eyesOn(ctx, hh).find((e) => e.v < 0 && e.who.householdId === hh.id);
    out.push(`${houseName(hh)}เสร็จแล้ว คนในเรือนขนของย้ายเข้า${got ? ` ${old}ขายได้ ${got} ตำลึง` : ''}${grumbler ? ` ${grumbler.who.name}เดินดูจนทั่วแล้วว่า${grumbler.why}` : ''}`);
  }
  return out;
}

function settle(ctx: Ctx, hh: Household, style: HouseStyle, tier: number, by: Character['id']): void {
  const care = stateOf(ctx, hh).care;
  const next: HouseState = { style, wear: 0, at: today(ctx), since: today(ctx), by, ...(care ? { care } : {}) };
  hh.house = next;
  if (tier > 1) hh.tier = tier; else delete hh.tier;
  delete hh.building;
  delete hh.lostHouse;
}

// ---- เรือนคนอื่น ----

/** เรือนที่คนอื่นปลูกหรือขยาย: เลือกจากแบบที่ปลูกได้จริงด้วยเลขประจำเรือน ไม่ใช้ rng */
export function npcStyle(ctx: Ctx, hh: Household, head: Character, tier: number): HouseStyle {
  const trades = isTrader(ctx, head);
  const weight: Record<HouseStyle, number> = { bamboo: 0, thai: 5, raft: trades ? 2 : 1, shop: trades ? 4 : 1, panya: head.office ? 4 : 2, brick: 2 };
  const open = CHOICES.filter((s) => {
    const [lo, hi] = S(ctx, s).tiers;
    return tier >= lo && tier <= hi && openHere(ctx, s, hh.placeId) && (s !== 'brick' || !brickProblem(ctx, [head], head.social.wealth));
  });
  let at = [...`${hh.id}/${tier}`].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7) / 9973 * open.reduce((n, s) => n + weight[s], 0);
  return open.find((s) => (at -= weight[s]) < 0) ?? 'thai';
}

// ---- คนมองเรือน ----

const isTrader = (ctx: Ctx, ch: Character): boolean => (occupationOf(ctx, ch) ?? tradeOf(ctx, ch))?.estate === 'merchant';

/** คนคนนี้เห็นเรือนแบบนี้ของ owner แล้วว่าอย่างไร (คะแนนบนมาตรา −100..100) — ไม่มีความเห็น = undefined */
export function houseEyes(ctx: Ctx, from: Character, owner: Character, style: HouseStyle): { v: number; why: string } | undefined {
  const E = B(ctx).eyes;
  const year = today(ctx);
  const modern = NEW_LOOK.includes(style);
  const front = SHOP_FRONT.includes(style);
  // คนในเรือนคนมีเงินไม่ใช่คนจน ถึงเงินของตัวเองจะน้อย
  const means = (c: Character) => Math.max(c.social.wealth, ctx.state.characters[homeOf(ctx, c)?.headId as Character['id']]?.social.wealth ?? 0);
  const poorer = ageOf(ctx, from) >= 15 && from.householdId !== owner.householdId && (from.dynastyId === null || from.dynastyId !== owner.dynastyId)
    && (from.local ? from.social.estate.startsWith('phrai') && owner.social.wealth >= E.richFrom : means(from) * 3 < means(owner));
  const see: [number, string] | undefined =
    ageOf(ctx, from) >= B(ctx).elderFrom && year < E.elderUntil ? (modern ? [-3, 'ร้อน ไม่มีชานให้ลมเดิน'] : front ? [-1, 'แคบ ไม่มีชานให้นั่ง'] : style === 'thai' ? [3, 'ปลูกตามอย่างปู่ย่า'] : undefined)
    : from.office ? (front ? [-2, 'ไม่สมกับคนมีหน้าที่ราชการ'] : modern && year >= E.officeFrom ? [4, 'รับแขกได้สมหน้า'] : undefined)
    : isTrader(ctx, from) ? (front ? [3, 'หน้าร้านดี'] : modern ? [2, 'ดูเป็นหลักเป็นฐาน'] : undefined)
    : poorer ? (modern ? [-2, 'ไม่กล้าขึ้นไปหา'] : front ? [1, 'แวะทักกันได้ง่าย'] : undefined)
    : undefined;
  if (!see) return undefined;
  const { pride, piety } = from.personality;
  // คนถือตัวชอบของที่ดูใหญ่โต คนถือของเก่าชอบเรือนอย่างเดิม
  const lean = modern ? (pride >= E.much ? 1 : pride <= E.little ? -1 : 0) : style === 'thai' && piety >= E.much ? 1 : 0;
  return { v: Math.max(-5, Math.min(5, see[0] + lean)), why: see[1] };
}

/** เจ้าของเรือนในสายตาคน: คนที่สั่งปลูก ถ้าไม่อยู่แล้วคือหัวเรือน */
const ownerOf = (ctx: Ctx, hh: Household): Character | undefined => {
  const by = hh.house?.by && ctx.state.characters[hh.house.by];
  return by && isAlive(by) && by.householdId === hh.id ? by : ctx.state.characters[hh.headId];
};
const nearby = (ctx: Ctx, from: Character, hh: Household) => from.householdId === hh.id || (homeOf(ctx, from)?.placeId ?? capitalAt(ctx)) === hh.placeId;

/** เหตุผลจากเรือนใน opinion() — เฉพาะเรือนที่เลือกแบบปลูกเอง (house.by) และคนที่อยู่เมืองเดียวกัน แถวเดียวต่อคน */
export function houseReason(ctx: Ctx, from: Character | undefined, to: Character | undefined): { v: number; why: string } | undefined {
  const hh = homeOf(ctx, to);
  if (!from || !to || !hh?.house?.by || from.id === to.id || ownerOf(ctx, hh)?.id !== to.id || !nearby(ctx, from, hh)) return undefined;
  return houseEyes(ctx, from, to, hh.house.style);
}

export interface Eye { who: Character; v: number; why: string }
/** คนจริงที่จะเห็นเรือนนี้: คนในเรือน ญาติ และคนรู้จักในเมืองเดียวกัน — style = ถ้าปลูกแบบนี้ */
export function eyesOn(ctx: Ctx, hh: Household, style = hh.house?.by ? hh.house.style : undefined, owner = ownerOf(ctx, hh)): Eye[] {
  if (!style || !owner) return [];
  const known = new Set<string>(hh.memberIds);
  for (const r of Object.values(ctx.state.relations)) if (r.from === owner.id) known.add(r.to);
  return [...known].flatMap((id) => {
    const who = ctx.state.characters[id as Character['id']];
    if (!isAlive(who) || who.id === owner.id || !nearby(ctx, who, hh)) return [];
    const e = houseEyes(ctx, who, owner, style);
    return e ? [{ who, ...e }] : [];
  }).sort((a, b) => Number(b.who.householdId === hh.id) - Number(a.who.householdId === hh.id) || Math.abs(b.v) - Math.abs(a.v));
}

/** จำนวนคนมากกว่านี้ย่อเป็น "และอีก n คน" */
const names = (list: Eye[]) => `${list.slice(0, 2).map((e) => e.who.name).join('กับ')}${list.length > 2 ? `และอีก ${list.length - 2} คน` : ''}`;
/** "ยายอิ่มคงไม่ชอบ ว่าร้อน ไม่มีชานให้ลมเดิน" — บอกก่อนกดจากคนจริง คนที่เห็นเหมือนกันรวมเป็นข้อเดียว */
export function eyeLines(eyes: Eye[], ahead: boolean): Array<{ text: string; good: boolean }> {
  const by = new Map<string, Eye[]>();
  for (const e of eyes) by.set(e.why, [...(by.get(e.why) ?? []), e]);
  return [...by].slice(0, 4).map(([why, list]) => {
    const good = list[0]!.v > 0;
    return { good, text: `${names(list)}${ahead ? 'คง' : ''}${good ? 'ชอบ' : 'ไม่ชอบ'} ว่า${why}` };
  });
}

// ---- คำบอกข้อดีข้อเสีย ----

/** ข้อดีข้อเสียของแบบนี้เทียบกับเรือนไทย — ตัวเลขจาก balance เดียวกับที่ใช้จริง */
export function styleTraits(ctx: Ctx, hh: Household, style: HouseStyle): { good: string[]; bad: string[] } {
  const s = S(ctx, style);
  const sells = hh.memberIds.some((id) => { const c = ctx.state.characters[id]; return isAlive(c) && occupationOf(ctx, c)?.work?.rice === 'trades'; });
  // ปลูกแบบใหม่แล้วเรื่องหลังเดิมก่อนกรุงแตกเป็นอันจบ (settle) — บอกเฉพาะที่ยังมีให้เสียจริง
  const lost = hh.lostHouse;
  const back = !lost ? '' : lost.placeId === hh.placeId ? 'ปลูกแบบอื่นแล้วจะไม่ได้ปลูกคืนบนที่เดิมในราคาถูกอีก'
    : houseTierOf(hh).tier === 1 ? `ปลูกที่นี่แล้วจะกลับไปปลูกบนที่เดิมที่${placeName(ctx, lost.placeId)}ไม่ได้อีก` : '';
  return {
    good: [
      ...(s.trade ? [`คนค้าขายในเรือนได้เพิ่ม ${Math.round(100 * s.trade)} ใน 100 ส่วน${sells ? '' : ' (ตอนนี้ไม่มีใครค้าขาย)'}`] : []),
      ...(style === 'raft' ? ['ย้ายไปเมืองอื่นตามแม่น้ำได้ทั้งหลัง'] : []),
      ...(style === 'brick' ? ['ปล่อยไว้ก็ไม่ทรุดเร็ว ลมแรงหลังคาไม่เปิด'] : []),
      ...(style === 'thai' ? ['ย้ายเมืองไกลยังรื้อไปได้หลังหนึ่ง'] : []),
    ],
    bad: [
      ...(back ? [back] : []),
      ...(s.plots ? [`ไม่มีลาน คนในเรือนทำนาเองได้น้อยลง ${s.plots} แปลง`] : []),
      ...(s.room ? [`ห้องแคบ จุคนน้อยกว่าเรือนขนาดเดียวกัน ${s.room} คน`] : []),
      ...(style === 'raft' ? ['ไม้แช่น้ำ ทรุดเร็ว'] : []),
      ...(style !== 'raft' && style !== 'thai' ? ['ย้ายเมืองไกลต้องขายทิ้งทั้งหลัง'] : []),
    ],
  };
}

const ARRIVED: Partial<Record<HouseStyle, string>> = {
  raft: 'ริมน้ำหน้าเมืองมีเรือนแพจอดเรียงกัน บางหลังเปิดหน้าแพขายของ',
  brick: 'คนมีเงินเริ่มจ้างช่างก่อตึกกันบ้างแล้ว แต่ก่อนมีแต่ของผู้ใหญ่ไม่กี่คน',
  shop: 'ในเมืองมีคนปลูกห้องแถว ข้างหน้าขายของ ข้างหลังอยู่กันทั้งครอบครัว',
  panya: 'มีคนปลูกเรือนหลังคาเอียงทั้งสี่ด้าน หน้าต่างบานเกล็ด เรียกกันว่าปั้นหยา',
};
/** 1 ม.ค. ปีที่สองหลังปลูกได้: คนในเมืองเห็นแบบใหม่ครั้งแรก บอกในบันทึกครั้งเดียว */
export function newStyleLines(ctx: Ctx, hh: Household): string[] {
  const y = today(ctx) - 1;
  const capital = hh.placeId === capitalAt(ctx);
  return CHOICES.filter((s) => { const d = S(ctx, s); return y === (capital ? d.open ?? d.from : d.away) && openHere(ctx, s, hh.placeId); })
    .flatMap((s) => (ARRIVED[s] ? [`${placeName(ctx, hh.placeId)}: ${ARRIVED[s]}`] : []));
}
