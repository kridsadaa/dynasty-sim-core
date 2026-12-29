import { ageOf, isAlive, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { Character, HomeAction, Household, HouseCare, HouseState, HouseStyle, PlaceId } from '../core/types';
import { isFit, prepareEvent, type PreparedEvent } from './events';
import { isBound } from './facts';
import { purse, spend } from './marriage';
import { foundBranch, moveProblem, noBuildingNow, unitName, unitsOf, type Unit } from './branching';
import { capitalAt, placeName, refugeOf, routeDays, spokenPlace } from './places';
import { houseCapacity, canManage, houseDiscountFactor, houseTierOf, HOUSE_TIERS, landHands } from './servants';
import { practice } from './skillxp';
import { standing } from './standing';
import { addStress, easeStress } from './stress';
import { whereabouts } from './whereabouts';

// ============================================================================
// ตัวเรือน (docs/design-era-life.md ค) — ความทรุดโทรม การซ่อม เสียเรือนตอนกรุงแตก ย้ายเมืองแล้วตั้งเรือนใหม่
//
//  Household.tier = ความจุ (servants.ts) · Household.house = แบบ ความทรุด 0 ใหม่ … 1 พัง และการดูแลที่ตั้งไว้
//  stateOf  ──► ค่าที่ใช้จริง: เรือนผู้เล่นเดินปีละครั้ง (houseYearTick) เรือนอื่นคำนวณตอนต้องใช้ ไม่เดินทุกปี
//  loseHouses (2310) ──► เรือนในกรุงทุกหลังเหลือเรือนเครื่องผูก จด lostHouse และผ่อนผันคนล้นกับนาถึง shelterUntil
//  moveHouse ──► ย้ายเมืองครั้งอื่น รื้อไปได้หลังเดียว ส่วนที่เหลือขาย · แค่ข้ามฟาก (shortMove) ขนไปได้ทุกหลัง
//  leaning ──► หัวเรือนที่ไม่ใช่ผู้เล่นคิดจะตั้งเรือนที่ไหนและเพราะอะไร ผู้เล่น 16 ปีขึ้นไปได้ออกความเห็นก่อน (awaitsPlayer)
//  resettleEvent repairEvent ──► เรื่องที่ถามผู้เล่น · homeProblem/homePlan/homeAct ใช้ร่วมกันทั้งปุ่ม ตัวเลือก และการทำจริง
//  ใช้ rng ที่เดียวคือหลังคาเปิดหน้าฝนของเรือนที่ปล่อยไว้ (rainsTick) · ตัวเลขทุกตัวเป็นของเกม (balance.house) ไม่ใช่หลักฐาน
// ============================================================================

const B = (ctx: Ctx) => ctx.content.balance.house;
const HUT = 'เรือนเครื่องผูก';

export const CARE_HOUSE_TH: Record<HouseCare, string> = { leave: 'ปล่อยไว้', mend: 'ซ่อมตามควร', keep: 'ดูแลอย่างดี' };

const homeOf = (ctx: Ctx, ch: Character | undefined): Household | undefined => (ch?.householdId ? ctx.state.households[ch.householdId] : undefined);
const playerHome = (ctx: Ctx): Household | undefined => homeOf(ctx, ctx.state.characters[ctx.state.meta.playerCharacterId]);
const today = (ctx: Ctx) => yearOf(ctx, ctx.state.meta.day);
const living = (ctx: Ctx, hh: Household) => hh.memberIds.map((id) => ctx.state.characters[id]).filter(isAlive);

/** เรือนที่ไม่ได้เดินความทรุดทุกปี: เข้าหาระดับตามเงินของหัวเรือน ต่างกันเล็กน้อยตาม id — ไม่ถึงขั้นอยู่ไม่ได้ */
function guessed(ctx: Ctx, hh: Household): HouseState {
  const year = today(ctx);
  const known = hh.house;
  const style = known?.style ?? 'thai';
  const money = ctx.state.characters[hh.headId]?.social.wealth ?? 0;
  const id = [...hh.id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 11, 0);
  const rest = (money < 5 ? 0.55 : money < 50 ? 0.4 : 0.25) + (id - 5) / 100;
  const from = known?.at ?? (hh.foundedDay === undefined ? undefined : yearOf(ctx, hh.foundedDay));
  const wear = from === undefined ? rest : rest + ((known?.wear ?? 0) - rest) * Math.exp(-3 * B(ctx).wear[style] * Math.max(0, year - from));
  return { style, wear, at: year, since: year, ...(known?.care ? { care: known.care } : {}) };
}

/** สภาพเรือนวันนี้ — ถามอย่างเดียว ไม่แก้อะไร */
export const stateOf = (ctx: Ctx, hh: Household): HouseState => (hh.house && today(ctx) - hh.house.at <= 1 ? hh.house : guessed(ctx, hh));
/** สภาพที่แก้ได้ จดไว้กับเรือน */
const keepState = (ctx: Ctx, hh: Household): HouseState => (hh.house = { ...stateOf(ctx, hh), at: today(ctx) });

export const isHut = (hh: Household): boolean => hh.house?.style === 'bamboo';
/** ชื่อเรือนแบบที่ไม่ใช่เรือนไทย ตามขั้น (ขั้นที่ไม่มีในแบบนั้นใช้ชื่อใกล้ที่สุด) */
const STYLE_NAMES: Record<Exclude<HouseStyle, 'thai' | 'bamboo'>, [string, string, string, string]> = {
  raft: ['เรือนแพ', 'เรือนแพแฝด', 'เรือนแพแฝด', 'เรือนแพแฝด'],
  shop: ['ห้องแถวห้องเดียว', 'ห้องแถวสองห้อง', 'ห้องแถวสองห้อง', 'ห้องแถวสองห้อง'],
  panya: ['เรือนปั้นหยา', 'เรือนปั้นหยา', 'เรือนปั้นหยาหลังใหญ่', 'เรือนปั้นหยาหลังใหญ่มีเรือนบริวาร'],
  brick: ['ตึกสองชั้น', 'ตึกสองชั้น', 'ตึกสองชั้น', 'ตึกใหญ่มีเรือนบริวาร'],
};
export const STYLE_LABEL: Record<HouseStyle, string> = { bamboo: HUT, thai: 'เรือนไทย', raft: 'เรือนแพ', shop: 'ห้องแถว', panya: 'เรือนปั้นหยา', brick: 'ตึก' };
export const tierName = (tier: number, style: HouseStyle): string => (style === 'bamboo' ? HUT : style === 'thai' ? HOUSE_TIERS[tier - 1]!.name : STYLE_NAMES[style][tier - 1]!);
export const houseName = (hh: Household): string => tierName(houseTierOf(hh).tier, hh.house?.style ?? 'thai');
const STYLE_DESC: Record<Exclude<HouseStyle, 'thai'>, string> = {
  bamboo: 'เรือนไม้ไผ่ผูกด้วยตอก มุงด้วยจาก',
  raft: 'เรือนตั้งอยู่บนแพไม้ไผ่ผูกกับหลักริมน้ำ น้ำขึ้นน้ำลงเรือนก็ขึ้นลงตาม',
  shop: 'ห้องติดกันเป็นแถว ข้างหน้าเปิดบานขายของได้ ข้างหลังเป็นที่อยู่',
  panya: 'เรือนไม้หลังคาเอียงทั้งสี่ด้าน หน้าต่างบานเกล็ด มีเฉลียงหน้าเรือน',
  brick: 'ก่ออิฐฉาบปูนสองชั้น หลังคากระเบื้อง บันไดขึ้นจากข้างนอก',
};
export const houseDesc = (hh: Household): string => { const s = hh.house?.style ?? 'thai'; return s === 'thai' ? houseTierOf(hh).desc : STYLE_DESC[s]; };

/** ที่นอนที่หายไป: เรือนทรุดจนบางส่วนอยู่ไม่ได้ ยังอยู่เรือนเครื่องผูกหลังพ้นช่วงผ่อนผัน หรือช่างกำลังปลูกหลังใหม่อยู่ข้างๆ · ห้องแถวแคบกว่าเรือน */
export const lostRoom = (ctx: Ctx, hh: Household, capacity: number): number => {
  const lost = (stateOf(ctx, hh).unsafe || (isHut(hh) && !sheltered(ctx, hh)) || hh.building ? B(ctx).unsafeRoom : 0) + (B(ctx).styles[hh.house?.style ?? 'thai'].room ?? 0);
  return Math.max(0, Math.min(lost, capacity - B(ctx).unsafeFloor));
};

/** มูลค่าเรือน (ตำลึง): ค่าปลูกหลังแรกบวกค่าขยายทุกขั้นที่ผ่านมา */
export const houseValue = (ctx: Ctx, tier: number, style: HouseStyle = 'thai'): number =>
  style === 'bamboo' ? B(ctx).hutValue : (B(ctx).boardValue + HOUSE_TIERS.filter((t) => t.tier <= tier).reduce((n, t) => n + t.cost, 0)) * B(ctx).styles[style].price;
const valueOf = (ctx: Ctx, hh: Household): number => houseValue(ctx, houseTierOf(hh).tier, stateOf(ctx, hh).style);

// ---- ผ่อนผันหลังเสียเรือนหรือย้ายเมือง ----

/** ระหว่างนี้คนที่เกินเรือนไม่ทำให้เจ็บป่วย หนักใจ หรือแยกเรือน */
export const sheltered = (ctx: Ctx, hh: Household): boolean => hh.shelterUntil !== undefined && ctx.state.meta.day < hh.shelterUntil;

/** เรือนเหลือขั้นแรก: นาที่เคยทำเองได้แต่เกินขนาดเรือนใหม่ยังทำได้อยู่ก่อน พ้นผ่อนผันแล้วลดปีละแปลง (servants.ts) */
function shrink(ctx: Ctx, hh: Household): void {
  const shared = landHands(ctx, hh).shared;
  delete hh.tier;
  hh.shelterUntil = yearStart(ctx, today(ctx) + B(ctx).shelterYears);
  const lost = landHands(ctx, hh).shared - shared;
  if (lost > 0) hh.oldDealPlots = (hh.oldDealPlots ?? 0) + lost;
}

// ---- กรุงแตก ----

/** เรือนในเมืองที่แตกเสียทุกหลัง ไม่ว่าของใคร — เหลือเรือนเครื่องผูกที่ผูกกันเอง · คืนบรรทัดของเรือนผู้เล่น */
export function loseHouses(ctx: Ctx, city: PlaceId): string[] {
  const S = ctx.state;
  const year = today(ctx);
  const mine = playerHome(ctx);
  const out: string[] = [];
  // เรือนที่ถือเป็นทรัพย์ (ของตกทอด) อยู่กับเจ้าของ — เสียด้วย เว้นเจ้าของตั้งเรือนอยู่เมืองอื่น
  for (const it of Object.values(S.items)) {
    const at = it.kind === 'house' && homeOf(ctx, S.characters[it.ownerCharacterId ?? ('' as Character['id'])])?.placeId;
    if (it.kind === 'house' && (!at || at === city)) delete S.items[it.id];
  }
  for (const hh of Object.values(S.households)) {
    if (hh.placeId !== city) continue;
    const { style, care } = stateOf(ctx, hh);
    hh.lostHouse = { tier: houseTierOf(hh).tier, style, placeId: city, year };
    shrink(ctx, hh);
    hh.house = { style: 'bamboo', wear: 0, at: year, since: year, ...(care ? { care } : {}) };
    if (hh !== mine) continue;
    out.push(`${HOUSE_TIERS[hh.lostHouse.tier - 1]!.name}ของเราในกรุงไม่เหลือแล้ว`);
  }
  return out;
}

/** ปลูกบนที่เดิมหลังกรุงแตก: ของเดิมที่ยังใช้ได้ทำให้ถูกลง จนกว่าจะถึงขนาดเดิม */
export const salvage = (ctx: Ctx, hh: Household, tier: number): number =>
  hh.lostHouse && hh.lostHouse.placeId === hh.placeId && tier <= hh.lostHouse.tier ? B(ctx).returnRate : 1;

/**
 * แค่ข้ามฟากหรือใกล้กว่านั้น: แพขนไม้กลับไปกลับมาได้หลายเที่ยวต่อวัน จึงไม่ต้องเลือกว่าจะเอาหลังไหนไป
 * เรือนเครื่องสับถอดประกอบได้ (material.bamboo_house_quick_1680s เล่าการรื้อย้ายเรือนเครื่องผูก) — ระยะที่นับว่าใกล้เป็นของเกม
 */
const shortMove = (ctx: Ctx, a: PlaceId, b: PlaceId): boolean => {
  const r = ctx.content.routes.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
  return !!r && routeDays(ctx, r) <= B(ctx).ferryDays;
};

/** แพล่องตามแม่น้ำไปถึงกันได้ ไม่ต้องออกทะเลหรือเข้าคลอง */
function floats(ctx: Ctx, from: PlaceId, to: PlaceId): boolean {
  const seen = new Set<PlaceId>([from]);
  for (const at of seen) for (const r of ctx.content.routes) if (r.kind === 'river' && (r.a === at || r.b === at)) seen.add(r.a === at ? r.b : r.a);
  return seen.has(to);
}

/** ขายเรือนทั้งหลังตามสภาพวันนี้ — keep = มูลค่าส่วนที่รื้อไปเอง */
export function saleOf(ctx: Ctx, hh: Household, keep = 0): number {
  const s = stateOf(ctx, hh);
  if (s.style === 'bamboo') return 0;
  const tier = houseTierOf(hh).tier;
  // ส่วนที่ปลูกด้วยไม้เก่าในราคาถูก ขายได้ตามส่วนที่จ่าย ไม่ใช่กำไร
  const cheap = (1 - B(ctx).returnRate) * (houseValue(ctx, Math.min(tier, s.salvaged ?? 1), s.style) - houseValue(ctx, 1, s.style));
  return Math.max(0, Math.round((houseValue(ctx, tier, s.style) - keep - cheap) * (1 - s.wear) * B(ctx).saleRate * houseDiscountFactor(ctx, ctx.state.characters[hh.headId])));
}

/** ย้ายเมือง: เรือนแพล่องไปทั้งหลัง ตึก ห้องแถว ปั้นหยาขายทิ้ง · เรือนไทยรื้อไปได้หลังเดียว ที่เหลือขายตามสภาพ (ข้ามฟากไปได้ทุกหลัง) · กรุงแตกแล้วไม่มีอะไรให้รื้อ */
export function moveHouse(ctx: Ctx, hh: Household, to: PlaceId): string {
  const s = keepState(ctx, hh);
  const old = houseTierOf(hh);
  const near = shortMove(ctx, hh.placeId, to);
  if (hh.lostHouse && hh.lostHouse.year < today(ctx) && !isHut(hh)) delete hh.lostHouse;
  const head = ctx.state.characters[hh.headId];
  const from = hh.placeId;
  const name = houseName(hh);
  let left = '';
  if (hh.building) {
    const back = Math.round(hh.building.cost * B(ctx).saleRate);
    if (head) head.social.wealth += back;
    left = ` ${tierName(hh.building.tier, hh.building.style)}ที่ปลูกค้างไว้ขายได้ ${back} ตำลึง`;
    delete hh.building;
  }
  hh.placeId = to;
  if (s.style === 'raft' && floats(ctx, from, to)) return ` ปลดเชือกแล้วล่อง${name}ไปทั้งหลัง${left}`;
  if (s.style !== 'bamboo' && s.style !== 'thai' && !(s.style === 'panya' && near)) {
    const got = saleOf(ctx, hh);
    const board = Math.round(B(ctx).boardValue * houseDiscountFactor(ctx, head));
    const paid = Math.min(board, got + Math.max(0, Math.floor(head?.social.wealth ?? 0))); // เงินไม่พอก็ปลูกเท่าที่มี
    if (head) head.social.wealth += got - paid;
    if (old.tier > 1) shrink(ctx, hh);
    hh.house = { style: 'thai', wear: 0, at: today(ctx), since: today(ctx), ...(s.care ? { care: s.care } : {}) };
    return ` ${name}ขายไว้ที่เดิมได้ ${got} ตำลึง ปลูก${HOUSE_TIERS[0]!.name}อยู่ก่อน${paid ? ` จ่ายไป ${paid} ตำลึง` : ''}${left}`;
  }
  if (old.tier === 1) return left;
  if (near) {
    s.wear = Math.min(1, s.wear + B(ctx).ferryWear);
    return ` รื้อ${name}ลงแพข้ามฟากไปได้ทุกหลัง ไม้บางตัวเข้าที่เดิมไม่สนิท${left}`;
  }
  const got = saleOf(ctx, hh, houseValue(ctx, 1));
  if (head) head.social.wealth += got;
  shrink(ctx, hh);
  delete s.unsafe;
  delete s.salvaged;
  return ` ${old.name}รื้อไปปลูกได้หลังเดียว ที่เหลือขายได้ ${got} ตำลึง${left}`;
}

// ---- ขยาย ----

const BUILDING = 'ช่างกำลังปลูกเรือนใหม่อยู่';
/** ขยายเรือนตอนนี้ไม่ได้เพราะอะไร (ไม่นับเรื่องเงิน) */
export function growProblem(ctx: Ctx, hh: Household): string | undefined {
  const next = houseTierOf(hh).tier + 1;
  const lost = hh.lostHouse;
  const style = hh.house?.style === 'bamboo' ? 'thai' : hh.house?.style ?? 'thai';
  return noBuildingNow(ctx, hh) ?? (hh.building ? BUILDING : next > HOUSE_TIERS.length ? 'เรือนใหญ่ที่สุดแล้ว'
    : next > B(ctx).styles[style].tiers[1] ? `${STYLE_LABEL[style]}ใหญ่ได้เท่านี้ ถ้าจะให้จุคนมากกว่านี้ต้องปลูกเรือนแบบอื่น`
    : lost && lost.placeId !== hh.placeId && next > B(ctx).newTownTier && today(ctx) < lost.year + B(ctx).newTownYears
      ? `เพิ่งมาตั้งเรือนที่นี่ ปลูกเรือนหมู่ได้ตั้งแต่ปี ${lost.year + B(ctx).newTownYears}` : undefined);
}

/** เรือนที่ต่อเติมแล้วทรุดเท่าค่าเฉลี่ยตามมูลค่า ส่วนเก่ายังเก่าอยู่ · จากเรือนเครื่องผูกคือปลูกใหม่ทั้งหลัง */
export function grown(ctx: Ctx, hh: Household, from: number): void {
  const s = keepState(ctx, hh);
  const to = houseTierOf(hh).tier;
  s.wear = s.style === 'bamboo' ? 0 : s.wear * houseValue(ctx, from) / houseValue(ctx, to);
  if (s.style === 'bamboo') s.since = today(ctx);
  if (salvage(ctx, hh, to) < 1) s.salvaged = to;
  if (s.style === 'bamboo') s.style = 'thai';
  delete s.unsafe;
  delete s.warned;
  if (hh.lostHouse?.placeId === hh.placeId && to >= hh.lostHouse.tier) delete hh.lostHouse;
}

export const boardCost = (ctx: Ctx, hh: Household): number =>
  Math.max(1, Math.round(B(ctx).boardValue * houseDiscountFactor(ctx, ctx.state.characters[hh.headId]) * salvage(ctx, hh, 1)));

// ---- ซ่อม ----

/** คนในเรือนที่ลงแรงได้: ผู้ใหญ่วัยทำงานที่อยู่เรือนและไม่เจ็บไข้ รวมทาสที่รับใช้ในเรือน */
export function hands(ctx: Ctx, hh: Household): Character[] {
  return living(ctx, hh).filter((c) => { const a = ageOf(ctx, c); return a >= 15 && a <= 60 && whereabouts(ctx, c) === 'home' && isFit(ctx, c); });
}
const handCount = (ctx: Ctx, hh: Household) => hands(ctx, hh).length + (hh.slaveTask === 'house' ? hh.retainers?.that ?? 0 : 0);
const ownHands = (ctx: Ctx, hh: Household) => handCount(ctx, hh) >= 2 * houseTierOf(hh).tier;

/** ราคาซ่อมให้ความทรุดลดลง by — ลงแรงกันเองจ่ายแต่ค่าของ */
const repairPrice = (ctx: Ctx, hh: Household, by: number, own: boolean) =>
  valueOf(ctx, hh) * B(ctx).styles[stateOf(ctx, hh).style].care * by * B(ctx).repairRate * houseDiscountFactor(ctx, ctx.state.characters[hh.headId]) * (own ? B(ctx).materialShare : 1);

/** การดูแลแบบนี้ปีหนึ่งซ่อมได้เท่าไรและจ่ายเท่าไร เมื่อเรือนทรุดอยู่ wear (รวมของปีนี้แล้ว) */
function yearly(ctx: Ctx, hh: Household, care: HouseCare, wear: number, old = 0): { by: number; cost: number } {
  const C = B(ctx).care[care];
  // ซ่อมประจำปีไม่ถึงโคนเสา: ยิ่งนานจากการซ่อมใหญ่ครั้งหลัง ยิ่งรักษาไว้ได้ไม่ดีเท่าเดิม
  const by = Math.max(0, Math.min(wear - C.to - C.slip * old, B(ctx).wear[stateOf(ctx, hh).style] + C.catchUp));
  return { by, cost: repairPrice(ctx, hh, by, ownHands(ctx, hh)) * C.price };
}
/** ปีหน้าต้องจ่ายหรือยัง (เรือนที่ยังดีกว่าระดับที่รักษาไว้ยังไม่ต้องซ่อม) */
export const careDue = (ctx: Ctx, hh: Household, care: HouseCare): boolean => {
  const s = stateOf(ctx, hh);
  return yearly(ctx, hh, care, s.wear + B(ctx).wear[s.style], today(ctx) + 1 - s.since).by > 0;
};
/** ค่าดูแลต่อปีเมื่ออยู่ตัวแล้ว — ที่หน้าเรือนบอกก่อนเลือก */
export const careCost = (ctx: Ctx, hh: Household, care: HouseCare): number =>
  yearly(ctx, hh, care, B(ctx).care[care].to + B(ctx).wear[stateOf(ctx, hh).style]).cost;

/** ซ่อมใหญ่ครั้งนี้: จ้างช่างทำทั้งหลัง หรือลงแรงกันเองได้บางส่วน */
export function repairPlan(ctx: Ctx, hh: Household, how: 'hire' | 'hands'): { by: number; cost: number } {
  const { wear } = stateOf(ctx, hh);
  const by = Math.max(0, how === 'hire' ? wear - B(ctx).hireTo : Math.min(wear - B(ctx).hireTo, B(ctx).handsBy));
  return { by, cost: Math.max(1, Math.round(repairPrice(ctx, hh, by, how === 'hands'))) };
}

// ---- ตั้งเรือนใหม่หลังกรุงแตก: หัวเรือนคิดอย่างไร ผู้เล่นได้พูดเมื่อไร ----

/** ที่เดิมที่ยังกลับไปปลูกได้ */
const oldPlace = (hh: Household) => (hh.lostHouse && hh.lostHouse.placeId !== hh.placeId && houseTierOf(hh).tier === 1 ? hh.lostHouse : undefined);
const officer = (ctx: Ctx, me: Character, hh: Household): Character | undefined => [me, ctx.state.characters[hh.headId]].find((c) => c?.office);

/** ทางกลับที่เดิมที่ควรขึ้นหน้าเรือน: กลับกันเอง และให้ญาติไปแทนเมื่อติดราชการ */
export const waysBack = (ctx: Ctx, me: Character, hh: Household): Array<'return' | 'send'> => (!oldPlace(hh) ? [] : officer(ctx, me, hh) ? ['return', 'send'] : ['return']);

export interface Leaning { to: 'return' | 'board' | 'wait'; why?: string; firm?: boolean }
/** หัวเรือนคิดจะทำทางไหน จากเงิน อายุ และตำแหน่งของคนนั้น · firm = มีเหตุที่ไม่ยอมง่ายๆ */
export function leaning(ctx: Ctx, hh: Household, head: Character): Leaning {
  const left = purse(ctx, head) - ctx.content.balance.household.npcSpare;
  const me = playerHome(ctx) === hh ? ctx.state.characters[ctx.state.meta.playerCharacterId] : undefined;
  if (oldPlace(hh) && !head.office && !me?.office && ageOf(ctx, head) >= B(ctx).elderFrom && purse(ctx, head) >= returnCost(ctx, hh)) return { to: 'return', why: 'แก่แล้ว อยากอยู่ที่เดิม', firm: true };
  if (left < boardCost(ctx, hh)) return { to: 'wait', why: 'เงินเหลือน้อย' };
  return head.office ? { to: 'board', why: 'ต้องเข้าเวร', firm: true } : { to: 'board' };
}

/** หัวเรือนไม่ยอมทางนี้เพราะอะไร — คนที่พูดแล้วเขาเกรงใจ (standing.ts) พูดสวนได้ */
function headRefuses(ctx: Ctx, me: Character, hh: Household, action: HomeAction): string | undefined {
  const head = ctx.state.characters[hh.headId];
  if (!isAlive(head) || (action !== 'return' && action !== 'board')) return undefined;
  const lean = leaning(ctx, hh, head);
  return lean.firm && lean.to !== action && standing(ctx, me, head).voice < 0.5 ? `${head.name}ไม่ยอม ว่า${lean.why}` : undefined;
}

/** ผู้เล่นเป็นคนในครอบครัวที่โตพอจะออกความเห็นเรื่องตั้งเรือน */
const hasSay = (ctx: Ctx, me: Character | undefined, hh: Household): me is Character =>
  isAlive(me) && me.householdId === hh.id && ageOf(ctx, me) >= 16 && !isBound(ctx, me);

/** หัวเรือนรอถามผู้เล่นก่อน ยังไม่ปลูกอะไร · ผู้เล่นไม่อยู่เรือน (ไปทัพ บวช อยู่ในวัง) รอได้ถึงพ้นช่วงผ่อนผัน */
export function awaitsPlayer(ctx: Ctx, hh: Household): boolean {
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId];
  return isHut(hh) && !hh.resettle && !!oldPlace(hh) && hasSay(ctx, me, hh) && (whereabouts(ctx, me) === 'home' || sheltered(ctx, hh));
}

/** ครอบครัวในเรือนที่ส่งกลับไปตั้งเรือนบนที่เดิมแทนเราได้ เมื่อเราติดราชการ */
function sentUnit(ctx: Ctx, me: Character, hh: Household): Unit | undefined {
  return unitsOf(ctx, hh).filter((u) => ageOf(ctx, u.root) >= 20 && !u.members.some((m) => m.id === me.id || m.office) && !moveProblem(ctx, hh, u))
    .sort((a, b) => Number(b.couple) - Number(a.couple) || a.root.birthDay - b.root.birthDay)[0];
}

function manageProblem(ctx: Ctx, me: Character, hh: Household | undefined, heard = false): string | undefined {
  return !hh ? 'ไม่มีเรือน' : canManage(ctx, me) !== hh && !(heard && hasSay(ctx, me, hh)) ? 'ต้องเป็นหัวเรือนหรือแม่เรือน' : whereabouts(ctx, me) !== 'home' ? 'ไม่ได้อยู่เรือน' : noBuildingNow(ctx, hh);
}

/** ทำเรื่องตัวเรือนข้อนี้ไม่ได้เพราะอะไร — ปุ่มที่หน้าเรือน ตัวเลือกของเหตุการณ์ และการทำจริงถามที่เดียวกัน */
export function homeProblem(ctx: Ctx, me: Character, action: HomeAction, heard = false): string | undefined {
  const hh = homeOf(ctx, me);
  const no = manageProblem(ctx, me, hh, heard && (RESETTLE as HomeAction[]).includes(action));
  if (no || !hh) return no;
  if (hh.building && action !== 'wait') return BUILDING;
  const payer = payerOf(ctx, me, hh);
  const short = (n: number) => (purse(ctx, payer) < n ? 'เงินไม่พอ' : undefined);
  const refuses = payer === me ? undefined : headRefuses(ctx, me, hh, action);
  if (refuses) return refuses;
  switch (action) {
    case 'hire': case 'hands': {
      const p = repairPlan(ctx, hh, action);
      return p.by < 0.05 ? 'เรือนยังดีอยู่' : action === 'hands' && hh.house?.worked === today(ctx) ? 'ปีนี้ลงแรงกันไปแล้ว'
        : action === 'hands' && !ownHands(ctx, hh) ? `คนลงแรงไม่พอ ต้องมี ${2 * houseTierOf(hh).tier} คน` : short(p.cost);
    }
    case 'return': {
      const who = officer(ctx, me, hh);
      return !oldPlace(hh) ? 'ไม่มีที่เดิมให้กลับ' : who ? `${who.name}มีตำแหน่งราชการ ต้องเข้าเวรที่${placeName(ctx, capitalAt(ctx))} ย้ายเรือนไปอยู่ไกลไม่ได้` : short(returnCost(ctx, hh));
    }
    case 'send': return !oldPlace(hh) ? 'ไม่มีที่เดิมให้กลับ' : !officer(ctx, me, hh) ? 'กลับไปกันทั้งเรือนได้' : !sentUnit(ctx, me, hh) ? 'ไม่มีครอบครัวไหนในเรือนที่ไปแทนได้' : short(returnCost(ctx, hh));
    case 'board': return isHut(hh) ? short(boardCost(ctx, hh)) : 'เป็นเรือนไม้อยู่แล้ว';
    case 'wait': return undefined;
  }
}
const RESETTLE: HomeAction[] = ['return', 'send', 'board', 'wait'];
/** ผู้เล่นที่ไม่ได้จัดการเรือนเป็นแค่คนออกความเห็น เงินเป็นของหัวเรือน */
const payerOf = (ctx: Ctx, me: Character, hh: Household): Character => (canManage(ctx, me) === hh ? me : ctx.state.characters[hh.headId] ?? me);
const returnCost = (ctx: Ctx, hh: Household) => boardCost(ctx, { ...hh, placeId: hh.lostHouse!.placeId });

/** payer = ชื่อคนจ่ายเมื่อไม่ใช่เงินของผู้เล่น */
export interface HomePlan { cost: number; payer?: string; notes: Array<{ text: string; good?: boolean }> }
/** สิ่งที่จะได้และเสีย — ข้อความใต้ตัวเลือกมาจากกติกาเดียวกับที่ทำจริง */
export function homePlan(ctx: Ctx, me: Character, action: HomeAction): HomePlan {
  const hh = homeOf(ctx, me);
  if (!hh) return { cost: 0, notes: [] };
  const head = ctx.state.characters[hh.headId];
  const lean = isAlive(head) && head.id !== me.id && (RESETTLE as HomeAction[]).includes(action) ? leaning(ctx, hh, head) : undefined;
  const payer = payerOf(ctx, me, hh);
  const plan: HomePlan = { ...ownPlan(ctx, me, hh, action), ...(payer === me ? {} : { payer: payer.name }) };
  return lean?.to === action ? { ...plan, notes: [{ text: `${head!.name}คิดไว้ทางนี้${lean.why ? ` (${lean.why})` : ''}` }, ...plan.notes] } : plan;
}
function ownPlan(ctx: Ctx, me: Character, hh: Household, action: HomeAction): HomePlan {
  switch (action) {
    case 'hire': return { cost: repairPlan(ctx, hh, 'hire').cost, notes: [{ text: 'เรือนกลับมาดีทั้งหลัง', good: true }] };
    case 'hands': return { cost: repairPlan(ctx, hh, 'hands').cost, notes: [{ text: 'ซ่อมได้บางส่วน คนที่ลงแรงเหนื่อย' }] };
    case 'return': return { cost: returnCost(ctx, hh), notes: [
      { text: `ย้ายไปอยู่${placeName(ctx, hh.lostHouse?.placeId ?? hh.placeId)} ไกลเมืองหลวง` },
      ...(hh.lostHouse && hh.lostHouse.tier > 1 ? [{ text: `ขยายจนถึง${HOUSE_TIERS[hh.lostHouse.tier - 1]!.name}จ่าย ${Math.round(100 * B(ctx).returnRate)} ใน 100 ส่วน`, good: true }] : []),
      ...(living(ctx, hh).some((c) => ageOf(ctx, c) >= B(ctx).elderFrom) ? [{ text: 'คนแก่ในเรือนสบายใจ', good: true }] : [])] };
    case 'send': {
      const u = sentUnit(ctx, me, hh);
      return { cost: returnCost(ctx, hh), notes: u ? [{ text: `${unitName(ctx, hh, u)}ไปตั้งเรือนที่${placeName(ctx, hh.lostHouse?.placeId ?? hh.placeId)} ไปกัน ${u.members.length} คน` }, { text: 'ที่เดิมเป็นของเรือนเขา' }] : [] };
    }
    case 'board': return { cost: boardCost(ctx, hh), notes: [{ text: `อยู่ที่${placeName(ctx, hh.placeId)}ต่อ${hh.placeId === capitalAt(ctx) ? ' ใกล้ราชการ' : ''}` }] };
    case 'wait': return { cost: 0, notes: [{ text: `${HUT}กันฝนไม่ค่อยอยู่ ${sheltered(ctx, hh) ? `พ้นปี ${yearOf(ctx, hh.shelterUntil!) - 1} แล้วจุคนได้น้อยลง ` : ''}ปลูกเรือนไม้ทีหลังได้` }] };
  }
}

export function homeAct(ctx: Ctx, me: Character, action: HomeAction, heard = false): string {
  const problem = homeProblem(ctx, me, action, heard);
  if (problem) throw new Error(problem);
  const hh = homeOf(ctx, me)!;
  const { cost } = homePlan(ctx, me, action);
  const s = keepState(ctx, hh);
  const payer = payerOf(ctx, me, hh);
  const who = payer === me ? me.name : `${payer.name}ฟัง${me.name}พูดจนจบ แล้ว`;
  const plant = () => { hh.house = { style: 'thai', wear: 0, at: today(ctx), since: today(ctx), ...(s.care ? { care: s.care } : {}) }; };
  if (action === 'wait') return `${who}ให้อยู่${HUT}กันไปก่อน เก็บเงินไว้`;
  if (action === 'hire' || action === 'hands') {
    const { by } = repairPlan(ctx, hh, action);
    const team = action === 'hands' ? hands(ctx, hh) : [];
    spend(ctx, me, cost);
    s.wear -= by;
    delete s.unsafe;
    delete s.warned;
    delete s.asked;
    if (action === 'hire') s.since = today(ctx);
    if (action === 'hands') {
      s.worked = today(ctx);
      for (const c of team) addStress(ctx, c, B(ctx).handsStress, 'labor');
      practice(ctx, me, 'stewardship', ctx.content.balance.skills.practiceAct);
    }
    return action === 'hire' ? `${me.name}หาช่างมาซ่อมเรือนทั้งหลัง จ่ายไป ${cost} ตำลึง` : `คนในเรือน${me.name}ลงแรงซ่อมเรือนกันเอง จ่ายค่าของ ${cost} ตำลึง`;
  }
  if (action === 'send') {
    const u = sentUnit(ctx, me, hh)!;
    const name = unitName(ctx, hh, u);
    spend(ctx, payer, cost);
    const home = foundBranch(ctx, hh, u, { town: hh.lostHouse!.placeId, builtBy: payer });
    home.house = { style: 'thai', wear: 0, at: today(ctx), since: today(ctx) };
    if (hh.lostHouse!.tier > 1) home.lostHouse = hh.lostHouse!;
    delete hh.lostHouse;
    return `${who}ให้${name}กลับไป${spokenPlace(ctx, home.placeId)} ปลูก${HOUSE_TIERS[0]!.name}บนที่เดิม จ่ายไป ${cost} ตำลึง`;
  }
  spend(ctx, payer, cost);
  if (action === 'return') {
    hh.placeId = hh.lostHouse!.placeId;
    plant();
    if (hh.lostHouse!.tier === 1) delete hh.lostHouse;
    for (const c of living(ctx, hh)) if (ageOf(ctx, c) >= B(ctx).elderFrom) easeStress(ctx, c, B(ctx).elderEase);
    return `${who}พาคนในเรือนกลับไป${spokenPlace(ctx, hh.placeId)} ปลูก${HOUSE_TIERS[0]!.name}บนที่เดิม จ่ายไป ${cost} ตำลึง`;
  }
  plant();
  return `${who}ปลูก${HOUSE_TIERS[0]!.name}แทน${HUT} จ่ายไป ${cost} ตำลึง`;
}

/** ความเสียหายที่มองเห็นในเรื่อง (ระเบิดลงใกล้เรือน) หรือซ่อมย่อยที่ทำในเรื่อง — op 'wear' */
export function wearBy(ctx: Ctx, ch: Character, delta: number): void {
  const hh = homeOf(ctx, ch);
  if (!hh) return;
  const s = keepState(ctx, hh);
  s.wear = Math.max(0, Math.min(1, s.wear + delta));
}

export function setHouseCare(ctx: Ctx, me: Character, care: HouseCare): void {
  const hh = canManage(ctx, me);
  if (!hh) throw new Error('ไม่ได้เป็นหัวเรือนหรือแม่เรือน');
  keepState(ctx, hh).care = care;
}

// ---- คำบอกสภาพ ----

/** แบบที่ไม่ใช่เรือนไทย: ใกล้พัง ทรุดมาก เริ่มทรุด พออยู่ได้ดี ยังใหม่ */
const STYLE_LOOK: Record<Exclude<HouseStyle, 'thai' | 'bamboo'>, [string, string, string, string, string]> = {
  raft: ['แพจมไปมุมหนึ่ง น้ำขึ้นมาถึงธรณีประตู', 'พื้นเอียงจนของกลมวางไม่อยู่ ไม้ไผ่ใต้แพแตกไปหลายลำ', 'ไม้ไผ่ใต้แพเริ่มอมน้ำ ตะไคร่ขึ้นตามขอบ', 'แพลอยได้ระดับ เชือกที่ผูกหลักยังเหนียว', 'ไม้ไผ่ใต้แพยังเขียว คลื่นมาก็แค่โยกเบาๆ'],
  shop: ['ผนังด้านหนึ่งเอนไปพิงห้องข้างๆ ชั้นบนไม่มีใครกล้าขึ้น', 'บานหน้าร้านปิดไม่เข้ารอย ฝนตกทีน้ำไหลลงมาตามผนัง', 'บันไดขึ้นชั้นบนลั่นทุกขั้น บานหน้าร้านฝืด', 'บานหน้าร้านพับได้คล่อง ฝาข้างในคล้ำควันไฟไปบ้าง', 'กลิ่นไม้ใหม่ยังอยู่ทั้งสองชั้น ห้องข้างๆ คุยกันก็ได้ยิน'],
  panya: ['เฉลียงหน้าเรือนทรุดลงไปข้างหนึ่ง ต้องขึ้นทางหลังเรือน', 'กระเบื้องหลังคาแตกหลายแผ่น บานเกล็ดหลุดจนฝนสาดเข้าห้อง', 'สีที่ฝาลอกเป็นแผ่น บานเกล็ดบางซี่หลวม', 'สีซีดลงแล้ว ราวเฉลียงยังแน่น', 'ฝาเพิ่งทาสี จับแล้วยังเหนียวมืออยู่บ้าง'],
  brick: ['ผนังร้าวจนสอดมือเข้าไปได้ ชั้นบนต้องปิดไว้', 'ปูนร่วงเห็นอิฐเป็นแถบ น้ำซึมลงมาถึงชั้นล่าง', 'ปูนกะเทาะเป็นหย่อม หน้าฝนผนังชื้น', 'ปูนขาวหม่นลงแล้ว ข้างในยังเย็นตอนเช้า', 'ปูนยังขาว เดินชั้นบนแล้วเสียงไม่ลงมาถึงข้างล่าง'],
};
/** เรื่องในรอบปีของแบบที่ไม่ใช่เรือนไทย: เริ่มทรุด ทรุดมาก เตือนก่อนหนึ่งปี และส่วนที่อยู่ไม่ได้แล้ว */
const STYLE_YEAR: Record<Exclude<HouseStyle, 'thai' | 'bamboo'>, [string, string, string, string]> = {
  raft: ['ยกพื้นหน้าแพขึ้นดู ไม้ไผ่ข้างใต้มีตะไคร่จับหนา บางลำเริ่มอมน้ำ', 'แพเอียงไปข้างหนึ่ง วางขันไว้ตรงไหนก็ไหลไปทางเดียวกัน', 'ไม้ไผ่ใต้แพด้านท้ายแตกไปหลายลำ ถ้าไม่เปลี่ยนในปีนี้ ปีหน้าห้องท้ายคงนอนไม่ได้', 'น้ำขึ้นมาถึงพื้นห้องท้ายแล้ว ต้องขนของออกหมด ไม่มีใครนอนได้จนกว่าจะซ่อม'],
  shop: ['บันไดขึ้นชั้นบนลั่นขึ้นมาขั้นหนึ่ง ห้องข้างๆ ก็คงได้ยิน', 'ฝนลงทีน้ำไหลลงมาตามผนังที่ใช้ร่วมกับห้องข้างๆ ต้องย้ายของที่ขายหนีกันทั้งคืน', 'คานรับชั้นบนผุไปครึ่งต้น ถ้าไม่ซ่อมในปีนี้ ปีหน้าชั้นบนคงนอนไม่ได้', 'พื้นชั้นบนยุบลงแถบหนึ่ง ต้องปิดไว้ ไม่มีใครขึ้นไปนอนได้จนกว่าจะซ่อม'],
  panya: ['สีที่ฝาด้านแดดส่องลอกเป็นแผ่น กวาดเฉลียงทีไรก็มีเศษสีติดไม้กวาดมา', 'กระเบื้องหลังคาแตกหลายแผ่น แขกที่มานั่งเฉลียงต้องเลื่อนเก้าอี้หนีน้ำหยด', 'คานใต้เฉลียงผุจนเอาเล็บจิกเข้า ถ้าไม่ซ่อมในปีนี้ ปีหน้าห้องหน้าคงนอนไม่ได้', 'เฉลียงกับห้องหน้าทรุดลงแล้ว ต้องปิดไว้ ไม่มีใครเข้าไปนอนได้จนกว่าจะซ่อม'],
  brick: ['ปูนที่ผนังกะเทาะออกมาแผ่นหนึ่ง เห็นอิฐข้างในชื้นอยู่', 'น้ำซึมจากหลังคาลงมาตามผนังทั้งสองชั้น แขกที่มานั่งแล้วแหงนดูรอยน้ำ', 'รอยร้าวที่ผนังยาวขึ้นจนถึงชั้นบน ถ้าไม่ซ่อมในปีนี้ ปีหน้าห้องริมคงนอนไม่ได้', 'ผนังห้องริมร้าวกว้างขึ้นอีก ต้องปิดไว้ ไม่มีใครเข้าไปนอนได้จนกว่าจะซ่อม'],
};
/** สภาพเรือนเป็นสิ่งที่เห็น ตามแบบเรือน */
export function lookOf(ctx: Ctx, hh: Household): { label: string; text: string; tone: 'good' | 'info' | 'warn' | 'bad' } {
  const { style, wear } = stateOf(ctx, hh);
  const [tired, worn, unsafe] = B(ctx).bands;
  const hut = style === 'bamboo';
  const own = style === 'bamboo' || style === 'thai' ? undefined : STYLE_LOOK[style];
  const rows = [['ใกล้พัง', 'bad'], ['ทรุดมาก', 'bad'], ['เริ่มทรุด', 'warn'], ['พออยู่ได้ดี', 'info'], ['ยังใหม่', 'good']] as const;
  if (own) { const i = wear > unsafe ? 0 : wear > worn ? 1 : wear > tired ? 2 : wear > 0.15 ? 3 : 4; return { label: rows[i]![0], tone: rows[i]![1], text: own[i]! }; }
  if (wear > unsafe) return { label: 'ใกล้พัง', tone: 'bad', text: hut ? 'เสาไผ่เอนไปข้างหนึ่ง ต้องเอาเชือกโยงไว้กับต้นไม้' : 'พื้นยุบไปแถบหนึ่ง เสาต้นริมโยกได้ด้วยมือ' };
  if (wear > worn) return { label: 'ทรุดมาก', tone: 'bad', text: hut ? 'หลังคาจากโปร่งจนเห็นฟ้า ฝาไผ่หลุดเป็นช่อง' : 'หลังคารั่วหลายแห่ง ฝาบิดจนปิดหน้าต่างไม่สนิท' };
  if (wear > tired) return { label: 'เริ่มทรุด', tone: 'warn', text: hut ? 'จากบนหลังคากรอบ ลมมาก็ปลิวทีละใบ' : 'กระดานนอกชานผุไปบ้าง บางแผ่นยวบเวลาเหยียบ' };
  return wear > 0.15 ? { label: 'พออยู่ได้ดี', tone: 'info', text: hut ? 'จากบนหลังคาเป็นสีน้ำตาลแล้ว ยังกันฝนได้' : 'ไม้สีคล้ำลงแล้ว ยังแน่นอยู่ทุกแผ่น' }
    : { label: 'ยังใหม่', tone: 'good', text: hut ? 'ฝาไผ่ยังเขียวอยู่' : 'กระดานยังมีกลิ่นไม้ เดินแล้วไม่มีเสียง' };
}

// ---- รอบปี ----

/** 1 ม.ค.: เรือนผู้เล่นทรุดลงหนึ่งปีแล้วซ่อมตามที่ตั้งไว้ — ผลกับคนในเรือน และเตือนก่อนหนึ่งปีเสมอก่อนส่วนใดอยู่ไม่ได้ */
export function houseYearTick(ctx: Ctx): string[] {
  const hh = playerHome(ctx);
  const head = hh && ctx.state.characters[hh.headId];
  if (!hh || !isAlive(head)) return [];
  const year = today(ctx);
  const [tired, worn, unsafe] = B(ctx).bands;
  const before = stateOf(ctx, hh).wear;
  const s = keepState(ctx, hh);
  if (hh.lostHouse?.year === year) return []; // เพิ่งผูกขึ้นวันนี้
  const out: string[] = [];
  const gain = B(ctx).wear[s.style];
  s.wear = Math.min(1, s.wear + gain);
  if (!noBuildingNow(ctx, hh)) {
    const { by, cost } = yearly(ctx, hh, s.care ?? 'mend', s.wear, year - s.since);
    if (by > 0 && purse(ctx, head) >= cost) {
      spend(ctx, head, cost);
      s.wear -= by;
      delete s.short;
    } else if (by > 0 && !s.short) {
      s.short = true;
      out.push(`ปีนี้ไม่มีเงินซื้อของมาซ่อมเรือน ตรงไหนรั่วก็เอาขันรองไว้${s.style === 'bamboo' || s.style === 'brick' ? '' : ' ฝนหนักเมื่อไรหลังคาคงเปิด'}`);
    }
  }
  const alone = living(ctx, hh).length + (hh.retainers?.that ?? 0) < 2;
  const say = s.style === 'bamboo' || s.style === 'thai' ? undefined : STYLE_YEAR[s.style];
  if (before <= tired && s.wear > tired) out.push(say ? say[0] : s.style === 'bamboo' ? 'จากบนหลังคาเริ่มกรอบ กวาดใบที่ร่วงบนพื้นได้ทุกเช้า' : alone ? 'กระดานนอกชานแผ่นหนึ่งยวบลงเวลาเหยียบ เดินผ่านทีไรก็ต้องก้าวข้าม' : 'กระดานนอกชานแผ่นหนึ่งยวบลงเวลาเหยียบ คนในเรือนจำได้แล้วว่าแผ่นไหน');
  if (before <= worn && s.wear > worn) out.push(say ? say[1] : s.style === 'bamboo' ? 'ฝาไผ่หลุดไปอีกช่อง กลางคืนลมเข้าจนไต้ดับ' : `ฝนลงทีต้องย้ายที่นอนหนีน้ำ${alone ? '' : 'กัน'}ทั้งคืน แขกที่มาเรือนนั่งแล้วแหงนดูหลังคา`);
  if (s.wear <= unsafe) { delete s.unsafe; if (s.wear + gain <= unsafe) delete s.warned; }
  else if (s.warned !== undefined && s.warned < year && !s.unsafe) {
    s.unsafe = true;
    out.push(say ? say[3] : 'พื้นห้องริมสุดยุบลงแล้ว ต้องปิดไว้ ไม่มีใครเข้าไปนอนได้จนกว่าจะซ่อม');
  }
  if (s.warned === undefined && s.wear + gain > unsafe) {
    s.warned = year;
    out.push(say ? say[2] : 'เสาต้นริมผุจนเอาเล็บจิกเข้า ถ้าไม่ซ่อมในปีนี้ ปีหน้าห้องริมคงนอนไม่ได้');
  }
  if (s.wear > worn) {
    for (const c of living(ctx, hh)) addStress(ctx, c, B(ctx).wornStress, 'house');
    const dyn = head.dynastyId ? ctx.state.dynasties[head.dynastyId] : undefined;
    if (dyn) dyn.prestige = Math.max(0, dyn.prestige - B(ctx).wornPrestige);
  }
  return out;
}

/** รอบปีของทุกเรือน: พ้นช่วงผ่อนผัน และเรือนที่ตั้งหลักได้แล้วไม่ต้องจำเรือนเก่า */
export function houseSettles(ctx: Ctx, hh: Household): void {
  if (hh.shelterUntil !== undefined && !sheltered(ctx, hh)) delete hh.shelterUntil;
  if (hh.lostHouse && !isHut(hh) && hh.placeId !== hh.lostHouse.placeId && today(ctx) >= hh.lostHouse.year + B(ctx).newTownYears) delete hh.lostHouse;
}

/** หัวเรือนที่ไม่ใช่ผู้เล่นปลูกเรือนไม้แทนเรือนเครื่องผูกเมื่อมีเงินเหลือ — ทางขยายอยู่ใน branching.ts */
export function plantIfHut(ctx: Ctx, hh: Household, head: Character): string | undefined {
  const cost = boardCost(ctx, hh);
  if (!isHut(hh) || hh.building || head.social.wealth < cost + ctx.content.balance.household.npcSpare) return undefined;
  head.social.wealth -= cost;
  hh.house = { style: 'thai', wear: 0, at: today(ctx), since: today(ctx) };
  return `${head.name}ปลูก${HOUSE_TIERS[0]!.name}แทน${HUT}`;
}

/** หัวเรือนตัดสินเองเมื่อผู้เล่นยังเด็กหรือได้พูดไปแล้ว: คนแก่กลับที่เดิม คนมีเงินปลูกที่นี่ ไม่มีเงินก็บอกว่ารอ */
export function headSettles(ctx: Ctx, hh: Household, head: Character): string | undefined {
  const old = isHut(hh) ? oldPlace(hh) : undefined;
  if (old && leaning(ctx, hh, head).to === 'return' && !homeProblem(ctx, head, 'return')) return homeAct(ctx, head, 'return');
  return plantIfHut(ctx, hh, head) ?? (old && old.year === today(ctx) - 1 ? `${head.name}ว่าอยู่เรือนไม้ไผ่กันไปก่อน เงินยังไม่พอปลูกเรือนไม้` : undefined);
}

// ---- หน้าฝน ----

const HUT_RAIN = [
  'ฝนลงหนักทั้งคืน น้ำลอดฝาไม้ไผ่เข้ามาถึงที่นอน ต้องม้วนเสื่อลุกขึ้นมานั่งรอเช้า',
  'พื้นฟากเปียกจนหุงข้าวบนเรือนไม่ได้ ต้องลงไปก่อไฟใต้ต้นไม้ กางเสื่อบังฝนไว้',
  'ผ้าที่ตากไว้ในเรือนไม่แห้งมาหลายวันแล้ว หยิบมานุ่งก็ยังชื้นอยู่',
];
/** กลางหน้าฝน: อยู่เรือนเครื่องผูกแล้วลำบากทุกปี · เรือนไม้ที่ปล่อยไว้จนทรุดหลังคาอาจเปิด ของเสีย คนอ่อนแอที่สุดเจ็บ */
export function rainsTick(ctx: Ctx): string[] {
  const hh = playerHome(ctx);
  const head = hh && ctx.state.characters[hh.headId];
  if (!hh || !isAlive(head)) return [];
  const year = today(ctx);
  if (refugeOf(ctx, hh)) return [];
  const s = stateOf(ctx, hh);
  const people = living(ctx, hh);
  if (s.style === 'bamboo') {
    const n = year - s.since;
    if (n < 1) return [];
    for (const c of people) addStress(ctx, c, B(ctx).hutStress, 'house');
    if (n > HUT_RAIN.length && n % HUT_RAIN.length) return [];
    return [`${HUT_RAIN[(n - 1) % HUT_RAIN.length]!}${purse(ctx, head) >= boardCost(ctx, hh) && !noBuildingNow(ctx, hh) ? ` · ${boardCost(ctx, hh)} ตำลึงก็ปลูกเรือนไม้ได้แล้ว` : ''}`];
  }
  const [tired] = B(ctx).bands;
  if (s.style === 'brick') return []; // หลังคากระเบื้องบนผนังก่อ ลมไม่เปิด
  if ((s.care !== 'leave' && !s.short) || s.wear <= tired || year - (s.stormed ?? -Infinity) < B(ctx).stormEvery || !ctx.rng.chance((s.wear - tired) * B(ctx).stormPer)) return [];
  const now = keepState(ctx, hh);
  now.stormed = year;
  now.wear = Math.min(1, now.wear + B(ctx).stormWear);
  const lost = Math.min(Math.floor(Math.max(0, head.social.wealth)), Math.max(1, Math.round(valueOf(ctx, hh) * B(ctx).stormLoss)));
  head.social.wealth -= lost;
  for (const c of people) addStress(ctx, c, B(ctx).hutStress, 'house');
  const F = ctx.content.balance.facts;
  const weak = people.filter((c) => c.illYear !== year && whereabouts(ctx, c) === 'home' && (ageOf(ctx, c) < F.childUnder || ageOf(ctx, c) >= B(ctx).elderFrom)).sort((a, b) => Math.abs(ageOf(ctx, b) - 35) - Math.abs(ageOf(ctx, a) - 35))[0];
  if (weak) weak.illYear = year;
  return [`${s.style === 'panya' ? 'ลมกลางคืนพัดกระเบื้องหลังคาหลุดไปทั้งแถบ' : 'ลมกลางคืนหอบจากบนหลังคาไปทั้งแถบ'} ของในเรือนเปียกหมด${lost ? ` เสียไป ${lost} ตำลึง` : ''}${weak ? ` ${weak.name}นอนตากฝนอยู่จนสว่าง รุ่งขึ้นก็จับไข้` : ''}`];
}

/** เรือนที่ดูแลอย่างดีและยังดีอยู่ — คนในเรือนได้พัก (stress.ts) และไปสู่ขอใครก็มีหน้า (marriage.ts) */
const wellKept = (ctx: Ctx, hh: Household): boolean => { const s = stateOf(ctx, hh); return s.care === 'keep' && s.style !== 'bamboo' && s.wear <= B(ctx).keptTo; };
export const restFactor = (ctx: Ctx, ch: Character): number => { const hh = homeOf(ctx, ch); return hh && wellKept(ctx, hh) ? B(ctx).keptRest : 1; };
/** ผู้ใหญ่ของอีกบ้านมองเรือนของฝ่ายที่ไปทาบทาม */
export function houseFace(ctx: Ctx, ch: Character): number {
  const hh = homeOf(ctx, ch);
  return !hh ? 0 : wellKept(ctx, hh) ? B(ctx).keptMatch : isHut(hh) || stateOf(ctx, hh).wear > B(ctx).bands[1] ? -B(ctx).poorMatch : 0;
}

// ---- เรื่องที่ถาม ----

/**
 * ปีหลังกรุงแตก: จะตั้งเรือนที่ไหน — ผู้เล่นที่ไม่ได้จัดการเรือนได้ออกความเห็น (house.resettle_heard)
 * ถามอีกเมื่อได้มาจัดการเรือนเองแล้วยังอยู่เรือนเครื่องผูก หรือทุก hutAskYears ปีถ้าเงินพอปลูกแล้ว
 */
export function resettleEvent(ctx: Ctx): PreparedEvent | null {
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId];
  const hh = isAlive(me) ? homeOf(ctx, me) : undefined;
  if (!me || !hh || !isHut(hh) || hh.building || !hasSay(ctx, me, hh) || manageProblem(ctx, me, hh, true)) return null;
  const mine = canManage(ctx, me) === hh;
  const last = hh.resettle;
  if (last ? !mine || (!last.heard && today(ctx) - last.year < B(ctx).hutAskYears) || purse(ctx, me) < boardCost(ctx, hh) : !oldPlace(hh)) return null;
  hh.resettle = { year: today(ctx), times: (last?.times ?? 0) + 1, ...(mine ? {} : { heard: true as const }) };
  return mine ? prepareEvent(ctx, 'house.resettle', { actor: me.id }) : prepareEvent(ctx, 'house.resettle_heard', { actor: me.id, head: hh.headId });
}

/** เรือนทรุดถึงขั้นต้องตัดสินใจ หรือหลังคาเพิ่งเปิดปีนี้: จ้างช่าง ลงแรงกันเอง หรือปล่อยไว้ก่อน */
export function repairEvent(ctx: Ctx): PreparedEvent | null {
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId];
  const hh = isAlive(me) ? homeOf(ctx, me) : undefined;
  if (!me || !hh || ageOf(ctx, me) < 16 || manageProblem(ctx, me, hh)) return null;
  // ซ่อมทางไหนก็ไม่ได้ เหลือแค่ปล่อยไว้ ไม่ต้องหยุดถาม
  if (homeProblem(ctx, me, 'hire') && homeProblem(ctx, me, 'hands')) return null;
  const { asked: last, stormed, wear } = stateOf(ctx, hh);
  const torn = stormed === today(ctx) && last !== stormed;
  if (!torn && wear < B(ctx).askAt) return null;
  if (!torn && last !== undefined && today(ctx) - last < B(ctx).askEveryYears) return null;
  keepState(ctx, hh).asked = today(ctx);
  return prepareEvent(ctx, 'house.repair', { actor: me.id });
}

// ---- หน้าเรือน ----

/** ระหว่างรอช่างเรือนจุคนได้น้อยลงกี่คน — เรือนที่จุได้น้อยสุดอยู่แล้วไม่ลดอีก */
export function buildSqueeze(ctx: Ctx, hh: Household): number {
  const { building, ...free } = hh;
  return houseCapacity(ctx, free) - houseCapacity(ctx, { ...free, building: building ?? { style: 'thai', tier: 1, ready: ctx.state.meta.day, by: hh.headId, cost: 0 } });
}

/** เรื่องที่ควรรู้ล่วงหน้าเกี่ยวกับเรือนหลังนี้ */
export function homeNotes(ctx: Ctx, hh: Household): string[] {
  const year = today(ctx);
  const lost = hh.lostHouse;
  const out: string[] = [];
  if (hh.placeId === 'ayutthaya' && (year === 2308 || year === 2309)) out.push('ถ้ากรุงแตก เรือนในกรุงจะเสียทุกหลัง ไม่ว่าคนอยู่หรือหนี');
  const sewer = hh.sewerId && ctx.state.characters[hh.sewerId];
  if (sewer && isAlive(sewer) && sewer.householdId === hh.id) out.push(`${sewer.name}รับเย็บผ้าอยู่ที่เรือน ได้ปีละราว ${B(ctx).sewing.yearly} ตำลึง`);
  if (lost) out.push(`${HOUSE_TIERS[lost.tier - 1]!.name}ที่${placeName(ctx, lost.placeId)}เสียไปกับกรุงเมื่อปี ${lost.year}${lost.placeId === hh.placeId ? ` ขยายบนที่เดิมจ่าย ${Math.round(100 * B(ctx).returnRate)} ใน 100 ส่วน จนกว่าจะเท่าหลังเก่า` : ''}`);
  const squeeze = buildSqueeze(ctx, hh);
  if (hh.building) out.push(`ช่างกำลังปลูก${tierName(hh.building.tier, hh.building.style)} อีกราว ${Math.max(1, Math.ceil((hh.building.ready - ctx.state.meta.day) / 30))} เดือนจึงจะได้ย้ายเข้า ระหว่างนี้ของกับคนช่างกินที่${squeeze ? ` จุคนได้น้อยลง ${squeeze} คน` : ''}`);
  if (sheltered(ctx, hh)) out.push(`เพิ่งตั้งเรือนใหม่ คนที่แน่นเรือนยังทนกันได้ถึงสิ้นปี ${yearOf(ctx, hh.shelterUntil!) - 1}`);
  if (isHut(hh) && !sheltered(ctx, hh)) out.push(`เรือนไม้ไผ่จุคนได้น้อยกว่าเรือนไม้ ${B(ctx).unsafeRoom} คน กันฝนไม่อยู่ ไปสู่ขอใครผู้ใหญ่ก็ลังเล`);
  else if (wellKept(ctx, hh)) out.push('เรือนดูแลไว้ดี คนในเรือนหายเหนื่อยเร็ว ไปสู่ขอใครก็มีหน้า');
  if (stateOf(ctx, hh).unsafe) {
    const { unsafe: _, ...sound } = stateOf(ctx, hh);
    const fewer = houseCapacity(ctx, { ...hh, house: sound }) - houseCapacity(ctx, hh);
    out.push(`บางส่วนของเรือนนอนไม่ได้${fewer ? ` เรือนจุคนได้น้อยลง ${fewer} คน` : ''}จนกว่าจะซ่อม`);
  }
  const serves = ctx.state.characters[hh.headId]?.office || ctx.state.characters[ctx.state.meta.playerCharacterId]?.office;
  const style = stateOf(ctx, hh).style;
  if (style !== 'bamboo' && (houseTierOf(hh).tier > 1 || style !== 'thai') && !serves && hh.placeId !== capitalAt(ctx)) {
    out.push(`ถ้าได้ตำแหน่งราชการ เรือนต้องย้ายไปเมืองหลวง ${style === 'thai' ? 'ถ้าไกลจะรื้อไปได้หลังเดียว ที่เหลือต้องขาย' : style === 'raft' && floats(ctx, hh.placeId, capitalAt(ctx)) ? 'เรือนแพล่องไปได้ทั้งหลัง' : style === 'panya' && shortMove(ctx, hh.placeId, capitalAt(ctx)) ? 'ข้ามฟากไปได้ทั้งหลัง' : `${STYLE_LABEL[style]}ต้องขายไว้ที่นี่`}`);
  }
  return out;
}
