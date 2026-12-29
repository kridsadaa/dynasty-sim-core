import { ageOf, isAlive, must, type Ctx } from '../core/ctx';
import { DAYS_PER_YEAR } from '../core/calendar';
import type { Character, Household, HouseholdId, SlaveCare, SlaveTask } from '../core/types';
import { purse, spend } from './marriage';
import { houseEconomy } from './livelihood';
import { perkSum } from './perks';
import { hasPerk, legacyLevel } from './skills';
import { practice } from './skillxp';
import { institutionActive } from './eras';
import { bandEffects, easeStress } from './stress';
import { crowdYear, ownPlots } from './branching';
import { boardCost, growProblem, grown, houseName, houseSettles, isHut, lostRoom, salvage, sheltered } from './house';

// ============================================================================
// เรือน ที่ดิน และบ่าวไพร่
//
//  ขนาดเรือน (tier 1..4): กำหนดความจุคนในเรือน หากคนเกินความจุเรือนจะแออัด (หนักใจง่าย) และรับเมียเข้าเรือนเพิ่มไม่ได้จนกว่าจะขยายเรือน
//  ที่นาและสวน (land): สร้างผลผลิตรายเดือน ซื้อเพิ่มได้ แต่ต้องมีคนทำ — เกินแรงคนในเรือนกับทาสที่ทำนาก็ต้องแบ่งข้าวให้คนอื่นทำ (landHands)
//  งานทาส (slaveTask): ทำนาทำสวน (เน้นรายได้) · รับใช้ในเรือน (ลดค่ากินอยู่/คลายใจหนัก) · เฝ้ายามคุ้มเรือน (กันทาสหนี/เสริมบารมี)
// ============================================================================

export const CARE_TH: Record<SlaveCare, string> = { stingy: 'ตระหนี่', normal: 'ตามสมควร', generous: 'ใจกว้าง' };
export const SLAVE_TASK_TH: Record<SlaveTask, { label: string; note: string }> = {
  farm: { label: 'ทำนาทำสวน', note: 'ทาสทุ่มแรงทำนาและสวนผลไม้ ได้เงินเข้าเรือนเต็มเม็ดเต็มหน่วย ทุก 3 คนทำนาของเรือนได้เองอีกแปลง' },
  house: { label: 'รับใช้ในเรือน', note: 'แบ่งทาสมาดูแลงานบ้าน ลดค่ากินอยู่ลง 25% และคนในเรือนสบายใจขึ้น' },
  guard: { label: 'เฝ้ายามคุ้มเรือน', note: 'จัดเวรเฝ้ารั้วเรือนและดูแลระเบียบ โอกาสทาสหนีลดลงครึ่งหนึ่งและได้หน้าตา' },
};

export interface HouseTierDef {
  tier: number;
  name: string;
  capacity: number;
  cost: number;
  desc: string;
}

export const HOUSE_TIERS: HouseTierDef[] = [
  { tier: 1, name: 'เรือนฝากระดาน', capacity: 8, cost: 0, desc: 'เรือนพักอาศัยขนาดย่อม มีชานพักและเรือนครัวพออยู่กันในครอบครัว' },
  { tier: 2, name: 'เรือนเครื่องสับมีชานแล่น', capacity: 12, cost: 25, desc: 'ขยายชานเรือนและต่อเติมห้องนอน รองรับลูกหลานและบริวารได้มากขึ้น' },
  { tier: 3, name: 'เรือนหมู่คหบดี', capacity: 17, cost: 50, desc: 'ปลูกเรือนลูกและเรือนขวางเพิ่มในรั้วเดียวกัน กว้างขวางเป็นสัดส่วน' },
  { tier: 4, name: 'เรือนใหญ่ขุนนาง', capacity: 24, cost: 90, desc: 'เรือนหมู่ขนาดใหญ่ มีเรือนประธาน เรือนลูก เรือนครัว และเรือนบ่าวครบครัน' },
];

export const LAND_BASE_COST = 20;
export const LAND_YEARLY_YIELD = 4;

export function houseTierOf(hh: Household): HouseTierDef {
  const t = Math.max(1, Math.min(HOUSE_TIERS.length, hh.tier ?? 1));
  return HOUSE_TIERS[t - 1]!;
}

export function houseMembersCount(ctx: Ctx, hh: Household): number {
  return hh.memberIds.filter((id) => isAlive(ctx.state.characters[id])).length;
}

export function houseCapacity(ctx: Ctx, hh: Household): number {
  const head = ctx.state.characters[hh.headId];
  let cap = houseTierOf(hh).capacity;
  if (hasPerk(head, 'stewardship_3')) cap += 3;
  if (legacyLevel(ctx, head, 'wealth') >= 4) cap += 4;
  return cap - lostRoom(ctx, hh, cap);
}

export function houseDiscountFactor(ctx: Ctx, ch: Character | undefined): number {
  let factor = 1;
  if (hasPerk(ch, 'stewardship_1')) factor *= 0.8;
  factor *= 1 - perkSum(ch, 'buildCost');
  if (legacyLevel(ctx, ch, 'wealth') >= 3) factor *= 0.8;
  return factor;
}

export function expandHouseCost(ctx: Ctx, hh: Household): number | null {
  const cur = hh.tier ?? 1;
  const next = HOUSE_TIERS.find((t) => t.tier === cur + 1);
  if (!next) return null;
  const head = ctx.state.characters[hh.headId];
  // จากเรือนเครื่องผูกต้องปลูกหลังแรกด้วย · ที่เดิมหลังกรุงแตกถูกลงจนถึงขนาดเดิม (house.ts)
  return Math.max(5, Math.round(next.cost * ctx.content.balance.house.styles[hh.house?.style ?? 'thai'].price * houseDiscountFactor(ctx, head) * salvage(ctx, hh, next.tier)) + (isHut(hh) ? boardCost(ctx, hh) : 0));
}

/** ที่นาแปลงที่ N ราคาแพงขึ้นเรื่อยๆ (เหลือที่ดีๆ ให้ซื้อน้อยลง) และจำกัดตามขนาดเรือนที่ดูแลไหว */
export function landCap(hh: Household): number {
  return 3 + 3 * houseTierOf(hh).tier;
}

export function landCost(ctx: Ctx, hh: Household): number {
  const head = ctx.state.characters[hh.headId];
  const extra = Math.max(0, landOf(ctx, hh) - 2);
  return Math.max(5, Math.round(LAND_BASE_COST * (1 + 0.2 * extra) * houseDiscountFactor(ctx, head)));
}

/** ทาสที่ทรัพย์ของหัวเรือนเลี้ยงไหว — เกินนี้รอบปีจะมีทาสไถ่ตัวออก จึงไม่ให้ซื้อเกิน */
export function slaveCapacity(ctx: Ctx, hh: Household): number {
  const B = ctx.content.balance.servants;
  const head = ctx.state.characters[hh.headId];
  return Math.min(B.maxSlaves, Math.floor((head?.social.wealth ?? 0) / B.wealthPerSlave));
}

export function landOf(ctx: Ctx, hh: Household): number {
  if (hh.land !== undefined) return hh.land;
  const head = ctx.state.characters[hh.headId];
  return head?.social.estate === 'noble' ? 2 : 1;
}

function retainersOf(ctx: Ctx, hh: Household) {
  return (hh.retainers ??= { that: 0, phrai: 0, loyalty: ctx.content.balance.servants.care.normal.loyalty });
}

/**
 * ใครทำนา: คนในเรือนทำเอง homePlots แปลง (มีผู้ใหญ่วัยทำงานหลายคนได้มากขึ้น — branching.ts ownPlots) · ทาสที่สั่งทำนาทุก slavesPerPlot คนทำได้อีกแปลง · ข้อตกลงเก่า (oldDealPlots) ยังได้เต็มอยู่ก่อน
 * ที่เหลือ (shared) ให้คนอื่นทำแล้วแบ่งข้าวกัน เรือนได้ shareRate ของผลผลิต — ตัวเลขของเกม ไม่ใช่อัตราค่าเช่านาในเอกสาร
 */
export function landHands(ctx: Ctx, hh: Household, plots = landOf(ctx, hh)): { own: number; bySlaves: number; oldDeal: number; shared: number } {
  const B = ctx.content.balance.servants;
  const farmers = (hh.slaveTask ?? 'farm') === 'farm' ? hh.retainers?.that ?? 0 : 0;
  // แปลงที่เกินขนาดเรือนดูแลไม่ไหว แม้มีแรงคน (เรือนเล็กลงหลังกรุงแตกหรือย้ายเมือง)
  const near = Math.min(plots, landCap(hh));
  // เรือนที่ไม่มีลาน (เรือนแพ ห้องแถว) ไม่มีที่นวดข้าวตากข้าว ทำเองได้น้อยลง
  const own = Math.min(near, Math.max(0, ownPlots(ctx, hh) - (ctx.content.balance.house.styles[hh.house?.style ?? 'thai'].plots ?? 0)));
  const bySlaves = Math.min(near - own, Math.floor(farmers / B.slavesPerPlot));
  const oldDeal = Math.min(plots - own - bySlaves, hh.oldDealPlots ?? 0);
  return { own, bySlaves, oldDeal, shared: plots - own - bySlaves - oldDeal };
}

/** แรงใจของคนที่ช่วยกันทำงานในเรือน (อายุ 15–60) เฉลี่ย 0..1 — คนใจหนักทำงานได้น้อยลง */
export function houseSpirit(ctx: Ctx, hh: Household): number {
  const hands = hh.memberIds.map((id) => ctx.state.characters[id]).filter(isAlive).filter((c) => { const a = ageOf(ctx, c); return a >= 15 && a <= 60; });
  return hands.length ? hands.reduce((sum, c) => sum + bandEffects(ctx, c).work, 0) / hands.length : 1;
}

/** แปลงถัดไปจะเพิ่มเงินเข้าเรือนปีละเท่าไร ตามแรงคน ราคาข้าว และใจของคนในเรือนตอนนี้ — บอกก่อนซื้อ */
export function nextPlotYield(ctx: Ctx, hh: Household): number {
  const plots = landOf(ctx, hh);
  return 12 * (householdMonth(ctx, hh, plots + 1).landYield - householdMonth(ctx, hh, plots).landYield);
}

/** ค่าใช้จ่ายและรายได้ของเรือนต่อเดือน (ตำลึง) */
export function householdMonth(ctx: Ctx, hh: Household, plots = landOf(ctx, hh)): { upkeep: number; slaveCost: number; slaveYield: number; landYield: number; phraiGifts: number } {
  const B = ctx.content.balance.servants;
  const head = ctx.state.characters[hh.headId];
  const r = hh.retainers;
  const care = B.care[hh.care ?? 'normal'];
  const task = hh.slaveTask ?? 'farm';
  const members = houseMembersCount(ctx, hh);
  const loyalty = r?.loyalty ?? care.loyalty;

  let upkeepFactor = 1;
  if (task === 'house' && (r?.that ?? 0) > 0) upkeepFactor *= 0.75;
  if (hasPerk(head, 'stewardship_3')) upkeepFactor *= 0.8;

  let slaveWorkFactor = task === 'farm' ? 1 : 0.55;
  if (hasPerk(head, 'stewardship_2')) slaveWorkFactor *= 1.25;

  let landFactor = 1;
  if (hasPerk(head, 'stewardship_4')) landFactor *= 1.25;
  if (legacyLevel(ctx, head, 'wealth') >= 1) landFactor *= 1.2;

  const eco = houseEconomy(ctx, hh); // ราคาข้าวปีนี้ (livelihood.ts)
  const land = landHands(ctx, hh, plots);
  return {
    upkeep: (members * (B.memberUpkeep[head?.social.estate ?? 'phrai_som'] ?? 0) * upkeepFactor * eco.upkeep) / 12,
    slaveCost: ((r?.that ?? 0) * care.cost) / 12,
    // ทาสที่รักนายทำงานเต็มมือ — ใจไม่อยู่กับงานก็ได้ครึ่งเดียว
    slaveYield: ((r?.that ?? 0) * B.slaveYield * care.work * slaveWorkFactor * (0.5 + loyalty)) / 12,
    landYield: ((plots - land.shared * (1 - B.shareRate)) * LAND_YEARLY_YIELD * landFactor * houseSpirit(ctx, hh) * eco.land) / 12,
    phraiGifts: ((r?.phrai ?? 0) * B.phraiGift) / 12,
  };
}

/** ทุก 30 วัน: จ่ายค่ากินอยู่ ค่าเลี้ยงทาส รับเงินจากงานของทาส ที่นา และของกำนัลจากไพร่ */
export function householdMonthTick(ctx: Ctx, householdId: HouseholdId): void {
  const hh = must(ctx.state.households[householdId], householdId);
  const head = ctx.state.characters[hh.headId];
  if (!isAlive(head)) return;
  const m = householdMonth(ctx, hh);
  head.social.wealth += m.slaveYield + m.landYield + m.phraiGifts;
  spend(ctx, head, m.upkeep + m.slaveCost);
}

/** ขยายเรือนขึ้นอีกขั้น */
export function expandHousehold(ctx: Ctx, me: Character): string {
  const hh = canManage(ctx, me);
  if (!hh) throw new Error('ต้องเป็นหัวเรือนหรือแม่เรือนจึงจะขยายเรือนได้');
  const problem = growProblem(ctx, hh);
  if (problem) throw new Error(problem);
  const cost = expandHouseCost(ctx, hh)!;
  if (purse(ctx, me) < cost) throw new Error(`เงินในเรือนไม่พอ (ต้องใช้ ${cost} ตำลึง)`);
  spend(ctx, me, cost);
  const from = houseTierOf(hh).tier;
  hh.tier = from + 1;
  grown(ctx, hh, from);
  practice(ctx, me, 'stewardship', ctx.content.balance.skills.practiceAct);
  return `${me.name}ปลูกขยายเรือนเป็น "${houseName(hh)}" จ่ายไป ${cost} ตำลึง (รองรับคนในเรือนได้ ${houseCapacity(ctx, hh)} คน)`;
}

/** ซื้อที่นาและสวนเพิ่มให้เรือน */
export function buyHouseholdLand(ctx: Ctx, me: Character): string {
  const hh = canManage(ctx, me);
  if (!hh) throw new Error('ต้องเป็นหัวเรือนหรือแม่เรือนจึงจะซื้อที่นาได้');
  if (landOf(ctx, hh) >= landCap(hh)) throw new Error('เรือนขนาดนี้ดูแลที่นาได้ไม่เกิน ' + landCap(hh) + ' แปลง ต้องขยายเรือนก่อน');
  const cost = landCost(ctx, hh);
  if (purse(ctx, me) < cost) throw new Error(`เงินในเรือนไม่พอ (ต้องใช้ ${cost} ตำลึง)`);
  spend(ctx, me, cost);
  hh.land = landOf(ctx, hh) + 1;
  practice(ctx, me, 'stewardship', ctx.content.balance.skills.practiceAct);
  return `${me.name}ซื้อที่นาและสวนเพิ่มอีก 1 แปลง เป็นเงิน ${cost} ตำลึง (รวมมีที่ดิน ${hh.land} แปลง)`;
}

/** ปล่อยทุกคนในเรือนเป็นไทวันนี้ (op freeSlaves) — บุญ/บารมีอยู่ในผลของตัวเลือก */
export function freeAllSlaves(ctx: Ctx, me: Character): string | null {
  const hh = me.householdId ? ctx.state.households[me.householdId] : undefined;
  const n = hh?.retainers?.that ?? 0;
  if (!hh?.retainers || !n) return null;
  hh.retainers.that = 0;
  hh.lastFreedDay = ctx.state.meta.day;
  return `ทาส ${n} คนในเรือนพ้นค่าตัวเป็นไททั้งหมด`;
}

/**
 * หลังเลิกทาส (institutions.slavery หมด): คนที่ยังมีฐานะทาสนับเป็นไท — ปีละครั้งก่อนรอบเรือน
 * ชาวบ้านที่รู้จักในฐานะ "บ้านทาส" เปลี่ยนเป็นอาชีพไพร่ที่พบมากสุด ข้อความจะได้ไม่เรียกว่าทาสอีก
 */
export function endSlaveEstate(ctx: Ctx): void {
  if (institutionActive(ctx, 'slavery')) return;
  const free = [...ctx.content.trades].filter((t) => t.estate === 'phrai_som').sort((a, b) => b.weight - a.weight)[0];
  for (const ch of Object.values(ctx.state.characters)) {
    if (ch.social.estate !== 'that' || !isAlive(ch)) continue;
    ch.social.estate = 'phrai_som';
    if (ch.local && free) ch.local.trade = free.id;
  }
}

/** ไถ่ทาสเพิ่มเข้าเรือน 1 คน */
export function buyHouseholdSlave(ctx: Ctx, me: Character): string {
  const hh = canManage(ctx, me);
  if (!hh) throw new Error('ต้องเป็นหัวเรือนหรือแม่เรือน');
  const B = ctx.content.balance.servants;
  const r = retainersOf(ctx, hh);
  if (!institutionActive(ctx, 'slavery')) throw new Error('กฎหมายห้ามเอาคนมาเป็นทาสแล้ว');
  if (r.that >= B.maxSlaves) throw new Error('มีทาสในเรือนมากพอแล้ว');
  if (r.that >= slaveCapacity(ctx, hh)) throw new Error('ทรัพย์ของหัวเรือนเลี้ยงทาสเพิ่มไม่ไหว (ทาสจะไถ่ตัวออกไปเอง)');
  if (purse(ctx, me) < B.slavePrice) throw new Error(`เงินไม่พอค่าไถ่ทาส (${B.slavePrice} ตำลึง)`);
  spend(ctx, me, B.slavePrice);
  r.that++;
  return `${me.name}ไถ่ทาสเข้าเรือนเพิ่ม 1 คน เป็นเงิน ${B.slavePrice} ตำลึง (รวมมีทาส ${r.that} คน)`;
}

/** ปล่อยทาสให้เป็นไท 1 คน ได้บุญและบารมีตระกูล */
export function freeHouseholdSlave(ctx: Ctx, me: Character): string {
  const hh = canManage(ctx, me);
  if (!hh) throw new Error('ต้องเป็นหัวเรือนหรือแม่เรือน');
  const r = retainersOf(ctx, hh);
  if (r.that <= 0) throw new Error('ไม่มีทาสในเรือน');
  // ปล่อยทาสเพื่อเก็บบุญได้ปีละครั้ง — ปล่อยถี่ไม่ได้บุญเพิ่ม
  if (hh.lastFreedDay !== undefined && ctx.state.meta.day - hh.lastFreedDay < DAYS_PER_YEAR) {
    throw new Error('เพิ่งปล่อยทาสไปไม่ถึงปี รออีกสักพักจึงจะปล่อยคนต่อไปได้');
  }
  hh.lastFreedDay = ctx.state.meta.day;
  r.that--;
  me.merit += 3;
  const dyn = me.dynastyId ? ctx.state.dynasties[me.dynastyId] : undefined;
  if (dyn) dyn.prestige += 0.5;
  return `${me.name}ปล่อยทาสให้พ้นค่าตัวเป็นไท 1 คน ได้บุญกุศลใหญ่ (เหลือทาส ${r.that} คน)`;
}

export function servantsYearTick(ctx: Ctx, householdId: HouseholdId): string[] {
  const B = ctx.content.balance.servants;
  const hh = must(ctx.state.households[householdId], householdId);
  const head = ctx.state.characters[hh.headId];
  if (!isAlive(head)) return [];
  const log: string[] = [];
  // เซฟเก่า: คนทำนาเดิมทยอยขอแบ่งข้าวปีละแปลง ไม่ให้รายได้หายไปในวันเดียว
  houseSettles(ctx, hh);
  if (hh.oldDealPlots && !sheltered(ctx, hh)) {
    if (hh.oldDealPlots === landOf(ctx, hh) - B.homePlots) log.push(`นาของเรือนมีมากกว่าแรงคนในเรือน ต่อไปนี้คนที่มาทำนาให้จะขอแบ่งข้าวกันทีละปีละแปลง`);
    hh.oldDealPlots--;
    if (!hh.oldDealPlots) delete hh.oldDealPlots;
  }
  const care = B.care[hh.care ?? 'normal'];
  // ชั้นยุค: เลิกทาส/เลิกเกณฑ์ไพร่แล้วไม่ได้บ่าวไพร่เพิ่ม และที่มีอยู่พ้นไป (rules.json › institutions, docs/design-2453.md)
  const keepsSlaves = B.estates.includes(head.social.estate) && institutionActive(ctx, 'slavery');
  const wantThat = keepsSlaves ? Math.min(B.maxSlaves, Math.floor(head.social.wealth / B.wealthPerSlave)) : 0;
  const wantPhrai = institutionActive(ctx, 'corvee') ? Math.min(B.maxPhrai, Math.floor(head.social.sakdina / B.sakdinaPerPhrai)) : 0;
  // เรือนที่มีอยู่ก่อนระบบนี้ (ฉากเริ่ม เซฟเก่า) — มีบ่าวไพร่ตามฐานะอยู่แล้ว ไม่ต้องค่อยๆ ได้มา
  if (!hh.retainers) {
    // เรือนที่เพิ่งตั้งไม่ได้ทาสฟรีตามเงินที่ถือ (แยกเรือนแล้วได้ทาสสิบกว่าคนเปล่าๆ)
    const start = hh.foundedDay === undefined ? wantThat : Math.min(wantThat, ctx.content.balance.household.startSlaves);
    hh.retainers = { that: start, phrai: wantPhrai, loyalty: care.loyalty };
    return log;
  }
  const r = retainersOf(ctx, hh);
  // พ.ร.บ. ทาส ร.ศ. 124: ลดค่าตัวเดือนละ 4 บาท (1 ตำลึง) — ค่าตัวในเกมหมดภายในปีเดียว จึงพ้นทั้งเรือนตอนขึ้นปีถัดไป
  if (r.that && !institutionActive(ctx, 'slavery')) {
    log.push(`ค่าตัวทาสในเรือน${head.name}ลดจนหมดตามกฎหมาย ${r.that} คนเป็นไท บางคนไปหากินเอง บางคนยังปลูกกระท่อมอยู่ท้ายสวน`);
    r.that = 0;
  }
  if (r.phrai && !institutionActive(ctx, 'corvee')) {
    log.push(`เลิกสังกัดมูลนายแล้ว ไพร่ ${r.phrai} คนพ้นจาก${head.name} ของกำนัลประจำปีหมดไปด้วย`);
    r.phrai = 0;
  }
  const targetLoyalty = Math.min(1, care.loyalty + (legacyLevel(ctx, head, 'wealth') >= 2 ? 0.12 : 0));
  r.loyalty += (targetLoyalty - r.loyalty) * B.loyaltyDrift;

  let fleeMul = 1;
  if (hh.slaveTask === 'guard') fleeMul *= 0.5;
  if (hasPerk(head, 'stewardship_2')) fleeMul *= 0.5;
  if (legacyLevel(ctx, head, 'wealth') >= 2) fleeMul *= 0.5;

  // ป่วยตาย และหนีไปพึ่งนายอื่น — ทาสที่ใจไม่อยู่กับนายหนีง่าย
  let died = 0;
  let fled = 0;
  for (let i = 0; i < r.that; i++) {
    if (ctx.rng.chance(care.death)) died++;
    else if (ctx.rng.chance(B.fleeBase * (1 - r.loyalty) * 2 * fleeMul)) fled++;
  }
  r.that -= died + fled;
  if (died) log.push(`ทาสในเรือน${head.name}ป่วยตาย ${died} คน`);
  if (fled) log.push(`ทาส ${fled} คนหนีไปพึ่งนายอื่น${hh.care === 'stingy' ? ' ว่ากันว่าเพราะนายใจดำ' : ''}`);

  const recentlyFreed = hh.lastFreedDay !== undefined && ctx.state.meta.day - hh.lastFreedDay < 5 * DAYS_PER_YEAR;
  if (r.that < wantThat && !recentlyFreed && head.social.wealth >= B.slavePrice + B.wealthPerSlave) {
    r.that++;
    head.social.wealth -= B.slavePrice;
    log.push(`${head.name}ไถ่คนที่ขายตัวใช้หนี้มาเป็นทาสในเรือน ${B.slavePrice} ตำลึง (มีทาส ${r.that} คน)`);
  } else if (r.that > wantThat) {
    r.that--;
    log.push(r.that ? `ทาสคนหนึ่งไถ่ตัวออกไป เพราะเรือนเลี้ยงไม่ไหว (เหลือ ${r.that} คน)` : 'ทาสคนสุดท้ายไถ่ตัวออกไปแล้ว');
  }
  if (r.phrai < wantPhrai) {
    r.phrai++;
    if (r.phrai === 1 || r.phrai % 5 === 0) log.push(`มีไพร่มาฝากตัวอยู่ในสังกัด${head.name} (${r.phrai} คน)`);
  } else if (r.phrai > wantPhrai) {
    r.phrai--;
  }

  // เรือนคับแคบเกินความจุ → คนในเรือนอึดอัด หนักใจขึ้น; ถ้าแบ่งทาสรับใช้ในเรือน → คนในเรือนสบายใจขึ้น
  const members = houseMembersCount(ctx, hh);
  const cap = houseCapacity(ctx, hh);
  crowdYear(ctx, hh);
  if (members > cap && !sheltered(ctx, hh)) {
    if (hh.id === ctx.state.characters[ctx.state.meta.playerCharacterId]?.householdId) {
      log.push(`เรือนของ${head.name}คับแคบ (${members}/${cap} คน) — คนในเรือนอึดอัด ${houseTierOf(hh).tier < HOUSE_TIERS.length ? 'ควรขยายเรือนหรือปลูกเรือนแยก' : 'ควรปลูกเรือนแยก'}ให้ลูกหลาน`);
    }
  } else if (hh.slaveTask === 'house' && r.that > 0) {
    for (const id of hh.memberIds) {
      const m = ctx.state.characters[id];
      if (isAlive(m)) easeStress(ctx, m, 0.03);
    }
  }

  // ชาวบ้านพูดถึงนายที่ดูแลคนในเรือน — ใจกว้างได้บุญ ตระหนี่เสียหน้า
  if (r.that) {
    head.merit += care.merit;
    const dyn = head.dynastyId ? ctx.state.dynasties[head.dynastyId] : undefined;
    if (dyn) dyn.prestige += care.prestige + (hh.slaveTask === 'guard' ? 0.2 : 0);
  }
  return log;
}

/** ใจของทาสเป็นคำ */
export function loyaltyText(v: number): string {
  return v >= 0.7 ? 'รักนาย' : v >= 0.45 ? 'ทำงานตามหน้าที่' : v >= 0.25 ? 'ไม่เต็มใจ' : 'คิดหนี';
}

/** "ทาส 4 · ไพร่ในสังกัด 2" — ไม่มีใครคืนค่าว่าง */
export function servantsText(ctx: Ctx, householdId: HouseholdId): string {
  const r = ctx.state.households[householdId]?.retainers;
  return [r?.that ? `ทาส ${r.that}` : '', r?.phrai ? `ไพร่ในสังกัด ${r.phrai}` : ''].filter(Boolean).join(' · ');
}

/** ผู้เล่นตั้งการดูแลได้ถ้าเป็นหัวเรือน หรือเมีย/ผัวของหัวเรือนที่อยู่เรือนเดียวกัน (แม่เรือนดูแลบ่าวไพร่) */
export function canManage(ctx: Ctx, ch: Character): Household | undefined {
  const hh = ch.householdId ? ctx.state.households[ch.householdId] : undefined;
  if (!hh) return undefined;
  if (hh.headId === ch.id) return hh;
  const head = ctx.state.characters[hh.headId];
  const node = ctx.state.familyNodes[ch.familyNodeId];
  return head && node?.spouseIds.includes(head.familyNodeId) ? hh : undefined;
}
