import { ageOf, isAlive, type Ctx } from '../core/ctx';
import type { Character, TagId } from '../core/types';
import { isFit, prepareEvent, type PreparedEvent } from './events';
import { bandOf, isHeavy, meritWeight } from './stress';
import { besieged } from './war';
import { whereabouts } from './whereabouts';
import { housePoor, worstWorry } from './worries';

// ============================================================================
// เรื่องที่เกิดเพราะความหนักใจ (PLAN 18b ขั้น 3) — ปีละครั้งตามวันใน YEARLY_HOME_EVENTS เลือกคนและเรื่องจากสถานะจริง
//  คนในเรือนใจหนัก → เรียกผู้เล่นไว้คุย (home.kin_troubled) · ชายที่ใจหนักมาก → ดื่มจนทิ้งงาน (home.kin_drinks หนเดียวต่อคน)
//  ผู้เล่นใจหนักมาก → พลั้งปากใส่คนในเรือน (home.snap)
//  เรือนผู้เล่นขัดสน และเคยทำบุญเกื้อกูลไว้ → คนละแวกบ้านเอาข้าวมาให้ (home.neighbours)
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
  return prepareEvent(ctx, drinks ? 'home.kin_drinks' : 'home.kin_troubled', { actor: player.id, kin: kin.id }, worry(ctx, kin));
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
