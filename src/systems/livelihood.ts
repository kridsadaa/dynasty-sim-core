import { ageOf, isAlive, must, yearOf, type Ctx } from '../core/ctx';
import type { Character, CharacterId, HistoricalEvent, Household, LifeGoal, PlaceId, TagId, TradeDef } from '../core/types';
import { prepareEvent, type PreparedEvent } from './events';
import { livingChildren } from './factory';
import { fictionEventsOfYear } from './fiction';
import { purse, spend } from './marriage';
import { capitalAt } from './places';
import { findTrips } from './travel';
import { perkSum } from './perks';
import { bandEffects } from './stress';

// ============================================================================
// อาชีพ ราคาข้าว เป้าหมายหลายปี และข่าวตามระยะ (docs/design-livelihood.md, PLAN 4c)
//  อาชีพคือ TradeDef ที่มี `work` ใน intents.json — ราชการเป็นคนละทาง: มีตำแหน่งแล้วอาชีพหยุด
//  ราคาข้าวคำนวณจากปี เมือง และเหตุการณ์บ้านเมือง ไม่เก็บใน state (ตัวเลขทั้งหมดเป็นของเกม)
// ============================================================================

export type WorkTrade = TradeDef & { work: NonNullable<TradeDef['work']> };

const LB = (ctx: Ctx) => ctx.content.balance.livelihood;
export const workTrades = (ctx: Ctx): WorkTrade[] => ctx.content.trades.filter((t): t is WorkTrade => !!t.work);
export const occupationOf = (ctx: Ctx, ch: Character): WorkTrade | undefined =>
  ch.office ? undefined : workTrades(ctx).find((t) => t.id === ch.occupation);

// ---- ราคาข้าว --------------------------------------------------------------

/** ค่าแกว่ง −1..1 ที่คงที่ต่อ (เกม, ปี, เมือง) — ไม่แตะลำดับสุ่มของเกม */
function sway(ctx: Ctx, year: number, salt: string): number {
  let h = (ctx.state.meta.seed ^ Math.imul(year, 0x9e3779b1)) >>> 0;
  for (const c of salt) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  return ((h ^ (h >>> 13)) >>> 0) / 0xffffffff * 2 - 1;
}

function eventsOf(ctx: Ctx, year: number): HistoricalEvent[] {
  return [...ctx.content.history, ...fictionEventsOfYear(ctx, year)].filter((e) => year >= e.year && year < e.year + (e.lasts ?? 1));
}

/** ราคาข้าวของเมืองในปีนั้น เทียบกับปีปกติ (1 = ปกติ) */
export function ricePrice(ctx: Ctx, place: PlaceId, year = yearOf(ctx, ctx.state.meta.day)): number {
  const L = LB(ctx);
  const push = eventsOf(ctx, year).map((e) => L.price[e.kind] ?? 1);
  const shock = push.length ? (Math.max(...push) > 1 ? Math.max(...push) : Math.min(...push)) : 1;
  return Math.max(0.5, shock * (1 + sway(ctx, year, 'rice') * L.swing + sway(ctx, year, place) * L.townSwing));
}

/** ผลผลิตนาปีนั้น เทียบกับปีปกติ */
export function harvest(ctx: Ctx, year = yearOf(ctx, ctx.state.meta.day)): number {
  const L = LB(ctx);
  // ปีข้าวถูกคือปีที่ได้ข้าวมาก: ผลผลิตสวนทางกับราคา
  return eventsOf(ctx, year).some((e) => e.kind === 'famine') ? L.famineHarvest : 1 - sway(ctx, year, 'rice') * L.swing;
}

const placeOfHouse = (ctx: Ctx, hh: Household | undefined): PlaceId => hh?.placeId ?? capitalAt(ctx);

/** ตัวคูณของเรือนปีนี้: ค่ากินอยู่ (ส่วนที่เป็นข้าว) และรายได้จากที่นา */
export function houseEconomy(ctx: Ctx, hh: Household): { upkeep: number; land: number; price: number } {
  const price = ricePrice(ctx, placeOfHouse(ctx, hh));
  return { price, upkeep: 1 + LB(ctx).foodShare * (price - 1), land: harvest(ctx) * price };
}

/** ส่วนต่างราคาระหว่างเมือง — กำไรของคนค้าเรือ */
export function tradeGap(ctx: Ctx, from: PlaceId): number {
  const here = ricePrice(ctx, from);
  return Math.max(...Object.keys(ctx.content.places).map((p) => Math.abs(ricePrice(ctx, p) - here)));
}

// ---- อาชีพ -----------------------------------------------------------------

/** รายได้ต่อปีจากอาชีพ: ฝีมือ × ผลของราคาข้าวต่ออาชีพนั้น × ใจ (ใจหนักทำได้น้อยลง) */
export function yearlyIncome(ctx: Ctx, ch: Character, t = occupationOf(ctx, ch)): number {
  if (!t) return 0;
  const L = LB(ctx);
  const place = placeOfHouse(ctx, ch.householdId ? ctx.state.households[ch.householdId] : undefined);
  const price = ricePrice(ctx, place);
  const market = t.work.rice === 'grows' ? harvest(ctx) * price
    : t.work.rice === 'trades' ? 1 + tradeGap(ctx, place) * L.tradeSpread
    : Math.max(0.3, 1 - Math.max(0, price - 1) * L.craftDrop); // ข้าวแพง คนไม่มีเงินเหลือจ้างช่าง
  return t.work.yearly * (0.5 + (ch.skills[t.skill] ?? 0) / 100) * market * (1 + perkSum(ch, 'income')) * bandEffects(ctx, ch).work;
}

/** ทำไม่ได้เพราะอะไร (undefined = ทำได้) */
export function occupationProblem(ctx: Ctx, ch: Character, t: WorkTrade): string | undefined {
  if (ch.office) return 'รับราชการอยู่';
  if (ch.social.estate === 'monk') return 'บวชอยู่';
  if (ageOf(ctx, ch) < LB(ctx).minAge) return `ต้องอายุ ${LB(ctx).minAge} ปีขึ้นไป`;
  if (t.work.sex && t.work.sex !== ch.sex) return 'ไม่มีใครรับเข้าทำ';
  if ((ch.skills[t.skill] ?? 0) < t.work.minSkill) return 'ฝีมือยังไม่ถึง ต้องไปฝากตัวหัดก่อน';
  return undefined;
}

export function setOccupation(ctx: Ctx, ch: Character, id: string | null): string {
  if (id === null) {
    const was = occupationOf(ctx, ch);
    delete ch.occupation;
    return `${ch.name}เลิกทำงาน${was?.label.th ?? ''}`;
  }
  const t = must(workTrades(ctx).find((x) => x.id === id), `trade ${id}`);
  const no = occupationProblem(ctx, ch, t);
  if (no) throw new Error(no);
  ch.occupation = id;
  return `${ch.name}หันมาทำมาหากินเป็น${t.label.th}`;
}

/** ทุก 30 วัน: รายได้จากอาชีพ และฝีมือที่ขึ้นจากการทำงานจริง */
export function livelihoodMonthTick(ctx: Ctx): void {
  const L = LB(ctx);
  for (const ch of Object.values(ctx.state.characters)) {
    if (!ch.occupation || !isAlive(ch)) continue;
    if (ch.office) {
      delete ch.occupation; // เข้ารับราชการแล้ว
      continue;
    }
    const t = occupationOf(ctx, ch);
    if (!t) continue;
    ch.social.wealth += yearlyIncome(ctx, ch, t) / 12;
    const now = ch.skills[t.skill] ?? 0;
    if (now < L.practiceCap) ch.skills[t.skill] = Math.min(L.practiceCap, now + L.practice / 12);
  }
}

// ---- เป้าหมายหลายปี --------------------------------------------------------

export interface GoalOffer { id: string; label: string; hint: string; problem?: string }

const childOf = (ctx: Ctx, g: LifeGoal) => (g.childId ? ctx.state.characters[g.childId] : undefined);

export function goalTitle(ctx: Ctx, g: LifeGoal): string {
  if (g.kind === 'school') return `ส่ง${childOf(ctx, g)?.name ?? 'ลูก'}ไปเรียนหนังสือที่วัด`;
  if (g.kind === 'shop') return 'ตั้งแพค้าขาย';
  return `หัดเป็น${ctx.content.trades.find((t) => t.id === g.trade)?.label.th ?? ''}`;
}

const goalSkill = (ctx: Ctx, ch: Character, g: Pick<LifeGoal, 'kind' | 'trade'>): number =>
  g.kind === 'shop' ? ch.skills['trade'] ?? 0
    : g.kind === 'trade' ? ch.skills[ctx.content.trades.find((t) => t.id === g.trade)?.skill ?? ''] ?? 0
    : 0;

/** โอกาสสำเร็จตอนครบกำหนด — แรงใจที่ใส่ระหว่างทาง (push) บวกเพิ่ม */
export function goalOdds(ctx: Ctx, ch: Character, g: Pick<LifeGoal, 'kind' | 'trade' | 'push'>): number {
  const D = LB(ctx).goals[g.kind];
  return Math.min(0.95, Math.max(0.05, D.odds + goalSkill(ctx, ch, g) * D.perSkill + g.push + perkSum(ch, 'goal')));
}

/** เป้าหมายที่ตั้งได้ตอนนี้ */
export function goalOffers(ctx: Ctx, ch: Character): GoalOffer[] {
  const G = LB(ctx).goals;
  const age = ageOf(ctx, ch);
  const money = purse(ctx, ch);
  const adult = age < LB(ctx).minAge ? `ต้องอายุ ${LB(ctx).minAge} ปีขึ้นไป` : ch.social.estate === 'monk' ? 'บวชอยู่' : ch.office ? 'รับราชการอยู่' : undefined;
  const poor = (n: number) => (money < n ? `ต้องมีเงิน ${n} ตำลึง` : undefined);
  const text = (kind: LifeGoal['kind'], cost: string) => `ราว ${G[kind].years} ปี · ${cost} · โอกาสสำเร็จราว ${Math.round(goalOdds(ctx, ch, { kind, push: 0 }) * 100)}%`;
  const out: GoalOffer[] = workTrades(ctx)
    .filter((t) => (ch.skills[t.skill] ?? 0) < t.work.minSkill && (!t.work.sex || t.work.sex === ch.sex))
    .map((t) => ({ id: `trade:${t.id}`, label: `ฝากตัวหัดเป็น${t.label.th}`, hint: text('trade', `ปีละ ${G.trade.cost} ตำลึง`), problem: adult ?? poor(G.trade.cost) }));
  for (const kid of livingChildren(ctx, ch)) {
    const a = ageOf(ctx, kid);
    if (kid.sex !== 'm' || a < LB(ctx).schoolAges[0] || a > LB(ctx).schoolAges[1] || kid.householdId !== ch.householdId) continue;
    out.push({ id: `school:${kid.id}`, label: `ส่ง${kid.name}ไปเรียนหนังสือที่วัด`, hint: text('school', `ปีละ ${G.school.cost} ตำลึง`), problem: poor(G.school.cost) });
  }
  out.push({ id: 'shop', label: 'ลงทุนตั้งแพค้าขาย', hint: text('shop', `ลงทุน ${G.shop.cost} ตำลึง ล้มแล้วทุนหาย`), problem: adult ?? poor(G.shop.cost) });
  return out;
}

export function startGoal(ctx: Ctx, ch: Character, id: string): string {
  if (ch.goal) throw new Error('มีเป้าหมายที่ทำอยู่แล้ว');
  const offer = goalOffers(ctx, ch).find((o) => o.id === id);
  if (!offer) throw new Error('ตั้งเป้าหมายนี้ไม่ได้');
  if (offer.problem) throw new Error(offer.problem);
  const [kind, ref] = id.split(':') as [LifeGoal['kind'], string | undefined];
  const D = LB(ctx).goals[kind];
  spend(ctx, ch, D.cost);
  const day = ctx.state.meta.day;
  ch.goal = {
    kind, startDay: day, dueDay: day + D.years * 365, push: 0,
    ...(kind === 'trade' ? { trade: ref! } : {}), ...(kind === 'school' ? { childId: ref as CharacterId } : {}),
  };
  return `${ch.name}ตั้งใจจะ${offer.label.replace(/^ลงทุน/, '')} จ่ายไป ${D.cost} ตำลึง`;
}

export function dropGoal(ctx: Ctx, ch: Character): string {
  const title = ch.goal ? goalTitle(ctx, ch.goal) : '';
  delete ch.goal;
  return `${ch.name}เลิกล้มเรื่อง${title}`;
}

/** ผลของตัวเลือกใน goal.* (effect op goal) */
export function goalEffect(ctx: Ctx, ch: Character, action: 'push' | 'drop' | 'retry'): string | null {
  const L = LB(ctx);
  if (!ch.goal) return null;
  if (action === 'push') {
    ch.goal.push += L.push;
    return null;
  }
  if (action === 'drop') return dropGoal(ctx, ch);
  ch.goal.dueDay = ctx.state.meta.day + 365; // ลองอีกปีเดียว ไม่ต้องเริ่มใหม่ทั้งหมด
  ch.goal.asked = true;
  return `${ch.name}ขอเวลาอีกปีหนึ่ง`;
}

function succeed(ctx: Ctx, ch: Character, g: LifeGoal): void {
  const L = LB(ctx);
  if (g.kind === 'school') {
    const kid = childOf(ctx, g);
    if (kid) kid.skills['literacy'] = Math.min(100, (kid.skills['literacy'] ?? 0) + L.schoolLiteracy);
    return;
  }
  const t = must(workTrades(ctx).find((x) => x.id === (g.kind === 'shop' ? 'boat_trader' : g.trade)), 'goal trade');
  ch.skills[t.skill] = Math.max(ch.skills[t.skill] ?? 0, t.work.minSkill + L.goalSkillBonus);
  if (!ch.office) ch.occupation = t.id;
  if (g.kind === 'shop') ch.social.wealth += L.shopReturn;
}

/** ปีละครั้ง: จ่ายค่าเล่าเรียน เจออุปสรรค หรือครบกำหนดแล้วรู้ผล */
export function goalYearEvent(ctx: Ctx): PreparedEvent | null {
  const ch = ctx.state.characters[ctx.state.meta.playerCharacterId];
  const g = ch?.goal;
  if (!ch || !isAlive(ch) || !g) return null;
  const L = LB(ctx);
  const D = L.goals[g.kind];
  const day = ctx.state.meta.day;
  const say = (id: string) => prepareEvent(ctx, id, { actor: ch.id }, { goal: goalTitle(ctx, g) as TagId });
  if (g.kind === 'school' && !isAlive(childOf(ctx, g))) {
    delete ch.goal;
    return null;
  }
  if (day >= g.dueDay) {
    if (ctx.rng.chance(goalOdds(ctx, ch, g))) {
      const done = say(`goal.${g.kind}_done`);
      succeed(ctx, ch, g);
      delete ch.goal;
      return done;
    }
    // ยังไม่สำเร็จ: ครั้งแรกขอเวลาเพิ่มได้ปีหนึ่ง ครั้งที่สองจบ
    if (!g.asked) return say('goal.failed');
    const last = say('goal.failed_last');
    delete ch.goal;
    return last;
  }
  if (day - g.startDay < 180) return null; // เพิ่งเริ่มปีนี้
  if (g.kind !== 'shop') spend(ctx, ch, D.cost);
  return ctx.rng.chance(L.setbackChance) ? say('goal.setback') : null;
}

// ---- ข่าวตามระยะ -----------------------------------------------------------

/** วันที่ข่าวจากเมืองหลวงใช้กว่าจะถึงเมืองที่ผู้เล่นอยู่ (0 = อยู่ในเมืองหลวง) */
export function newsDelay(ctx: Ctx, at: PlaceId): number {
  const from = capitalAt(ctx);
  if (at === from) return 0;
  return Math.ceil(Math.max(1, findTrips(ctx, from, at)[0]?.days ?? LB(ctx).newsMaxDays));
}

/** ข่าวที่เดินทางมาถึงวันนี้ */
export function newsArriving(ctx: Ctx): NonNullable<Ctx['state']['meta']['news']> {
  const all = ctx.state.meta.news ?? [];
  const due = all.filter((n) => n.day <= ctx.state.meta.day);
  if (due.length) {
    const rest = all.filter((n) => n.day > ctx.state.meta.day);
    if (rest.length) ctx.state.meta.news = rest;
    else delete ctx.state.meta.news;
  }
  return due;
}
