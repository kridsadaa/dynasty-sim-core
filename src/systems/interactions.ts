import { ageOf, inRobe, isAlive, isNovice, grown, type Ctx } from '../core/ctx';
import type { Character, CharacterId } from '../core/types';
import { familiarity, isSingle, relationStrength, setRelation, spawnLocal } from './acquaintance';
import { prepareEvent, type PreparedEvent } from './events';
import { inLawNames, livingSpouse } from './factory';
import { activeIntent, targetProblem } from './intent';
import { canServe, FRIEND_HELP_HINT, nobleHouse } from './career';
import { purse, spend } from './marriage';
import { minorWifeProposal } from './matchmaking';
import { houseCapacity, houseMembersCount } from './servants';
import { livingWives, minorWifeProblem, rollWifeAge, takeMinorWife } from './wives';
import { adjustBond, bond } from './will';
import { institutionActive } from './eras';
import { addStress, bandOf, easeStress, isHeavy } from './stress';
import { templeStayProblem, worstWorry } from './worries';
import { awayFromSiege, besieged } from './war';
import { isRaise, performRaise, raiseActions } from './raiseMenu';
import { whereabouts } from './whereabouts';
import { placeOf } from './places';
import { houseTakers, passHouse } from './handover';
import { leaveMonkhood } from './monk';
import { disrobeNovice } from './lifeEvents';
import { askRobeEvent, askRobeProblem, daysText, leaveEarly } from './vassa';

// ============================================================================
// เมนูตัวละคร (⋯) — สิ่งที่ผู้เล่นทำกับคนหนึ่งได้ตอนนี้ และเหตุผลถ้ายังทำไม่ได้
//
//  ทำความรู้จัก / เกี้ยว       → หน้าวางแผนของระบบความตั้งใจ (intent) — ชายมีเมียแล้วเกี้ยวได้ถ้ารับเมียน้อยไหว
//  สู่ขอเป็นเมียน้อย          → event รับเมียน้อย (ต้องคุ้นเคยกันก่อน)
//  ให้ของกำนัล                → คนนั้นรู้สึกดีขึ้น (ทำได้ทุก giftDays วัน)
//  ไปค้างเรือนเมีย/ดูแลผัว     → สนิทกันขึ้น ปีนี้มีลูกด้วยกันง่ายขึ้น เมียคนอื่นน้อยใจ
//  จ้างคนลอบฆ่า              → event วางแผน (เฉพาะคนนอกตระกูล) — สำเร็จแล้วบาปติดตัว พลาดแล้วความแตก
//  ลอบเป็นชู้ / ปล่อยข่าวใส่ร้าย → event สายมืด (dark.ts)
//  คลายใจ (balance.stress.relief)  → พักงาน/ไปวัด/ปรับทุกข์ รวมกันปีละครั้ง · ช่วยคนอื่นปีละครั้งต่อคน — ทุกทางมีราคา
//  บวช (ordain ordain_drop disrobe pass_house) → พระที่อยู่ยาวส่งเรือนให้คนสืบแล้วไปเล่นคนนั้น · ขอบวชหนึ่งพรรษา เปลี่ยนใจก่อนถึงวัน หรือลาสิกขา (vassa.ts monk.ts) — ครองผ้าอยู่ทำเรื่องกับคนอื่นจากเมนูนี้ไม่ได้
//  เลี้ยงดูลูกหลาน (raise_*) อยู่ที่ raiseMenu.ts · group/page บอกหน้าจอว่าอยู่หมวดหรือหน้าไหน
//  ตัวเลขทั้งหมดเป็นค่าของเกม
// ============================================================================

/** ทางคลายใจของตัวเอง (rest temple) — เป้าคือตัวผู้เล่น · confide = ปรับทุกข์กับคนสนิท · comfort/respite = ช่วยคนใกล้ตัวที่หนักใจ */
export type InteractionId = 'open' | 'raise_skill' | 'raise_habit' | 'raise_temple' | 'raise_palace' | 'raise_office' | 'raise_search' | 'raise_promise' | 'raise_stop' | 'raise_break'
  | 'ordain' | 'ordain_drop' | 'disrobe' | 'pass_house' | 'rest' | 'temple' | 'confide' | 'comfort' | 'respite' | 'befriend' | 'court' | 'minor_wife' | 'gift' | 'visit' | 'affair' | 'slander' | 'assassin';

/** targetId แทนตัวผู้เล่นเอง (หน้าจอไม่ถือ id ของผู้เล่น) */
export const SELF = 'self';

const AFFAIR_DAYS = 180;
const SLANDER_DAYS = 365;

/** หมวดในหน้าต่าง เรียงตามที่แสดง */
export type InteractionGroup = 'current' | 'heart' | 'robe' | 'know' | 'teach' | 'future' | 'secret';
const GROUP: Partial<Record<InteractionId, InteractionGroup>> = { befriend: 'know', court: 'know', minor_wife: 'know', affair: 'secret', slander: 'secret', assassin: 'secret', ordain: 'robe', ordain_drop: 'robe', disrobe: 'robe', pass_house: 'robe' };

export interface Interaction {
  id: InteractionId;
  /** เลือกอะไรในเรื่องนี้ เช่น วิชากับครู (raiseMenu.ts) */
  arg?: string;
  group?: InteractionGroup;
  /** อยู่ในหน้าที่สองหน้านี้ · opens = ปุ่มที่เปิดหน้านั้น (id 'open' ทำเองไม่ได้) */
  page?: string;
  opens?: string;
  /** หัวข้อย่อยในหน้าที่สอง */
  head?: string;
  label: string;
  /** ทำไม่ได้ตอนนี้ — เหตุผล (ปุ่มยังแสดงแต่กดไม่ได้) */
  problem?: string;
  /** ข้อความสั้นใต้ปุ่ม: ราคา ผลที่คาดได้ */
  hint?: string;
  /** ถามซ้ำก่อนทำ (เรื่องที่เอาคืนไม่ได้) */
  confirm?: string;
}

/** ใส่ร้ายนับรวมทุกคน (ปีละครั้ง) — ไม่งั้นไล่ใส่ร้ายทั้งย่านในวันเดียวเพื่อปั๊มความโปรดปรานได้ */
const lastKey = (id: InteractionId, target: Character) => (id === 'slander' ? id
  // คลายใจตัวเองทุกทางใช้โควตาปีเดียวกัน และช่วยคนหนึ่งสองทางก็นับเป็นครั้งเดียว — ปั๊มไม่ได้
  : id === 'rest' || id === 'temple' || id === 'confide' ? 'ease_self' : id === 'comfort' || id === 'respite' ? `ease@${target.id}` : `${id}@${target.id}`);

function waitText(ctx: Ctx, me: Character, id: InteractionId, target: Character, days: number): string | undefined {
  const last = me.lastActs?.[lastKey(id, target)];
  const left = last === undefined ? 0 : last + days - ctx.state.meta.day;
  return left > 0 ? `เพิ่งทำไป รออีกราว ${Math.max(1, Math.round(left / 30.4))} เดือน` : undefined;
}

/** ผัว/เมียของ me ที่อยู่ด้วยกัน */
const isMySpouse = (ctx: Ctx, me: Character, other: Character) =>
  me.sex === 'm' ? livingWives(ctx, me).some((w) => w.id === other.id) : livingSpouse(ctx, me)?.id === other.id;

/** พักงานหรือไปอยู่วัดให้ใจคลาย — เปิดจากแถวใจของผู้เล่น */
function selfCare(ctx: Ctx, me: Character): Interaction[] {
  const R = ctx.content.balance.stress.relief;
  if (ageOf(ctx, me) < 12) return [];
  const where = whereabouts(ctx, me);
  const common = where === 'army' ? 'อยู่ในทัพ' : where === 'temple' ? 'อยู่วัดอยู่แล้ว' : bandOf(me) === 'calm' ? 'ตอนนี้สบายใจดี' : waitText(ctx, me, 'rest', me, R.days);
  const duty = me.office ? ' · เจ้ากรมไม่ค่อยพอใจ' : '';
  const paid = (cost: number) => (purse(ctx, me) < cost ? 'เงินไม่พอ' : undefined);
  return [
    { id: 'rest', label: 'พักงานอยู่กับเรือนสักเดือน', hint: `จ้างคนทำแทน ${R.restCost} ตำลึง · สบายใจขึ้น${duty}`, problem: common ?? paid(R.restCost) },
    {
      id: 'temple', label: 'ไปถือศีลอยู่วัดเจ็ดวัน', hint: `ทำบุญ ${R.templeCost} ตำลึง · สบายใจขึ้นมาก · ได้บุญ${duty}`,
      problem: common ?? templeStayProblem(ctx, me) ?? (paid(R.templeCost)),
    },
  ];
}

/** เรื่องบวชของตัวเอง — ว่าง = หญิง เด็ก หรือยังไม่ถึงวัย */
export function robeActs(ctx: Ctx, me: Character): Interaction[] {
  const day = ctx.state.meta.day;
  if (me.robe) {
    return [{
      id: 'disrobe', label: 'ลาสิกขาก่อนออกพรรษา', hint: `กลับเรือนวันนี้ · บุญที่ได้ลดลง · ${daysText(Math.max(0, me.robe.until - day))}จึงจะครบ`,
      confirm: 'ยังไม่ออกพรรษา ลาสิกขาวันนี้เลยหรือ? บวชใหม่ได้ แต่ต้องรออีกหลายปี',
    }];
  }
  if (inRobe(me) && isNovice(ctx, me)) return [{ id: 'disrobe', label: 'ลาสึกจากเณร', hint: 'กลับไปอยู่เรือนวันนี้ ความรู้ที่เรียนมายังติดตัว กลับไปเป็นเณรอีกไม่ได้', confirm: 'ลาสึกวันนี้เลยหรือ?' }];
  if (me.social.estate === 'monk') {
    const takers = houseTakers(ctx, me);
    const away = awayFromSiege(ctx, me) ? { problem: 'ออกจากกรุงมาแล้ว กลับเรือนได้หลังศึกจบ' } : {};
    return [
      ...takers.slice(0, 4).map((h): Interaction => ({
        id: 'pass_house', arg: h.id, label: h.householdId && h.householdId === me.layLife?.householdId ? `ให้${h.name}รับเรือน แล้วไปเล่นเป็น${h.name}` : `ไปเล่นเป็น${h.name}`,
        hint: `${me.name}ยังอยู่วัดต่อ แวะไปหาได้ · ที่ดินและของที่ยังเป็นของ${me.name}ตกแก่${h.name} · บารมีตระกูลลดลงเหมือนเปลี่ยนรุ่น · เปลี่ยนกลับเองไม่ได้`,
        confirm: `ต่อจากนี้เล่นเป็น${h.name} เปลี่ยนกลับเองไม่ได้ ตกลงไหม?`,
      })),
      ...(takers.length ? [] : [{ id: 'pass_house', label: 'ฝากเรือนให้คนสืบ แล้วไปเล่นเป็นคนนั้น', hint: 'ทำได้เมื่อมีลูกหลานหรือญาติที่อายุ 18 ขึ้นไป', problem: 'ยังไม่มีคนสืบที่อายุถึง 18' } satisfies Interaction]),
      { id: 'disrobe', label: 'ลาสิกขา', hint: 'กลับไปใช้ชีวิตที่เรือน ตำแหน่งและอาชีพเดิมไม่กลับมาด้วย', confirm: 'ลาสิกขาวันนี้เลยหรือ?', ...away },
    ];
  }
  if (me.robeWish) return [{ id: 'ordain_drop', label: 'เปลี่ยนใจ ยังไม่บวช', hint: `นัดไว้ว่าจะเข้าวัด ${daysText(Math.max(0, me.robeWish.day - day))}` }];
  const no = askRobeProblem(ctx, me);
  if (no === null) return [];
  return [{
    id: 'ordain', label: me.ordainedYear === undefined ? 'ขอบวชหนึ่งพรรษา' : 'กลับไปบวชอีกพรรษา',
    hint: `เข้าวัดก่อนเข้าพรรษา อยู่จนออกพรรษา ราวสามเดือน${me.office ? ' · เจ้ากรมไม่ค่อยพอใจ' : ''}`, ...(no ? { problem: no } : {}),
  }];
}

/** ปรับทุกข์กับคนนี้ / ช่วยคนนี้ที่กำลังหนักใจ — ขึ้นเฉพาะเมื่อมีเรื่องจริง */
function heartActs(ctx: Ctx, me: Character, target: Character): Interaction[] {
  const R = ctx.content.balance.stress.relief;
  const housemate = !!me.householdId && me.householdId === target.householdId;
  const close = housemate || (!!target.local && relationStrength(ctx, me.id, target.id, 'friend') >= 0.5);
  if (!close || ageOf(ctx, me) < 12 || ageOf(ctx, target) < 12) return [];
  const apart = whereabouts(ctx, me) !== 'home' ? 'ไม่ได้อยู่เรือน' : whereabouts(ctx, target) !== 'home' ? 'อีกฝ่ายไม่อยู่' : !housemate && besieged(ctx, me) ? 'กรุงถูกล้อมอยู่' : undefined;
  const out: Interaction[] = [];
  if (bandOf(me) !== 'calm') {
    out.push({
      id: 'confide', label: `ปรับทุกข์กับ${target.name}`, hint: `สบายใจขึ้น · ${target.name}หนักใจแทนบ้าง`,
      problem: apart ?? (isHeavy(target) ? `${target.name}ก็ใจหนักอยู่` : waitText(ctx, me, 'confide', target, R.days)),
    });
  }
  if (bandOf(target) !== 'calm') {
    const wait = apart ?? waitText(ctx, me, 'comfort', target, R.days);
    out.push({ id: 'comfort', label: `นั่งฟัง${target.name}เล่าเรื่องที่หนักใจ`, hint: `${target.name}สบายใจขึ้นและสนิทกับเราขึ้น · เราหนักใจตามบ้าง`, problem: wait });
    if (housemate) {
      out.push({
        id: 'respite', label: `ให้${target.name}หยุดงานไปพักที่วัด`, hint: `${R.respiteCost} ตำลึง · ${target.name}สบายใจขึ้นมาก`,
        problem: wait ?? templeStayProblem(ctx, target) ?? (purse(ctx, me) < R.respiteCost ? 'เงินไม่พอ' : undefined),
      });
    }
  }
  return out;
}

export function interactionsFor(ctx: Ctx, me: Character, target: Character): Interaction[] {
  if (!isAlive(me) || !isAlive(target)) return [];
  const own = me.id === target.id;
  const acts = [...plainActs(ctx, me, target), ...(own ? robeActs(ctx, me) : raiseActions(ctx, me, target))];
  return acts.map((a) => ({ ...a, group: a.group ?? GROUP[a.id] ?? 'heart', ...(!own && inRobe(me) ? { problem: 'บวชอยู่' } : {}) }));
}

function plainActs(ctx: Ctx, me: Character, target: Character): Interaction[] {
  const B = ctx.content.balance.interactions;
  if (me.id === target.id) return selfCare(ctx, me);
  const out: Interaction[] = heartActs(ctx, me, target);
  const intents = ctx.content.intents;
  const reason = (p: string | null) => (p ? { invalid: 'ทำกับคนนี้ไม่ได้', age: 'ยังเด็กเกินไป', young: 'อีกฝ่ายยังเด็ก', friends: 'สนิทกันแล้ว',
    married: 'มีคู่อยู่แล้ว', betrothed: 'หมั้นหมายอยู่', taken: 'อีกฝ่ายมีคู่แล้ว', monk: 'บวชอยู่' }[p] ?? p : undefined);
  const busy = (kind: string) => activeIntent(ctx, me.id)?.targetId === target.id && activeIntent(ctx, me.id)?.kind === kind ? 'กำลังทำอยู่' : undefined;

  if (target.local && intents['befriend']) {
    out.push({
      id: 'befriend', label: 'ผูกมิตร', problem: busy('befriend') ?? reason(targetProblem(ctx, intents['befriend'], me, target)),
      ...(canServe(me) && nobleHouse(ctx, me, target) ? { hint: FRIEND_HELP_HINT } : {}),
    });
  }
  if (target.local && intents['court'] && target.sex !== me.sex) {
    const married = !!livingSpouse(ctx, me);
    out.push({
      id: 'court', label: married ? 'เกี้ยว (หมายเป็นเมียน้อย)' : 'เกี้ยว',
      // มีเมียแล้ว: บอกเหตุที่รับเมียเพิ่มไม่ได้ก่อน (เงิน วัย) — ชัดกว่า 'มีคู่อยู่แล้ว'
      problem: busy('court') ?? (married ? minorWifeProblem(ctx, me) ?? undefined : undefined) ?? reason(targetProblem(ctx, intents['court'], me, target)),
    });
  }
  if (target.local && me.sex === 'm' && target.sex === 'f' && livingSpouse(ctx, me)) {
    const problem = minorWifeProblem(ctx, me)
      ?? (!isSingle(ctx, target) ? 'อีกฝ่ายมีคู่แล้ว' : !grown(ctx, me, target) ? 'อีกฝ่ายยังเด็ก'
        : familiarity(ctx, me.id, target.id) < B.minorWifeFamiliarity ? 'ยังไม่คุ้นเคยกันพอ — ลองเกี้ยวก่อน' : null);
    out.push({ id: 'minor_wife', label: 'สู่ขอเป็นเมียน้อย', problem: problem ?? undefined, hint: 'เสียเงินและเมียหลวงไม่พอใจ' });
  }
  if (isMySpouse(ctx, me, target) && grown(ctx, me, target)) {
    out.push({
      id: 'visit', label: me.sex === 'm' ? `ไปค้างเรือน${target.name}` : `ดูแลเอาใจ${target.name}`,
      problem: waitText(ctx, me, 'visit', target, B.visitDays),
      hint: me.sex === 'm' && livingWives(ctx, me).length > 1 ? 'สนิทกันขึ้น ปีนี้มีลูกง่ายขึ้น · เมียคนอื่นน้อยใจ' : 'สนิทกันขึ้น ปีนี้มีลูกง่ายขึ้น',
    });
  }
  out.push({
    id: 'gift', label: whereabouts(ctx, target) === 'home' && placeOf(ctx, target) === placeOf(ctx, me) ? 'ให้ของกำนัล' : 'ฝากของไปให้', hint: `${B.giftCost} ตำลึง · ${target.name}รู้สึกดีขึ้น`,
    problem: waitText(ctx, me, 'gift', target, B.giftDays) ?? (ageOf(ctx, me) < 12 ? 'ยังเด็กเกินไป'
      : purse(ctx, me) < B.giftCost ? 'เงินไม่พอ' : undefined),
  });
  // เล่นชู้: เฉพาะผู้ใหญ่ทั้งสองฝ่าย — ชายกับหญิงมีผัว หรือหญิงมีผัวกับชายอื่น (ตัวบทเอาผิดเมื่อหญิงมีผัว)
  const spouse = livingSpouse(ctx, me);
  const affairWithHer = me.sex === 'm' && target.sex === 'f' && !!target.local?.wed;
  const affairOfHers = me.sex === 'f' && target.sex === 'm' && !!spouse;
  if (target.local && (affairWithHer || affairOfHers) && grown(ctx, me, target) && !inRobe(target)) {
    out.push({
      id: 'affair', label: 'ลอบเป็นชู้', hint: 'คลายใจ · บาป · ถ้าความแตกเสียชื่อและเสียค่าปรับ',
      problem: waitText(ctx, me, 'affair', target, AFFAIR_DAYS)
        ?? (familiarity(ctx, me.id, target.id) < B.minorWifeFamiliarity / 2 ? 'ยังไม่คุ้นเคยกันพอ' : undefined),
    });
  }
  if (target.local) {
    out.push({
      id: 'slander', label: 'ปล่อยข่าวใส่ร้าย', hint: 'ปีละครั้ง · บาป · ถ้าสืบมาถึงตัวเสียชื่อ',
      problem: waitText(ctx, me, 'slander', target, SLANDER_DAYS) ?? (ageOf(ctx, me) < 18 ? 'ยังเด็กเกินไป' : ageOf(ctx, target) < 18 ? 'ไม่ทำกับเด็ก' : undefined),
    });
  }
  if (target.local) {
    out.push({
      id: 'assassin', label: 'จ้างคนลอบฆ่า', hint: 'บาปหนัก · ถ้าความแตกเสียทั้งตำแหน่งและหน้าตา',
      problem: ageOf(ctx, me) < 18 ? 'ยังเด็กเกินไป' : ageOf(ctx, target) < 12 ? 'ไม่ทำกับเด็ก' : undefined,
    });
  }
  return out;
}

/** event: ฉากที่ตามมาหลังทำสิ่งนั้น — lines ที่มีมาด้วยลงบันทึกก่อนแสดง event */
export type InteractionResult = { plan: string } | { event: PreparedEvent; lines?: string[] } | { lines: string[]; /** เปิดหน้าต่างเดิมต่อที่หน้านี้ */ page?: string };

export function performInteraction(ctx: Ctx, me: Character, target: Character, id: InteractionId, arg?: string): InteractionResult {
  const B = ctx.content.balance.interactions;
  const act = interactionsFor(ctx, me, target).find((a) => a.id === id && a.arg === arg && id !== 'open');
  if (!act) throw new Error('ทำกับคนนี้ไม่ได้');
  if (act.problem) throw new Error(act.problem);
  if (isRaise(id)) return { lines: performRaise(ctx, me, target, id, arg), ...(id === 'raise_search' ? { page: 'promise' } : {}) };
  const day = ctx.state.meta.day;
  const mark = () => ((me.lastActs ??= {})[lastKey(id, target)] = day);
  const R = ctx.content.balance.stress.relief;
  switch (id) {
    case 'ordain':
      return { event: askRobeEvent(ctx, me) };
    case 'ordain_drop':
      delete me.robeWish;
      return { lines: [`${me.name}ไปบอกที่วัดว่าเปลี่ยนใจ ปีนี้ยังไม่บวช`] };
    case 'pass_house': {
      const heir = houseTakers(ctx, me).find((h) => h.id === arg);
      if (!heir) throw new Error('คนนี้รับเรือนไม่ได้แล้ว');
      return { lines: passHouse(ctx, me, heir) };
    }
    case 'disrobe':
      return { lines: me.robe ? leaveEarly(ctx, me) : isNovice(ctx, me) ? [disrobeNovice(me)] : leaveMonkhood(ctx, me) };
    case 'rest':
    case 'temple': {
      spend(ctx, me, id === 'rest' ? R.restCost : R.templeCost);
      easeStress(ctx, me, R[id]);
      if (id === 'temple') me.merit += R.templeMerit;
      if (me.office) me.office.favor = Math.max(-1, me.office.favor - R.dutyFavor);
      mark();
      return { lines: [id === 'rest' ? `${me.name}จ้างคนทำงานแทน ${R.restCost} ตำลึง อยู่กับเรือนหนึ่งเดือน ใจเบาลงบ้าง` : `${me.name}ไปถือศีลอยู่วัดเจ็ดวัน ทำบุญ ${R.templeCost} ตำลึง กลับมาหน้าตาผ่องใสขึ้น`] };
    }
    case 'confide':
      easeStress(ctx, me, R.confide);
      addStress(ctx, target, R.confideCarry, 'listen');
      mark();
      return { lines: [`${me.name}เล่าเรื่องที่หนักใจให้${target.name}ฟังจนดึก`] };
    case 'comfort':
    case 'respite': {
      const why = worstWorry(ctx, target);
      easeStress(ctx, target, R[id]);
      if (id === 'comfort') {
        addStress(ctx, me, R.comfortCarry, 'listen');
        adjustBond(ctx, target, me, 'affection', R.comfortBond);
      } else spend(ctx, me, R.respiteCost);
      mark();
      return { lines: [id === 'comfort' ? `${me.name}นั่งฟัง${target.name}เล่า${why}จนหมด` : `${me.name}ให้${target.name}หยุดงานไปพักที่วัด เสียเงิน ${R.respiteCost} ตำลึง`] };
    }
    case 'befriend':
    case 'court':
      return { plan: id };
    case 'minor_wife':
      return { event: minorWifeProposal(ctx, me, target) };
    case 'affair': {
      mark();
      const spouse = livingSpouse(ctx, me);
      return { event: me.sex === 'm'
        ? prepareEvent(ctx, 'dark.affair', { actor: me.id, target: target.id })
        : prepareEvent(ctx, 'dark.affair_f', { actor: me.id, target: target.id, spouse: spouse!.id }) };
    }
    case 'slander':
      mark();
      return { event: prepareEvent(ctx, 'dark.slander', { actor: me.id, target: target.id }) };
    case 'assassin':
      return { event: prepareEvent(ctx, 'scheme.assassin', { actor: me.id, target: target.id }) };
    case 'gift': {
      const paid = spend(ctx, me, B.giftCost);
      const cur = ctx.state.relations[`${target.id}|${me.id}|gratitude`]?.strength ?? 0;
      setRelation(ctx, target.id, me.id, 'gratitude', cur + B.giftGratitude);
      const fam = familiarity(ctx, me.id, target.id);
      if (target.local) setRelation(ctx, me.id, target.id, 'acquaintance', Math.min(1, fam + 0.05));
      mark();
      return { lines: [`${me.name}ส่งของกำนัลไปให้${target.name} ${Math.round(paid)} ตำลึง`] };
    }
    case 'visit': {
      const wife = me.sex === 'm' ? target : me;
      // ดูสถานะของนางก่อนเยี่ยม — เยี่ยมแล้วความรักขยับ ฉากจะไม่ตรงกับที่เห็นตอนเดินเข้าเรือน
      const scene = me.sex === 'm' ? visitScene(ctx, me, wife) : null;
      adjustBond(ctx, target, me, 'affection', B.visitAffection);
      wife.favoredUntil = day + 365;
      const lines = [me.sex === 'm' ? `${me.name}ไปค้างเรือน${target.name}หลายคืน` : `${me.name}ดูแลเอาใจ${target.name}`];
      if (me.sex === 'm') {
        for (const w of livingWives(ctx, me)) {
          if (w.id === target.id) continue;
          adjustBond(ctx, w, me, 'affection', -B.visitJealousy);
          lines.push(`${w.name}น้อยใจ`);
        }
      }
      mark();
      if (scene) {
        if (scene === 'marriage.visit_pregnant') me.lastActs![`visit_pregnant@${wife.id}`] = day;
        return { event: prepareEvent(ctx, scene, { actor: me.id, spouse: wife.id }), lines };
      }
      return { lines };
    }
  }
  throw new Error('ทำกับคนนี้ไม่ได้');
}

/** ท้องหนึ่งนับว่าเป็นช่วงเดียวกันถ้าห่างจากครั้งก่อนไม่เกินเท่านี้ — ท้องใหม่ถึงขึ้นฉากท้องแก่อีกครั้ง */
const PREGNANCY_DAYS = 280;

/**
 * คืนแรกด้วยกันจริงไหม — "ไม่เคยกดปุ่ม" อย่างเดียวไม่พอ คู่ที่อยู่กันมานานแล้วไม่เคยกดก็มี (รวมทายาทที่แต่งมาก่อนผู้เล่นรับช่วง)
 * วันแต่งดูจากความสัมพันธ์ spouse ของคู่นี้ เพราะ Character.marriedDay ของเมียหลวงมักอยู่ที่ฝั่งผัว และถูกทับเมื่อแต่งใหม่ — ไม่รู้วันแต่ง = ไม่ใช่คืนแรก
 */
function isFirstNight(ctx: Ctx, me: Character, wife: Character): boolean {
  if (me.lastActs?.[lastKey('visit', wife)] !== undefined || wife.pregnancy) return false;
  const R = ctx.state.relations;
  const since = (R[`${me.id}|${wife.id}|spouse`] ?? R[`${wife.id}|${me.id}|spouse`])?.sinceDay;
  if (since === undefined || ctx.state.meta.day - since > ctx.content.balance.interactions.visitFirstDays) return false;
  const nodes = ctx.state.familyNodes;
  return !nodes[wife.familyNodeId]?.childIds.some((id) => nodes[id]?.fatherId === me.familyNodeId); // node ของลูกที่ตายแล้วยังอยู่ จึงนับด้วย
}

/**
 * ฉากตอนไปค้างเรือนเมีย: เพิ่งแต่งกันจริง (isFirstNight) → ฉากแรก; นอกนั้นขึ้นเฉพาะเมื่อนางอยู่ในสถานะที่มีเรื่อง
 * (น้อยใจ — ความรักต่ำกว่า balance.interactions.visitColdAt, หรือท้องแก่ ซึ่งขึ้นหนเดียวต่อท้อง) ปกติไม่มีฉาก
 * ฉากและบทพูดเป็นของแต่งเพื่อเกม (WRITING.md ข้อ 6)
 */
function visitScene(ctx: Ctx, me: Character, wife: Character): 'marriage.visit_first' | 'marriage.visit_pregnant' | 'marriage.visit_cold' | null {
  if (isFirstNight(ctx, me, wife)) return 'marriage.visit_first';
  if (bond(ctx, wife, me, 'affection') < ctx.content.balance.interactions.visitColdAt) return 'marriage.visit_cold';
  if (wife.pregnancy) {
    const last = me.lastActs?.[`visit_pregnant@${wife.id}`];
    if (last === undefined || ctx.state.meta.day - last > PREGNANCY_DAYS) return 'marriage.visit_pregnant';
  }
  return null;
}

/**
 * รับทาสหญิงในเรือนเป็นเมียน้อย — ทาสเป็นจำนวนในเรือน จึงสร้างตัวคนขึ้นมาตอนนี้ (สถานะทาส)
 * ทาสหญิงที่มีบุตรกับนายพ้นจากความเป็นทาส (lore: social.slavery_as_strategy — deliverBirths จัดการ)
 */
export function slaveConcubineProblem(ctx: Ctx, me: Character): string | null {
  const hh = me.householdId ? ctx.state.households[me.householdId] : undefined;
  if (me.sex !== 'm' || !hh || hh.headId !== me.id) return 'ต้องเป็นหัวเรือน';
  if (inRobe(me)) return 'บวชอยู่';
  if (!hh.retainers?.that || !institutionActive(ctx, 'slavery')) return 'ในเรือนไม่มีทาส';
  if (livingWives(ctx, me).length >= ctx.content.balance.matchmaking.maxWives) return 'มีเมียมากพอแล้ว';
  if (houseMembersCount(ctx, hh) >= houseCapacity(ctx, hh)) return 'คนเต็มเรือนแล้ว (ต้องขยายเรือนก่อน)';
  const age = ageOf(ctx, me);
  return age < ctx.content.balance.wives.age[0] ? 'ไม่อยู่ในวัยที่จะรับเมียเพิ่ม' : null;
}

/** รายชื่อทาสหญิงในเรือนที่พอจะยกเป็นเมียบ่าว (เมียน้อย) ได้ — จำนวนตามทาสในเรือน (ไม่เกิน candidates) */
export function findSlaveConcubines(ctx: Ctx, me: Character): Character[] {
  const no = slaveConcubineProblem(ctx, me);
  if (no) throw new Error(no);
  const hh = ctx.state.households[me.householdId!]!;
  const B = ctx.content.balance;
  const that = ctx.content.trades.find((t) => t.estate === 'that');
  const count = Math.min(hh.retainers!.that, B.matchmaking.candidates);
  const avoid = inLawNames(ctx, me);
  const people: Character[] = [];
  for (let i = 0; i < count; i++) {
    const ch = spawnLocal(ctx, me, {
      sex: 'f', distance: 'near', single: true, ...(that ? { trade: that } : {}),
      age: rollWifeAge(ctx),
      avoid: new Set([...avoid, ...people.map((p) => p.name)]),
    });
    ch.social.estate = 'that';
    people.push(ch);
  }
  return people;
}

export function takeSlaveConcubine(ctx: Ctx, me: Character, chosen?: Character): string[] {
  const no = slaveConcubineProblem(ctx, me);
  if (no) throw new Error(no);
  if (chosen && (!isAlive(chosen) || !chosen.local || chosen.local.wed || !grown(ctx, chosen))) throw new Error(`รับ${chosen.name}เป็นเมียไม่ได้`);
  const hh = ctx.state.households[me.householdId!]!;
  const B = ctx.content.balance;
  const that = ctx.content.trades.find((t) => t.estate === 'that');
  const woman = chosen ?? spawnLocal(ctx, me, {
    sex: 'f', distance: 'near', single: true, ...(that ? { trade: that } : {}),
    age: rollWifeAge(ctx),
  });
  woman.social.estate = 'that';
  woman.raisedBy = me.id;
  hh.retainers!.that--;
  const lines = [takeMinorWife(ctx, me, woman)];
  // เมียหลวงรับไม่ได้ที่ผัวยกทาสในเรือนขึ้นมาเทียบ — หนักกว่ารับเมียน้อยจากนอกบ้าน
  for (const w of livingWives(ctx, me)) {
    if (w.id === woman.id) continue;
    adjustBond(ctx, w, me, 'affection', -B.interactions.slaveConcubineHurt);
    setRelation(ctx, w.id, woman.id, 'grudge', 0.5);
  }
  return [...lines, 'เมียหลวงไม่พอใจหนัก'];
}

export const interactionTarget = (ctx: Ctx, id: string) => ctx.state.characters[id as CharacterId];
