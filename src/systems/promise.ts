import { ageOf, grown, grownDay, isAlive, WED_AGE, yearOf, type Ctx } from '../core/ctx';
import type { Character, CharacterId, FamilyPromise } from '../core/types';
import { forgetLocal, isSingle, setRelation, spawnLocal } from './acquaintance';
import { inLawNames, livingParents, livingSpouse, spouseAgeFor, wed } from './factory';
import { npcSinsot, purse, settleNpcSinsot, sinsotFor, spend } from './marriage';
import { addNote, commonGate, hardTimes, inCare, raiseTie, willing, type Gate } from './raising';
import { unwell } from './branching';
import { whereabouts } from './whereabouts';

// ============================================================================
// หมั้นไว้ให้ (docs/design-raising.md ข้อ 7) — ข้อตกลงของผู้ใหญ่สองบ้าน มีวันนัดแต่งหลังทั้งสองคนอายุครบ 18
//  ก่อนถึงวันแต่งไม่มีเรื่องเกี้ยวหรือพบกันสองคน · ถึงวันแล้วถามความสมัครใจของลูกใหม่ ไม่ยอมก็ไม่มีงาน
//  promiseDay = ที่เดียวที่คำนวณวันแต่ง · promiseToday เดินทุกวัน: คู่หมั้นตาย เลื่อน หรือถึงวัน
//  Character.promise อยู่ทั้งสองฝ่าย แยกจาก betrothal ซึ่งเป็นของผู้เล่นคนเดียว (marriage.ts tickMarriage)
//  lore: kinship.betrothal_khanmak_three_seals, kinship.parental_consent_three_seals — ตัวเลขเป็นของเกม
// ============================================================================

const P = (ctx: Ctx) => ctx.content.balance.raising.promise;
const today = (ctx: Ctx) => ctx.state.meta.day;

/** วันแต่ง: ทั้งสองคนครบ 18 แล้ว และห่างจากวันหมั้นอย่างน้อย minDays */
export const promiseDay = (ctx: Ctx, a: Character, b: Character): number => Math.max(grownDay(ctx, a, b), today(ctx) + P(ctx).minDays);

const offersOf = (ctx: Ctx, child: Character): Character[] =>
  (child.promiseOffers?.ids ?? []).map((id) => ctx.state.characters[id]).filter((c): c is Character => isAlive(c) && !!c.local && isSingle(ctx, c));
export const promiseOffers = offersOf;

/** หมั้นคนนี้ไว้ได้ไหม ยังไม่ดูว่ากับใคร */
export function promiseGate(ctx: Ctx, me: Character, child: Character): Gate {
  const B = P(ctx);
  const age = ageOf(ctx, child);
  const node = ctx.state.familyNodes[child.familyNodeId];
  if (!isAlive(me) || !isAlive(child) || raiseTie(ctx, me, child) !== 'own' || child.social.estate === 'monk' || node?.spouseIds.length || livingSpouse(ctx, child)) return null;
  if (age < B.minAge) return age < 13 ? null : `อายุ ${B.minAge} ก่อน`;
  if (child.promise) return `หมั้นไว้กับ${ctx.state.characters[child.promise.toId]?.name ?? 'บ้านหนึ่ง'}แล้ว`;
  const last = child.marks?.['raise:promise'];
  const left = last === undefined ? 0 : last + B.retryDays - today(ctx);
  const at = whereabouts(ctx, child);
  // ราชการหรือเรียนอะไรอยู่ก็หมั้นได้ ต้องอยู่ให้ผู้ใหญ่พูดคุยกัน
  const busy = commonGate(ctx, me, child.raising ? { ...child, raising: undefined } : child);
  if (left > 0) return `เพิ่งเลิกหมั้น รออีกราว ${Math.max(1, Math.round(left / 30.4))} เดือน`;
  return at === 'palace' ? `${child.name}อยู่ในวัง` : busy;
}

/** ถามหาบ้านที่เหมาะ — ได้คนมาให้เลือก ถามใหม่ได้เมื่อพ้น offerDays */
export function searchProblem(ctx: Ctx, me: Character, child: Character): Gate {
  const no = promiseGate(ctx, me, child);
  if (no !== undefined) return no;
  const left = child.promiseOffers ? child.promiseOffers.day + P(ctx).offerDays - today(ctx) : 0;
  return left > 0 ? `เพิ่งถามหาไป รออีกราว ${Math.max(1, Math.round(left / 30.4))} เดือน` : undefined;
}
export function searchHomes(ctx: Ctx, me: Character, child: Character): string[] {
  const no = searchProblem(ctx, me, child);
  if (no !== undefined) throw new Error(no ?? 'ทำกับคนนี้ไม่ได้');
  dropOffers(ctx, child);
  const B = P(ctx);
  const sex = child.sex === 'm' ? 'f' : 'm';
  const age = ageOf(ctx, child);
  const own = ctx.content.trades.filter((t) => t.estate === child.social.estate);
  const people: Character[] = [];
  for (let i = 0; i < B.candidates; i++) {
    const trade = ctx.rng.weighted(own.length && ctx.rng.chance(ctx.content.balance.matchmaking.sameEstateShare) ? own : ctx.content.trades.filter((t) => t.estate !== 'that'), (t) => t.weight);
    // ลูกยังไม่ถึง 18: อีกฝ่ายรุ่นเดียวกันจริง · ถึงแล้วใช้เกณฑ์อายุคู่ครองปกติ
    const other = age < WED_AGE ? Math.max(B.minAge, age + Math.round(ctx.rng.range(-B.gap, B.gap))) : spouseAgeFor(ctx, sex, age);
    const ch = spawnLocal(ctx, me, {
      sex, age: other, single: true, distance: ctx.rng.chance(0.5) ? 'near' : 'town', ...(trade ? { trade } : {}),
      avoid: new Set([...inLawNames(ctx, child), ...people.map((p) => p.name)]),
    });
    setRelation(ctx, me.id, ch.id, 'acquaintance', 0.05);
    people.push(ch);
  }
  child.promiseOffers = { day: today(ctx), ids: people.map((p) => p.id) };
  return [`${me.name}ฝากผู้ใหญ่ถามหาบ้านที่มีลูกวัยใกล้กับ${child.name} ได้มา ${people.length} บ้าน`];
}

/** บ้านที่ไม่ได้เลือก เลิกติดต่อกันไป */
export function dropOffers(ctx: Ctx, child: Character, keep?: CharacterId): void {
  const wanted = new Set(Object.values(ctx.state.intents).map((i) => i.targetId));
  for (const c of offersOf(ctx, child)) if (c.id !== keep && !c.promise && !wanted.has(c.id)) forgetLocal(ctx, c);
  delete child.promiseOffers;
}

export function promiseProblem(ctx: Ctx, me: Character, child: Character, other: Character | undefined): Gate {
  const no = promiseGate(ctx, me, child);
  if (no !== undefined) return no;
  const B = P(ctx);
  const [a, b] = [ageOf(ctx, child), other ? ageOf(ctx, other) : 0];
  if (!other || !offersOf(ctx, child).includes(other) || other.promise || other.sex === child.sex) return 'บ้านนั้นไม่ว่างแล้ว';
  if (b < B.minAge || (Math.min(a, b) < WED_AGE && Math.abs(a - b) > B.gap)) return 'อายุห่างกันเกินไป';
  return child.sex === 'm' && purse(ctx, me) < ctx.content.balance.marriage.khanmak ? 'เงินไม่พอ' : undefined;
}

export function makePromise(ctx: Ctx, me: Character, child: Character, other: Character): string[] {
  const no = promiseProblem(ctx, me, child, other);
  if (no !== undefined) throw new Error(no ?? 'ทำกับคนนี้ไม่ได้');
  const w = willing(ctx, me, child, 'promise');
  if (w.answer !== 'yes') throw new Error(`${child.name}ไม่ยอม: ${w.why}`);
  const day = promiseDay(ctx, child, other);
  const both: Omit<FamilyPromise, 'toId'> = { byId: me.id, madeDay: today(ctx), weddingDay: day, delays: 0 };
  child.promise = { ...both, toId: other.id, estate: other.social.estate };
  other.promise = { ...both, toId: child.id };
  dropOffers(ctx, child, other.id);
  const paid = child.sex === 'm' ? spend(ctx, me, ctx.content.balance.marriage.khanmak) : 0;
  return [`ผู้ใหญ่สองบ้านตกลงหมั้น${child.name}กับ${other.name} นัดแต่ง พ.ศ. ${yearOf(ctx, day)} เมื่ออายุครบ ${WED_AGE} แล้วทั้งคู่${paid ? ` เสียขันหมาก ${paid} ตำลึง` : ''}`];
}

function clear(ctx: Ctx, child: Character): Character | undefined {
  const other = child.promise && ctx.state.characters[child.promise.toId];
  delete child.promise;
  if (other) delete other.promise;
  return other;
}
function note(ctx: Ctx, child: Character, p: FamilyPromise, name: string, result: 'done' | 'stopped', what?: string): void {
  addNote(ctx, child, { year: yearOf(ctx, p.madeDay), kind: 'promise', with: name, result, ...(what ? { what } : {}) });
}

/** เลิกหมั้น · shame = เป็นฝ่ายเราที่ขอเลิก ตระกูลเสียหน้า */
export function breakPromise(ctx: Ctx, child: Character, shame: boolean, why = 'แล้วเลิกกันไป'): string[] {
  const p = child.promise;
  if (!p) return [];
  const other = clear(ctx, child);
  const name = other?.name ?? 'อีกบ้านหนึ่ง';
  note(ctx, child, p, name, 'stopped', why);
  if (!shame) return [`เลิกหมั้น${child.name}กับ${name} ไม่มีบ้านไหนเสียหน้า`];
  child.marks = { ...child.marks, 'raise:promise': today(ctx) };
  const dyn = child.dynastyId ? ctx.state.dynasties[child.dynastyId] : undefined;
  if (dyn) dyn.prestige = Math.max(0, dyn.prestige - P(ctx).breakPrestige);
  return [`${child.name}เลิกหมั้นกับ${name} ผู้ใหญ่บ้านนั้นไม่พอใจ${child.sex === 'm' ? ' ไม่คืนขันหมาก' : ''}`];
}
export const breakProblem = (ctx: Ctx, me: Character, child: Character): Gate =>
  !child.promise || !inCare(ctx, me, child) ? null : whereabouts(ctx, me) !== 'home' ? 'ไม่ได้อยู่เรือน' : undefined;

/** เลื่อนครั้งต่อไปแล้วบ้านนั้นจะไม่รอ */
export const lastDelay = (ctx: Ctx, child: Character): boolean => (child.promise?.delays ?? 0) >= P(ctx).maxDelays;
/** เลื่อนไปหนึ่งปี · asked = เราเป็นฝ่ายขอ นับหน และขอเกินกำหนดก็เลิกกันโดยตระกูลเสียหน้าเท่ากับขอเลิกเอง */
export function delayPromise(ctx: Ctx, child: Character, asked = true): string[] {
  const p = child.promise!;
  const other = ctx.state.characters[p.toId];
  if (asked && lastDelay(ctx, child)) return [`${other?.name ?? 'บ้านนั้น'}รอมาหลายปีแล้ว ไม่ยอมเลื่อนอีก`, ...breakPromise(ctx, child, true, 'แต่เลื่อนจนเลิกกันไป')];
  for (const c of [child, other]) if (c?.promise) { c.promise = { ...c.promise, delays: p.delays + (asked ? 1 : 0), weddingDay: today(ctx) + P(ctx).delayDays }; delete c.promise.asked; }
  return [`เลื่อนงานแต่งของ${child.name}กับ${other?.name ?? ''}ไปอีกปี`];
}

/** เรื่องของอีกฝ่ายที่เปลี่ยนไปจากวันหมั้น */
export function partnerNews(ctx: Ctx, child: Character): string | undefined {
  const p = child.promise;
  const other = p && ctx.state.characters[p.toId];
  if (!isAlive(other)) return undefined;
  return unwell(ctx, other) ?? (p!.estate && other.social.estate !== p!.estate ? `${other.name}ไม่ได้มีฐานะเหมือนวันหมั้น` : undefined);
}

/** ถึงวันแล้วแต่งได้ไหม — ถามก่อนแสดงตัวเลือกและตอนแต่งจริง */
export function promiseWedProblem(ctx: Ctx, me: Character, child: Character): string | undefined {
  const other = child.promise && ctx.state.characters[child.promise.toId];
  if (!isAlive(other) || livingSpouse(ctx, child)) return 'ไม่ได้หมั้นกันแล้ว';
  if (!grown(ctx, child, other)) return `ยังอายุไม่ครบ ${WED_AGE}`;
  const w = willing(ctx, me, child, 'promise');
  return w.answer === 'yes' ? undefined : `${child.name}ไม่ยอม: ${w.why}`;
}
/** สินสอดในวันแต่ง: ลูกชายจ่าย ลูกสาวได้ */
export const promiseSinsot = (ctx: Ctx, child: Character): number => {
  const other = child.promise && ctx.state.characters[child.promise.toId];
  return other ? npcSinsot(ctx, child, other) : 0;
};
export function wedPromised(ctx: Ctx, me: Character, child: Character): string[] {
  const no = promiseWedProblem(ctx, me, child);
  if (no) return [`ยังแต่งไม่ได้: ${no}`];
  const p = child.promise!;
  const other = clear(ctx, child)!;
  const paid = settleNpcSinsot(ctx, child, other);
  note(ctx, child, p, other.name, 'done');
  return [`${wed(ctx, child, other)}${paid ? ` (สินสอด ${paid} ตำลึง)` : ''}`];
}

/** พ่อแม่ของลูกเสียในหนึ่งปีนี้ — ยังไม่จัดงานมงคล */
function mourning(ctx: Ctx, child: Character): boolean {
  const n = ctx.state.familyNodes[child.familyNodeId];
  return [n?.fatherId, n?.motherId].some((id) => {
    const c = id && Object.values(ctx.state.characters).find((x) => x.familyNodeId === id);
    return !!c && c.deathDay !== null && today(ctx) - c.deathDay < 365;
  });
}

/** ทุกวัน: คู่หมั้นตายหรือหายไป · ถึงวันแต่ง — คืนคนที่ต้องถามผู้เล่นวันนี้ */
export function promiseToday(ctx: Ctx, asking: boolean): { lines: string[]; ask?: Character } {
  const S = ctx.state;
  const out: { lines: string[]; ask?: Character } = { lines: [] };
  const me = S.characters[S.meta.playerCharacterId];
  for (const child of Object.values(S.characters)) {
    const p = child.promise;
    if (!p) continue;
    if (child.local) { // ฝั่งคนนอก: เก็บกวาดเมื่ออีกฝ่ายไม่อยู่แล้ว
      if (S.characters[p.toId]?.promise?.toId !== child.id) delete child.promise;
      continue;
    }
    if (!isAlive(child)) { clear(ctx, child); continue; }
    const mine = isAlive(me) && inCare(ctx, me, child);
    const say = (lines: string[]) => { if (mine) out.lines.push(...lines); };
    const other = S.characters[p.toId];
    if (!isAlive(other) || livingSpouse(ctx, child) || other.local?.wed || child.social.estate === 'monk') {
      const name = other?.name ?? 'คู่หมั้น';
      const dead = !!other && !isAlive(other);
      clear(ctx, child);
      note(ctx, child, p, name, 'stopped', dead ? 'แต่อีกฝ่ายตายก่อน' : 'แล้วเลิกกันไป');
      say([dead ? `${name}คู่หมั้นของ${child.name}ตายแล้ว การหมั้นจบลง` : `การหมั้นของ${child.name}กับ${name}เลิกไป`]);
      continue;
    }
    if (today(ctx) < p.weddingDay || p.asked) continue;
    if (hardTimes(ctx, child) || whereabouts(ctx, child) !== 'home' || mourning(ctx, child)) { say(delayPromise(ctx, child, false)); continue; }
    // ใครตัดสิน: ลูกของผู้เล่นถามผู้เล่น · พ่อแม่ยังอยู่ให้พ่อแม่ว่ากันเอง · นอกนั้นถามผู้เล่นเฉพาะเมื่อมีเรื่องให้คิด
    const parents = livingParents(ctx, child);
    const elder = parents.find((x) => x === me) ?? parents[0] ?? (isAlive(me) ? me : child);
    const yes = elder === child || willing(ctx, elder, child, 'promise').answer === 'yes';
    const news = partnerNews(ctx, child);
    // ลูกเต็มใจและบ้านโน้นไม่มีข่าวอะไร = ไม่มีอะไรให้ตัดสิน แต่งตามนัดแล้วเล่าในบันทึก (จะเลื่อนหรือเลิกทำได้จากเมนูก่อนถึงวัน)
    if (asking && mine && parents.includes(me) && yes && !news && !promiseWedProblem(ctx, me, child)) {
      say([`ถึงวันที่ผู้ใหญ่สองบ้านนัดไว้ ${wedPromised(ctx, me, child).join(' ')}`]);
      continue;
    }
    if (mine && (parents.includes(me) || (!parents.length && (!yes || news)))) {
      if (asking && !out.ask) {
        p.asked = true;
        out.ask = child;
      } else for (const c of [child, other]) if (c.promise) c.promise.weddingDay = today(ctx) + 30; // ผู้เล่นไม่อยู่เรือน รอให้กลับ
      continue;
    }
    const own = parents.length ? `${elder.name}ตกลงใจแล้ว ` : '';
    const lines = !yes ? breakPromise(ctx, child, false) : news ? delayPromise(ctx, child, false) : wedPromised(ctx, elder, child);
    say(lines.map((l, i) => (i ? l : `${own}${l}`)));
  }
  return out;
}

/** เด็กขึ้นเป็นผู้เล่น: การหมั้นกลายเป็นของผู้เล่นเอง วันเดิม */
export function promiseTakesOver(ctx: Ctx, heir: Character): void {
  for (const c of Object.values(ctx.state.characters)) if (c.promise?.asked) delete c.promise.asked; // คำถามที่ค้างกับผู้เล่นคนก่อนหายไปแล้ว
  const p = heir.promise;
  dropOffers(ctx, heir);
  if (!p) return;
  const other = clear(ctx, heir);
  if (!isAlive(other)) return;
  heir.betrothal = { toId: other.id, weddingDay: Math.max(p.weddingDay, grownDay(ctx, heir, other), today(ctx) + 30), sinsot: sinsotFor(ctx, heir, other) };
  setRelation(ctx, heir.id, other.id, 'acquaintance', 0.5);
}
