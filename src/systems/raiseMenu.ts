import { ageOf, isAlive, WED_AGE, yearOf, type Ctx } from '../core/ctx';
import type { Character, CharacterId, RaiseAction, TagId } from '../core/types';
import { localOrigin } from './acquaintance';
import { applyCareer, canServe, eligibleDepartments, postName } from './career';
import { prepareEvent, type PreparedEvent } from './events';
import type { Interaction, InteractionId } from './interactions';
import { purse, sinsotFor, spend } from './marriage';
import {
  breakProblem, breakPromise, delayPromise, lastDelay, makePromise, partnerNews, promiseDay, promiseGate, promiseOffers, promiseProblem, promiseSinsot, promiseWedProblem, searchHomes, searchProblem, wedPromised,
} from './promise';
import {
  bookFor, HABIT_IDS, HABITS, habitAfter, homeGate, inCare, myYoung, palaceSponsor, planTitle, poorYearChance, RAISE_SKILLS, raiseProblem, raiseTie, skillAfter, SKILL_TH,
  startRaising, stopProblem, stopRaising, teachersFor, trainerFor, willing, type Gate, type HabitId, type Plan, type Wish,
} from './raising';
import { askOffice, deptNature, deptProblem, joinDept, officeChance, officeGate, officePaths, officeProblem, readyForDept } from './sonCareer';
import { adjustBond } from './will';

// ============================================================================
// ปุ่มและ event ของการเลี้ยงดูลูกหลาน — กติกาอยู่ที่ raising.ts, sonCareer.ts, promise.ts
//  raiseActions: รายการในหน้าต่างของคนนั้น · performRaise: ทำจริง ตรวจซ้ำด้วยกติกาเดียวกัน
//  raiseYearEvent: ปีละเรื่อง (ลูกฝืนเรียน เลือกกรม กลับจากวัง) · promiseDayEvent: ถึงวันแต่ง
// ============================================================================

const B = (ctx: Ctx) => ctx.content.balance.raising;
const oneIn = (p: number) => `1 ใน ${Math.max(2, Math.round(1 / p))} ปี`;
const pct = (p: number) => `${Math.round(p * 100)}%`;

/** ใส่ความเต็มใจของเด็กลงในปุ่ม */
function asWish(ctx: Ctx, me: Character, child: Character, wish: Wish, what: string | undefined, gate: Gate, a: Interaction): Interaction {
  if (gate !== undefined) return { ...a, problem: gate ?? 'ทำกับคนนี้ไม่ได้' };
  const w = willing(ctx, me, child, wish, what);
  if (w.answer === 'yes') return a;
  if (w.answer === 'no') return { ...a, problem: `${child.name}ไม่ยอม: ${w.why}` };
  return { ...a, label: `สั่งให้${child.name}${a.label}`, hint: `${child.name}ไม่อยากทำ: ${w.why} · ถ้าสั่งจะห่างเราไปและหนักใจ${wish === 'office' ? '' : ' บางปีจะไม่ได้ผล'}${a.hint ? ` · ${a.hint}` : ''}` };
}

/** ปุ่มที่เปิดหน้าถัดไป — ไม่มีแถวให้เลือกก็บอกว่าทำไม */
const opener = (page: string, group: Interaction['group'], label: string, gate: Gate, hint: string, none: string, rows: Interaction[]): Interaction[] => {
  if (gate === null) return [];
  const problem = gate ?? (rows.length ? undefined : none);
  return [{ id: 'open', opens: page, group, label, ...(problem ? { problem } : { hint }) }, ...(gate === undefined ? rows : [])];
};

function skillRows(ctx: Ctx, me: Character, child: Character): Interaction[] {
  const rows: Interaction[] = [];
  for (const what of RAISE_SKILLS) {
    const from = child.skills[what] ?? 0;
    const add = (t: Character | undefined) => {
      const forced = willing(ctx, me, child, 'skill', what).answer === 'order';
      rows.push(asWish(ctx, me, child, 'skill', what, raiseProblem(ctx, me, child, { kind: 'skill', what, ...(t ? { teacherId: t.id } : {}) }), {
        id: 'raise_skill', arg: `${what}:${t?.id ?? 'book'}`, page: 'skill', group: 'teach', head: `หัด${SKILL_TH[what]}`,
        label: t ? `เรียนกับ${t.name}` : 'เรียนจากตำราประจำตระกูล',
        hint: `จาก ${Math.round(from)} เป็นราว ${Math.round(skillAfter(ctx, child, what, t))} ใน ${B(ctx).years} ปี${forced ? ` · อาจไม่ได้ผลราว ${oneIn(poorYearChance(ctx, 'skill', true))}` : ''}${what === 'cooking' || what === 'handicraft' ? ' · ใช้ในงานเรือน' : ''}`,
      }));
    };
    for (const t of teachersFor(ctx, child, what).slice(0, 2)) add(t);
    if (bookFor(ctx, child, what)) add(undefined);
  }
  return rows;
}

function habitRows(ctx: Ctx, me: Character, child: Character): Interaction[] {
  return HABIT_IDS.flatMap((what): Interaction[] => {
    const h = HABITS[what];
    const t = trainerFor(ctx, child, what);
    if (!t) return [];
    const show = (v: number) => pct(h.dir > 0 ? v : 1 - v);
    const forced = willing(ctx, me, child, 'habit', what).answer === 'order';
    return [asWish(ctx, me, child, 'habit', what, raiseProblem(ctx, me, child, { kind: 'habit', what }), {
      id: 'raise_habit', arg: what, page: 'habit', group: 'teach', label: `ฝึกให้${h.th}`,
      hint: `${t.name}เป็นคนฝึก · ความ${h.th} ${show(child.personality[h.trait])} เป็นราว ${show(habitAfter(ctx, child, what, t))} ใน ${B(ctx).years} ปี${forced ? ` · อาจไม่ได้ผลราว ${oneIn(poorYearChance(ctx, 'habit', true))}` : ''} · ${h.gives}${child.sex === 'm' && canServe(child) ? ` · ${h.office}` : ''}`,
    })];
  });
}

function officeRows(ctx: Ctx, me: Character, child: Character): Interaction[] {
  return officePaths(ctx, child).flatMap((dept) => B(ctx).office.gifts.map(([gift]) => asWish(ctx, me, child, 'office', undefined, officeProblem(ctx, me, child, { ...(dept ? { dept } : {}), gift }), {
    id: 'raise_office', arg: `${dept?.id ?? 'page'}:${gift}`, page: 'office', group: 'future', head: dept ? dept.label.th : 'เป็นมหาดเล็ก',
    label: gift ? `ไปฝากพร้อมของกำนัล ${gift} ตำลึง` : 'ไปฝากโดยไม่มีของกำนัล',
    hint: `โอกาสรับราว ${pct(officeChance(ctx, me, child, { ...(dept ? { dept } : {}), gift }))}${gift ? ' · ไม่รับก็เสียของกำนัล' : ''}`,
  })));
}

function promiseRows(ctx: Ctx, me: Character, child: Character): Interaction[] {
  const search = searchProblem(ctx, me, child);
  return [
    ...promiseOffers(ctx, child).map((o) => asWish(ctx, me, child, 'promise', undefined, promiseProblem(ctx, me, child, o), {
      id: 'raise_promise' as const, arg: o.id, page: 'promise', group: 'future' as const, label: `${o.name} อายุ ${ageOf(ctx, o)} ปี`,
      hint: `${localOrigin(ctx, o)} · นัดแต่ง พ.ศ. ${yearOf(ctx, promiseDay(ctx, child, o))} · ${child.sex === 'm' ? `ขันหมาก ${ctx.content.balance.marriage.khanmak} ตำลึงตอนนี้ สินสอดราว ${sinsotFor(ctx, child, o)} ตำลึงวันแต่ง` : `บ้านเขาให้สินสอดราว ${sinsotFor(ctx, child, o)} ตำลึงวันแต่ง`}`,
    })),
    { id: 'raise_search', page: 'promise', group: 'future', label: 'ฝากผู้ใหญ่ถามหาบ้านที่เหมาะ', hint: `ได้มา ${B(ctx).promise.candidates} บ้านให้เลือก`, ...(search ? { problem: search } : {}) },
  ];
}

/** ทุกอย่างที่ผู้เล่นจัดให้ลูกหลานคนนี้ได้ */
export function raiseActions(ctx: Ctx, me: Character, child: Character): Interaction[] {
  const out: Interaction[] = [];
  const brk = breakProblem(ctx, me, child);
  const other = child.promise && ctx.state.characters[child.promise.toId];
  const shame = `ตระกูลเสียหน้า${child.sex === 'm' ? ' · ไม่ได้ขันหมากคืน' : ''}`;
  // เลิกหมั้นแล้วเอาคืนไม่ได้ อยู่ท้ายสุดและถามซ้ำก่อนทำ
  const last: Interaction[] = brk === null ? [] : [{
    id: 'raise_break', group: 'future', label: 'เลิกหมั้น', hint: shame, confirm: `เลิกหมั้น${child.name}กับ${other?.name ?? 'บ้านนั้น'}? ${shame}`, ...(brk ? { problem: brk } : {}),
  }];
  const stop = stopProblem(ctx, me, child);
  if (stop !== null) {
    const k = child.raising!.kind;
    out.push({
      id: 'raise_stop', group: 'current', label: k === 'temple' ? `ให้${child.name}ลาสึกกลับเรือน` : k === 'palace' ? `รับ${child.name}กลับเรือน` : `ให้${child.name}เลิกเรื่องนี้`,
      hint: 'ได้เท่าที่ทำมาแล้ว', ...(stop ? { problem: stop } : {}),
    });
  }
  // คนในเรือนที่ผู้เล่นคนก่อนจัดเรื่องไว้ให้ (เช่นน้อง) เลิกได้ แต่เริ่มเรื่องใหม่ให้ไม่ได้
  if (!raiseTie(ctx, me, child)) return [...out, ...last];

  // มีเรื่องทำอยู่แล้ว ปุ่มอื่นไม่ต้องบอกเหตุเดียวกันซ้ำทุกแถว เหลือไว้แต่เรื่องหมั้นที่ทำพร้อมกันได้
  if (!child.raising) {
    const home = homeGate(ctx, me, child);
    const S = B(ctx).skill;
    out.push(...opener('skill', 'teach', 'สอนวิชา…', home, `ทีละเรื่อง เรื่องละ ${B(ctx).years} ปี ปีละ ${S.cost} ตำลึง อาจไม่ได้ผลราว ${oneIn(S.poor)}`, `ในเรือนไม่มีใครสอนได้ (ครูต้องรู้ ${S.teacherMin} ขึ้นไป และมากกว่า${child.name} ${S.teacherLead})`, home === undefined ? skillRows(ctx, me, child) : []));
    out.push(...opener('habit', 'teach', 'ฝึกนิสัย…', home, `ทีละเรื่อง เรื่องละ ${B(ctx).years} ปี ไม่เสียเงิน เปลี่ยนจากนิสัยเดิมได้ไม่มาก อาจไม่ได้ผลราว ${oneIn(B(ctx).habit.poor)}`, 'ไม่มีผู้ใหญ่อยู่เรือน', home === undefined ? habitRows(ctx, me, child) : []));
    const temple = raiseProblem(ctx, me, child, { kind: 'temple' });
    const T = B(ctx).temple;
    if (temple !== null) out.push(asWish(ctx, me, child, 'temple', undefined, temple, { id: 'raise_temple', group: 'future', label: 'ไปเรียนหนังสือที่วัด', hint: `เป็นเณร ${T.years} ปี ไม่ได้อยู่เรือน · ปีละ ${T.cost} ตำลึง · อ่านออกเขียนได้เมื่อครบ` }));
    const palace = raiseProblem(ctx, me, child, { kind: 'palace' });
    const P = B(ctx).palace;
    if (palace !== null) out.push(asWish(ctx, me, child, 'palace', undefined, palace, { id: 'raise_palace', group: 'future', label: 'ไปหัดงานกับผู้ใหญ่ฝ่ายในวัง', hint: `${palaceSponsor(ctx, me) ?? ''}พาไปฝาก · ค่าของ ${P.entryCost} ตำลึง แล้วปีละ ${P.cost} ตำลึง · ไม่ได้อยู่เรือนจนอายุ ${P.leaveAge} แต่รับกลับก่อนได้` }));
    const office = officeGate(ctx, me, child);
    out.push(...opener('office', 'future', 'ฝากเข้ารับราชการ…', office, `ผู้ใหญ่อาจไม่รับ · รายได้เป็นของเขาเอง · มีตำแหน่งแล้วตระกูลได้บารมีทุกปี ถ้าเขาทำผิดในราชการ ตระกูลเสียหน้าด้วย`, 'ยังไม่มีกรมที่วิชาถึง', office === undefined ? officeRows(ctx, me, child) : []));
  }
  if (!child.promise) {
    const promise = promiseGate(ctx, me, child);
    out.push(...opener('promise', 'future', 'หมั้นไว้ให้…', promise, ageOf(ctx, child) >= WED_AGE ? 'ผู้ใหญ่สองบ้านตกลงกันและนัดวันแต่ง' : `ผู้ใหญ่สองบ้านตกลงกันไว้ก่อน แต่งเมื่ออายุครบ ${WED_AGE} ทั้งคู่`, '', promise === undefined ? promiseRows(ctx, me, child) : []));
  }
  return [...out, ...last];
}

/** สิ่งที่คนนี้กำลังทำอยู่ตามที่ผู้ใหญ่จัดให้ — ขึ้นบนสุดของหน้าต่าง */
export function raiseNow(ctx: Ctx, child: Character): string[] {
  if (!isAlive(child)) return [];
  const out: string[] = [];
  const r = child.raising;
  if (r) {
    const got = r.kind === 'habit' ? (r.done ? (r.gained >= 0.03 ? ' · เริ่มติดตัว' : ' · ยังไม่ค่อยติดตัว') : '') : r.gained >= 0.5 ? ` · เก่งขึ้น ${Math.round(r.gained)} แล้ว` : '';
    out.push(`${planTitle(ctx, r)} · ${r.kind === 'palace' ? `${r.done ? `อยู่มาแล้ว ${r.done} ปี ` : ''}กลับเมื่ออายุ ${B(ctx).palace.leaveAge}` : `ปีที่ ${Math.min(r.years, r.done + 1)} จาก ${r.years}`}${got}${r.forced ? ' · ไม่เต็มใจ' : ''}`);
  }
  if (child.promise) out.push(`หมั้นไว้กับ${ctx.state.characters[child.promise.toId]?.name ?? 'บ้านหนึ่ง'} · นัดแต่ง พ.ศ. ${yearOf(ctx, child.promise.weddingDay)}`);
  if (child.office) out.push(`รับราชการเป็น${postName(ctx, child)}`);
  return out;
}

export const isRaise = (id: InteractionId) => id.startsWith('raise_');

export function performRaise(ctx: Ctx, me: Character, child: Character, id: InteractionId, arg = ''): string[] {
  const [a = '', b = ''] = arg.split(':');
  const start = (plan: Plan) => startRaising(ctx, me, child, plan);
  switch (id) {
    case 'raise_skill': return start({ kind: 'skill', what: a, ...(b === 'book' ? {} : { teacherId: b as CharacterId }) });
    case 'raise_habit': return start({ kind: 'habit', what: a as HabitId });
    case 'raise_temple': return start({ kind: 'temple' });
    case 'raise_palace': return start({ kind: 'palace' });
    case 'raise_stop': return stopRaising(ctx, me, child);
    case 'raise_office': {
      const dept = officePaths(ctx, child).find((d) => d?.id === a);
      if (a !== 'page' && !dept) throw new Error('ยังเข้ากรมนี้ไม่ได้');
      return askOffice(ctx, me, child, { ...(dept ? { dept } : {}), gift: Number(b) });
    }
    case 'raise_search': return searchHomes(ctx, me, child);
    case 'raise_promise': {
      const other = promiseOffers(ctx, child).find((o) => o.id === arg);
      if (!other) throw new Error('บ้านนั้นไม่ว่างแล้ว');
      return makePromise(ctx, me, child, other);
    }
    case 'raise_break': {
      const no = breakProblem(ctx, me, child);
      if (no !== undefined) throw new Error(no ?? 'ไม่ได้หมั้นไว้');
      return breakPromise(ctx, child, true);
    }
    default: throw new Error('ทำกับคนนี้ไม่ได้');
  }
}

// ---- event -------------------------------------------------------------------

const next = (ctx: Ctx, child: Character): Character | undefined =>
  child.raising?.kind === 'skill' ? teachersFor(ctx, child, child.raising.what!).find((t) => t.id !== child.raising!.teacherId) : undefined;
export const otherTeacher = next;

/** ปีละเรื่อง: กลับจากวัง → เลือกกรม → ลูกที่ฝืนเรียน */
export function raiseYearEvent(ctx: Ctx): PreparedEvent | null {
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId];
  if (!isAlive(me) || ageOf(ctx, me) < B(ctx).minGuardianAge) return null;
  const young = myYoung(ctx, me);
  const back = young.find((c) => c.marks?.['raise:back'] !== undefined && c.householdId === me.householdId);
  if (back) {
    delete back.marks!['raise:back'];
    return prepareEvent(ctx, 'raise.palace_return', { actor: me.id, child: back.id });
  }
  const page = young.find((c) => readyForDept(ctx, c) && eligibleDepartments(ctx, c).length);
  if (page) return prepareEvent(ctx, 'raise.son_dept', { actor: me.id, child: page.id });
  const tired = young.find((c) => c.raising?.tired);
  if (!tired) return null;
  delete tired.raising!.tired;
  const w = willing(ctx, me, tired, tired.raising!.kind as Wish, tired.raising!.what);
  const swap = next(ctx, tired);
  return prepareEvent(ctx, 'raise.tired', { actor: me.id, child: tired.id, ...(swap ? { other: swap.id } : {}) }, { plan: planTitle(ctx, tired.raising!) as TagId, why: w.why as TagId });
}

export function promiseDayEvent(ctx: Ctx, child: Character): PreparedEvent {
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId]!;
  const no = promiseWedProblem(ctx, me, child);
  const why = willing(ctx, me, child, 'promise').why;
  const news = partnerNews(ctx, child);
  return prepareEvent(ctx, 'raise.promise_day', { actor: me.id, child: child.id, spouse: child.promise!.toId }, { why: why as TagId, ...(news ? { news: news as TagId } : {}), ...(no ? { tell: 'unwilling' as TagId } : news ? { tell: 'news' as TagId } : child.sex === 'f' ? { tell: 'daughter' as TagId } : {}) });
}

/** ตัวเลือกใน raise.* ทำได้ตอนนี้ไหม */
export function raiseActProblem(ctx: Ctx, me: Character, child: Character | undefined, action: RaiseAction | 'dept', dept?: string): Gate {
  if (!isAlive(child) || !inCare(ctx, me, child)) return 'ไม่ได้ดูแลคนนี้แล้ว';
  switch (action) {
    case 'dept': return deptProblem(ctx, me, child, dept);
    case 'leaveOffice': return child.office ? undefined : 'ไม่ได้รับราชการแล้ว';
    case 'stop': case 'goOn': return child.raising ? undefined : 'ไม่ได้ทำเรื่องนี้แล้ว';
    case 'swap': return next(ctx, child) ? undefined : 'ไม่มีครูคนอื่น';
    case 'feast': return purse(ctx, me) < B(ctx).palace.feastCost ? 'เงินไม่พอ' : undefined;
    case 'quiet': return undefined;
    case 'wed': return promiseWedProblem(ctx, me, child);
    case 'delay': case 'breakOff': return child.promise ? undefined : 'ไม่ได้หมั้นกันแล้ว';
  }
}

/** สถานะเปลี่ยนไปแล้วระหว่างที่คำถามค้างอยู่ → บอกเหตุแทนการทำ */
export function raiseAct(ctx: Ctx, me: Character, child: Character, action: RaiseAction | 'dept', dept?: string): string[] {
  const no = raiseActProblem(ctx, me, child, action, dept);
  if (no !== undefined) {
    if (child.promise?.asked) delete child.promise.asked;
    return [`ทำไม่ได้แล้ว: ${no ?? ''}`];
  }
  switch (action) {
    case 'dept': return joinDept(ctx, child, dept!);
    case 'leaveOffice': return applyCareer(ctx, child, 'resign');
    case 'stop': return stopRaising(ctx, me, child);
    case 'goOn': return [`${child.name}${planTitle(ctx, child.raising!)}ต่อ`];
    case 'swap': {
      const t = next(ctx, child)!;
      child.raising!.teacherId = t.id;
      return [`${t.name}มาสอน${child.name}แทน`];
    }
    case 'feast':
      spend(ctx, me, B(ctx).palace.feastCost);
      adjustBond(ctx, child, me, 'affection', 0.1);
      return [`${me.name}จัดงานรับ${child.name}กลับเรือน เสียเงิน ${B(ctx).palace.feastCost} ตำลึง`];
    case 'quiet': return [`${child.name}กลับมาอยู่เรือน`];
    case 'wed': return wedPromised(ctx, me, child);
    case 'delay': return delayPromise(ctx, child);
    case 'breakOff': return breakPromise(ctx, child, !promiseWedProblem(ctx, me, child));
  }
}

/** แต่งแล้วใครย้ายไปอยู่ไหน — ตามกติกาใน factory.ts wed */
function whoMoves(ctx: Ctx, me: Character, child: Character): string {
  const other = ctx.state.characters[child.promise?.toId ?? ('' as CharacterId)]?.name ?? 'อีกฝ่าย';
  const hh = child.householdId ? ctx.state.households[child.householdId] : undefined;
  if (!hh) return `${child.name}กับ${other}ไปตั้งเรือนใหม่`;
  const home = hh.id === me.householdId ? 'เรือนเรา' : `เรือนของ${ctx.state.characters[hh.headId]?.name ?? child.name}`;
  if (child.sex === 'f') return `${other}ย้ายมาอยู่${home}ก่อน แล้วค่อยแยกเรือน`;
  return `${child.name}ไปอยู่กับครอบครัว${other} หรืออาจพา${other}มาอยู่${home} (ราว ${pct(ctx.content.balance.world.patrilocalChance)})`;
}

/** ผลที่บอกก่อนเลือกใน raise.* — ใช้ค่าจากกติกาเดียวกับที่ทำจริง */
export function raiseActHints(ctx: Ctx, me: Character, child: Character, action: RaiseAction | 'dept', dept?: string): Array<{ icon: 'money' | 'people' | 'talk' | 'legacy' | 'chain' | 'risk'; text: string; tone?: 'good' | 'bad' | 'warn' }> {
  const n = child.name;
  if (action === 'dept') {
    const d = ctx.content.offices.departments.find((x) => x.id === dept);
    const first = d?.posts.find((p) => p.rank === 1);
    const fit = deptNature(child, dept);
    return first ? [{ icon: 'chain', text: `${n}ได้ศักดินา ${first.sakdina}`, tone: 'good' }, { icon: 'legacy', text: 'ตระกูลได้หน้า และได้บารมีทุกปีที่เขารับราชการ', tone: 'good' }, { icon: 'risk', text: 'เขาทำผิดเมื่อไร ตระกูลเสียหน้าด้วย', tone: 'warn' }, ...(fit >= 0.6 ? [{ icon: 'people' as const, text: 'นิสัยเข้ากับงาน เลื่อนง่าย', tone: 'good' as const }] : fit <= 0.4 ? [{ icon: 'people' as const, text: 'นิสัยไม่เข้ากับงาน เลื่อนยาก', tone: 'warn' as const }] : [])] : [];
  }
  if (action === 'feast') return [{ icon: 'money', text: `จ่าย ${B(ctx).palace.feastCost} ตำลึง`, tone: 'bad' }, { icon: 'talk', text: `${n}รักเรามากขึ้น`, tone: 'good' }];
  if (action === 'leaveOffice') return [{ icon: 'people', text: `${n}ไม่ได้รับราชการแล้ว`, tone: 'warn' }];
  if (action === 'stop') return [{ icon: 'people', text: 'ได้เท่าที่ทำมาแล้ว' }];
  if (action === 'goOn') return [{ icon: 'risk', text: 'ปีหน้าอาจไม่ได้ผลอีก', tone: 'warn' }];
  if (action === 'swap') {
    const t = next(ctx, child);
    return t ? [{ icon: 'people', text: `${t.name}รู้ ${Math.round(t.skills[child.raising!.what!] ?? 0)}` }] : [];
  }
  if (action === 'wed') {
    const s = promiseSinsot(ctx, child);
    return [...(s ? [{ icon: 'money' as const, text: `${child.sex === 'm' ? 'จ่าย' : 'ได้'}สินสอดราว ${s} ตำลึง`, tone: child.sex === 'm' ? 'bad' as const : 'good' as const }] : []), { icon: 'people', text: whoMoves(ctx, me, child) }];
  }
  const cost = [{ icon: 'legacy' as const, text: 'ตระกูลเสียหน้า', tone: 'bad' as const }, ...(child.sex === 'm' ? [{ icon: 'money' as const, text: 'ไม่ได้ขันหมากคืน', tone: 'bad' as const }] : [])];
  if (action === 'delay') return lastDelay(ctx, child) ? [{ icon: 'people', text: 'บ้านนั้นไม่รออีกแล้ว ขอเลื่อนหนนี้คือเลิกหมั้น', tone: 'warn' }, ...cost]
    : [{ icon: 'people', text: `ถามใหม่ปีหน้า · ขอเลื่อนได้อีก ${B(ctx).promise.maxDelays - (child.promise?.delays ?? 0)} หน รวมหนนี้` }];
  if (action === 'breakOff') return promiseWedProblem(ctx, me, child) ? [{ icon: 'people', text: 'ไม่มีบ้านไหนเสียหน้า' }] : cost;
  return [];
}
