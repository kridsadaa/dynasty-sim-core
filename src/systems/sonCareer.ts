import { ageOf, isAlive, must, yearOf, type Ctx } from '../core/ctx';
import type { Character, DepartmentDef, OfficePostDef, TagId } from '../core/types';
import { activePatron, applyCareer, blameFriend, blamePatron, canServe, eligibleDepartments, holderOf, moveUp, nobleFriend, officeIncome, postName, postOf, deptOf } from './career';
import { livingSpouse } from './factory';
import { purse, spend } from './marriage';
import { hearsKin, kinFall, kinNear, kinRise } from './prestige';
import { addNote, commonGate, forceChild, raiseTie, willing, type Gate } from './raising';
import { whereabouts } from './whereabouts';

// ============================================================================
// ฝากลูกชายเข้ารับราชการ และราชการของลูกปีต่อปี (docs/design-raising.md ข้อ 6)
//  13–20 ฝากเป็นมหาดเล็ก (ครบ 2 ปีและอายุ 18 จึงเลือกกรม) · 21–35 ฝากเข้ากรมที่วิชาถึง
//  officeChance ใช้ทั้งตอนบอกก่อนกดและตอนทอยจริง · รายได้เข้าเงินของลูกเอง
//  careerYearTick ทำเฉพาะผู้เล่น husbandYearTick ทำเฉพาะผัวของผู้เล่น — ไฟล์นี้ทำเฉพาะลูกหลานที่ผู้เล่นฝากไว้ (marks raise:office)
//  lore: social.royal_pages_1680s, social.official_sponsor_and_kin_liability — ตัวเลขทั้งหมดเป็นของเกม
// ============================================================================

const O = (ctx: Ctx) => ctx.content.balance.raising.office;
const within = (n: number, [min, max]: readonly [number, number]) => n >= min && n <= max;

/** วิชาที่กรมดู — กรมที่ไม่ได้กำหนดเกณฑ์ใช้วิชาที่ตรงงาน */
const DEPT_SKILL: Record<string, string> = { patrol: 'combat', royal_chamber_right: 'speech', royal_scholars: 'literacy', royal_treasury: 'stewardship', royal_physicians: 'medicine' };
/** นิสัยที่เข้ากับงานของกรม 0..1 (0.5 = กลางๆ) */
export function deptNature(ch: Character, deptId: string | undefined): number {
  const p = ch.personality;
  return deptId === 'patrol' ? p.boldness : deptId === 'royal_chamber_right' ? p.agreeableness
    : deptId === 'royal_physicians' ? p.resilience : deptId === 'royal_scholars' || deptId === 'royal_treasury' ? 1 - p.boldness : 0.5;
}

/** เป็นลูกหลานที่ผู้เล่นฝากเข้าราชการ */
export const placed = (c: Character) => !!c.office && c.marks?.['raise:office'] !== undefined;
const serving = (ctx: Ctx, me: Character) => Object.values(ctx.state.characters).filter((c) => isAlive(c) && placed(c) && raiseTie(ctx, me, c)).length;

export interface OfficeAsk { dept?: DepartmentDef; gift: number }
const extraFor = (ctx: Ctx, gift: number) => O(ctx).gifts.find(([cost]) => cost === gift)?.[1];

export function officeChance(ctx: Ctx, me: Character, child: Character, ask: OfficeAsk): number {
  const B = O(ctx);
  const need = ask.dept?.requires?.find((c) => c.type === 'skill');
  const skill = ask.dept && DEPT_SKILL[ask.dept.id];
  const over = skill ? (child.skills[skill] ?? 0) - (need?.type === 'skill' ? need.min ?? B.skillBase : B.skillBase) : 0;
  return Math.min(B.cap, (ask.dept ? B.dept : B.page) + (me.office || livingSpouse(ctx, me)?.office ? B.mine : 0)
    + (activePatron(ctx, me) || nobleFriend(ctx, me) ? B.patron : 0) + (extraFor(ctx, ask.gift) ?? 0)
    + Math.max(0, Math.min(B.skillMax, Math.floor(over / 10) * B.per10)));
}

/** ฝากเข้ารับราชการตอนนี้ได้ไหม ยังไม่ดูกรมและของกำนัล */
export function officeGate(ctx: Ctx, me: Character, child: Character): Gate {
  const B = O(ctx);
  const age = ageOf(ctx, child);
  if (!isAlive(me) || !isAlive(child) || raiseTie(ctx, me, child) !== 'own' || !canServe(child) || child.office || child.retired || age > B.deptAges[1]) return null;
  if (age < B.pageAges[0]) return age < 7 ? null : `อายุ ${B.pageAges[0]} ก่อน`;
  if (child.disgrace) return 'ติดความผิดอยู่';
  if (yearOf(ctx, ctx.state.meta.day) === 2310) return 'บ้านเมืองเพิ่งแตก ยังไม่มีราชการให้เข้า';
  const last = child.marks?.['raise:office'];
  const left = last === undefined ? 0 : last + B.retryYears * 365 - ctx.state.meta.day;
  return commonGate(ctx, me, child) ?? (left > 0 ? `เพิ่งขอไป รออีกราว ${Math.max(1, Math.round(left / 30.4))} เดือน` : serving(ctx, me) >= B.atOnce ? `ผู้ใหญ่รับฝากทีละ ${B.atOnce} คน ตอนนี้มีลูกหลานรับราชการอยู่แล้ว` : undefined);
}

/** ทางที่ฝากได้: มหาดเล็ก (ไม่มีกรม) หรือกรมที่วิชาถึง */
export function officePaths(ctx: Ctx, child: Character): Array<DepartmentDef | undefined> {
  return within(ageOf(ctx, child), O(ctx).pageAges) ? [undefined] : eligibleDepartments(ctx, child);
}

export function officeProblem(ctx: Ctx, me: Character, child: Character, ask: OfficeAsk): Gate {
  const no = officeGate(ctx, me, child);
  if (no !== undefined) return no;
  if (extraFor(ctx, ask.gift) === undefined || !officePaths(ctx, child).some((d) => d?.id === ask.dept?.id)) return 'ยังเข้ากรมนี้ไม่ได้';
  return purse(ctx, me) < ask.gift ? 'เงินไม่พอ' : undefined;
}

export function askOffice(ctx: Ctx, me: Character, child: Character, ask: OfficeAsk): string[] {
  const no = officeProblem(ctx, me, child, ask);
  if (no !== undefined) throw new Error(no ?? 'ทำกับคนนี้ไม่ได้');
  const w = willing(ctx, me, child, 'office');
  if (w.answer === 'no') throw new Error(`${child.name}ไม่ยอม: ${w.why}`);
  const chance = officeChance(ctx, me, child, ask); // คิดก่อนจ่ายและก่อนสั่ง ให้ตรงกับที่บอกไว้
  if (w.answer === 'order') forceChild(ctx, me, child);
  if (ask.gift) spend(ctx, me, ask.gift);
  child.marks = { ...child.marks, 'raise:office': ctx.state.meta.day };
  const year = yearOf(ctx, ctx.state.meta.day);
  const gift = ask.gift ? ` เสียของกำนัล ${ask.gift} ตำลึง` : '';
  if (!ctx.rng.chance(chance)) {
    addNote(ctx, child, { year, kind: 'office', result: 'failed' });
    return [`${me.name}พา${child.name}ไปฝากเข้ารับราชการ แต่ผู้ใหญ่ยังไม่รับ${gift}`];
  }
  const lines = applyCareer(ctx, child, ask.dept ? 'enter_dept' : 'enter', ask.dept?.id);
  addNote(ctx, child, { year, kind: 'office', what: postName(ctx, child), result: 'done' });
  return [`${me.name}พา${child.name}ไปฝากเข้ารับราชการ${gift}`, ...lines];
}

// ---- มหาดเล็กถึงเวลาเลือกกรม --------------------------------------------------

export function readyForDept(ctx: Ctx, child: Character): boolean {
  const B = O(ctx);
  return isAlive(child) && placed(child) && postOf(ctx, child)?.rank === 0 && ageOf(ctx, child) >= B.deptAge && ctx.state.meta.day - child.office!.sinceDay >= B.pageYears * 365;
}
export const deptProblem = (ctx: Ctx, me: Character, child: Character | undefined, deptId: string | undefined): Gate =>
  !child || !raiseTie(ctx, me, child) || !readyForDept(ctx, child) ? 'ไม่ได้เป็นมหาดเล็กแล้ว' : eligibleDepartments(ctx, child).some((d) => d.id === deptId) ? undefined : 'วิชายังไม่ถึงเกณฑ์ของกรม';
export const joinDept = (ctx: Ctx, child: Character, deptId: string): string[] => risen(ctx, child, applyCareer(ctx, child, 'assign', deptId));

/** ได้เลื่อนจริง ตระกูลได้หน้าตามความใกล้ (prestige.ts) */
function risen(ctx: Ctx, who: Character, lines: string[]): string[] {
  if (lines.length) kinRise(ctx, who);
  return lines;
}

/** โอกาสเลื่อนต่อปี — นิสัยที่เข้ากับกรมคูณ 0.7–1.3 */
export function promoteChance(ctx: Ctx, child: Character): number {
  const [lo, hi] = O(ctx).habit;
  return O(ctx).promote * (lo + (hi - lo) * deptNature(child, child.office?.deptId));
}

/**
 * ตำแหน่งขั้น 3 ที่ญาติคนนี้มีสิทธิ์ขึ้น: ไม่ใช่หัวหน้ากรม ไม่มีคนครอง และทั้งตระกูลมีญาติขั้นนี้ได้ครั้งละคน
 * กรมที่ขั้น 3 คือหัวหน้ากรม (กองตระเวน) → ย้ายไปกรมที่วิชาของเขาถึง เก่งทางไหนไปทางนั้นก่อน
 */
export function luangPost(ctx: Ctx, c: Character): { dept: DepartmentDef; post: OfficePostDef } | undefined {
  const L = ctx.content.balance.kinPrestige.luang;
  const post = postOf(ctx, c);
  if (post?.rank !== 2) return undefined;
  const day = ctx.state.meta.day;
  const blamed = c.marks?.['office:blamed'];
  if ((c.serviceYears ?? 0) < L.years || (day - c.office!.sinceDay) / 365 < post.minYears) return undefined;
  if (blamed !== undefined && day - blamed < L.clean * 365) return undefined;
  const others = Object.values(ctx.state.characters).filter((o) => o !== c && isAlive(o) && !!o.office);
  const player = ctx.state.meta.playerCharacterId;
  if (others.some((o) => o.id !== player && (postOf(ctx, o)?.rank ?? 0) >= 3)) return undefined;
  const skill = (d: DepartmentDef) => c.skills[DEPT_SKILL[d.id] ?? ''] ?? 0;
  const third = (d: DepartmentDef) => (d.posts.some((p) => p.rank > 3) ? d.posts.find((p) => p.rank === 3) : undefined);
  const own = deptOf(ctx, c);
  for (const dept of third(own) ? [own] : eligibleDepartments(ctx, c).filter(third).sort((a, b) => skill(b) - skill(a))) {
    const next = third(dept)!;
    if (skill(dept) < L.skill) continue;
    // ตัวที่เล่นอยู่กรมเดียวกัน: ที่ว่างเดียวเหลือไว้ให้เขา
    if (next.unique && (holderOf(ctx, dept, next, c) || others.some((o) => o.id === player && o.office!.deptId === dept.id))) continue;
    return { dept, post: next };
  }
  return undefined;
}

/** เรื่องของญาติที่มาถึงเรือนเรา (event kin.*) */
export interface KinNews { event: 'kin.raised' | 'kin.case'; bindings: Record<string, Character['id']>; vars: Record<string, TagId> }

/** ปีก่อนผลัดแผ่นดินหรือเปลี่ยนการปกครอง → คดีของคนตำแหน่งใหญ่ตามมาในปีนี้ */
function afterSuccession(ctx: Ctx, year: number): string | undefined {
  const last = ctx.content.history.find((h) => h.kind === 'succession' && h.year === year - 1);
  return last && (last.tag === 'history:revolution_2475' ? 'หลังเปลี่ยนการปกครอง' : 'หลังผลัดแผ่นดิน');
}

/** 1 ม.ค.: รายได้ เลื่อน และความผิดของญาติที่เคยฝากไว้ · บอกผู้เล่นเมื่อเป็นญาติในวงที่คนนับ (kinNear) */
export function sonCareerYearTick(ctx: Ctx): { lines: string[]; events: KinNews[] } {
  const S = ctx.state;
  const B = O(ctx);
  const N = ctx.content.balance.kinPrestige;
  const me = S.characters[S.meta.playerCharacterId];
  const mate = isAlive(me) ? livingSpouse(ctx, me)?.id : undefined;
  const lines: string[] = [];
  const events: KinNews[] = [];
  const upheaval = afterSuccession(ctx, yearOf(ctx, S.meta.day));
  for (const c of Object.values(S.characters)) {
    if (!placed(c) || !isAlive(c) || c.id === me?.id || c.id === mate) continue;
    const mine = isAlive(me) && !!raiseTie(ctx, me, c);
    const tie = me && kinNear(ctx, me, c)?.tie;
    const say = (more: string[]) => { if (mine || tie) lines.push(...more); };
    const news = (event: KinNews['event'], title: string, vars: Record<string, string> = {}) => {
      if (me && tie && hearsKin(ctx, me)) events.push({ event, bindings: { actor: me.id, kinsman: c.id }, vars: { tie, post: title as TagId, ...vars as Record<string, TagId> } });
    };
    const post = must(postOf(ctx, c), 'post');
    c.social.wealth += Math.round(officeIncome(ctx, post.sakdina) * B.keep * 10) / 10; // ที่เหลือใช้กินอยู่ของเขาเอง
    c.serviceYears = (c.serviceYears ?? 0) + 1;
    // ไม่มีใครเลือกกรมให้จนพ้นวัยมหาดเล็ก (ผู้เล่นไม่อยู่หรือเปลี่ยนรุ่นไปแล้ว) → เข้ากรมที่เข้ากับนิสัย
    if (post.rank === 0) {
      const fit = eligibleDepartments(ctx, c).sort((a, b) => deptNature(c, b.id) - deptNature(c, a.id))[0];
      if (ageOf(ctx, c) >= ctx.content.balance.career.pageMaxAge && fit) say(joinDept(ctx, c, fit.id));
      continue;
    }
    if (whereabouts(ctx, c) !== 'home') continue;
    if (post.rank >= 3 && upheaval && ctx.rng.chance(N.trialChance)) {
      const title = postName(ctx, c);
      const said = applyCareer(ctx, c, 'remove');
      kinFall(ctx, c, 'trial');
      say([`${c.name}มีคนฟ้อง${upheaval}`, ...said]);
      news('kin.case', title, { upheaval });
      continue;
    }
    if (ctx.rng.chance(B.offence)) {
      const said = applyCareer(ctx, c, post.rank > 1 ? 'demote' : 'remove');
      c.marks = { ...c.marks, 'office:blamed': S.meta.day };
      kinFall(ctx, c, c.office ? 'demoted' : 'removed');
      say([`${c.name}ทำผิดในราชการ`, ...said]);
      if (mine) lines.push(...blamePatron(ctx, me!, c), ...blameFriend(ctx, me!, c));
      continue;
    }
    const years = Math.floor((S.meta.day - c.office!.sinceDay) / 365);
    const next = deptOf(ctx, c).posts.find((p) => p.rank === post.rank + 1);
    if (post.rank === 1 && next && years >= post.minYears && ctx.rng.chance(promoteChance(ctx, c))) say(risen(ctx, c, applyCareer(ctx, c, 'promote')));
    // ขั้นสามขึ้นได้ครั้งละคน ขั้นสี่ขึ้นไปเหลือไว้ให้ผู้เล่น
    else {
      const up = luangPost(ctx, c);
      if (!up || !ctx.rng.chance(N.luang.chance)) continue;
      say(risen(ctx, c, moveUp(ctx, c, up.dept, up.post)));
      news('kin.raised', postName(ctx, c));
    }
  }
  return { lines, events };
}
