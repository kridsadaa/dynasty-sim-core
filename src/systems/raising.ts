import { ageOf, dayOfYear, isAlive, must, yearOf, type Ctx } from '../core/ctx';
import type { Character, CharacterId, Personality, RaisedNote, Raising } from '../core/types';
import { unwell } from './branching';
import { activePatron, nobleFriend } from './career';
import { livingParents, livingSpouse } from './factory';
import { aptitudeOf, familyManual } from './homelife';
import { purse, spend } from './marriage';
import { perkSum } from './perks';
import { endRaising } from './raised';
import { placeOf, refugeOf } from './places';
import { addStress, isHeavy } from './stress';
import { besieged } from './war';
import { whereabouts } from './whereabouts';
import { adjustBond, bond } from './will';
import { houseMoney } from './worries';
import { addPrestige, dynastyOf } from './prestige';

// ============================================================================
// เลี้ยงและส่งเสริมลูกหลาน (PLAN 18b ขั้น 5, docs/design-raising.md)
//
//  ผู้เล่นเลือกให้เด็กทำทีละเรื่อง (Character.raising): หัดวิชากับคนในเรือน · ฝึกนิสัย · เรียนที่วัด · ไปอยู่ในวัง
//  raiseProblem ──► เริ่มได้ไหม (undefined = ได้ · null = คนนี้ไม่มีทางทำได้ ไม่ต้องแสดง · คำ = เหตุผล)
//  willing      ──► เด็กยอม / ไม่อยากแต่สั่งได้ / ไม่ยอม — คิดตายตัวจากสภาพตอนนั้น กดซ้ำไม่เปลี่ยนผล
//  startRaising ──► เริ่ม · raisingYearTick (1 ม.ค.) ──► ผลของปีที่ผ่านมา และจบเมื่อครบ → จดลง Character.raised
//  skillYear / habitStep ใช้ทั้งตอนบอกผลก่อนกดและตอนให้ผลจริง
//  ไม่มีใครมีเรื่องที่ทำอยู่ = ไม่ทอยลูกเต๋าเลย ลำดับสุ่มของเกมเท่าเดิม
//  ฝากลูกเข้ารับราชการอยู่ที่ sonCareer.ts · หมั้นไว้ให้อยู่ที่ promise.ts · ปุ่มและ event อยู่ที่ raiseMenu.ts
//  ตัวเลขทั้งหมด (balance.raising) เป็นของเกม
// ============================================================================

const R = (ctx: Ctx) => ctx.content.balance.raising;
const playerOf = (ctx: Ctx) => ctx.state.characters[ctx.state.meta.playerCharacterId];
const sameHouse = (a: Character, b: Character) => !!a.householdId && a.householdId === b.householdId;
const within = (n: number, [min, max]: readonly [number, number]) => n >= min && n <= max;
const clamp = (n: number, [min, max]: readonly [number, number]) => Math.min(max, Math.max(min, n));
const round1 = (n: number) => Math.round(n * 10) / 10;

/** วิชาที่สอนกันในเรือน — ต่อหลังคำว่า "หัด" */
export const SKILL_TH: Record<string, string> = {
  combat: 'มวยและอาวุธ', speech: 'พูดจา', stewardship: 'ดูแลเรือนและที่ดิน', literacy: 'อ่านเขียน', medicine: 'ยาสมุนไพร',
  trade: 'ค้าขาย', farming: 'ทำนา', cooking: 'งานครัว', handicraft: 'งานฝีมือ',
};
export const RAISE_SKILLS = Object.keys(SKILL_TH);

export type HabitId = 'generous' | 'bold' | 'careful' | 'firm';
/** นิสัยที่ฝึกได้ — ต่อหลังคำว่า "ฝึกให้" · gives บอกเฉพาะผลที่มีจริงในกติกา */
export const HABITS: Record<HabitId, { th: string; trait: keyof Personality; dir: 1 | -1; gives: string; office: string }> = {
  generous: { th: 'ใจกว้าง', trait: 'agreeableness', dir: 1, gives: 'โตไปไม่ดุ แต่คนเกรงน้อยลง', office: 'ถ้าเป็นชาวที่จะก้าวหน้าเร็ว' },
  bold: { th: 'กล้า', trait: 'boldness', dir: 1, gives: 'ไม่ติดความกลัวของผู้ใหญ่ ถ้าได้สืบตระกูล เรื่องเสี่ยงสำเร็จง่ายขึ้น แต่ฝ่าฝืนข้อห้ามง่ายขึ้น', office: 'ถ้าอยู่กองกระเวนจะก้าวหน้าเร็ว' },
  careful: { th: 'รอบคอบ', trait: 'boldness', dir: -1, gives: 'ถ้าได้สืบตระกูล รักษาข้อห้ามได้ดี แต่เรื่องเสี่ยงพลาดง่ายขึ้น', office: 'ถ้าเป็นราชบัณฑิตหรืออยู่พระคลังจะก้าวหน้าเร็ว' },
  firm: { th: 'หนักแน่น', trait: 'resilience', dir: 1, gives: 'เรื่องร้ายฝังใจน้อยลง แต่ฝึกหนักจนห่างคนฝึกไปบ้าง', office: 'ถ้าเป็นหมอหลวงจะก้าวหน้าเร็ว' },
};
export const HABIT_IDS = Object.keys(HABITS) as HabitId[];

export type Plan = { kind: 'skill'; what: string; teacherId?: CharacterId } | { kind: 'habit'; what: HabitId } | { kind: 'temple' } | { kind: 'palace' };
/** undefined = ทำได้ · null = คนนี้ไม่มีทางทำได้ (ไม่แสดง) · คำ = ยังทำไม่ได้เพราะอะไร */
export type Gate = string | null | undefined;

// ---- ใครจัดการเรื่องของใครได้ ------------------------------------------------

const parentNodes = (ctx: Ctx, c: Character) => {
  const n = ctx.state.familyNodes[c.familyNodeId];
  return [n?.fatherId, n?.motherId].filter((id): id is NonNullable<typeof id> => !!id);
};
/** own = ลูก หรือหลานที่พ่อแม่เสียแล้วทั้งคู่ · grandchild = หลานที่พ่อแม่ยังอยู่ */
export function raiseTie(ctx: Ctx, me: Character, child: Character): 'own' | 'grandchild' | undefined {
  const up = parentNodes(ctx, child);
  if (up.includes(me.familyNodeId)) return 'own';
  const N = ctx.state.familyNodes;
  if (!up.some((id) => N[id]?.fatherId === me.familyNodeId || N[id]?.motherId === me.familyNodeId)) return undefined;
  return livingParents(ctx, child).length ? 'grandchild' : 'own';
}

/** เรื่องที่จัดไว้แล้วของคนนี้อยู่ในมือผู้เล่นไหม: ลูกหลาน หรือคนในเรือนเดียวกันที่ผู้เล่นคนก่อนจัดไว้ (เช่นน้อง) — คนที่ออกเงินต้องเลิกได้ */
export const inCare = (ctx: Ctx, me: Character, child: Character): boolean => me !== child && (sameHouse(me, child) || !!raiseTie(ctx, me, child));

/** บ้านเมืองไม่ปกติ — เริ่มเรื่องใหม่ไม่ได้ และปีนั้นไม่นับ */
export function hardTimes(ctx: Ctx, c: Character): string | undefined {
  const why = trouble(ctx, c);
  return why && { siege: 'กรุงถูกล้อมอยู่', refuge: 'หนีโรคมาอยู่ที่อื่น', plague: 'โรคกำลังระบาด' }[why];
}
function trouble(ctx: Ctx, c: Character): 'siege' | 'refuge' | 'plague' | undefined {
  if (besieged(ctx, c)) return 'siege';
  const hh = c.householdId ? ctx.state.households[c.householdId] : undefined;
  if (hh && refugeOf(ctx, hh)) return 'refuge';
  const sick = ctx.state.meta.epidemic?.places[placeOf(ctx, c)];
  return sick?.arrivedDay !== undefined && !sick.over ? 'plague' : undefined;
}

/** เงื่อนไขที่ทุกเรื่องมีร่วมกัน ฝั่งผู้เล่นและฝั่งเด็ก */
export function commonGate(ctx: Ctx, me: Character, child: Character): string | undefined {
  if (ageOf(ctx, me) < R(ctx).minGuardianAge) return `${me.name}ยังไม่เป็นผู้ใหญ่`;
  if (whereabouts(ctx, me) !== 'home') return 'ไม่ได้อยู่เรือน';
  const at = whereabouts(ctx, child);
  return hardTimes(ctx, me) ?? (child.raising ? `กำลัง${planTitle(ctx, child.raising)}อยู่` : at === 'army' ? `${child.name}ไปทัพ` : at !== 'home' ? `${child.name}อยู่วัด` : unwell(ctx, child));
}

// ---- เด็กยอมไหม -------------------------------------------------------------

export type Wish = Plan['kind'] | 'office' | 'promise';
export interface Willing { answer: 'yes' | 'order' | 'no'; value: number; why: string }

/** น้ำหนักที่ไม่อยากทำ และเหตุผลข้อที่หนักที่สุดจริง — ไม่ทอยลูกเต๋า */
export function willing(ctx: Ctx, me: Character, child: Character, wish: Wish, what?: string): Willing {
  const F = R(ctx).refuse;
  const P = child.personality;
  const mother = livingParents(ctx, child).find((p) => p.sex === 'f');
  const missing: [number, string] = [mother ? F.mother * Math.max(0, bond(ctx, child, mother, 'affection')) : 0, 'ไม่อยากห่างแม่'];
  const love = bond(ctx, child, me, 'affection');
  const forced = child.marks?.['raise:forced'];
  const parts: Array<[number, string]> = [
    [F.affection * (0.5 - love), `ไม่ค่อยสนิทกับ${me.name}`],
    [F.agree * (0.5 - P.agreeableness), 'ไม่ชอบให้ใครบอกให้ทำอะไร'],
    [isHeavy(child) ? F.heavy : 0, 'ใจยังหนักอยู่'],
    [forced !== undefined && ctx.state.meta.day - forced < F.recentYears * 365 ? F.recent : 0, 'ยังน้อยใจที่ถูกสั่งคราวก่อน'],
    ...(wish === 'skill' && what === 'combat') || (wish === 'habit' && what === 'bold') ? [[F.fear * (0.5 - P.boldness), 'กลัวเจ็บ'] as [number, string]] : [],
    ...wish === 'temple' || (wish === 'habit' && what === 'careful') ? [[F.still * (P.boldness - 0.5), 'อยู่นิ่งไม่ได้'] as [number, string]] : [],
    ...wish === 'office' ? [[F.bow * (P.pride - 0.5), 'ไม่อยากก้มหัวให้ใคร'] as [number, string]] : [],
    ...wish === 'temple' || wish === 'palace' ? [missing] : [],
    ...wish === 'promise' ? [[F.choose * (P.boldness - 0.5), 'อยากเลือกเอง'] as [number, string]] : [],
  ];
  // ฐานตั้งไว้ที่คนรักใคร่กันปานกลาง (0.5) → ค่ารวมเท่าสูตรในเอกสาร
  const value = F.base - F.affection * 0.5 + parts.reduce((n, [w]) => n + w, 0);
  const why = [...parts].sort((a, b) => b[0] - a[0])[0]![1];
  const canOrder = wish !== 'promise' && ageOf(ctx, child) < 18 && value <= F.refuseAt;
  return { answer: value < F.orderAt ? 'yes' : canOrder ? 'order' : 'no', value, why };
}

/** สั่งให้ทำทั้งที่ไม่อยาก */
export function forceChild(ctx: Ctx, me: Character, child: Character): void {
  const O = R(ctx).order;
  adjustBond(ctx, child, me, 'affection', -O.affection);
  adjustBond(ctx, child, me, 'awe', O.awe);
  addStress(ctx, child, O.stress, 'strain');
  child.marks = { ...child.marks, 'raise:forced': ctx.state.meta.day };
}

// ---- ครูและผลต่อปี -----------------------------------------------------------

const pupilsOf = (ctx: Ctx, teacher: Character, except: Character) =>
  Object.values(ctx.state.characters).filter((c) => c !== except && isAlive(c) && c.raising?.teacherId === teacher.id).length;

/** สอนอยู่แล้วสอนต่อได้ไหม — ยังอยู่เรือนเดียวกันและยังรู้มากกว่าเด็ก */
const canGoOn = (ctx: Ctx, t: Character | undefined, child: Character): t is Character =>
  isAlive(t) && sameHouse(t, child) && whereabouts(ctx, t) === 'home';

/** ผู้ใหญ่ในเรือนที่สอนวิชานี้ให้เด็กคนนี้ได้ เรียงจากได้ผลมาก */
export function teachersFor(ctx: Ctx, child: Character, skill: string): Character[] {
  const B = R(ctx).skill;
  const hh = child.householdId ? ctx.state.households[child.householdId] : undefined;
  return (hh?.memberIds ?? []).map((id) => ctx.state.characters[id]).filter((t): t is Character =>
    !!t && t !== child && canGoOn(ctx, t, child) && ageOf(ctx, t) >= R(ctx).minGuardianAge
    && (t.skills[skill] ?? 0) >= Math.max(B.teacherMin, (child.skills[skill] ?? 0) + B.teacherLead) && pupilsOf(ctx, t, child) < B.pupils)
    .map((t) => ({ t, to: skillAfter(ctx, child, skill, t) })).sort((a, b) => b.to - a.to || a.t.birthDay - b.t.birthDay).map((x) => x.t);
}

/** ตำราประจำตระกูลสอนวิชานี้ได้ไหม */
export function bookFor(ctx: Ctx, child: Character, skill: string): boolean {
  return familyManual(ctx, child)?.teaches?.skill === skill
    && (child.skills[skill] ?? 0) + R(ctx).skill.teacherLead <= ctx.content.balance.homelife.manualCap;
}

/** ปีที่ได้ผล: จากระดับ now ไปเป็นเท่าไร (teacher ไม่มี = ตำรา) */
export function skillYear(ctx: Ctx, child: Character, skill: string, teacher: Character | undefined, now: number): number {
  const B = R(ctx).skill;
  const fit = clamp(1 + (teacher ? B.affection * bond(ctx, child, teacher, 'affection') : 0)
    + (aptitudeOf(child) === skill ? B.aptitude : 0) - (isHeavy(child) ? B.heavy : 0), B.fit);
  const quick = 1 + Math.max(0, ...livingParents(ctx, child).filter((p) => sameHouse(child, p)).map((p) => perkSum(p, 'children')))
    + (teacher ? 0 : familyManual(ctx, child)?.teaches?.learnBonus ?? 0);
  const cap = teacher ? teacher.skills[skill] ?? 0 : ctx.content.balance.homelife.manualCap;
  const step = B.gain * fit * quick * (now >= B.halfFrom ? 0.5 : 1);
  return Math.max(now, round1(Math.min(cap, now + step)));
}
/** ระดับเมื่อเรียนจบแผนถ้าได้ผลทุกปี — ตัวเลขที่บอกก่อนกด */
export function skillAfter(ctx: Ctx, child: Character, skill: string, teacher: Character | undefined, years = R(ctx).years): number {
  let v = child.skills[skill] ?? 0;
  for (let i = 0; i < years; i++) v = skillYear(ctx, child, skill, teacher, v);
  return v;
}

/** คนในเรือนที่ฝึกนิสัยนี้ได้ดีที่สุด — คนที่เป็นแบบนั้นเอง ถ้าเท่ากันให้ผู้เล่นฝึก */
export function trainerFor(ctx: Ctx, child: Character, habit: HabitId): Character | undefined {
  const hh = child.householdId ? ctx.state.households[child.householdId] : undefined;
  const me = ctx.state.meta.playerCharacterId;
  return (hh?.memberIds ?? []).map((id) => ctx.state.characters[id])
    .filter((t): t is Character => !!t && t !== child && canGoOn(ctx, t, child) && ageOf(ctx, t) >= R(ctx).minGuardianAge && !t.local)
    .map((t) => ({ t, f: exampleOf(ctx, t, habit) })).sort((a, b) => b.f - a.f || Number(b.t.id === me) - Number(a.t.id === me) || a.t.birthDay - b.t.birthDay)[0]?.t;
}
function exampleOf(ctx: Ctx, t: Character, habit: HabitId): number {
  const H = R(ctx).habit;
  const v = HABITS[habit].dir > 0 ? t.personality[HABITS[habit].trait] : 1 - t.personality[HABITS[habit].trait];
  return v >= 0.6 ? H.same : v <= 0.4 ? H.opposite : 1;
}
/** ปีที่ได้ผล: ค่านิสัยใหม่ — ห่างจากแต่เกิดได้ไม่เกิน maxShift */
export function habitStep(ctx: Ctx, child: Character, habit: HabitId, trainer: Character): number {
  const H = R(ctx).habit;
  const { trait, dir } = HABITS[habit];
  const now = child.personality[trait];
  const born = child.bornNature?.[trait] ?? now;
  const step = H.gain * (ageOf(ctx, child) >= H.olderFrom ? H.older : 1) * exampleOf(ctx, trainer, habit);
  const next = clamp(now + dir * step, [Math.max(H.range[0], born - H.maxShift), Math.min(H.range[1], born + H.maxShift)]);
  // คนที่อยู่นอกช่วงมาแต่เกิดไม่ถูกดึงกลับ
  return dir > 0 ? Math.max(now, next) : Math.min(now, next);
}

const poorChance = (ctx: Ctx, base: number, forced: boolean) => base + (forced ? R(ctx).order.poor : 0);

// ---- เริ่ม ------------------------------------------------------------------

/** คนที่พาลูกสาวไปฝากในวังได้: ผู้เล่นหรือผัวเป็นขุนนาง เพื่อนบ้านขุนนาง หรือผู้ใหญ่ที่ฝากตัวไว้ */
export function palaceSponsor(ctx: Ctx, me: Character): string | undefined {
  const mate = livingSpouse(ctx, me);
  const patron = activePatron(ctx, me);
  return me.office ? me.name : mate?.office ? mate.name : nobleFriend(ctx, me)?.name ?? (patron && ctx.state.characters[patron.to]?.name);
}

/** สอนที่เรือนได้ไหม ยังไม่ดูว่าวิชาหรือนิสัยไหน */
export function homeGate(ctx: Ctx, me: Character, child: Character): Gate {
  const [min, max] = R(ctx).ages;
  const age = ageOf(ctx, child);
  if (!isAlive(me) || !isAlive(child) || !raiseTie(ctx, me, child) || child.office || age > max || !sameHouse(me, child) || livingSpouse(ctx, child)) return null;
  return age < min ? `อายุ ${min} ก่อน` : commonGate(ctx, me, child);
}

/** เริ่มเรื่องนี้ได้ไหม ไม่รวมว่าเด็กยอมหรือไม่ */
export function raiseProblem(ctx: Ctx, me: Character, child: Character, plan: Plan): Gate {
  const B = R(ctx);
  const tie = isAlive(me) && isAlive(child) && me !== child ? raiseTie(ctx, me, child) : undefined;
  const age = ageOf(ctx, child);
  if (!tie || child.office) return null;
  const poor = (n: number) => (purse(ctx, me) < n ? 'เงินไม่พอ' : undefined);
  if (plan.kind === 'skill' || plan.kind === 'habit') {
    const no = homeGate(ctx, me, child);
    if (no !== undefined) return no;
    if (plan.kind === 'habit') {
      if (!HABITS[plan.what]) return null;
      const t = trainerFor(ctx, child, plan.what);
      return !t ? 'ไม่มีผู้ใหญ่อยู่เรือน' : Math.abs(habitStep(ctx, child, plan.what, t) - child.personality[HABITS[plan.what].trait]) < 0.005 ? 'ฝึกไปได้เท่านี้แล้ว' : undefined;
    }
    if (!SKILL_TH[plan.what]) return null;
    if (plan.teacherId ? !teachersFor(ctx, child, plan.what).some((t) => t.id === plan.teacherId) : !bookFor(ctx, child, plan.what)) return 'ไม่มีใครในเรือนสอนได้';
    return poor(B.skill.cost);
  }
  if (tie !== 'own' || !sameHouse(me, child)) return null;
  const year = yearOf(ctx, ctx.state.meta.day);
  if (plan.kind === 'temple') {
    if (child.sex !== 'm' || age > B.temple.ages[1]) return null;
    if (age < B.temple.ages[0]) return `อายุ ${B.temple.ages[0]} ก่อน`;
    if ((child.skills['literacy'] ?? 0) >= B.temple.literacy) return 'อ่านออกเขียนได้แล้ว';
    return commonGate(ctx, me, child) ?? poor(B.temple.cost);
  }
  const P = B.palace;
  const hh = ctx.state.households[me.householdId!];
  if (child.sex !== 'f' || age > P.ages[1] || !within(year, P.period) || !(me.social.estate === 'noble' || (hh && houseMoney(ctx, hh) >= P.wealth))) return null;
  if (age < P.ages[0]) return `อายุ ${P.ages[0]} ก่อน`;
  if (placeOf(ctx, child) !== 'bangkok') return 'ต้องมีเรือนอยู่กรุงเทพฯ';
  return commonGate(ctx, me, child) ?? (palaceSponsor(ctx, me) ? poor(P.entryCost) : 'ไม่รู้จักใครที่จะพาไปฝาก');
}

/** ชื่อเรื่องที่ทำอยู่ เช่น "หัดอ่านเขียนกับแก้ว" */
export function planTitle(ctx: Ctx, r: Pick<Raising, 'kind' | 'what' | 'teacherId'>): string {
  const t = r.teacherId ? ctx.state.characters[r.teacherId]?.name : undefined;
  if (r.kind === 'temple') return 'เรียนหนังสือที่วัด';
  if (r.kind === 'palace') return 'หัดงานอยู่ในวัง';
  return r.kind === 'habit' ? `ฝึกให้${HABITS[r.what as HabitId].th}กับ${t ?? 'ผู้ใหญ่ในเรือน'}` : `หัด${SKILL_TH[r.what!]}${t ? `กับ${t}` : 'จากตำราประจำตระกูล'}`;
}

export function startRaising(ctx: Ctx, me: Character, child: Character, plan: Plan): string[] {
  const no = raiseProblem(ctx, me, child, plan);
  if (no !== undefined) throw new Error(no ?? 'ทำกับคนนี้ไม่ได้');
  const what = 'what' in plan ? plan.what : undefined;
  const w = willing(ctx, me, child, plan.kind, what);
  if (w.answer === 'no') throw new Error(`${child.name}ไม่ยอม: ${w.why}`);
  const B = R(ctx);
  const day = ctx.state.meta.day;
  const year = yearOf(ctx, day);
  const teacher = plan.kind === 'habit' ? trainerFor(ctx, child, plan.what)!.id : plan.kind === 'skill' ? plan.teacherId : undefined;
  if (w.answer === 'order') forceChild(ctx, me, child);
  const years = plan.kind === 'temple' ? B.temple.years : plan.kind === 'palace' ? B.palace.leaveAge - ageOf(ctx, child) : B.years;
  child.raising = {
    kind: plan.kind, ...(what ? { what } : {}), ...(teacher ? { teacherId: teacher } : {}), byId: me.id,
    startDay: day, years, done: 0, gained: 0, poor: 0, ...(w.answer === 'order' ? { forced: true as const } : {}),
  };
  if (plan.kind === 'habit') {
    const { trait } = HABITS[plan.what];
    child.bornNature = { [trait]: child.personality[trait], ...child.bornNature };
  }
  if (plan.kind === 'temple') {
    child.raising.from = child.skills['literacy'] ?? 0;
    child.noviceUntilYear = year + years + (countsFirstYear(ctx) ? 0 : 1);
    child.wasNovice = true;
    child.topknotCutYear ??= year;
  }
  if (plan.kind === 'palace') spend(ctx, me, B.palace.entryCost);
  const how = w.answer === 'order' ? `${me.name}สั่งให้${child.name}` : `${child.name}เริ่ม`;
  return [plan.kind === 'temple' ? `${child.name}โกนหัวไปเป็นเณรเรียนหนังสือที่วัด`
    : plan.kind === 'palace' ? `${palaceSponsor(ctx, me)}พา${child.name}ไปฝากผู้ใหญ่ฝ่ายใน เสียค่าของ ${B.palace.entryCost} ตำลึง`
      : `${how}${planTitle(ctx, child.raising)}`];
}
/** เริ่มวันนี้แล้วขึ้นปีใหม่นับเป็นปีแรกได้ไหม */
const countsFirstYear = (ctx: Ctx) => 365 - dayOfYear(ctx, ctx.state.meta.day) >= R(ctx).minDays;

// ---- จบและบันทึก --------------------------------------------------------------

export { addNote, endRaising } from './raised';

export function stopProblem(ctx: Ctx, me: Character, child: Character): Gate {
  if (!child.raising || !inCare(ctx, me, child)) return null;
  return whereabouts(ctx, me) !== 'home' ? 'ไม่ได้อยู่เรือน' : besieged(ctx, me) ? 'กรุงถูกล้อมอยู่' : undefined;
}
export function stopRaising(ctx: Ctx, me: Character, child: Character): string[] {
  const no = stopProblem(ctx, me, child);
  if (no !== undefined) throw new Error(no ?? 'ไม่มีเรื่องที่ทำอยู่');
  const { kind } = child.raising!;
  const title = planTitle(ctx, child.raising!);
  endRaising(ctx, child);
  return [kind === 'temple' ? `${child.name}ลาสึกกลับมาอยู่เรือน` : kind === 'palace' ? `${me.name}รับ${child.name}กลับจากวังมาอยู่เรือน` : `${child.name}เลิก${title}`];
}

const gotText = (n: RaisedNote) => {
  const g = n.gained ?? 0;
  if (n.kind === 'habit') return g >= 0.08 ? 'ติดตัวดี' : g >= 0.03 ? 'ติดตัวบ้าง' : 'ไม่ค่อยติดตัว';
  if (n.kind === 'palace') return n.result === 'done' ? 'อยู่จนครบ' : 'กลับมาก่อน';
  return g >= 0.5 ? `เก่งขึ้น ${Math.round(g)}` : 'แทบไม่ได้อะไร';
};
/** บันทึกหนึ่งเรื่องเป็นคำ เช่น "2301–2304 หัดอ่านเขียนกับแก้ว เก่งขึ้น 11" */
export function noteText(n: RaisedNote): string {
  const when = n.to > n.year ? `${n.year}–${n.to}` : `${n.year}`;
  if (n.kind === 'office') return `${when} ฝากเข้ารับราชการ ${n.result === 'done' ? `ได้เป็น${n.what}` : 'ไม่ได้รับ'}`;
  if (n.kind === 'promise') return `${when} หมั้นกับ${n.with} ${n.result === 'done' ? 'แล้วแต่งกัน' : n.what ?? 'แล้วเลิกกันไป'}`;
  const title = n.kind === 'temple' ? 'เรียนหนังสือที่วัด' : n.kind === 'palace' ? 'หัดงานอยู่ในวัง'
    : n.kind === 'habit' ? `ฝึกให้${HABITS[n.what as HabitId]?.th ?? ''}${n.with ? `กับ${n.with}` : ''}` : `หัด${SKILL_TH[n.what!] ?? ''}${n.with ? `กับ${n.with}` : 'จากตำรา'}`;
  return `${when} ${title} ${gotText(n)}`;
}

// ---- ผลรายปี ------------------------------------------------------------------

/** คนออกเงิน: ผู้เล่นถ้าอยู่เรือนเดียวกันหรือเป็นลูกของเขา ไม่งั้นหัวเรือนของเด็ก */
function payerOf(ctx: Ctx, child: Character): Character | undefined {
  const me = playerOf(ctx);
  if (isAlive(me) && inCare(ctx, me, child)) return me;
  const hh = child.householdId ? ctx.state.households[child.householdId] : undefined;
  const head = hh && ctx.state.characters[hh.headId];
  return isAlive(head) ? head : undefined;
}

/** ปีที่แล้วนับไม่ได้เพราะอะไร — ต่อหลังคำว่า "ปีที่แล้ว" */
function lostYear(ctx: Ctx, child: Character, year: number): string | undefined {
  const now = trouble(ctx, child);
  if (now) return { siege: 'กรุงถูกล้อม', refuge: 'ต้องหนีโรคไปอยู่ที่อื่น', plague: 'โรคระบาด' }[now];
  if (year === 2310) return 'กรุงถูกล้อมจนแตก';
  if (whereabouts(ctx, child) === 'army') return `${child.name}ไปทัพ`;
  if ((child.illYear ?? 0) >= year - 1) return `${child.name}ป่วยหนัก`;
  return ctx.content.history.some((h) => h.kind === 'plague' && h.year === year - 1) ? 'โรคระบาด' : undefined;
}

/** 1 ม.ค. ก่อนรอบออกเรือน: ผลของปีที่ผ่านมาของทุกคนที่มีเรื่องทำอยู่ */
export function raisingYearTick(ctx: Ctx): string[] {
  const out: string[] = [];
  const me = playerOf(ctx);
  for (const child of Object.values(ctx.state.characters)) {
    if (!child.raising || !isAlive(child)) continue;
    const near = isAlive(me) && inCare(ctx, me, child);
    const line = yearOfRaising(ctx, child, child.raising);
    if (near && line) out.push(line);
  }
  return out;
}

function yearOfRaising(ctx: Ctx, child: Character, r: Raising): string {
  const B = R(ctx);
  const year = yearOf(ctx, ctx.state.meta.day);
  if (r.kind === 'temple' && child.noviceUntilYear === undefined) { endRaising(ctx, child); return ''; } // สึกมาก่อนทางอื่น
  if (ctx.state.meta.day - r.startDay < B.minDays) return '';
  const lost = lostYear(ctx, child, year);
  if (lost) {
    if (r.kind === 'temple') child.noviceUntilYear = Math.max(child.noviceUntilYear!, year + r.years - r.done);
    return `ปีที่แล้ว${lost} ${child.name}ไม่ได้${planTitle(ctx, r)}`;
  }
  const changed = keepTeacher(ctx, child, r);
  if (changed === null) {
    const title = planTitle(ctx, r);
    endRaising(ctx, child);
    return `ไม่มีใครสอน${child.name}ต่อ ${child.name}จึงเลิก${title}`;
  }
  const cost = r.kind === 'skill' ? B.skill.cost : r.kind === 'temple' ? B.temple.cost : r.kind === 'palace' ? B.palace.cost : 0;
  const payer = payerOf(ctx, child);
  if (cost && (!payer || purse(ctx, payer) < cost)) {
    r.unpaid = (r.unpaid ?? 0) + 1;
    if (r.unpaid < 2) {
      if (r.kind === 'temple') child.noviceUntilYear = year + r.years - r.done;
      return `ปีที่แล้วไม่มีเงินส่ง${child.name} จึงไม่ได้${planTitle(ctx, r)}`;
    }
    const title = planTitle(ctx, r);
    endRaising(ctx, child);
    return `ไม่มีเงินส่ง${child.name}สองปีติดกัน ${child.name}จึงเลิก${title}`;
  }
  delete r.unpaid;
  if (cost) spend(ctx, payer!, cost);
  r.done++;
  const said = giveYear(ctx, child, r);
  const title = planTitle(ctx, r);
  // อยู่วังนับที่อายุ ไม่ใช่จำนวนปี · รู้เท่าครูแล้วไม่ต้องเรียนจนครบ
  if (r.kind === 'palace') r.years = ageOf(ctx, child) >= B.palace.leaveAge ? r.done : r.done + B.palace.leaveAge - ageOf(ctx, child);
  if (said === ENOUGH) r.years = r.done;
  if (r.done < r.years) return `${changed}${child.name}${title} ปีที่ ${r.done} ${said}`;
  endRaising(ctx, child);
  if (r.kind === 'temple') return `${child.name}เรียนหนังสือที่วัดครบ ${r.years} ปี สึกกลับมาอยู่เรือน อ่านออกเขียนได้แล้ว`;
  if (r.kind === 'palace') {
    addPrestige(ctx, dynastyOf(ctx, child), B.palace.prestige, 'kin', `${child.name}หัดงานในวังจนครบ`);
    return `${child.name}อยู่ในวังจนอายุ ${ageOf(ctx, child)} ปี กลับมาอยู่เรือนแล้ว`;
  }
  return said === ENOUGH ? `${changed}${child.name}${title}จน${ENOUGH}` : `${changed}${child.name}${title}ครบ ${r.years} ปี ${said}`;
}

/** ครูยังสอนได้ → '' · เปลี่ยนคนสอน → คำบอก · ไม่มีใครแล้ว → null */
function keepTeacher(ctx: Ctx, child: Character, r: Raising): string | null {
  if (r.kind === 'temple' || r.kind === 'palace') return '';
  const now = r.teacherId ? ctx.state.characters[r.teacherId] : undefined;
  if (r.teacherId ? canGoOn(ctx, now, child) : familyManual(ctx, child)?.teaches?.skill === r.what) return '';
  const next = r.kind === 'habit' ? trainerFor(ctx, child, r.what as HabitId) : teachersFor(ctx, child, r.what!)[0];
  if (next) r.teacherId = next.id;
  else if (r.kind === 'skill' && bookFor(ctx, child, r.what!)) delete r.teacherId;
  else return null;
  return next ? `${next.name}มาสอนแทน ` : 'เรียนต่อจากตำรา ';
}

const ENOUGH = 'รู้เท่าที่สอนได้แล้ว';
/** ผลของหนึ่งปี — คืนคำสั้นๆ ที่บอกว่าได้แค่ไหน */
function giveYear(ctx: Ctx, child: Character, r: Raising): string {
  const B = R(ctx);
  if (r.kind === 'temple') {
    const from = r.from ?? 0;
    const now = child.skills['literacy'] ?? 0;
    const next = Math.max(now, round1(from + ((B.temple.literacy - from) * r.done) / r.years));
    child.skills['literacy'] = next;
    r.gained = next - from;
    return 'อ่านเขียนได้มากขึ้น';
  }
  if (r.kind === 'palace') {
    for (const [s, n] of [['cooking', B.palace.craft], ['handicraft', B.palace.craft], ['literacy', B.palace.literacy]] as const) child.skills[s] = Math.min(100, (child.skills[s] ?? 0) + n);
    for (const p of livingParents(ctx, child)) adjustBond(ctx, child, p, 'affection', -B.palace.missHome);
    r.gained += B.palace.craft;
    return 'งานครัวและงานฝีมือดีขึ้น';
  }
  const teacher = r.teacherId ? must(ctx.state.characters[r.teacherId], 'teacher') : undefined;
  if (ctx.rng.chance(poorChance(ctx, r.kind === 'skill' ? B.skill.poor : B.habit.poor, !!r.forced))) {
    r.poor++;
    if (r.forced) r.tired = true;
    return r.forced ? 'แทบไม่ได้อะไร เพราะไม่อยากทำ' : 'ปีนี้แทบไม่ได้อะไร';
  }
  if (r.kind === 'skill') {
    const now = child.skills[r.what!] ?? 0;
    const next = skillYear(ctx, child, r.what!, teacher, now);
    child.skills[r.what!] = next;
    r.gained += next - now;
    return next > now && next < skillYear(ctx, child, r.what!, teacher, next) ? 'เก่งขึ้น' : ENOUGH;
  }
  const { trait, th } = HABITS[r.what as HabitId];
  const now = child.personality[trait];
  child.personality[trait] = habitStep(ctx, child, r.what as HabitId, teacher!);
  const moved = Math.abs(child.personality[trait] - now);
  r.gained += moved;
  if (r.what === 'firm') adjustBond(ctx, child, teacher!, 'affection', -B.habit.firmHurt);
  return moved > 0 ? `ดู${th}ขึ้น` : 'ไม่ต่างจากเดิม';
}

/** ค่านิสัยเมื่อฝึกจบแผนถ้าได้ผลทุกปี — ตัวเลขที่บอกก่อนกด */
export function habitAfter(ctx: Ctx, child: Character, habit: HabitId, trainer: Character, years = R(ctx).years): number {
  const { trait } = HABITS[habit];
  const sim: Character = { ...child, personality: { ...child.personality }, bornNature: { [trait]: child.personality[trait], ...child.bornNature } };
  for (let i = 0; i < years; i++) sim.personality[trait] = habitStep(ctx, sim, habit, trainer);
  return sim.personality[trait];
}

/** โอกาสที่ปีหนึ่งจะไม่ได้ผล — ตัวเลขที่บอกก่อนกด */
export const poorYearChance = (ctx: Ctx, kind: 'skill' | 'habit', forced: boolean): number => poorChance(ctx, R(ctx)[kind].poor, forced);

/** เด็กขึ้นเป็นผู้เล่น: เรื่องที่ผู้ใหญ่จัดให้จบลง ยกเว้นที่เป็นเณรอยู่ ซึ่งอยู่ต่อจนครบปี */
export function raisedTakesOver(ctx: Ctx, heir: Character): void {
  if (heir.raising && heir.raising.kind !== 'temple') endRaising(ctx, heir);
}

/** ลูกหลานที่ผู้เล่นดูแลได้ และคนในเรือนที่ผู้เล่นคนก่อนจัดเรื่องไว้ให้ */
export const myYoung = (ctx: Ctx, me: Character): Character[] =>
  Object.values(ctx.state.characters).filter((c) => isAlive(c) && (!!raiseTie(ctx, me, c) || ((!!c.raising || c.marks?.['raise:back'] !== undefined) && inCare(ctx, me, c)))).sort((a, b) => a.birthDay - b.birthDay);
