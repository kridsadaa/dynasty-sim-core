import { ageOf, dayOfYear, isAlive, yearOf, type Ctx } from '../core/ctx';
import { DAYS_PER_YEAR, yearsToDays } from '../core/calendar';
import type { Character, CharacterId, FamilyNodeId, HouseAction, Household, HouseholdId, PlaceId } from '../core/types';
import { setRelation } from './acquaintance';
import { seriousWound } from './body';
import { createHousehold, joinHousehold, livingChildren, livingParents, pickCaregiverChild } from './factory';
import { awaitsPlayer, growProblem, grown, headSettles, houseName, houseValue, isHut, plantIfHut, saleOf, sheltered, stateOf } from './house';
import { npcStyle } from './houseStyle';
import { purse, spend } from './marriage';
import { refugeOf } from './places';
import { canManage, expandHousehold, expandHouseCost, HOUSE_TIERS, houseCapacity, houseDiscountFactor, houseMembersCount, landOf } from './servants';
import { addStress, easeStress } from './stress';
import { besieged } from './war';
import { whereabouts } from './whereabouts';
import { adjustBond, bond } from './will';
import { addPrestige, dynastyOf } from './prestige';

// ============================================================================
// ครอบครัวในเรือนและการแยกเรือน (PLAN 18b ขั้น 4, docs/design-household.md) — ตัวเลขเป็นของเกม (balance.household) ไม่ใช่หลักฐาน
//
//  unitsOf(เรือน) ──► ครอบครัวย่อย: คู่ที่แต่งแล้วหรือม่ายที่มีลูก + ลูกที่ยังไม่มีคู่ + พ่อแม่ม่ายที่ไม่เหลือใคร
//  staysWhy ──► ใครไม่แยกเอง: คนอยู่ดูแลหัวเรือน · ผู้นำตระกูล · ผู้เล่น · ยังไม่ถึงคราว
//  branchYearTick (1 ม.ค.) ──► ใครถึงคราวแยก ปีละไม่กี่ครอบครัว ไม่ใช้ลูกเต๋า · คนแก่ที่ไม่เหลือใครมีลูกหลานกลับมาดูแล
//  ผู้เล่น: buildFor (ปลูกเรือนให้) · sendAway · askStay · setKeeper · leaveHome · visitBranch · askBranch
//    แต่ละอย่างมี ...Problem ที่ปุ่ม ตัวเลือกของเหตุการณ์ และการทำจริงถามตัวเดียวกัน
//  ที่นาที่แบ่งไปแล้วเป็นของเรือนใหม่ ไม่มีทางเอากลับ จึงย้ายเข้าออกเพื่อเลี่ยงส่วนแบ่งข้าวไม่ได้
// ============================================================================

const H = (ctx: Ctx) => ctx.content.balance.household;
const node = (ctx: Ctx, c: Character) => ctx.state.familyNodes[c.familyNodeId];
const members = (ctx: Ctx, hh: Household) => hh.memberIds.map((id) => ctx.state.characters[id]).filter(isAlive);
const spousesAt = (ctx: Ctx, c: Character, hh: Household): Character[] =>
  (node(ctx, c)?.spouseIds ?? []).map((n) => ctx.state.familyNodes[n]?.characterId).map((id) => (id ? ctx.state.characters[id] : undefined))
    .filter(isAlive).filter((s) => s.householdId === hh.id);
const kidsAt = (ctx: Ctx, c: Character, hh: Household) => livingChildren(ctx, c).filter((k) => k.householdId === hh.id);

/** ห่างจากหัวเรือนกี่ขั้น (พ่อแม่ ลูก คู่) */
function distances(ctx: Ctx, from: FamilyNodeId): Map<string, number> {
  const N = ctx.state.familyNodes;
  const out = new Map<string, number>([[from, 0]]);
  const q = [from];
  for (let i = 0; i < q.length; i++) {
    const n = N[q[i]!]; if (!n) continue;
    const d = out.get(q[i]!)! + 1;
    if (d > 8) continue;
    for (const x of [n.fatherId, n.motherId, ...n.childIds, ...n.spouseIds]) if (x && !out.has(x)) { out.set(x, d); q.push(x); }
  }
  return out;
}

function ancestors(ctx: Ctx, c: Character): Set<string> {
  const out = new Set<string>();
  const stack = [c];
  while (stack.length) for (const p of livingParents(ctx, stack.pop()!)) if (!out.has(p.id)) { out.add(p.id); stack.push(p); }
  return out;
}

/** คนที่อยู่ดูแลหัวเรือน: คนที่ผู้เล่นเลือกไว้ → ลูกตามกติกาเดิม (ลูกสาวคนสุดท้องก่อน) → ผู้สืบสายเลือดที่ใกล้ที่สุดในเรือน */
export function keeperOf(ctx: Ctx, hh: Household): Character | undefined {
  const head = ctx.state.characters[hh.headId];
  if (!isAlive(head)) return undefined;
  const chosen = hh.keeperId ? ctx.state.characters[hh.keeperId] : undefined;
  if (isAlive(chosen) && chosen.householdId === hh.id) return chosen;
  const kids = kidsAt(ctx, head, hh);
  if (kids.length) return pickCaregiverChild(kids);
  const dist = distances(ctx, head.familyNodeId);
  const up = ancestors(ctx, head);
  const mates = new Set(spousesAt(ctx, head, hh).map((s) => s.id));
  const rest = members(ctx, hh).filter((c) => c !== head && !mates.has(c.id) && !up.has(c.id) && c.dynastyId && c.dynastyId === (head.dynastyId ?? c.dynastyId));
  const near = Math.min(...rest.map((c) => dist.get(c.familyNodeId) ?? 99));
  return pickCaregiverChild(rest.filter((c) => (dist.get(c.familyNodeId) ?? 99) === near));
}

export interface Unit { root: Character; members: Character[]; distance: number; couple: boolean }

/** ครอบครัวย่อยในเรือนที่แยกออกไปได้ — ไม่รวมหัวเรือนกับคู่ และพ่อแม่ปู่ย่าของหัวเรือน */
export function unitsOf(ctx: Ctx, hh: Household): Unit[] {
  const head = ctx.state.characters[hh.headId];
  if (!isAlive(head)) return [];
  const fixed = new Set<string>([head.id, ...spousesAt(ctx, head, hh).map((s) => s.id), ...ancestors(ctx, head)]);
  const all = members(ctx, hh);
  const isRoot = (c: Character) => {
    if (fixed.has(c.id) || ageOf(ctx, c) < 15) return false;
    const mates = spousesAt(ctx, c, hh);
    if (mates.length) return c.dynastyId ? !(mates.some((m) => m.dynastyId) && c.sex === 'f') : !mates.some((m) => m.dynastyId) && c.sex === 'm';
    // ม่ายที่มีลูกอยู่ด้วย
    return (node(ctx, c)?.spouseIds.length ?? 0) > 0 && kidsAt(ctx, c, hh).length > 0;
  };
  const roots = all.filter(isRoot);
  if (!roots.length) return [];
  const dist = distances(ctx, head.familyNodeId);
  const units = roots.map((root) => {
    const got = new Map<string, Character>([[root.id, root]]);
    const mates = spousesAt(ctx, root, hh);
    for (const m of mates) got.set(m.id, m);
    const stack = [root, ...mates];
    while (stack.length) for (const k of kidsAt(ctx, stack.pop()!, hh)) {
      if (got.has(k.id) || fixed.has(k.id)) continue;
      // ลูกที่มีคู่อยู่ในเรือนเป็นครอบครัวของเขาเอง · ลูกม่ายไปกับพ่อแม่
      if (spousesAt(ctx, k, hh).length) continue;
      got.set(k.id, k); stack.push(k);
    }
    // พ่อหรือแม่ม่ายที่ไม่เหลือลูกคนอื่นในเรือนไปด้วยกัน
    for (const c of [root, ...mates]) for (const p of livingParents(ctx, c)) {
      if (p.householdId !== hh.id || fixed.has(p.id) || got.has(p.id) || spousesAt(ctx, p, hh).length) continue;
      if (kidsAt(ctx, p, hh).every((k) => got.has(k.id))) got.set(p.id, p);
    }
    return { root, members: [...got.values()], distance: dist.get(root.familyNodeId) ?? 9, couple: mates.length > 0 };
  });
  // ม่ายที่ไปกับพ่อแม่หรือลูกอยู่แล้วไม่นับเป็นอีกครอบครัว — คนหนึ่งอยู่ได้ครอบครัวเดียว
  // ถ้าต่างฝ่ายต่างนับอีกฝ่ายไว้ ให้คนที่แก่กว่าเป็นหลัก
  const kept = units.filter((u) => u.couple || !units.some((o) => o !== u && o.members.includes(u.root)
    && (o.couple || !u.members.includes(o.root) || o.root.birthDay < u.root.birthDay)));
  // ลูกที่พ่อกับแม่ต่างมีคู่ใหม่ในเรือนเดียวกันไปกับครอบครัวแรก
  const taken = new Set<string>();
  for (const u of kept) {
    u.members = u.members.filter((m) => m === u.root || !taken.has(m.id));
    for (const m of u.members) taken.add(m.id);
  }
  return kept;
}

const nameOf = (ctx: Ctx, id: CharacterId | undefined) => (id ? ctx.state.characters[id] : undefined);
export const unitOf = (ctx: Ctx, hh: Household, rootId: CharacterId): Unit | undefined => unitsOf(ctx, hh).find((u) => u.root.id === rootId);
/** "จัน กับ มั่น" หรือ "จันและลูก" */
export function unitName(ctx: Ctx, hh: Household, u: Unit): string {
  const mates = spousesAt(ctx, u.root, hh);
  return mates.length ? `${u.root.name}กับ${mates.map((m) => m.name).join('และ')}` : `${u.root.name}และลูก`;
}

/** ส่วนที่เกินความจุ (ช่วงผ่อนผันหลังเสียเรือนไม่นับ) 0 = ไม่แน่น, 1 = คนเป็นสองเท่าของที่จุได้ */
export const crowding = (ctx: Ctx, hh: Household): number => sheltered(ctx, hh) ? 0 : Math.max(0, houseMembersCount(ctx, hh) / houseCapacity(ctx, hh) - 1);

/** ศึกประชิดกรุง เพิ่งเสียกรุง หรือหนีโรคอยู่ → ไม่มีใครปลูกเรือน */
export function noBuildingNow(ctx: Ctx, hh: Household): string | undefined {
  const day = ctx.state.meta.day;
  const y = yearOf(ctx, day);
  if (y === 2309 && hh.placeId === 'ayutthaya' && dayOfYear(ctx, day) >= 40) return 'กรุงถูกล้อมอยู่';
  if (y === 2310) return 'บ้านเมืองเพิ่งแตก ยังไม่มีใครปลูกเรือนได้';
  if (refugeOf(ctx, hh)) return 'หนีโรคมาอยู่ที่อื่น กลับเรือนก่อน';
  return undefined;
}

const pregnant = (ctx: Ctx, c: Character) => !!c.pregnancy || (c.pregnantUntilDay !== undefined && ctx.state.meta.day <= c.pregnantUntilDay);
/** ขนของย้ายเรือนตอนนี้ไม่ไหวเพราะอะไร */
export function unwell(ctx: Ctx, c: Character): string | undefined {
  if (pregnant(ctx, c)) return `${c.name}ท้องอยู่ รอคลอดก่อน`;
  if (c.illYear === yearOf(ctx, ctx.state.meta.day)) return `${c.name}ป่วยหนักอยู่`;
  if (c.woundIds.some((id) => ctx.state.wounds[id] && seriousWound(ctx.state.wounds[id]!))) return `แผลของ${c.name}ยังไม่หาย`;
  return undefined;
}

export function moveProblem(ctx: Ctx, hh: Household, u: Unit): string | undefined {
  const no = noBuildingNow(ctx, hh);
  if (no) return no;
  for (const c of u.members) {
    const why = unwell(ctx, c);
    if (why) return why;
  }
  return whereabouts(ctx, u.root) !== 'home' ? `${u.root.name}ไม่อยู่เรือน` : undefined;
}

const dynastyHead = (ctx: Ctx, c: Character) => !!c.dynastyId && ctx.state.dynasties[c.dynastyId]?.headNodeId === c.familyNodeId;
const isPlayer = (ctx: Ctx, c: Character) => c.id === ctx.state.meta.playerCharacterId;

export type StayReason = 'keeper' | 'heir' | 'player' | 'asked' | 'new';
/** ทำไมครอบครัวนี้ยังไม่แยกเอง (undefined = ถึงคราวแล้ว) */
export function staysWhy(ctx: Ctx, hh: Household, u: Unit, keeper: Character | null | undefined = keeperOf(ctx, hh), day = ctx.state.meta.day): StayReason | undefined {
  const has = (c: Character | null | undefined) => !!c && u.members.some((m) => m.id === c.id);
  if (keeper && has(keeper)) return 'keeper';
  // หัวเรือนสูงวัย: ลูกหนึ่งคนของคนที่อยู่ดูแลอยู่ต่อด้วย เรือนจึงมีสามรุ่นและไม่เหลือคนแก่คนเดียว
  const head = ctx.state.characters[hh.headId]!;
  if (keeper && ageOf(ctx, head) >= H(ctx).elderAge && has(pickCaregiverChild(kidsAt(ctx, keeper, hh)))) return 'keeper';
  if (u.members.some((m) => dynastyHead(ctx, m))) return 'heir';
  const due = u.root.moveOutDay === undefined || day >= u.root.moveOutDay;
  // ผู้เล่นที่เป็นลูกของหัวเรือนแยกเมื่อถึงวันนัด นอกนั้นให้เลือกเอง (leaveHome)
  if (u.members.some((m) => isPlayer(ctx, m)) && !(due && u.root.moveOutDay !== undefined && livingChildren(ctx, head).some((c) => c.id === u.root.id))) return 'player';
  return due ? undefined : u.root.askedStay ? 'asked' : 'new';
}

/** ย้ายครอบครัวนี้ไปเรือนใหม่ · ที่นาที่แบ่งให้หักจากเรือนเดิม */
export function foundBranch(ctx: Ctx, from: Household, u: Unit, o: { tier?: number; land?: number; town?: PlaceId; builtBy?: Character } = {}): Household {
  const S = ctx.state;
  const plots = landOf(ctx, from);
  const mine = nameOf(ctx, S.meta.playerCharacterId)?.householdId === from.id;
  const home = createHousehold(ctx, u.root);
  if (o.town) home.placeId = o.town;
  for (const m of u.members) if (m.id !== u.root.id) joinHousehold(ctx, m, home);
  home.branchOf = from.id;
  home.foundedDay = S.meta.day;
  if (o.builtBy) home.builtBy = o.builtBy.id;
  if (o.tier && o.tier > 1) home.tier = o.tier;
  if (o.land) {
    home.land = landOf(ctx, home) + o.land;
    from.land = plots - o.land;
  }
  for (const m of u.members) {
    delete m.moveOutDay;
    delete m.moveOutTown;
    delete m.askedStay;
  }
  if (mine) S.meta.branches = [...(S.meta.branches ?? []), { id: home.id, name: u.root.name, year: yearOf(ctx, S.meta.day) }].slice(-H(ctx).branchKeep);
  return home;
}

// ---- สิ่งที่ผู้เล่นสั่งได้ ----

/** หัวเรือนหรือคู่ของหัวเรือนจัดการเรื่องคนในเรือนได้ เฉพาะครอบครัวที่ไม่มีตัวผู้เล่นเอง */
function manageProblem(ctx: Ctx, me: Character, hh: Household, u: Unit): string | undefined {
  if (canManage(ctx, me)?.id !== hh.id) return 'ต้องเป็นหัวเรือนหรือแม่เรือน';
  if (whereabouts(ctx, me) !== 'home') return 'ไม่ได้อยู่เรือน';
  return u.members.some((m) => m.id === me.id) ? 'เป็นครอบครัวของเราเอง' : undefined;
}

/** ค่าปลูกเรือนให้: ฐาน + ค่าขยายทุกขั้นจนถึงขนาดที่เลือก */
export function buildCost(ctx: Ctx, me: Character, tier: number): number {
  const sum = H(ctx).buildCost + HOUSE_TIERS.filter((t) => t.tier > 1 && t.tier <= tier).reduce((n, t) => n + t.cost, 0);
  return Math.max(5, Math.round(sum * houseDiscountFactor(ctx, me)));
}

/** แบ่งที่นาให้ได้กี่แปลง — เรือนเดิมต้องเหลืออย่างน้อย keepLand */
export const spareLand = (ctx: Ctx, hh: Household): number => Math.max(0, Math.min(H(ctx).giveLandMax, landOf(ctx, hh) - H(ctx).keepLand));

export function buildProblem(ctx: Ctx, me: Character, hh: Household, u: Unit, tier = 1, land = 0): string | undefined {
  if (!Number.isInteger(tier) || tier < 1 || tier > H(ctx).buildTierMax || !Number.isInteger(land) || land < 0) return 'เลือกขนาดเรือนหรือที่นาไม่ถูกต้อง';
  return manageProblem(ctx, me, hh, u) ?? moveProblem(ctx, hh, u)
    ?? (land > spareLand(ctx, hh) ? 'ที่นาไม่พอแบ่ง' : purse(ctx, me) < buildCost(ctx, me, tier) ? 'เงินไม่พอ' : undefined);
}

/** ผลต่อใจของคนที่ได้เรือน — หน้าจอบอกจากค่านี้ด้วย */
export const buildGain = (ctx: Ctx, tier: number, land: number) => ({ affection: H(ctx).buildBond + H(ctx).buildBondTier * (tier - 1) + H(ctx).landBond * land, prestige: H(ctx).buildPrestige[tier - 1] ?? 0 });

export function buildFor(ctx: Ctx, me: Character, hh: Household, u: Unit, tier = 1, land = 0): string {
  const problem = buildProblem(ctx, me, hh, u, tier, land);
  if (problem) throw new Error(problem);
  const cost = buildCost(ctx, me, tier);
  const gain = buildGain(ctx, tier, land);
  const name = unitName(ctx, hh, u);
  spend(ctx, me, cost);
  foundBranch(ctx, hh, u, { tier, land, builtBy: me });
  adjustBond(ctx, u.root, me, 'affection', gain.affection);
  const cur = ctx.state.relations[`${u.root.id}|${me.id}|gratitude`]?.strength ?? 0;
  setRelation(ctx, u.root.id, me.id, 'gratitude', Math.min(1, cur + H(ctx).buildGratitude));
  addPrestige(ctx, dynastyOf(ctx, me), gain.prestige, 'house', `ปลูกเรือนให้${u.root.name}`);
  return `${me.name}ปลูก${HOUSE_TIERS[tier - 1]!.name}ให้${name} ใช้เงิน ${cost} ตำลึง${land ? ` แบ่งที่นาให้ ${land} แปลง` : ''} ย้ายไปอยู่กัน ${u.members.length} คน`;
}

export const sendProblem = (ctx: Ctx, me: Character, hh: Household, u: Unit): string | undefined => manageProblem(ctx, me, hh, u) ?? moveProblem(ctx, hh, u);
/** ให้ไปตั้งเรือนเอง ไม่ออกเงิน — ยังไม่ถึงคราวก็น้อยใจ */
export function sendAway(ctx: Ctx, me: Character, hh: Household, u: Unit): string {
  const problem = sendProblem(ctx, me, hh, u);
  if (problem) throw new Error(problem);
  const early = !!staysWhy(ctx, hh, u);
  const name = unitName(ctx, hh, u);
  foundBranch(ctx, hh, u);
  if (early) adjustBond(ctx, u.root, me, 'affection', -H(ctx).sendHurt);
  return `${me.name}ให้${name}ไปตั้งเรือนเอง${early ? ` ${u.root.name}น้อยใจอยู่บ้าง` : ''}`;
}

export function stayProblem(ctx: Ctx, me: Character, hh: Household, u: Unit): string | undefined {
  const why = staysWhy(ctx, hh, u);
  const left = u.root.askedStay ? (u.root.moveOutDay ?? 0) - ctx.state.meta.day : 0;
  return manageProblem(ctx, me, hh, u)
    ?? (why === 'keeper' || why === 'heir' ? 'อยู่ที่นี่อยู่แล้ว' : left > DAYS_PER_YEAR ? 'รับปากว่าจะอยู่ต่อแล้ว'
      : crowding(ctx, hh) > 0 ? 'เรือนแน่นเกินอยู่แล้ว' : whereabouts(ctx, u.root) !== 'home' ? `${u.root.name}ไม่อยู่เรือน`
        : bond(ctx, u.root, me, 'affection') < H(ctx).stayBond ? `${u.root.name}อยากมีเรือนของตัวเอง` : undefined);
}
/** ขอให้อยู่ต่ออีก stayYears ปี — ขอซ้ำแล้วเริ่มเบื่อ */
export function askStay(ctx: Ctx, me: Character, hh: Household, u: Unit): string {
  const problem = stayProblem(ctx, me, hh, u);
  if (problem) throw new Error(problem);
  const times = u.root.askedStay ?? 0;
  u.root.moveOutDay = ctx.state.meta.day + yearsToDays(H(ctx).stayYears);
  u.root.askedStay = times + 1;
  if (times) adjustBond(ctx, u.root, me, 'affection', -H(ctx).stayAgainHurt);
  return `${unitName(ctx, hh, u)}รับปากว่าจะอยู่ด้วยกันต่ออีก ${H(ctx).stayYears} ปี`;
}

export const keeperProblem = (ctx: Ctx, me: Character, hh: Household, u: Unit): string | undefined =>
  manageProblem(ctx, me, hh, u) ?? (keeperOf(ctx, hh)?.id === u.root.id ? 'เป็นคนอยู่ดูแลอยู่แล้ว' : undefined);
/** เลือกครอบครัวที่จะอยู่ดูแลหัวเรือนไปจนแก่ — ได้เรือนต่อเมื่อเป็นลูกของหัวเรือน (handover.ts) */
export function setKeeper(ctx: Ctx, me: Character, hh: Household, u: Unit): string {
  const problem = keeperProblem(ctx, me, hh, u);
  if (problem) throw new Error(problem);
  hh.keeperId = u.root.id;
  return `${me.name}ให้${unitName(ctx, hh, u)}อยู่ดูแลเรือนนี้ต่อไป`;
}

/** คนกลุ่มนี้ออกไปแล้ว คนสูงวัยคนไหนจะไม่เหลือคนวัยทำงานอยู่ด้วย */
export function leftAlone(ctx: Ctx, hh: Household, u: Pick<Unit, 'members'>): Character[] {
  const rest = members(ctx, hh).filter((c) => !u.members.includes(c));
  return rest.some((c) => working(ctx, c)) ? [] : rest.filter((c) => ageOf(ctx, c) >= H(ctx).elderAge);
}

/** ผู้เล่นที่ไม่ใช่หัวเรือนพาครอบครัวแยกออกไปเอง */
export function leaveHomeUnit(ctx: Ctx, me: Character): { hh: Household; u: Unit; problem?: string } | undefined {
  const hh = me.householdId ? ctx.state.households[me.householdId] : undefined;
  const u = hh && unitsOf(ctx, hh).find((x) => x.members.some((m) => m.id === me.id));
  if (!hh || !u || !(u.root.id === me.id || spousesAt(ctx, me, hh).some((s) => s.id === u.root.id))) return undefined;
  const problem = whereabouts(ctx, me) !== 'home' ? 'ไม่ได้อยู่เรือน' : moveProblem(ctx, hh, u);
  return { hh, u, ...(problem ? { problem } : {}) };
}
export function leaveHome(ctx: Ctx, me: Character): string {
  const x = leaveHomeUnit(ctx, me);
  if (!x || x.problem) throw new Error(x?.problem ?? 'แยกเรือนไม่ได้');
  foundBranch(ctx, x.hh, x.u);
  return `${me.name}พาครอบครัวแยกไปตั้งเรือนของตัวเอง ไปกัน ${x.u.members.length} คน`;
}

// ---- ตัวเลือกในเหตุการณ์ home.ask_leave / home.crowded_quarrel (op และเงื่อนไข 'house') ----

export function houseActProblem(ctx: Ctx, me: Character, root: Character | undefined, action: HouseAction): string | undefined {
  const hh = me.householdId ? ctx.state.households[me.householdId] : undefined;
  if (!hh) return 'ไม่มีเรือน';
  if (action === 'expand') {
    const cost = expandHouseCost(ctx, hh);
    return canManage(ctx, me)?.id !== hh.id ? 'ต้องเป็นหัวเรือนหรือแม่เรือน' : growProblem(ctx, hh) ?? (purse(ctx, me) < cost! ? 'เงินไม่พอ' : undefined);
  }
  const u = root && unitOf(ctx, hh, root.id);
  if (!u) return 'ไม่ได้อยู่เรือนเดียวกันแล้ว';
  return action === 'build' ? buildProblem(ctx, me, hh, u) : action === 'go' ? sendProblem(ctx, me, hh, u) : manageProblem(ctx, me, hh, u);
}
/** สถานะเปลี่ยนไปแล้วระหว่างที่คำถามค้างอยู่ → บอกเหตุแทนการทำ */
export function houseAct(ctx: Ctx, me: Character, root: Character, action: HouseAction): string {
  const problem = houseActProblem(ctx, me, root, action);
  if (problem) return `ทำไม่ได้แล้ว: ${problem}`;
  if (action === 'expand') return expandHousehold(ctx, me);
  const hh = ctx.state.households[me.householdId!]!;
  const u = unitOf(ctx, hh, root.id)!;
  if (action === 'build') return buildFor(ctx, me, hh, u);
  if (action === 'go') return sendAway(ctx, me, hh, u);
  u.root.moveOutDay = Math.max(u.root.moveOutDay ?? 0, ctx.state.meta.day + yearsToDays(H(ctx).waitYears));
  adjustBond(ctx, u.root, me, 'affection', -H(ctx).waitHurt);
  return `${unitName(ctx, hh, u)}ยอมอยู่ต่ออีก ${H(ctx).waitYears} ปี`;
}

// ---- เรือนที่แยกออกไปแล้ว ----

/** เรือนญาติที่แยกจากเรือนของผู้เล่น เรือนเดิมที่เรือนนี้แยกมา และเรือนที่ลูกเราไปอยู่ (ลูกชายที่ไปอยู่กับครอบครัวเมีย) ที่ยังมีคนอยู่ */
export function branchHouses(ctx: Ctx, me: Character): Household[] {
  const own = me.householdId ? ctx.state.households[me.householdId] : undefined;
  const ids = new Set<HouseholdId>([...(own?.branchOf ? [own.branchOf] : []), ...(ctx.state.meta.branches ?? []).map((b) => b.id),
    ...livingChildren(ctx, me).filter((c) => c.householdId && ageOf(ctx, c) >= 15).map((c) => c.householdId!)]);
  if (own) ids.delete(own.id);
  return [...ids].map((id) => ctx.state.households[id]).filter((h): h is Household => !!h && isAlive(ctx.state.characters[h.headId]));
}

const wait = (ctx: Ctx, me: Character, key: string, days: number, did: string): string | undefined => {
  const last = me.lastActs?.[key];
  const left = last === undefined ? 0 : last + days - ctx.state.meta.day;
  return left > 0 ? `${did} รออีกราว ${Math.max(1, Math.round(left / 30.4))} เดือน` : undefined;
};
const reach = (ctx: Ctx, me: Character, h: Household): string | undefined => {
  const own = me.householdId ? ctx.state.households[me.householdId] : undefined;
  return ageOf(ctx, me) < 12 ? 'ยังเด็กเกินไป' : whereabouts(ctx, me) !== 'home' || !own ? 'ไม่ได้อยู่เรือน' : besieged(ctx, me) ? 'กรุงถูกล้อมอยู่'
    : refugeOf(ctx, own) || refugeOf(ctx, h) ? 'ช่วงนี้หนีโรคกันอยู่' : own.placeId !== h.placeId ? 'อยู่คนละเมือง' : undefined;
};
export const visitProblem = (ctx: Ctx, me: Character, h: Household): string | undefined =>
  reach(ctx, me, h) ?? wait(ctx, me, `branch@${h.id}`, DAYS_PER_YEAR, 'เพิ่งไปมา') ?? (purse(ctx, me) < H(ctx).visitCost ? 'เงินไม่พอ' : undefined);
export function visitBranch(ctx: Ctx, me: Character, h: Household): string {
  const problem = visitProblem(ctx, me, h);
  if (problem) throw new Error(problem);
  const head = ctx.state.characters[h.headId]!;
  spend(ctx, me, H(ctx).visitCost);
  for (const c of members(ctx, h)) if (ageOf(ctx, c) >= 12) adjustBond(ctx, c, me, 'affection', H(ctx).visitBond);
  (me.lastActs ??= {})[`branch@${h.id}`] = ctx.state.meta.day;
  return `${me.name}ถือของไปเยี่ยมเรือนของ${head.name} นั่งกินข้าวด้วยกันพร้อมหน้า ${houseMembersCount(ctx, h) + 1} คน`;
}

/** เงินที่เรือนนี้ช่วยได้จริงตอนนี้ */
export const helpAmount = (ctx: Ctx, h: Household): number =>
  Math.floor(Math.min(H(ctx).helpMax, Math.max(0, (ctx.state.characters[h.headId]?.social.wealth ?? 0) * H(ctx).helpShare)));
/** ขอแรงเงินได้เมื่อเราขัดสนจริงเท่านั้น และรวมทุกเรือนเว้น helpYears ปี — เอาเงินไปฝากไว้แล้วเรียกคืนไม่ได้ */
export function helpProblem(ctx: Ctx, me: Character, h: Household): string | undefined {
  const head = ctx.state.characters[h.headId]!;
  return reach(ctx, me, h) ?? wait(ctx, me, 'branch_help', H(ctx).helpYears * DAYS_PER_YEAR, 'เพิ่งได้เงินช่วยจากเรือนญาติ') ?? (purse(ctx, me) >= H(ctx).helpBelow ? 'เรือนเรายังพอมีเงิน'
    : bond(ctx, head, me, 'affection') < H(ctx).helpBond ? `${head.name}ไม่สนิทพอจะช่วย` : helpAmount(ctx, h) < 1 ? 'เรือนนั้นก็ไม่มีเงินเหลือ' : undefined);
}
export function askBranch(ctx: Ctx, me: Character, h: Household): string {
  const problem = helpProblem(ctx, me, h);
  if (problem) throw new Error(problem);
  const head = ctx.state.characters[h.headId]!;
  const n = helpAmount(ctx, h);
  head.social.wealth -= n;
  me.social.wealth += n;
  adjustBond(ctx, head, me, 'affection', -H(ctx).helpHurt);
  (me.lastActs ??= {})['branch_help'] = ctx.state.meta.day;
  return `${head.name}แบ่งเงินมาช่วยเรือนของ${me.name} ${n} ตำลึง`;
}

/** คำสั่งจากหน้าเรือน */
export function familyCommand(ctx: Ctx, me: Character, cmd: { act: 'build' | 'stay' | 'send' | 'keep' | 'leave' | 'visit' | 'help' | 'care'; id?: string; who?: string; tier?: number; land?: number }): string {
  if (cmd.act === 'leave') return leaveHome(ctx, me);
  if (cmd.act === 'care') return sendCare(ctx, me, cmd.id, cmd.who);
  if (cmd.act === 'visit' || cmd.act === 'help') {
    const h = branchHouses(ctx, me).find((x) => x.id === cmd.id);
    if (!h) throw new Error('ไม่ได้ติดต่อเรือนนี้แล้ว');
    return cmd.act === 'visit' ? visitBranch(ctx, me, h) : askBranch(ctx, me, h);
  }
  const hh = me.householdId ? ctx.state.households[me.householdId] : undefined;
  const u = hh && unitOf(ctx, hh, cmd.id as CharacterId);
  if (!hh || !u) throw new Error('ครอบครัวนี้ไม่ได้อยู่เรือนเราแล้ว');
  return cmd.act === 'build' ? buildFor(ctx, me, hh, u, cmd.tier ?? 1, cmd.land ?? 0) : cmd.act === 'stay' ? askStay(ctx, me, hh, u) : cmd.act === 'send' ? sendAway(ctx, me, hh, u) : setKeeper(ctx, me, hh, u);
}

/** งานศพ งานแต่งของเรือนเรา: เรือนญาติในเมืองเดียวกันมาช่วยงาน — มีคนมาช่วยแล้วเบาใจขึ้นบ้าง */
export function kinGather(ctx: Ctx, me: Character, what: 'งานศพ' | 'งานแต่ง'): string | undefined {
  const come = branchHouses(ctx, me).filter((h) => !reach(ctx, me, h) && whereabouts(ctx, ctx.state.characters[h.headId]!) === 'home');
  if (!come.length) return undefined;
  if (what === 'งานศพ') easeStress(ctx, me, Math.min(H(ctx).gatherMax, H(ctx).gatherEase * come.length));
  const names = come.slice(0, 2).map((h) => ctx.state.characters[h.headId]!.name);
  return `คนจากเรือนของ${names.join('และ')}${come.length > 2 ? `กับอีก ${come.length - 2} เรือน` : ''}มาช่วย${what}`;
}

// ---- เรือนแน่น ----

/** เซฟเก่าที่คนล้นมาก่อน (oldCrowd) ใช้ผลเดิมจนกว่าคนจะพอดีเรือนครั้งแรก */
export function crowdStress(ctx: Ctx, hh: Household): number {
  const x = crowding(ctx, hh);
  return !x ? 0 : hh.oldCrowd ? H(ctx).oldStress : Math.min(H(ctx).stressMax, H(ctx).stressBase + H(ctx).stressPer * x);
}
export const crowdSick = (ctx: Ctx, hh: Household): number => (hh.oldCrowd ? 0 : Math.min(H(ctx).sickMax, H(ctx).sickPer * crowding(ctx, hh)));
export function crowdDeath(ctx: Ctx, c: Character): number {
  const hh = c.householdId ? ctx.state.households[c.householdId] : undefined;
  return !hh || hh.oldCrowd ? 1 : 1 + Math.min(H(ctx).deathMax, H(ctx).deathPer * crowding(ctx, hh));
}
/** รอบปี: อยู่กันแน่นแล้วหนักใจและป่วยง่าย ยิ่งเกินยิ่งมาก */
export function crowdYear(ctx: Ctx, hh: Household): void {
  if (!crowding(ctx, hh)) {
    delete hh.oldCrowd;
    return;
  }
  const year = yearOf(ctx, ctx.state.meta.day);
  const sick = crowdSick(ctx, hh);
  for (const m of members(ctx, hh)) {
    addStress(ctx, m, crowdStress(ctx, hh), 'crowded');
    if (sick && ctx.rng.chance(sick)) m.illYear = year;
  }
}

/** นาที่คนในเรือนทำเองได้: homePlots และเพิ่มเมื่อมีผู้ใหญ่วัยทำงานหลายคน */
export function ownPlots(ctx: Ctx, hh: Household): number {
  const B = H(ctx);
  const hands = members(ctx, hh).filter((c) => { const a = ageOf(ctx, c); return a >= 15 && a <= 60 && !c.office && whereabouts(ctx, c) === 'home'; }).length;
  return ctx.content.balance.servants.homePlots + Math.min(B.handsMax, Math.max(0, Math.floor((hands - B.handsFree) / B.handsPerPlot)));
}

// ---- รอบปี ----

/** ครอบครัวที่ถึงคราวแยกในวันนั้น (หน้าเรือนถามวันขึ้นปีหน้า) เรียงว่าใครไปก่อน: คู่ก่อนม่าย · ห่างจากหัวเรือนที่สุด · แต่งมานานที่สุด */
export function readyToLeave(ctx: Ctx, hh: Household, day = ctx.state.meta.day): Unit[] {
  const x = crowding(ctx, hh);
  const keeper = keeperOf(ctx, hh);
  return unitsOf(ctx, hh).filter((u) => {
    const why = staysWhy(ctx, hh, u, keeper, day);
    // แน่นมากแล้วคู่ใหม่ไม่รอครบกำหนด · ม่ายที่มีลูกแยกเฉพาะตอนเรือนแน่น
    if (why === 'new' ? x <= H(ctx).leaveEarly : why) return false;
    return (u.couple || x > 0) && !moveProblem(ctx, hh, u);
  }).sort((a, b) => Number(b.couple) - Number(a.couple) || b.distance - a.distance || (a.root.marriedDay ?? 0) - (b.root.marriedDay ?? 0));
}

/** ปีหนึ่งแยกได้กี่ครอบครัว: ปกติ perYear · คนล้นมากขึ้นตามจำนวนครอบครัว ไม่ย้ายหมดในปีเดียว */
export const leavePerYear = (ctx: Ctx, hh: Household): number =>
  crowding(ctx, hh) > H(ctx).packed ? Math.max(H(ctx).perYear + 1, Math.ceil(unitsOf(ctx, hh).length / H(ctx).packedShare)) : H(ctx).perYear;

export function branchYearTick(ctx: Ctx, townName: (id: PlaceId) => string = (id) => id): string[] {
  const out: string[] = [];
  const S = ctx.state;
  const mine = () => S.characters[S.meta.playerCharacterId]?.householdId;
  for (const hh of Object.values(S.households)) {
    const head = S.characters[hh.headId];
    if (!isAlive(head) || noBuildingNow(ctx, hh)) continue;
    // หัวเรือนที่ไม่ใช่ผู้เล่นขยายเรือนเองเมื่อแน่นและมีเงินเหลือ
    const next = HOUSE_TIERS.find((t) => t.tier === (hh.tier ?? 1) + 1);
    // เรือนเครื่องผูกหลังกรุงแตก: เรือนเรารอถามผู้เล่นที่โตแล้วก่อน เรือนอื่นปลูกเมื่อมีเงิน
    const planted = isPlayer(ctx, head) || awaitsPlayer(ctx, hh) ? undefined : hh.id === mine() ? headSettles(ctx, hh, head) : plantIfHut(ctx, hh, head);
    if (planted && hh.id === mine()) out.push(planted);
    if (next && !hh.building && !isPlayer(ctx, head) && !isHut(hh) && crowding(ctx, hh) > 0) {
      // เรือนที่ผู้เล่นอยู่ขยายตามแบบเดิม เรือนอื่นเลือกแบบใหม่ได้ตอนขยาย
      const was = stateOf(ctx, hh).style;
      const style = hh.id === mine() ? was : npcStyle(ctx, hh, head, next.tier);
      const cost = style === was ? next.cost * ctx.content.balance.house.styles[was].price : Math.max(next.cost, houseValue(ctx, next.tier, style) - saleOf(ctx, hh));
      if ((style !== was || !growProblem(ctx, hh)) && head.social.wealth >= cost + H(ctx).npcSpare) {
        head.social.wealth -= cost;
        hh.tier = next.tier;
        if (style === was) grown(ctx, hh, next.tier - 1);
        else hh.house = { style, wear: 0, at: yearOf(ctx, S.meta.day), since: yearOf(ctx, S.meta.day) };
        if (hh.id === mine()) out.push(`${head.name}ปลูกขยายเรือนเป็น${houseName(hh)}`);
      }
    }
    const max = leavePerYear(ctx, hh);
    for (let n = 0; n < max; n++) {
      const u = readyToLeave(ctx, hh)[0]; // คิดใหม่ทุกครั้ง — คนย้ายแล้วครอบครัวที่เหลือเปลี่ยน
      if (!u) break;
      const isMine = hh.id === mine();
      const town = u.root.office ? undefined : u.root.moveOutTown;
      const name = unitName(ctx, hh, u);
      const home = foundBranch(ctx, hh, u, { town });
      const style = u.members.some((m) => isPlayer(ctx, m)) ? 'thai' : npcStyle(ctx, home, u.root, 1);
      if (style !== 'thai') home.house = { style, wear: 0, at: yearOf(ctx, S.meta.day), since: yearOf(ctx, S.meta.day) };
      if (isMine) out.push(`${name}แยกเรือนออกจากบ้าน${head.name}${town ? ` ไปอยู่ที่${townName(town)}` : ''} ไปกัน ${u.members.length} คน`);
    }
  }
  for (const hh of Object.values(S.households)) {
    const line = careForElder(ctx, hh) ?? takeInOrphans(ctx, hh);
    if (line && (hh.id === mine() || line.to === mine())) out.push(line.text);
  }
  return out;
}

const working = (ctx: Ctx, c: Character) => { const a = ageOf(ctx, c); return a >= 15 && a < H(ctx).elderAge; };

/** หัวเรือนสูงวัยที่ไม่เหลือคนวัยทำงานอยู่ด้วย */
function lonelyElder(ctx: Ctx, hh: Household): Character | undefined {
  const head = ctx.state.characters[hh.headId];
  return isAlive(head) && ageOf(ctx, head) >= H(ctx).elderAge && !noBuildingNow(ctx, hh) && !members(ctx, hh).some((c) => c !== head && working(ctx, c)) ? head : undefined;
}

export interface CareOption { who: Character[]; name: string; distance: number }
/** ใครในเรือน h ไปอยู่ดูแลหัวเรือน to ได้: ครอบครัวที่ไม่มีเหตุต้องอยู่ หรือคนโสดอายุ 18 ขึ้นไป · ไม่เอาคนที่อยู่ดูแลเรือนนั้น คู่ของหัวเรือน ผู้เล่น ผู้นำตระกูล และลูกคนเดียวของคนที่อยู่ด้วยกัน */
function careFrom(ctx: Ctx, h: Household, to: Household): CareOption[] {
  const S = ctx.state;
  const hd = S.characters[h.headId];
  const elder = S.characters[to.headId]!;
  if (h === to || h.placeId !== to.placeId || !isAlive(hd)) return [];
  const dist = distances(ctx, elder.familyNodeId);
  if (!members(ctx, h).some((c) => (dist.get(c.familyNodeId) ?? 99) <= H(ctx).careDistance)) return [];
  const keeper = keeperOf(ctx, h);
  const onlyChild = (c: Character) => livingParents(ctx, c).some((p) => p.householdId === h.id && livingChildren(ctx, p).length === 1);
  const out: CareOption[] = [];
  for (const u of unitsOf(ctx, h)) {
    const why = staysWhy(ctx, h, u, keeper);
    const stay = u.members.map((m) => m.id);
    // พ่อแม่ที่ไปด้วยกันไม่นับว่าถูกทิ้งไว้
    const left = [u.root, ...spousesAt(ctx, u.root, h)].some((c) => livingParents(ctx, c).some((p) => p.householdId === h.id && !stay.includes(p.id) && livingChildren(ctx, p).length === 1));
    if ((!why || why === 'new') && !left && u.members.some((m) => working(ctx, m)) && !moveProblem(ctx, h, u)) out.push({ who: u.members, distance: dist.get(u.root.familyNodeId) ?? 99, name: unitName(ctx, h, u) });
  }
  const mates = spousesAt(ctx, hd, h);
  for (const c of members(ctx, h)) {
    if (c === hd || c === keeper || mates.includes(c) || isPlayer(ctx, c) || dynastyHead(ctx, c) || !working(ctx, c) || ageOf(ctx, c) < 18 || onlyChild(c) || c.betrothal || c.promise || unwell(ctx, c)
      || whereabouts(ctx, c) !== 'home' || spousesAt(ctx, c, h).length || kidsAt(ctx, c, h).length) continue;
    out.push({ who: [c], distance: dist.get(c.familyNodeId) ?? 99, name: c.name });
  }
  const room = houseCapacity(ctx, to) - houseMembersCount(ctx, to);
  return out.filter((o) => o.distance <= H(ctx).careDistance && o.who.length <= room).sort((a, b) => a.distance - b.distance || b.who.length - a.who.length);
}

function goCare(ctx: Ctx, o: CareOption, to: Household): string {
  for (const c of o.who) {
    joinHousehold(ctx, c, to);
    delete c.moveOutDay;
    delete c.moveOutTown;
    delete c.askedStay;
  }
  return `${o.name}มาอยู่ดูแล${ctx.state.characters[to.headId]!.name}ที่เรือน`;
}

/** ลูกหลานจากเรือนญาติในเมืองเดียวกันกลับมาดูแล (คนที่ไม่ใช่หัวเรือน จึงไม่มีเรือนไหนว่างลงและไม่มีนาย้ายตาม) — ไม่ดึงคนจากเรือนของผู้เล่นเอง ผู้เล่นเลือกส่งได้จากหน้าเรือน (careRequests) */
function careForElder(ctx: Ctx, hh: Household): { text: string; to: HouseholdId } | undefined {
  const S = ctx.state;
  if (!lonelyElder(ctx, hh)) return undefined;
  const mine = S.characters[S.meta.playerCharacterId]?.householdId;
  const pick = Object.values(S.households).filter((h) => h.id !== mine).flatMap((h) => careFrom(ctx, h, hh))
    .sort((a, b) => a.distance - b.distance || b.who.length - a.who.length)[0];
  return pick && { text: goCare(ctx, pick, hh), to: hh.id };
}

export interface CareRequest { elder: Character; hh: Household; options: CareOption[] }
/** ญาติสูงวัยในเมืองเดียวกันที่ไม่มีคนวัยทำงานอยู่ด้วย และใครในเรือนเราไปอยู่ดูแลได้ — ไม่ส่งใครไปก็ไม่มีผลอะไร */
export function careRequests(ctx: Ctx, me: Character): CareRequest[] {
  const own = canManage(ctx, me);
  if (!own || whereabouts(ctx, me) !== 'home' || noBuildingNow(ctx, own)) return [];
  return Object.values(ctx.state.households).filter((h) => h !== own && h.placeId === own.placeId && lonelyElder(ctx, h))
    .map((h) => ({ elder: ctx.state.characters[h.headId]!, hh: h, options: careFrom(ctx, own, h) })).filter((r) => r.options.length);
}
/** ผู้เล่นส่งคนไปอยู่ดูแล: id = เรือนที่ไป · who = คนหลักของครอบครัวที่ไป */
export function sendCare(ctx: Ctx, me: Character, id: string | undefined, who: string | undefined): string {
  const r = careRequests(ctx, me).find((x) => x.hh.id === id);
  const o = r?.options.find((x) => x.who[0]!.id === who);
  if (!r || !o) throw new Error('ตอนนี้ไปอยู่ดูแลไม่ได้แล้ว');
  goCare(ctx, o, r.hh);
  adjustBond(ctx, r.elder, me, 'affection', H(ctx).careBond);
  return `${me.name}ให้${o.name}ไปอยู่ดูแล${r.elder.name}`;
}

/** เรือนที่เหลือแต่เด็ก → ไปอยู่กับญาติที่ใกล้ที่สุดที่มีผู้ใหญ่ · เรือนของผู้เล่นเด็กให้ตัวผู้เล่นอยู่เรือนเดิม */
function takeInOrphans(ctx: Ctx, hh: Household): { text: string; to: HouseholdId } | undefined {
  const S = ctx.state;
  const kids = members(ctx, hh);
  if (!kids.length || kids.some((c) => ageOf(ctx, c) >= 15 || isPlayer(ctx, c)) || noBuildingNow(ctx, hh)) return undefined;
  const dist = distances(ctx, kids[0]!.familyNodeId);
  const to = Object.values(S.households).filter((h) => h !== hh && isAlive(S.characters[h.headId]) && ageOf(ctx, S.characters[h.headId]!) >= 15)
    .map((h) => ({ h, d: Math.min(...members(ctx, h).filter((c) => ageOf(ctx, c) >= 15).map((c) => dist.get(c.familyNodeId) ?? 99)) }))
    .filter((o) => o.d <= H(ctx).orphanDistance).sort((a, b) => a.d - b.d || crowding(ctx, a.h) - crowding(ctx, b.h))[0]?.h;
  if (!to) return undefined;
  for (const c of kids) joinHousehold(ctx, c, to);
  return { text: `${kids.map((c) => c.name).join(' ')}ไม่เหลือผู้ใหญ่ในเรือน มาอยู่กับ${S.characters[to.headId]!.name}`, to: to.id };
}
