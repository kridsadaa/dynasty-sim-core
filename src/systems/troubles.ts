import { ageOf, isAlive, type Ctx } from '../core/ctx';
import type { Character, TagId } from '../core/types';
import { isFit, prepareEvent, type PreparedEvent } from './events';
import { bandOf, isHeavy, meritWeight } from './stress';
import { besieged } from './war';
import { whereabouts } from './whereabouts';
import { housePoor, templeStayProblem, troubleNow, worstWorry } from './worries';
import { crowding, moveProblem, noBuildingNow, staysWhy, unitsOf, type Unit } from './branching';
import { canManage } from './servants';

// ============================================================================
// เรื่องที่เกิดเพราะความหนักใจ (PLAN 18b ขั้น 3) — ปีละครั้งตามวันใน YEARLY_HOME_EVENTS เลือกคนและเรื่องจากสถานะจริง
//  คนในเรือนใจหนัก → เรียกผู้เล่นไว้คุย (home.kin_troubled) · ชายที่ใจหนักมาก → ดื่มจนทิ้งงาน (home.kin_drinks หนเดียวต่อคน)
//  ผู้เล่นใจหนักมาก → พลั้งปากใส่คนในเรือน (home.snap)
//  เรือนผู้เล่นขัดสน และเคยทำบุญเกื้อกูลไว้ → คนละแวกบ้านเอาข้าวมาให้ (home.neighbours)
//  เรือนผู้เล่นแน่น → ครอบครัวที่ทนไม่ไหวมาขอแยก (home.ask_leave) · สองครอบครัวทะเลาะกัน (home.crowded_quarrel)
//  ระยะเว้นจดไว้ที่ Character.lastActs ของผู้เล่น จำนวนครั้งดูจาก Character.seen · ตัวเลขเป็นของเกม (balance.stress)
// ============================================================================

const YEAR = 365;
const me = (ctx: Ctx) => ctx.state.characters[ctx.state.meta.playerCharacterId];

/** เว้นมาครบกี่ปีหรือยัง — ครบแล้วจดวันนี้ไว้เมื่อ event เกิดจริง */
const waited = (ctx: Ctx, ch: Character, key: string, years: number) => {
  const last = ch.lastActs?.[key];
  return last === undefined || ctx.state.meta.day - last >= years * YEAR - 2;
};
const begin = (ctx: Ctx, ch: Character, key: string) => ((ch.lastActs ??= {})[key] = ctx.state.meta.day);

/** ผู้ใหญ่คนอื่นที่อยู่เรือนเดียวกับผู้เล่นตอนนี้ */
export function adultsAtHome(ctx: Ctx, player: Character): Character[] {
  const hh = player.householdId ? ctx.state.households[player.householdId] : undefined;
  return (hh?.memberIds ?? []).map((id) => ctx.state.characters[id]).filter(isAlive)
    .filter((c) => c.id !== player.id && ageOf(ctx, c) >= 15 && whereabouts(ctx, c) === 'home');
}

const worry = (ctx: Ctx, ch: Character) => ({ worry: worstWorry(ctx, ch) as TagId });

export function troubledKinEvent(ctx: Ctx): PreparedEvent | null {
  const B = ctx.content.balance.stress;
  const player = me(ctx);
  if (!isAlive(player) || ageOf(ctx, player) < 16 || !waited(ctx, player, 'kin_troubled', B.kinEveryYears)) return null;
  const times = (event: string, c: Character) => player.seen?.[`${event}@${c.id}`] ?? 0;
  const kin = adultsAtHome(ctx, player).filter((c) => isHeavy(c) && times('home.kin_troubled', c) < B.kinPerPerson).sort((a, b) => b.stress - a.stress)[0];
  if (!kin) return null;
  begin(ctx, player, 'kin_troubled');
  const drinks = bandOf(kin) === 'breaking' && kin.sex === 'm' && ageOf(ctx, kin) >= 18 && isFit(ctx, kin) && !besieged(ctx, player) && !times('home.kin_drinks', kin);
  // ท้องหรือป่วยหนักอยู่ → ไม่มีงานในมือให้วาง เล่าอีกแบบและไม่มีตัวเลือกเร่งงาน
  const state = drinks || isFit(ctx, kin) ? undefined : kin.pregnancy || templeStayProblem(ctx, kin) === 'ท้องอยู่' ? 'กำลังท้อง' : troubleNow(ctx, kin, 'ill') ? 'ยังนอนป่วยอยู่' : troubleNow(ctx, kin, 'wound') ? 'แผลยังไม่หาย' : undefined;
  return prepareEvent(ctx, drinks ? 'home.kin_drinks' : 'home.kin_troubled', { actor: player.id, kin: kin.id },
    { ...worry(ctx, kin), ...(state ? { tell: 'weak' as TagId, state: state as TagId } : {}) });
}

/** ครอบครัวในเรือนผู้เล่นที่ทนเรือนแน่นอยู่ — หนักใจเรื่องนี้มากที่สุดก่อน */
function squeezed(ctx: Ctx, player: Character): Unit[] {
  const hh = canManage(ctx, player);
  if (!hh || crowding(ctx, hh) <= 0 || noBuildingNow(ctx, hh)) return [];
  const pain = (c: Character) => c.troubles?.find((t) => t.cause === 'crowded')?.amount ?? 0;
  return unitsOf(ctx, hh).filter((u) => u.couple && !u.members.some((m) => m.id === player.id) && whereabouts(ctx, u.root) === 'home' && isFit(ctx, u.root) && pain(u.root) > 0)
    .sort((a, b) => pain(b.root) - pain(a.root));
}
const roomForEvent = (ctx: Ctx, player: Character, key: string, event: string) => {
  const H = ctx.content.balance.household;
  return ageOf(ctx, player) >= 16 && (player.seen?.[event] ?? 0) < H.eventMax && waited(ctx, player, key, H.eventYears);
};

/** คนที่ทนเรือนแน่นไม่ไหวมาขอแยกเรือนเอง */
export function askLeaveEvent(ctx: Ctx): PreparedEvent | null {
  const player = me(ctx);
  if (!isAlive(player) || !roomForEvent(ctx, player, 'ask_leave', 'home.ask_leave')) return null;
  const hh = canManage(ctx, player);
  const u = hh && squeezed(ctx, player).find((x) => { const why = staysWhy(ctx, hh, x); return why !== 'keeper' && why !== 'heir' && !moveProblem(ctx, hh, x); });
  if (!hh || !u) return null;
  begin(ctx, player, 'ask_leave');
  const kids = u.members.some((m) => ageOf(ctx, m) < 12);
  return prepareEvent(ctx, 'home.ask_leave', { actor: player.id, kin: u.root.id }, { people: String(hh.memberIds.length) as TagId, ...(kids ? { tell: 'kids' as TagId } : {}) });
}

/** สองครอบครัวในเรือนที่แน่นทะเลาะกัน — ต้นเรื่องมาจากสิ่งที่เป็นจริง: มีลูกเล็กทั้งคู่ · ใจหนักอยู่ · นอกนั้นคือที่ไม่พอ */
export function crowdedQuarrelEvent(ctx: Ctx): PreparedEvent | null {
  const player = me(ctx);
  if (!isAlive(player) || !roomForEvent(ctx, player, 'crowded_quarrel', 'home.crowded_quarrel')) return null;
  const [a, b] = squeezed(ctx, player);
  if (!a || !b) return null;
  begin(ctx, player, 'crowded_quarrel');
  const small = (u: Unit) => u.members.some((m) => ageOf(ctx, m) >= 3 && ageOf(ctx, m) < 12);
  const tell = small(a) && small(b) ? 'kids' : isHeavy(a.root) ? 'tired' : undefined;
  return prepareEvent(ctx, 'home.crowded_quarrel', { actor: player.id, kin: a.root.id, other: b.root.id }, { ...worry(ctx, a.root), ...(tell ? { tell: tell as TagId } : {}) });
}

export function snapEvent(ctx: Ctx): PreparedEvent | null {
  const B = ctx.content.balance.stress;
  const player = me(ctx);
  if (!isAlive(player) || ageOf(ctx, player) < 15 || bandOf(player) !== 'breaking' || (player.seen?.['home.snap'] ?? 0) >= B.snapMax || !waited(ctx, player, 'snap', B.snapEveryYears)) return null;
  // ตวาดคนรุ่นเดียวกันหรือเด็กกว่า ไม่ใช่พ่อแม่ปู่ย่า
  const kin = ctx.rng.pick(adultsAtHome(ctx, player).filter((c) => ageOf(ctx, c) < ageOf(ctx, player) + 10));
  if (!kin) return null;
  begin(ctx, player, 'snap');
  return prepareEvent(ctx, 'home.snap', { actor: player.id, kin: kin.id }, worry(ctx, player));
}

/** ดูทั้งเรือน ไม่ใช่กระเป๋าผู้เล่น — ลูกที่เป็นหัวเรือนอาจมีเงินมาก · ในกรุงที่ถูกล้อมไม่มีใครมีข้าวเหลือมาให้ */
export function neighboursHelpEvent(ctx: Ctx): PreparedEvent | null {
  const B = ctx.content.balance.stress;
  const player = me(ctx);
  const hh = player?.householdId ? ctx.state.households[player.householdId] : undefined;
  if (!isAlive(player) || ageOf(ctx, player) < 16 || player.merit < B.helpMerit || !hh || !housePoor(ctx, hh) || besieged(ctx, player)
    || (player.seen?.['home.neighbours'] ?? 0) >= B.helpMax || !waited(ctx, player, 'neighbours', B.helpEveryYears)) return null;
  // โอกาสตามน้ำหนักของบุญ
  if (!ctx.rng.chance(meritWeight(player.merit))) return null;
  begin(ctx, player, 'neighbours');
  return prepareEvent(ctx, 'home.neighbours', { actor: player.id });
}
