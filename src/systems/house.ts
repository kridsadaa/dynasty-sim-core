import { ageOf, isAlive, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { Character, HomeAction, Household, HouseCare, HouseState, HouseStyle, PlaceId } from '../core/types';
import { isFit, prepareEvent, type PreparedEvent } from './events';
import { purse, spend } from './marriage';
import { noBuildingNow } from './branching';
import { capitalAt, placeName, spokenPlace } from './places';
import { canManage, houseDiscountFactor, houseTierOf, HOUSE_TIERS, landHands } from './servants';
import { practice } from './skillxp';
import { addStress, easeStress } from './stress';
import { whereabouts } from './whereabouts';

// ============================================================================
// ตัวเรือน (docs/design-era-life.md ค) — ความทรุดโทรม การซ่อม เสียเรือนตอนกรุงแตก ย้ายเมืองแล้วตั้งเรือนใหม่
//
//  Household.tier = ความจุ (servants.ts) · Household.house = แบบ ความทรุด 0 ใหม่ … 1 พัง และการดูแลที่ตั้งไว้
//  stateOf  ──► ค่าที่ใช้จริง: เรือนผู้เล่นเดินปีละครั้ง (houseYearTick) เรือนอื่นคำนวณตอนต้องใช้ ไม่เดินทุกปี
//  loseHouses (2310) ──► เรือนในกรุงทุกหลังเหลือเรือนเครื่องผูก จด lostHouse และผ่อนผันคนล้นกับนาถึง shelterUntil
//  moveHouse ──► ย้ายเมืองครั้งอื่น รื้อไปได้หลังเดียว ส่วนที่เหลือขาย
//  resettleEvent repairEvent ──► เรื่องที่ถามผู้เล่น · homeProblem/homePlan/homeAct ใช้ร่วมกันทั้งปุ่ม ตัวเลือก และการทำจริง
//  ไม่ใช้ rng · ตัวเลขทุกตัวเป็นของเกม (balance.house) ไม่ใช่หลักฐาน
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
export const houseName = (hh: Household): string => (isHut(hh) ? HUT : houseTierOf(hh).name);

/** ที่นอนที่หายไปเพราะเรือนทรุดจนบางส่วนอยู่ไม่ได้ */
export const lostRoom = (ctx: Ctx, hh: Household, capacity: number): number =>
  stateOf(ctx, hh).unsafe ? Math.max(0, Math.min(B(ctx).unsafeRoom, capacity - B(ctx).unsafeFloor)) : 0;

/** มูลค่าเรือน (ตำลึง): ค่าปลูกหลังแรกบวกค่าขยายทุกขั้นที่ผ่านมา */
export const houseValue = (ctx: Ctx, tier: number, style: HouseStyle = 'thai'): number =>
  style === 'bamboo' ? B(ctx).hutValue : B(ctx).boardValue + HOUSE_TIERS.filter((t) => t.tier <= tier).reduce((n, t) => n + t.cost, 0);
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

/** ย้ายเมือง: รื้อเรือนไปได้หลังเดียว ที่เหลือขายตามสภาพ · กรุงแตกแล้วไม่มีอะไรให้รื้อ */
export function moveHouse(ctx: Ctx, hh: Household, to: PlaceId): string {
  const s = keepState(ctx, hh);
  const old = houseTierOf(hh);
  if (hh.lostHouse && hh.lostHouse.year < today(ctx)) delete hh.lostHouse;
  hh.placeId = to;
  if (old.tier === 1) return '';
  const got = Math.round((houseValue(ctx, old.tier) - houseValue(ctx, 1)) * (1 - s.wear) * B(ctx).saleRate);
  const head = ctx.state.characters[hh.headId];
  if (head) head.social.wealth += got;
  shrink(ctx, hh);
  delete s.unsafe;
  return ` ${old.name}รื้อไปปลูกได้หลังเดียว ที่เหลือขายได้ ${got} ตำลึง`;
}

// ---- ขยาย ----

/** ขยายเรือนตอนนี้ไม่ได้เพราะอะไร (ไม่นับเรื่องเงิน) */
export function growProblem(ctx: Ctx, hh: Household): string | undefined {
  const next = houseTierOf(hh).tier + 1;
  const lost = hh.lostHouse;
  return noBuildingNow(ctx, hh) ?? (next > HOUSE_TIERS.length ? 'เรือนใหญ่ที่สุดแล้ว'
    : lost && lost.placeId !== hh.placeId && next > B(ctx).newTownTier && today(ctx) < lost.year + B(ctx).newTownYears
      ? `เพิ่งมาตั้งเรือนที่นี่ ปลูกเรือนหมู่ได้ตั้งแต่ปี ${lost.year + B(ctx).newTownYears}` : undefined);
}

/** เรือนที่ต่อเติมแล้วทรุดเท่าค่าเฉลี่ยตามมูลค่า ส่วนเก่ายังเก่าอยู่ · จากเรือนเครื่องผูกคือปลูกใหม่ทั้งหลัง */
export function grown(ctx: Ctx, hh: Household, from: number): void {
  const s = keepState(ctx, hh);
  const to = houseTierOf(hh).tier;
  s.wear = s.style === 'bamboo' ? 0 : s.wear * houseValue(ctx, from) / houseValue(ctx, to);
  if (s.style === 'bamboo') s.since = today(ctx);
  s.style = 'thai';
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
  valueOf(ctx, hh) * by * B(ctx).repairRate * houseDiscountFactor(ctx, ctx.state.characters[hh.headId]) * (own ? B(ctx).materialShare : 1);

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

function manageProblem(ctx: Ctx, me: Character, hh: Household | undefined): string | undefined {
  return !hh ? 'ไม่มีเรือน' : canManage(ctx, me) !== hh ? 'ต้องเป็นหัวเรือนหรือแม่เรือน' : whereabouts(ctx, me) !== 'home' ? 'ไม่ได้อยู่เรือน' : noBuildingNow(ctx, hh);
}

/** ทำเรื่องตัวเรือนข้อนี้ไม่ได้เพราะอะไร — ปุ่มที่หน้าเรือน ตัวเลือกของเหตุการณ์ และการทำจริงถามที่เดียวกัน */
export function homeProblem(ctx: Ctx, me: Character, action: HomeAction): string | undefined {
  const hh = homeOf(ctx, me);
  const no = manageProblem(ctx, me, hh);
  if (no || !hh) return no;
  const short = (n: number) => (purse(ctx, me) < n ? 'เงินไม่พอ' : undefined);
  switch (action) {
    case 'hire': case 'hands': {
      const p = repairPlan(ctx, hh, action);
      return p.by < 0.05 ? 'เรือนยังดีอยู่' : action === 'hands' && hh.house?.worked === today(ctx) ? 'ปีนี้ลงแรงกันไปแล้ว'
        : action === 'hands' && !ownHands(ctx, hh) ? `คนลงแรงไม่พอ ต้องมี ${2 * houseTierOf(hh).tier} คน` : short(p.cost);
    }
    case 'return': return !hh.lostHouse || hh.lostHouse.placeId === hh.placeId ? 'ไม่มีที่เดิมให้กลับ'
      : me.office || ctx.state.characters[hh.headId]?.office ? 'ต้องเข้าเวรที่เมืองหลวง' : short(returnCost(ctx, hh));
    case 'board': return isHut(hh) ? short(boardCost(ctx, hh)) : 'เป็นเรือนไม้อยู่แล้ว';
    case 'wait': return undefined;
  }
}
const returnCost = (ctx: Ctx, hh: Household) => boardCost(ctx, { ...hh, placeId: hh.lostHouse!.placeId });

export interface HomePlan { cost: number; notes: Array<{ text: string; good?: boolean }> }
/** สิ่งที่จะได้และเสีย — ข้อความใต้ตัวเลือกมาจากกติกาเดียวกับที่ทำจริง */
export function homePlan(ctx: Ctx, me: Character, action: HomeAction): HomePlan {
  const hh = homeOf(ctx, me);
  if (!hh) return { cost: 0, notes: [] };
  switch (action) {
    case 'hire': return { cost: repairPlan(ctx, hh, 'hire').cost, notes: [{ text: 'เรือนกลับมาดีทั้งหลัง', good: true }] };
    case 'hands': return { cost: repairPlan(ctx, hh, 'hands').cost, notes: [{ text: 'ซ่อมได้บางส่วน คนที่ลงแรงเหนื่อย' }] };
    case 'return': return { cost: returnCost(ctx, hh), notes: [
      { text: `ย้ายไปอยู่${placeName(ctx, hh.lostHouse?.placeId ?? hh.placeId)} ไกลเมืองหลวง` },
      ...(hh.lostHouse && hh.lostHouse.tier > 1 ? [{ text: `ขยายจนถึง${HOUSE_TIERS[hh.lostHouse.tier - 1]!.name}จ่าย ${Math.round(100 * B(ctx).returnRate)} ใน 100 ส่วน`, good: true }] : []),
      ...(living(ctx, hh).some((c) => ageOf(ctx, c) >= B(ctx).elderFrom) ? [{ text: 'คนแก่ในเรือนสบายใจ', good: true }] : [])] };
    case 'board': return { cost: boardCost(ctx, hh), notes: [{ text: `อยู่ที่${placeName(ctx, hh.placeId)}ต่อ${hh.placeId === capitalAt(ctx) ? ' ใกล้ราชการ' : ''}` }] };
    case 'wait': return { cost: 0, notes: [{ text: `${HUT}ทรุดเร็ว ปลูกเรือนไม้ทีหลังได้จากหน้าเรือน` }] };
  }
}

export function homeAct(ctx: Ctx, me: Character, action: HomeAction): string {
  const problem = homeProblem(ctx, me, action);
  if (problem) throw new Error(problem);
  const hh = homeOf(ctx, me)!;
  const { cost } = homePlan(ctx, me, action);
  const s = keepState(ctx, hh);
  const plant = () => { hh.house = { style: 'thai', wear: 0, at: today(ctx), since: today(ctx), ...(s.care ? { care: s.care } : {}) }; };
  if (action === 'wait') return `${me.name}ให้อยู่${HUT}กันไปก่อน เก็บเงินไว้`;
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
    return action === 'hire' ? `${me.name}หาช่างมาซ่อมเรือนทั้งหลัง จ่ายไป ${cost} ตำลึง` : `คนในเรือน${me.name}ลงแรงซ่อมเรือนกันเอง จ่ายค่าไม้ค่าจาก ${cost} ตำลึง`;
  }
  spend(ctx, me, cost);
  if (action === 'return') {
    hh.placeId = hh.lostHouse!.placeId;
    plant();
    if (hh.lostHouse!.tier === 1) delete hh.lostHouse;
    for (const c of living(ctx, hh)) if (ageOf(ctx, c) >= B(ctx).elderFrom) easeStress(ctx, c, B(ctx).elderEase);
    return `${me.name}พาคนในเรือนกลับไป${spokenPlace(ctx, hh.placeId)} ปลูก${HOUSE_TIERS[0]!.name}บนที่เดิม จ่ายไป ${cost} ตำลึง`;
  }
  plant();
  return `${me.name}ปลูก${HOUSE_TIERS[0]!.name}แทน${HUT} จ่ายไป ${cost} ตำลึง`;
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

/** สภาพเรือนเป็นสิ่งที่เห็น ตามแบบเรือน */
export function lookOf(ctx: Ctx, hh: Household): { label: string; text: string; tone: 'good' | 'info' | 'warn' | 'bad' } {
  const { style, wear } = stateOf(ctx, hh);
  const [tired, worn, unsafe] = B(ctx).bands;
  const hut = style === 'bamboo';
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
      out.push('ปีนี้ไม่มีเงินซื้อไม้ซื้อจากมาซ่อมเรือน ตรงไหนรั่วก็เอาขันรองไว้');
    }
  }
  if (before <= tired && s.wear > tired) out.push(s.style === 'bamboo' ? 'จากบนหลังคาเริ่มกรอบ กวาดใบที่ร่วงบนพื้นได้ทุกเช้า' : 'กระดานนอกชานแผ่นหนึ่งยวบลงเวลาเหยียบ คนในเรือนจำได้แล้วว่าแผ่นไหน');
  if (before <= worn && s.wear > worn) out.push(s.style === 'bamboo' ? 'ฝาไผ่หลุดไปอีกช่อง กลางคืนลมเข้าจนไต้ดับ' : 'ฝนลงทีต้องย้ายที่นอนหนีน้ำกันทั้งคืน แขกที่มาเรือนนั่งแล้วแหงนดูหลังคา');
  if (s.wear <= unsafe) { delete s.unsafe; if (s.wear + gain <= unsafe) delete s.warned; }
  else if (s.warned !== undefined && s.warned < year && !s.unsafe) {
    s.unsafe = true;
    out.push('พื้นห้องริมสุดยุบลงแล้ว ต้องปิดไว้ ไม่มีใครเข้าไปนอนได้จนกว่าจะซ่อม');
  }
  if (s.warned === undefined && s.wear + gain > unsafe) {
    s.warned = year;
    out.push('เสาต้นริมผุจนเอาเล็บจิกเข้า ถ้าไม่ซ่อมในปีนี้ ปีหน้าห้องริมคงนอนไม่ได้');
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
  if (!isHut(hh) || head.social.wealth < cost + ctx.content.balance.household.npcSpare) return undefined;
  head.social.wealth -= cost;
  hh.house = { style: 'thai', wear: 0, at: today(ctx), since: today(ctx) };
  return `${head.name}ปลูก${HOUSE_TIERS[0]!.name}แทน${HUT}`;
}

// ---- เรื่องที่ถาม ----

/** ปีหลังกรุงแตก (หรือปีแรกที่ผู้เล่นได้จัดการเรือน): จะตั้งเรือนที่ไหน — ถามครั้งเดียว */
export function resettleEvent(ctx: Ctx): PreparedEvent | null {
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId];
  const hh = isAlive(me) ? homeOf(ctx, me) : undefined;
  if (!me || !hh?.lostHouse || hh.lostHouse.asked || !isHut(hh) || hh.placeId === hh.lostHouse.placeId || ageOf(ctx, me) < 16 || manageProblem(ctx, me, hh)) return null;
  hh.lostHouse.asked = true;
  return prepareEvent(ctx, 'house.resettle', { actor: me.id });
}

/** เรือนทรุดถึงขั้นต้องตัดสินใจ: จ้างช่าง ลงแรงกันเอง หรือปล่อยไว้ก่อน */
export function repairEvent(ctx: Ctx): PreparedEvent | null {
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId];
  const hh = isAlive(me) ? homeOf(ctx, me) : undefined;
  if (!me || !hh || ageOf(ctx, me) < 16 || stateOf(ctx, hh).wear < B(ctx).askAt || manageProblem(ctx, me, hh)) return null;
  const last = stateOf(ctx, hh).asked;
  if (last !== undefined && today(ctx) - last < B(ctx).askEveryYears) return null;
  keepState(ctx, hh).asked = today(ctx);
  return prepareEvent(ctx, 'house.repair', { actor: me.id });
}

// ---- หน้าเรือน ----

/** เรื่องที่ควรรู้ล่วงหน้าเกี่ยวกับเรือนหลังนี้ */
export function homeNotes(ctx: Ctx, hh: Household): string[] {
  const year = today(ctx);
  const lost = hh.lostHouse;
  const out: string[] = [];
  if (hh.placeId === 'ayutthaya' && (year === 2308 || year === 2309)) out.push('ถ้ากรุงแตก เรือนในกรุงจะเสียทุกหลัง ไม่ว่าคนอยู่หรือหนี');
  if (lost) out.push(`${HOUSE_TIERS[lost.tier - 1]!.name}ที่${placeName(ctx, lost.placeId)}เสียไปกับกรุงเมื่อปี ${lost.year}${lost.placeId === hh.placeId ? ` ขยายบนที่เดิมจ่าย ${Math.round(100 * B(ctx).returnRate)} ใน 100 ส่วน จนกว่าจะเท่าหลังเก่า` : ''}`);
  if (sheltered(ctx, hh)) out.push(`เพิ่งตั้งเรือนใหม่ คนที่แน่นเรือนยังทนกันได้ถึงสิ้นปี ${yearOf(ctx, hh.shelterUntil!) - 1}`);
  if (stateOf(ctx, hh).unsafe) out.push(`ห้องริมนอนไม่ได้ เรือนจุคนได้น้อยลง ${B(ctx).unsafeRoom} คนจนกว่าจะซ่อม`);
  const officer = ctx.state.characters[hh.headId]?.office || ctx.state.characters[ctx.state.meta.playerCharacterId]?.office;
  if (houseTierOf(hh).tier > 1 && !officer && hh.placeId !== capitalAt(ctx)) out.push('ถ้าได้ตำแหน่งราชการ เรือนต้องย้ายไปเมืองหลวง รื้อไปได้หลังเดียว ที่เหลือต้องขาย');
  return out;
}
