// เลี้ยงและส่งเสริมลูกหลาน (PLAN 18b ขั้น 5): ที่บอกก่อนกดตรงกับที่เกิด · เพดาน · อายุ · เงิน · ทุกกรณีขอบในตาราง docs/design-raising.md ข้อ 11
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { yearsToDays } from '../core/calendar';
import { ageOf, grown, isAlive, makeCtx, WED_AGE, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { Character, Household } from '../core/types';
import { CURRENT_SCHEMA, migrate } from '../engine/persistence';
import { choiceResult, choiceSnapshot, eventView, heirChoiceView, inspectView, interactionView, knownView } from '../engine/views';
import { loadContent } from '../simcompetent';
import { meetPeople, spawnLocal } from './acquaintance';
import { applyCareer, eligibleDepartments, officeIncome, postOf } from './career';
import { chooseOption, prepareEvent, restoreEvent, snapshotEvent, type PreparedEvent } from './events';
import { createHousehold, emptyState, joinHousehold, marry, spawnCharacter } from './factory';
import { markDead, performHandover } from './handover';
import { kinSkillsYearTick } from './homelife';
import { topknotEvent } from './lifeEvents';
import { inoculationEvent } from './mortality';
import { interactionsFor, performInteraction, type Interaction } from './interactions';
import { makePromise, promiseDay, promiseToday, searchHomes } from './promise';
import { pruneState } from './prune';
import { performRaise, promiseDayEvent, raiseActHints, raiseActions, raiseAct, raiseActProblem, raiseNow, raiseYearEvent } from './raiseMenu';
import { habitAfter, HABIT_IDS, HABITS, noteText, RAISE_SKILLS, raiseProblem, raisingYearTick, skillAfter, startRaising, teachersFor, trainerFor, willing, type HabitId, type Plan } from './raising';
import { bootstrapScenario } from './scenario';
import { askOffice, officeChance, sonCareerYearTick } from './sonCareer';
import { whereabouts } from './whereabouts';
import { adjustBond, bond } from './will';
import { advanceDay } from './world';

const content = loadContent();
const B = content.balance.raising;
const text = JSON.parse(readFileSync('public/content/text.th.json', 'utf8')) as Record<string, string>;

interface Home { ctx: Ctx; me: Character; hh: Household; add: (sex: 'm' | 'f', age: number, name: string, parent?: Character) => Character; year: () => void }
/** ผู้เล่นชาย 45 ปี ใจกลางๆ ทุกข้อ มีเงิน 1000 อยู่กรุงเทพฯ — ต้นปี year ไม่มีคนอื่นในเรือน */
function home(year = 2350, seed = 5): Home {
  const ctx = makeCtx(emptyState(seed), structuredClone(content));
  const me = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day = yearStart(ctx, year);
  for (const c of Object.values(S.characters)) if (c.id !== me.id) { markDead(ctx, c, 'situation:old_age'); c.householdId = null; }
  S.households = {};
  me.householdId = null;
  me.birthDay = S.meta.day - yearsToDays(45);
  me.social.wealth = 1000;
  delete me.office;
  S.familyNodes[me.familyNodeId]!.childIds = [];
  const plain = (c: Character) => {
    for (const k of Object.keys(c.personality) as Array<keyof typeof c.personality>) c.personality[k] = 0.5;
    c.skills = {}; c.stress = 0; delete c.disgrace;
  };
  plain(me);
  const hh = createHousehold(ctx, me);
  hh.placeId = year >= 2325 ? 'bangkok' : 'ayutthaya';
  return {
    ctx, me, hh,
    add: (sex, age, name, parent) => {
      const c = spawnCharacter(ctx, { name, sex, birthYear: year - age, estate: 'noble', dynastyId: me.dynastyId, householdId: null });
      joinHousehold(ctx, c, hh);
      c.birthDay = S.meta.day - yearsToDays(age) - 5;
      plain(c);
      if (parent) {
        S.familyNodes[parent.familyNodeId]!.childIds.push(c.familyNodeId);
        S.familyNodes[c.familyNodeId]![parent.sex === 'm' ? 'fatherId' : 'motherId'] = parent.familyNodeId;
      }
      return c;
    },
    year: () => { S.meta.day = yearStart(ctx, yearOf(ctx, S.meta.day) + 1); raisingYearTick(ctx); },
  };
}
const int = (r: Ctx['rng'], a: number, b: number) => Math.floor(r.range(a, b + 1));
const rank = (ctx: Ctx, c: Character) => postOf(ctx, c)!.rank;
const luck = (ctx: Ctx, yes: boolean) => { ctx.rng.chance = () => yes; };
const teach = (h: Home, child: Character, plan: Plan) => startRaising(h.ctx, h.me, child, plan);
const promised = (h: Home, child: Character) => {
  searchHomes(h.ctx, h.me, child);
  const other = h.ctx.state.characters[child.promiseOffers!.ids[0]!]!;
  makePromise(h.ctx, h.me, child, other);
  return other;
};

test('ไม่มีใครมีเรื่องทำอยู่: รอบปีและรอบวันไม่ทอยลูกเต๋าและไม่แก้อะไร', () => {
  const h = home();
  h.add('m', 10, 'ก', h.me);
  const before = JSON.stringify(h.ctx.state);
  assert.deepEqual(raisingYearTick(h.ctx), []);
  assert.deepEqual(sonCareerYearTick(h.ctx), { lines: [], events: [] });
  assert.equal(raiseYearEvent(h.ctx), null);
  assert.deepEqual(promiseToday(h.ctx, true), { lines: [] });
  assert.equal(JSON.stringify(h.ctx.state), before);
});

test('ตัวเลขก่อนกดเท่ากับผลเมื่อครบ ทุกวิชาทุกนิสัย 200 สภาพสุ่ม · ไม่เกินครู ไม่เกิน ±0.15', () => {
  let skills = 0; let habits = 0;
  for (let i = 0; i < 200; i++) {
    const h = home(2350, i + 1);
    const R = h.ctx.rng;
    const kid = h.add(R.chance(0.5) ? 'm' : 'f', int(R, 7, 14), 'ก', h.me);
    const aunt = h.add('f', 40, 'ข');
    for (const c of [h.me, aunt, kid]) {
      for (const k of ['boldness', 'agreeableness', 'resilience'] as const) c.personality[k] = R.range(0.05, 0.95);
      for (const s of RAISE_SKILLS) c.skills[s] = Math.round(R.range(0, c === kid ? 30 : 90));
    }
    adjustBond(h.ctx, kid, aunt, 'affection', R.range(-0.5, 0.9));
    const born = { ...kid.personality };
    luck(h.ctx, false); // ได้ผลทุกปี
    const rows = interactionsFor(h.ctx, h.me, kid).filter((a) => a.id === 'raise_skill' || a.id === 'raise_habit').filter((a) => !a.problem);
    for (const a of rows) {
      const g = makeCtx(structuredClone(h.ctx.state), h.ctx.content);
      luck(g, false);
      const [me, k] = [g.state.characters[h.me.id]!, g.state.characters[kid.id]!];
      const teacherId = a.arg!.split(':')[1];
      const what = a.arg!.split(':')[0]!;
      const teacher = a.id === 'raise_skill' ? g.state.characters[teacherId as Character['id']]! : trainerFor(g, k, what as HabitId)!;
      const say = Number(/เป็นราว (\d+)/.exec(a.hint!)![1]);
      const want = a.id === 'raise_skill' ? skillAfter(g, k, what, teacher) : habitAfter(g, k, what as HabitId, teacher);
      performInteraction(g, me, k, a.id, a.arg);
      const tie0 = bond(g, k, teacher, 'affection');
      for (let y = 0; y < 3; y++) {
        // ตัวเลขก่อนกดคิดจากความผูกพันและวัยตอนนี้ — ตรึงไว้ให้เทียบกันได้
        adjustBond(g, k, teacher, 'affection', tie0 - bond(g, k, teacher, 'affection'));
        g.state.meta.day = yearStart(g, yearOf(g, g.state.meta.day) + 1);
        k.birthDay = g.state.meta.day - yearsToDays(ageOf(h.ctx, kid)) - 5;
        raisingYearTick(g);
      }
      assert.equal(k.raising, undefined);
      if (a.id === 'raise_skill') {
        skills++;
        // สั่งแล้วความรักลด ผลจริงจึงน้อยกว่าได้เล็กน้อยเมื่อครูคือผู้เล่นเอง
        const slack = a.label.startsWith('สั่ง') && teacher === me ? 0.5 : 0.001;
        assert.ok(Math.abs(k.skills[what]! - want) <= slack, `${a.label} ${k.skills[what]} / ${want}`);
        assert.equal(Math.round(want), say);
        assert.ok(k.skills[what]! <= Math.max(teacher.skills[what]!, kid.skills[what]!));
      } else {
        habits++;
        const { trait, dir } = HABITS[what as HabitId];
        assert.ok(Math.abs(k.personality[trait] - want) < 1e-9);
        assert.equal(Math.round(100 * (dir > 0 ? want : 1 - want)), say);
        assert.ok(Math.abs(k.personality[trait] - born[trait]) <= B.habit.maxShift + 1e-9);
      }
    }
  }
  assert.ok(skills > 500 && habits > 300, `${skills} ${habits}`);
});

test('ฝึกนิสัยซ้ำไม่รู้จบก็ไม่เกิน ±0.15 จากแต่เกิด และไม่ออกนอก 0.15–0.85', () => {
  for (const from of [0.2, 0.5, 0.8]) for (const what of HABIT_IDS) {
    const h = home();
    const kid = h.add('m', 8, 'ก', h.me);
    const { trait } = HABITS[what];
    kid.personality[trait] = from;
    luck(h.ctx, false);
    for (let round = 0; round < 3; round++) {
      if (raiseProblem(h.ctx, h.me, kid, { kind: 'habit', what }) !== undefined) break;
      teach(h, kid, { kind: 'habit', what });
      for (let y = 0; y < 3; y++) h.year();
    }
    const v = kid.personality[trait];
    assert.ok(Math.abs(v - from) <= 0.15 + 1e-9 && v >= 0.15 - 1e-9 && v <= 0.85 + 1e-9, `${what} ${from} → ${v}`);
    assert.notEqual(v, from);
  }
});

test('วิชาที่กำลังเรียนกับครูไม่ได้เพิ่มซ้ำจากการซึมซับในเรือน', () => {
  const h = home();
  const kid = h.add('m', 10, 'ก', h.me);
  h.me.skills = { combat: 80 };
  teach(h, kid, { kind: 'skill', what: 'combat', teacherId: h.me.id });
  kinSkillsYearTick(h.ctx);
  assert.equal(kid.skills['combat'] ?? 0, 0);
});

test('ปุ่ม การกดจริง และหน้าต่าง ใช้เหตุผลเดียวกัน — ทุกปุ่มที่ปิดอยู่ทำไม่ได้จริง', () => {
  let closed = 0; let opened = 0;
  for (let i = 0; i < 60; i++) {
    const h = home([2300, 2350, 2420][i % 3]!, i + 1);
    const R = h.ctx.rng;
    h.me.skills = { literacy: 60, combat: 40 };
    h.me.social.wealth = R.chance(0.3) ? 0 : 500;
    const kid = h.add(R.chance(0.5) ? 'm' : 'f', int(R, 3, 30), 'ก', h.me);
    for (const k of ['boldness', 'agreeableness', 'pride'] as const) kid.personality[k] = R.range(0, 1);
    adjustBond(h.ctx, kid, h.me, 'affection', R.range(-1, 0.5));
    if (R.chance(0.2)) h.me.social.estate = 'monk';
    const view = interactionView(h.ctx, kid.id, text);
    const acts = interactionsFor(h.ctx, h.me, kid);
    assert.deepEqual(view.actions, acts);
    for (const a of acts.filter((x) => x.id.startsWith('raise_'))) {
      const g = makeCtx(structuredClone(h.ctx.state), h.ctx.content);
      const run = () => performInteraction(g, g.state.characters[h.me.id]!, g.state.characters[kid.id]!, a.id, a.arg);
      if (a.problem) { closed++; assert.throws(run, `${a.id} ${a.problem}`); } else { opened++; assert.doesNotThrow(run, a.id); }
    }
  }
  assert.ok(closed > 20 && opened > 100, `${closed} ${opened}`);
});

test('เด็กไม่ยอม: คำตอบเดิมทุกครั้งที่ถาม เหตุผลมาจากนิสัยจริง สั่งได้เฉพาะอายุต่ำกว่า 18', () => {
  const h = home();
  const kid = h.add('m', 10, 'ก', h.me);
  h.me.skills = { combat: 60 };
  adjustBond(h.ctx, kid, h.me, 'affection', 0.3 - bond(h.ctx, kid, h.me, 'affection'));
  kid.personality.boldness = 0.05;
  const plan: Plan = { kind: 'skill', what: 'combat', teacherId: h.me.id };
  const w = willing(h.ctx, h.me, kid, 'skill', 'combat');
  assert.deepEqual(w, willing(h.ctx, h.me, kid, 'skill', 'combat'));
  assert.deepEqual([w.answer, w.why], ['order', 'กลัวเจ็บ']);
  const [love, awe] = [bond(h.ctx, kid, h.me, 'affection'), bond(h.ctx, kid, h.me, 'awe')];
  teach(h, kid, plan);
  assert.ok(kid.raising!.forced && kid.stress > 0 && bond(h.ctx, kid, h.me, 'affection') < love && bond(h.ctx, kid, h.me, 'awe') > awe);
  assert.equal(willing(h.ctx, h.me, h.add('m', 20, 'ข', h.me), 'promise').answer, 'yes');
  const son = h.add('m', 20, 'ค', h.me);
  adjustBond(h.ctx, son, h.me, 'affection', -0.6);
  assert.equal(willing(h.ctx, h.me, son, 'office').answer, 'no');
});

test('เริ่มแล้วเลิกทันทีไม่ได้อะไร · ต้องทำเกินครึ่งปีจึงนับปีแรก', () => {
  const h = home();
  h.me.skills = { literacy: 80 };
  const kid = h.add('m', 9, 'ก', h.me);
  const plan: Plan = { kind: 'skill', what: 'literacy', teacherId: h.me.id };
  h.ctx.state.meta.day += 250;
  const before = h.me.social.wealth;
  teach(h, kid, plan);
  h.year();
  assert.equal(kid.raising!.done, 0);
  performRaise(h.ctx, h.me, kid, 'raise_stop');
  assert.deepEqual([kid.skills['literacy'] ?? 0, h.me.social.wealth, kid.secondSkill], [0, before, undefined]);
  assert.match(noteText(kid.raised![0]!), /แทบไม่ได้อะไร/);
});

// ---- กรณีขอบในตาราง ----

test('ครูตายหรือย้ายออก: มีคนอื่นสอนได้ก็รับช่วง ไม่มีก็จบ จดเท่าที่ได้', () => {
  for (const other of [true, false]) {
    const h = home();
    const aunt = h.add('f', 50, 'ข');
    aunt.skills = { cooking: 70 };
    if (other) h.me.skills = { cooking: 40 };
    const kid = h.add('f', 9, 'ก', h.me);
    luck(h.ctx, false);
    teach(h, kid, { kind: 'skill', what: 'cooking', teacherId: aunt.id });
    h.year();
    const got = kid.skills['cooking']!;
    assert.ok(got > 0);
    if (other) markDead(h.ctx, aunt, 'situation:old_age'); else aunt.householdId = null;
    h.year();
    if (other) assert.equal(kid.raising!.teacherId, h.me.id);
    else {
      assert.equal(kid.raising, undefined);
      assert.deepEqual([kid.raised![0]!.result, kid.skills['cooking'], kid.secondSkill], ['partly', got, undefined]);
    }
  }
});

test('ผู้เล่นตาย: แผนที่ครูยังอยู่ทำต่อ · เด็กกลายเป็นผู้เล่น: แผนจบ หมั้นกลายเป็นคู่หมั้นของผู้เล่น วันเดิม', () => {
  const h = home();
  const aunt = h.add('f', 40, 'ข');
  aunt.skills = { literacy: 70 };
  const heir = h.add('m', 17, 'ก', h.me);
  const young = h.add('m', 9, 'ค', h.me);
  const other = promised(h, heir);
  for (const c of [heir, other]) c.promise!.weddingDay += 500; // เคยเลื่อนมาแล้ว
  const day = heir.promise!.weddingDay;
  for (const c of [heir, young]) teach(h, c, { kind: 'skill', what: 'literacy', teacherId: aunt.id });
  markDead(h.ctx, h.me, 'situation:old_age');
  performHandover(h.ctx, h.me.id, heir.id);
  assert.equal(h.ctx.state.meta.playerCharacterId, heir.id);
  assert.deepEqual([heir.raising, heir.promise, other.promise], [undefined, undefined, undefined]);
  assert.deepEqual([heir.betrothal!.toId, heir.betrothal!.weddingDay], [other.id, day]);
  assert.equal(heir.raised!.length, 1);
  assert.equal(young.raising?.teacherId, aunt.id);
  h.year();
  assert.equal(young.raising?.done, 1);
});

test('อายุครบ 18 กลางแผน: ทำจนจบ แต่เริ่มใหม่ไม่ได้', () => {
  const h = home();
  h.me.skills = { literacy: 90 };
  const kid = h.add('m', 17, 'ก', h.me);
  teach(h, kid, { kind: 'skill', what: 'literacy', teacherId: h.me.id });
  for (let i = 0; i < 3; i++) h.year();
  assert.deepEqual([kid.raising, kid.raised![0]!.result, kid.secondSkill], [undefined, 'done', 'literacy']);
  assert.ok(ageOf(h.ctx, kid) >= 18);
  assert.equal(raiseProblem(h.ctx, h.me, kid, { kind: 'skill', what: 'literacy', teacherId: h.me.id }), null);
});

test('เงินไม่พอ: ปีแรกไม่ได้ผล สองปีติดกันกลับเรือน · จ่ายได้คั่นกลางแล้วนับใหม่', () => {
  const h = home();
  const kid = h.add('m', 9, 'ก', h.me);
  teach(h, kid, { kind: 'temple' });
  assert.equal(whereabouts(h.ctx, kid), 'temple');
  h.me.social.wealth = 0;
  h.year();
  assert.deepEqual([kid.raising!.done, kid.skills['literacy'] ?? 0], [0, 0]);
  h.me.social.wealth = 50;
  h.year();
  assert.equal(kid.raising!.done, 1);
  h.me.social.wealth = 0;
  h.year();
  assert.ok(kid.raising);
  h.year();
  assert.equal(kid.raising, undefined);
  assert.equal(whereabouts(h.ctx, kid), 'home');
});

test('เรียนที่วัดครบ 3 ปีอ่านออกเขียนได้ 40 และกลับเรือนวันนั้น — เริ่มต้นปีหรือปลายปีก็ครบเท่ากัน', () => {
  for (const wait of [0, 300]) {
    const h = home();
    const kid = h.add('m', 10, 'ก', h.me);
    h.ctx.state.meta.day += wait;
    teach(h, kid, { kind: 'temple' });
    for (let i = 0; i < (wait ? 4 : 3); i++) { assert.equal(whereabouts(h.ctx, kid), 'temple', `ปีที่ ${i}`); h.year(); }
    assert.deepEqual([kid.raising, kid.skills['literacy'], whereabouts(h.ctx, kid)], [undefined, B.temple.literacy, 'home']);
  }
});

test('ครอบครัวแยกเรือน: เรียนกับครูที่ไม่ได้ไปด้วยจบ · เรียนที่วัดและการหมั้นไม่กระทบ', () => {
  const h = home();
  h.me.skills = { literacy: 80 };
  const [a, b, c] = [h.add('m', 10, 'ก', h.me), h.add('m', 11, 'ข', h.me), h.add('m', 17, 'ค', h.me)];
  teach(h, a, { kind: 'skill', what: 'literacy', teacherId: h.me.id });
  teach(h, b, { kind: 'temple' });
  promised(h, c);
  const away = h.add('f', 50, 'ง');
  away.householdId = null;
  const hh2 = createHousehold(h.ctx, away);
  for (const x of [a, b, c]) { h.hh.memberIds = h.hh.memberIds.filter((id) => id !== x.id); x.householdId = null; joinHousehold(h.ctx, x, hh2); }
  h.year();
  assert.equal(a.raising, undefined);
  assert.equal(b.raising?.done, 1);
  assert.ok(c.promise);
});

test('กรุงถูกล้อม 2309: เริ่มเรื่องใหม่และหมั้นไม่ได้ · ปี 2310 ไม่นับและไม่มีราชการให้เข้า', () => {
  const h = home(2309);
  h.me.skills = { literacy: 80 };
  const [kid, son] = [h.add('m', 10, 'ก', h.me), h.add('m', 17, 'ข', h.me)];
  teach(h, kid, { kind: 'skill', what: 'literacy', teacherId: h.me.id });
  performRaise(h.ctx, h.me, kid, 'raise_stop');
  h.ctx.state.meta.day += 100;
  for (const c of [kid, son]) for (const a of raiseActions(h.ctx, h.me, c)) assert.match(a.problem ?? '', /ล้อม|รอ|ก่อน/, `${c.name} ${a.id}`);
  kid.raising = { kind: 'skill', what: 'literacy', teacherId: h.me.id, byId: h.me.id, startDay: yearStart(h.ctx, 2309), years: 3, done: 0, gained: 0, poor: 0 };
  h.year();
  assert.equal(kid.raising!.done, 0);
  assert.match(raiseActions(h.ctx, h.me, son).find((a) => a.opens === 'office')!.problem!, /กรุง|บ้านเมือง|ปี/);
});

test('คู่หมั้นที่เป็นคนนอกไม่หายไปก่อนวันแต่ง · คู่หมั้นตาย: จบโดยไม่เสียหน้า', () => {
  const h = home();
  const kid = h.add('f', 16, 'ก', h.me);
  const other = promised(h, kid);
  const end = kid.promise!.weddingDay - 5;
  while (h.ctx.state.meta.day < end) { h.ctx.state.meta.day += 30; meetPeople(h.ctx); pruneState(h.ctx); }
  assert.equal(h.ctx.state.characters[other.id], other);
  const dyn = h.ctx.state.dynasties[h.me.dynastyId!]!;
  const before = dyn.prestige;
  markDead(h.ctx, other, 'situation:old_age');
  assert.match(promiseToday(h.ctx, true).lines.join(), /ตายแล้ว/);
  assert.deepEqual([kid.promise, dyn.prestige, kid.raised!.at(-1)!.result], [undefined, before, 'stopped']);
});

test('ลูกบุญธรรมเหมือนลูก · หลานที่พ่อแม่ยังอยู่สอนได้แต่ส่งไปที่อื่นหรือหมั้นให้ไม่ได้ · คนนอกไม่มีปุ่ม', () => {
  const h = home();
  h.me.skills = { literacy: 80 };
  const son = h.add('m', 28, 'ก', h.me);
  const grand = h.add('m', 10, 'ข', son);
  const adopted = h.add('m', 10, 'ค', h.me);
  h.ctx.state.familyNodes[adopted.familyNodeId]!.parentage = 'adopted';
  const ids = (c: Character) => new Set(raiseActions(h.ctx, h.me, c).map((a) => a.opens ?? a.id));
  assert.ok(ids(adopted).has('raise_temple') && ids(adopted).has('raise_skill'));
  assert.ok(ids(grand).has('raise_skill') && !ids(grand).has('raise_temple') && !ids(grand).has('office'));
  markDead(h.ctx, son, 'situation:old_age');
  assert.ok(ids(grand).has('raise_temple'));
  assert.equal(raiseActions(h.ctx, h.me, h.add('m', 10, 'ง')).length, 0);
});

test('ขึ้นปีจริงในเกม 12 รอบ: คนที่หมั้นไว้ไม่ถูกจับแต่งเองก่อนวัน จบก่อนได้เฉพาะเมื่ออีกฝ่ายตาย และบอกว่าตาย', () => {
  let kept = 0;
  for (let s = 1; s <= 12; s++) {
    const h = home(2350, s);
    h.ctx.content.balance.world.marriageAge = { f: [18, 18], m: [18, 18] };
    const kid = h.add('f', 17, 'ก', h.me);
    const other = promised(h, kid);
    for (const c of [kid, other]) c.promise!.weddingDay += 700;
    const said: string[] = [];
    for (let d = 0; d < 720 && kid.promise && isAlive(h.me); d++) for (const x of advanceDay(h.ctx)) {
      if (x.type === 'log') said.push(x.line);
      else if (x.type === 'event') assert.ok(!(x.prepared.def.id === 'family.child_wedding' && x.prepared.instance.bindings['child'] === kid.id), `${s}: มีบ้านอื่นมาทาบทามทั้งที่หมั้นแล้ว`);
    }
    if (kid.promise) kept++;
    else if (isAlive(kid)) {
      assert.ok(!isAlive(other), `${s}: แต่งก่อนวันนัด`);
      assert.equal(kid.raised!.at(-1)!.what, 'แต่อีกฝ่ายตายก่อน');
      assert.ok(said.some((l) => l.includes(`${other.name}คู่หมั้นของกตายแล้ว`)));
    }
  }
  assert.ok(kept >= 8, `${kept}`);
});

// ---- หมั้น ----

test('5,000 การหมั้น: วันแต่งทั้งคู่ครบ 18 เสมอ ห่างกันไม่เกินที่กำหนดถ้ายังไม่ครบ 18', () => {
  const h = home();
  const S = h.ctx.state;
  for (let i = 0; i < 5000; i++) {
    const age = int(h.ctx.rng, 16, 24);
    const kid = { ...h.me, sex: i % 2 ? 'm' : 'f', birthDay: S.meta.day - yearsToDays(age) - int(h.ctx.rng, 0, 360) } as Character;
    const other = { ...h.me, birthDay: S.meta.day - yearsToDays(int(h.ctx.rng, 16, 24)) - int(h.ctx.rng, 0, 360) } as Character;
    const day = promiseDay(h.ctx, kid, other);
    for (const c of [kid, other]) assert.ok(ageOf(h.ctx, c, day) >= WED_AGE);
    assert.ok(day - S.meta.day >= B.promise.minDays);
  }
  for (let i = 0; i < 40; i++) {
    const g = home(2350, 100 + i);
    const kid = g.add(i % 2 ? 'm' : 'f', 16, 'ก', g.me);
    searchHomes(g.ctx, g.me, kid);
    for (const id of kid.promiseOffers!.ids) {
      const o = g.ctx.state.characters[id]!;
      assert.ok(o.sex !== kid.sex && ageOf(g.ctx, o) >= 16 && ageOf(g.ctx, o) <= 20, `${ageOf(g.ctx, o)}`);
    }
    const other = promised({ ...g }, Object.assign(kid, { promiseOffers: undefined }));
    assert.ok(!Object.values(g.ctx.state.relations).some((r) => r.kind === 'spouse' && (r.from === kid.id || r.from === other.id)));
    for (const x of [kid, other]) assert.ok(!interactionsFor(g.ctx, g.me, x).some((a) => a.id === 'court' && !a.problem), 'เกี้ยวคู่หมั้นของลูกไม่ได้');
  }
});

test('ข้อความ raise.* ไม่มีคำเรื่องรักใคร่ และไม่มีเจ้านายที่ออกชื่อ', () => {
  const lines = Object.entries(text).filter(([k]) => k.startsWith('event.raise_')).map(([, v]) => v).join('\n');
  assert.ok(lines.length > 500);
  assert.doesNotMatch(lines, /รัก|เกี้ยว|จูบ|กอด|เสน่หา|หลงใหล|คลอเคลีย|พระองค์|เจ้าจอม|ถวายตัว/);
});

test('ถึงวันแต่ง: ยอมก็แต่งและเงินตรงกับที่บอก · ไม่ยอมแล้วปุ่มแต่งปิด · เลื่อนเกินสามหนเลิกกันไป', () => {
  for (const sex of ['m', 'f'] as const) {
    const h = home();
    const kid = h.add(sex, 17, 'ก', h.me);
    const other = promised(h, kid);
    h.ctx.state.meta.day = kid.promise!.weddingDay;
    other.social.estate = other.social.estate === 'phrai_som' ? 'phrai_luang' : 'phrai_som'; // บ้านโน้นฐานะเปลี่ยน = มีเรื่องให้ตัดสิน
    assert.equal(promiseToday(h.ctx, true).ask, kid);
    assert.equal(promiseToday(h.ctx, true).ask, undefined); // ถามครั้งเดียว
    const p = promiseDayEvent(h.ctx, kid);
    const view = eventView(h.ctx, p, text);
    assert.ok(!/[{}]/.test(view.text + view.options.map((o) => o.text).join()), view.text);
    const said = Number(/สินสอดราว (\d+)/.exec(view.options.find((o) => o.id === 'wed')!.effects!.map((e) => e.text).join())?.[1] ?? 0);
    const purse0 = h.me.social.wealth + kid.social.wealth;
    chooseOption(h.ctx, p, 'wed');
    assert.ok(grown(h.ctx, kid, other));
    assert.deepEqual([kid.promise, other.promise, kid.householdId === other.householdId], [undefined, undefined, true]);
    const moved = Math.abs(h.me.social.wealth + kid.social.wealth - purse0);
    assert.ok(said > 0 && Math.abs(moved - said) <= 1, `${said} ${moved}`);
  }
  const h = home();
  const kid = h.add('f', 17, 'ก', h.me);
  promised(h, kid);
  h.ctx.state.meta.day = kid.promise!.weddingDay;
  adjustBond(h.ctx, kid, h.me, 'affection', -1);
  const p = promiseDayEvent(h.ctx, kid);
  assert.ok(p.locked.has('wed') || !p.options.some((o) => o.id === 'wed'));
  assert.match(eventView(h.ctx, p, text).text, /ส่ายหน้า/);
  for (let i = 0; i < 3; i++) { raiseAct(h.ctx, h.me, kid, 'delay'); assert.equal(kid.promise!.delays, i + 1); }
  // หนที่สี่: บอกในตัวเลือกว่าเป็นการเลิก และเสียหน้าเท่ากับขอเลิกเอง
  const dyn = h.ctx.state.dynasties[h.me.dynastyId!]!;
  dyn.prestige = 10;
  const told = raiseActHints(h.ctx, h.me, kid, 'delay').map((e) => e.text).join();
  assert.match(told, /คือเลิกหมั้น.*ตระกูลเสียหน้า/);
  raiseAct(h.ctx, h.me, kid, 'delay');
  assert.deepEqual([kid.promise, dyn.prestige], [undefined, 10 - B.promise.breakPrestige]);
  assert.match(raiseActions(h.ctx, h.me, kid).find((a) => a.opens === 'promise')!.problem!, /เพิ่งเลิกหมั้น/);
});

test('เลื่อนเพราะบ้านเมืองหรืออยู่ในไว้ทุกข์ ไม่นับหนและไม่ทำให้เลิกกัน', () => {
  const h = home();
  const wife = h.add('f', 40, 'แม่');
  const kid = h.add('f', 17, 'ก', h.me);
  h.ctx.state.familyNodes[kid.familyNodeId]!.motherId = wife.familyNodeId;
  promised(h, kid);
  for (let i = 0; i < 6; i++) {
    h.ctx.state.meta.day = kid.promise!.weddingDay;
    wife.deathDay = h.ctx.state.meta.day - 100;
    assert.equal(promiseToday(h.ctx, true).ask, undefined);
  }
  assert.equal(kid.promise!.delays, 0);
});

test('ถึงวันแต่งใครตัดสิน: ลูกเราถามเรา · หลานที่พ่อแม่ยังอยู่ พ่อแม่ว่ากันเองและมีบันทึก · หลานกำพร้าถามเมื่อมีเรื่องให้คิด', () => {
  const setup = (parentLives: boolean) => {
    const h = home();
    const son = h.add('m', 40, 'พ่อก', h.me);
    const kid = h.add('f', 17, 'ก', son);
    son.deathDay = 1;
    const other = promised(h, kid);
    if (parentLives) son.deathDay = null;
    h.ctx.state.meta.day = kid.promise!.weddingDay;
    if (!parentLives) son.deathDay = 1;
    return { h, son, kid, other };
  };
  const a = setup(true);
  const ra = promiseToday(a.h.ctx, true);
  assert.equal(ra.ask, undefined);
  assert.match(ra.lines.join(), /พ่อกตกลงใจแล้ว กแต่งงานกับ/);
  assert.equal(a.kid.householdId, a.other.householdId);
  const b = setup(true);
  adjustBond(b.h.ctx, b.kid, b.son, 'affection', -1);
  assert.match(promiseToday(b.h.ctx, true).lines.join(), /เลิกหมั้น/);
  const c = setup(false);
  assert.match(promiseToday(c.h.ctx, true).lines.join(), /แต่งงานกับ/);
  const d = setup(false);
  adjustBond(d.h.ctx, d.kid, d.h.me, 'affection', -1);
  assert.equal(promiseToday(d.h.ctx, true).ask, d.kid);
  const e = setup(false);
  e.other.illYear = yearOf(e.h.ctx, e.h.ctx.state.meta.day);
  assert.equal(promiseToday(e.h.ctx, true).ask, e.kid);
  const seen = eventView(e.h.ctx, promiseDayEvent(e.h.ctx, e.kid), text);
  assert.match(seen.text, new RegExp(`${e.other.name}ป่วยหนักอยู่`));
  assert.ok(!/[{}]/.test(seen.text));
});

test('ตัวเลือกแต่งบอกว่าใครย้ายไปอยู่ไหน ตรงกับที่เกิดจริง', () => {
  for (const sex of ['m', 'f'] as const) for (const stay of [true, false]) {
    const h = home();
    const kid = h.add(sex, 17, 'ก', h.me);
    const other = promised(h, kid);
    h.ctx.state.meta.day = kid.promise!.weddingDay;
    const said = eventView(h.ctx, promiseDayEvent(h.ctx, kid), text).options.find((o) => o.id === 'wed')!.hint!;
    luck(h.ctx, stay);
    raiseAct(h.ctx, h.me, kid, 'wed');
    assert.equal(kid.householdId === h.hh.id, sex === 'f' || stay);
    assert.match(said, sex === 'f' ? new RegExp(`${other.name}ย้ายมาอยู่เรือนเราก่อน`) : new RegExp(`กไปอยู่กับครอบครัว${other.name} หรืออาจพา${other.name}มาอยู่เรือนเรา \\(ราว 35%\\)`));
  }
});

test('แต่งงานแล้วเรื่องที่เรียนอยู่จบ จดเท่าที่ได้ และคู่ใหม่ไม่กลายเป็นคนฝึก', () => {
  const h = home();
  const kid = h.add('f', 17, 'ก', h.me);
  promised(h, kid);
  teach(h, kid, { kind: 'habit', what: 'firm' });
  h.ctx.state.meta.day = kid.promise!.weddingDay;
  assert.match(raiseAct(h.ctx, h.me, kid, 'wed').join(), /เลิกเรียน/);
  assert.equal(kid.raising, undefined);
  assert.ok(kid.raised!.some((n) => n.kind === 'habit'));
});

test('น้องขึ้นรับช่วง: เรื่องที่พ่อจัดไว้ คนที่ออกเงินเห็นและเลิกได้ รวมทั้งเลิกหมั้น แต่เริ่มเรื่องใหม่ให้ไม่ได้', () => {
  const h = home(2420);
  h.me.social.estate = 'noble';
  h.me.office = { postId: 'page', favor: 0, sinceDay: h.ctx.state.meta.day } as NonNullable<Character['office']>;
  const [heir, girl, boy, teen] = [h.add('m', 25, 'พี่', h.me), h.add('f', 10, 'หญิง', h.me), h.add('m', 9, 'ชาย', h.me), h.add('f', 17, 'กลาง', h.me)];
  teach(h, girl, { kind: 'palace' });
  teach(h, boy, { kind: 'temple' });
  promised(h, teen);
  markDead(h.ctx, h.me, 'situation:old_age');
  performHandover(h.ctx, h.me.id, heir.id);
  assert.equal(h.ctx.state.meta.playerCharacterId, heir.id);
  heir.social.wealth = 500;
  const ids = (c: Character) => raiseActions(h.ctx, heir, c).map((a) => a.id);
  assert.deepEqual([ids(girl), ids(boy), ids(teen)], [['raise_stop'], ['raise_stop'], ['raise_break']]);
  assert.ok(knownView(h.ctx, text).some((k) => k.id === girl.id && k.tie === 'น้องสาว'), 'พ่อแม่ตายแล้วน้องต้องยังอยู่หน้าคนที่รู้จัก');
  const before = heir.social.wealth;
  h.year();
  assert.equal(before - heir.social.wealth, B.palace.cost + B.temple.cost);
  for (const c of [girl, boy]) performRaise(h.ctx, heir, c, 'raise_stop');
  performRaise(h.ctx, heir, teen, 'raise_break');
  const rest = heir.social.wealth;
  h.year();
  assert.deepEqual([heir.social.wealth, girl.raising, boy.raising, teen.promise], [rest, undefined, undefined, undefined]);
  // คนนอกเรือนไม่ได้ออกเงิน จึงไม่มีปุ่ม
  const far = h.add('m', 9, 'ไกล');
  far.raising = { kind: 'habit', what: 'bold', byId: h.me.id, startDay: 0, years: 3, done: 0, gained: 0, poor: 0 };
  far.householdId = null;
  assert.deepEqual(ids(far), []);
});

test('หลานและเหลนที่คนกลางตายแล้วยังเป็นหลานเป็นเหลน: หน้าคนที่รู้จัก หัวหน้าต่าง และคู่หมั้น', () => {
  const h = home();
  const son = h.add('m', 42, 'พ่อก', h.me);
  const [boy, girl] = [h.add('m', 10, 'น้อย', son), h.add('f', 17, 'แก้ว', son)] as const;
  const grandson = h.add('m', 25, 'กลาง', son);
  const great = h.add('f', 3, 'เล็ก', grandson);
  for (const c of [son, grandson]) markDead(h.ctx, c, 'situation:old_age');
  const other = promised(h, girl);
  const seen = new Map(knownView(h.ctx, text).map((k) => [k.id as string, k]));
  assert.deepEqual([boy, girl, great].map((c) => seen.get(c.id)?.tie), ['หลานชาย', 'หลานสาว', 'เหลนสาว']);
  assert.equal(seen.get(other.id)!.tie, 'คู่หมั้นของแก้ว');
  for (const c of [boy, great] as Character[]) {
    const v = interactionView(h.ctx, c.id, text);
    assert.equal(v.title, `ดูแล${c.name}`);
    assert.match(v.about!, /^(หลานชาย|เหลนสาว) อายุ/);
  }
  h.ctx.state.meta.day = girl.promise!.weddingDay;
  assert.deepEqual(eventView(h.ctx, promiseDayEvent(h.ctx, girl), text).cast!.map((c) => c.tie), ['หลานสาว', `คู่หมั้นของ${girl.name}`]);
});

test('ตำแหน่งที่ไม่มีบรรดาศักดิ์ขึ้นชื่อตำแหน่ง ไม่ใช่ช่องว่าง — หน้าเลือกผู้สืบและทุกหน้าที่บอกราชการ', () => {
  const h = home();
  luck(h.ctx, true);
  const [page, scholar] = [h.add('m', 17, 'ก', h.me), h.add('m', 25, 'ข', h.me)];
  applyCareer(h.ctx, page, 'enter');
  scholar.skills = { literacy: 90 };
  applyCareer(h.ctx, scholar, 'enter_dept', 'royal_scholars');
  assert.deepEqual([page.social.title, scholar.social.title], [null, null]);
  markDead(h.ctx, h.me, 'situation:old_age');
  const heirs = heirChoiceView(h.ctx, text)!.options;
  for (const c of [page, scholar]) {
    const want = `รับราชการเป็น${postOf(h.ctx, c)!.label.th}`;
    assert.ok(heirs.find((o) => o.id === c.id)!.effects!.some((e) => e.text === want), want);
    assert.ok(raiseNow(h.ctx, c).includes(want));
  }
});

test('ครูสอนได้ไม่เกินจำนวนที่กำหนด · ศิษย์ที่ตายแล้วไม่กินที่และหน้าของเขาไม่บอกว่ายังเรียนอยู่', () => {
  const h = home();
  h.me.skills = { literacy: 80 };
  const kids = Array.from({ length: B.skill.pupils + 1 }, (_, i) => h.add('m', 10, `ก${i}`, h.me));
  const plan: Plan = { kind: 'skill', what: 'literacy', teacherId: h.me.id };
  for (const k of kids.slice(0, B.skill.pupils)) teach(h, k, plan);
  const more = kids.at(-1)!;
  assert.equal(teachersFor(h.ctx, more, 'literacy').length, 0);
  assert.throws(() => teach(h, more, plan));
  const gone = kids[0]!;
  gone.deathDay = h.ctx.state.meta.day;
  assert.equal(teachersFor(h.ctx, more, 'literacy').length, 1);
  assert.deepEqual(raiseNow(h.ctx, gone), []);
  markDead(h.ctx, kids[1]!, 'situation:old_age');
  assert.deepEqual([kids[1]!.raising, kids[1]!.raised!.length], [undefined, 1]);
});

test('โกนจุกและปลูกฝีไม่ถามถึงเด็กที่ไม่อยู่เรือน', () => {
  const h = home(2420);
  h.me.office = { postId: 'page', favor: 0, sinceDay: h.ctx.state.meta.day } as NonNullable<Character['office']>;
  const girl = h.add('f', 11, 'ก', h.me);
  assert.ok(topknotEvent(h.ctx));
  assert.ok(inoculationEvent(h.ctx));
  delete girl.inoculationOffered;
  teach(h, girl, { kind: 'palace' });
  assert.equal(topknotEvent(h.ctx), null);
  assert.equal(inoculationEvent(h.ctx), null);
  assert.equal(girl.inoculationOffered, undefined, 'กลับมาแล้วต้องถามได้');
});

test('ปีที่เสียไปบอกเหตุจริง', () => {
  const why = (set: (h: Home, kid: Character) => void, year = 2350) => {
    const h = home(year);
    h.me.skills = { literacy: 80 };
    const kid = h.add('m', 10, 'ก', h.me);
    kid.raising = { kind: 'skill', what: 'literacy', teacherId: h.me.id, byId: h.me.id, startDay: h.ctx.state.meta.day, years: 3, done: 0, gained: 0, poor: 0 };
    h.ctx.state.meta.day = yearStart(h.ctx, year + 1);
    set(h, kid);
    return raisingYearTick(h.ctx).join();
  };
  assert.match(why((h, k) => { k.illYear = 2350; }), /^ปีที่แล้วกป่วยหนัก กไม่ได้หัดอ่านเขียน/);
  assert.match(why(() => {}, 2309), /^ปีที่แล้วกรุงถูกล้อม/);
  assert.match(why((h) => { h.ctx.content.history.push({ ...h.ctx.content.history[0]!, kind: 'plague', year: 2350 }); }), /^ปีที่แล้วโรคระบาด/);
});

test('โอกาสรับเข้าราชการไม่เกินเพดาน และรายได้ของลูกเหลือเก็บเท่าที่ตั้งไว้', () => {
  const h = home();
  const son = h.add('m', 25, 'ก', h.me);
  son.skills = { literacy: 100 };
  h.me.office = { postId: 'page', favor: 0, sinceDay: h.ctx.state.meta.day } as NonNullable<Character['office']>;
  const dept = eligibleDepartments(h.ctx, son).find((d) => d.id === 'royal_scholars')!;
  const o = h.ctx.content.balance.raising.office;
  o.dept = 0.65;
  assert.equal(officeChance(h.ctx, h.me, son, { dept, gift: 20 }), 0.7);
  o.dept = 0.12;
  luck(h.ctx, true);
  askOffice(h.ctx, h.me, son, { dept, gift: 0 });
  luck(h.ctx, false);
  son.social.wealth = 0;
  sonCareerYearTick(h.ctx);
  const full = officeIncome(h.ctx, postOf(h.ctx, son)!.sakdina);
  assert.ok(full > 1 && Math.abs(son.social.wealth - full * 0.3) <= 0.05, `${son.social.wealth} ${full}`);
});

test('เลิกหมั้นอยู่ท้ายสุดและถามซ้ำก่อนทำ', () => {
  const h = home();
  const kid = h.add('m', 17, 'ก', h.me);
  const other = promised(h, kid);
  const acts = raiseActions(h.ctx, h.me, kid);
  assert.equal(acts.at(-1)!.id, 'raise_break');
  assert.notEqual(acts.at(-1)!.group, 'current');
  assert.match(acts.at(-1)!.confirm!, new RegExp(`เลิกหมั้นกกับ${other.name}\\? ตระกูลเสียหน้า`));
});

test('หมั้นแล้วเลิกไม่ได้เงิน และหมั้นใหม่ทันทีไม่ได้', () => {
  for (const sex of ['m', 'f'] as const) {
    const h = home();
    const kid = h.add(sex, 17, 'ก', h.me);
    const money = h.me.social.wealth;
    promised(h, kid);
    performRaise(h.ctx, h.me, kid, 'raise_break');
    assert.ok(h.me.social.wealth <= money);
    assert.match(raiseActions(h.ctx, h.me, kid).find((a) => a.opens === 'promise')!.problem!, /เพิ่งเลิกหมั้น/);
  }
});

// ---- ราชการของลูก ----

test('ฝากเข้ารับราชการ: อัตราสำเร็จตรงกับที่บอก ของกำนัลเสียทั้งสองทาง ขอซ้ำต้องรอ เกินจำนวนที่รับฝากไม่ได้', () => {
  let ok = 0; let chance = 0;
  const N = 600;
  for (let i = 0; i < N; i++) {
    const h = home(2350, i + 1);
    const son = h.add('m', 14, 'ก', h.me);
    chance = officeChance(h.ctx, h.me, son, { gift: 8 });
    askOffice(h.ctx, h.me, son, { gift: 8 });
    assert.equal(h.me.social.wealth, 992);
    if (son.office) ok++;
    else assert.match(raiseActions(h.ctx, h.me, son).find((a) => a.opens === 'office')!.problem!, /เพิ่งขอไป/);
  }
  assert.ok(Math.abs(ok / N - chance) < 0.06, `${ok / N} ${chance}`);
  const h = home();
  luck(h.ctx, true);
  for (let i = 0; i < B.office.atOnce; i++) askOffice(h.ctx, h.me, h.add('m', 15, `ก${i}`, h.me), { gift: 0 });
  assert.match(raiseActions(h.ctx, h.me, h.add('m', 15, 'ค', h.me)).find((a) => a.opens === 'office')!.problem!, /ทีละ/);
  const girl = h.add('f', 15, 'ง', h.me);
  assert.ok(!raiseActions(h.ctx, h.me, girl).some((a) => a.opens === 'office'));
});

test('มหาดเล็กครบสองปีและอายุ 18 จึงเลือกกรม · เลื่อนได้ถึงขั้นสอง · เงินเข้าเงินของลูก บารมีขยับทีละหนึ่ง', () => {
  const h = home();
  luck(h.ctx, true);
  const son = h.add('m', 15, 'ก', h.me);
  askOffice(h.ctx, h.me, son, { gift: 0 });
  assert.equal(raiseYearEvent(h.ctx), null);
  h.ctx.state.meta.day += 3 * 366;
  for (const s of RAISE_SKILLS) son.skills[s] = 60;
  const p = raiseYearEvent(h.ctx)!;
  assert.equal(p.def.id, 'raise.son_dept');
  const open = p.options.filter((o) => !p.locked.has(o.id) && o.id !== 'leaveOffice');
  assert.ok(open.length >= 4, open.map((o) => o.id).join());
  const dyn = h.ctx.state.dynasties[h.me.dynastyId!]!;
  const before = dyn.prestige;
  chooseOption(h.ctx, p, open[0]!.id);
  assert.equal(rank(h.ctx, son), 1);
  assert.equal(dyn.prestige, before + 1);
  h.ctx.rng.chance = (n: number) => n > 0.03 && n !== h.ctx.content.balance.kinPrestige.luang.chance; // เลื่อนทุกครั้งที่ครบปี ไม่ทำผิด ขั้นสามอยู่ใน prestige.test.ts
  const mine = h.me.social.wealth;
  for (let i = 0; i < 30; i++) { h.ctx.state.meta.day += 365; sonCareerYearTick(h.ctx); }
  assert.equal(rank(h.ctx, son), 2);
  assert.ok(son.social.wealth > 0 && h.me.social.wealth === mine);
});

// ---- วัง ----

test('ในวัง: เฉพาะลูกสาว 8–13 พ.ศ. 2411–2453 ที่กรุงเทพฯ มีคนพาไปฝาก · กลับเมื่อ 18 และไม่มีเรื่องคู่', () => {
  const has = (year: number, sex: 'm' | 'f', age: number, office = true) => {
    const h = home(year);
    if (office) applyCareer(h.ctx, h.me, 'enter_dept', 'royal_scholars');
    const kid = h.add(sex, age, 'ก', h.me);
    const a = raiseActions(h.ctx, h.me, kid).find((x) => x.id === 'raise_palace');
    return a ? (a.problem ? 'ยังไม่ได้' : 'ได้') : 'ไม่มี';
  };
  assert.deepEqual([2300, 2410, 2411, 2453, 2454].map((y) => has(y, 'f', 10)), ['ไม่มี', 'ไม่มี', 'ได้', 'ได้', 'ไม่มี']);
  assert.deepEqual([has(2420, 'm', 10), has(2420, 'f', 15), has(2420, 'f', 10, false)], ['ไม่มี', 'ไม่มี', 'ยังไม่ได้']);
  const h = home(2420);
  applyCareer(h.ctx, h.me, 'enter_dept', 'royal_scholars');
  const kid = h.add('f', 12, 'ก', h.me);
  performRaise(h.ctx, h.me, kid, 'raise_palace');
  assert.equal(h.me.social.wealth, 1000 - B.palace.entryCost);
  while (kid.raising) { assert.equal(whereabouts(h.ctx, kid), 'palace'); h.year(); assert.ok(ageOf(h.ctx, kid) <= 19); }
  assert.ok(ageOf(h.ctx, kid) >= 18);
  const p = raiseYearEvent(h.ctx)!;
  assert.equal(p.def.id, 'raise.palace_return');
  chooseOption(h.ctx, p, 'feast');
  assert.equal(raiseYearEvent(h.ctx), null);
});

test('loreRefs ของ raise.* และกฎในวังมีจริงใน lore/', () => {
  const ids = new Set(readdirSync('lore/entries').flatMap((f) => (JSON.parse(readFileSync(`lore/entries/${f}`, 'utf8')) as Array<{ id: string }>).map((e) => e.id)));
  const defs = (Object.values(content.events) as Array<{ id: string; loreRefs?: string[] }>).filter((e) => e.id.startsWith('raise.'));
  assert.equal(defs.length, 4);
  for (const id of [...defs.flatMap((d) => d.loreRefs ?? []), 'social.palace_girls_training_r5', 'social.palace_daughters_taken_1680s', 'social.royal_pages_1680s', 'social.official_sponsor_and_kin_liability']) assert.ok(ids.has(id), id);
});

// ---- event ที่ฝืนเรียน ----

test('ลูกฝืนเรียน: ครูอื่นขึ้นเมื่อมีจริง ข้อความครบ และสถานะเปลี่ยนไประหว่างรอคำตอบไม่พัง', () => {
  for (const [swap, id] of [[true, 'swap'], [false, 'stop'], [false, 'goOn']] as const) {
    const h = home();
    h.me.skills = { literacy: 80 };
    const kid = h.add('m', 10, 'ก', h.me);
    if (swap) h.add('f', 40, 'ข').skills = { literacy: 60 };
    teach(h, kid, { kind: 'skill', what: 'literacy', teacherId: h.me.id });
    kid.raising!.forced = true;
    luck(h.ctx, true);
    h.year();
    const p = raiseYearEvent(h.ctx)!;
    assert.equal(p.def.id, 'raise.tired');
    assert.equal(!p.locked.has('swap') && p.options.some((o) => o.id === 'swap'), swap);
    const v = eventView(h.ctx, p, text);
    assert.ok(!/[{}]/.test(v.text + v.options.map((o) => o.text).join()), v.text + v.options.map((o) => o.text).join());
    const snap = choiceSnapshot(h.ctx, p);
    const r = chooseOption(h.ctx, p, id);
    assert.ok(choiceResult(h.ctx, p, snap, r, text).did);
    assert.equal(!!kid.raising, id !== 'stop');
    if (id === 'swap') assert.notEqual(kid.raising!.teacherId, h.me.id);
  }
  const h = home();
  const kid = h.add('m', 10, 'ก', h.me);
  for (const a of ['stop', 'swap', 'goOn', 'wed', 'delay', 'breakOff', 'leaveOffice', 'dept'] as const) {
    assert.ok(raiseActProblem(h.ctx, h.me, kid, a));
    assert.match(raiseAct(h.ctx, h.me, kid, a).join(), /ทำไม่ได้แล้ว/);
  }
});

// ---- หน้าต่างและเซฟ ----

test('หัวหน้าต่างตามที่เป็นกันจริง และบันทึกเห็นในประวัติ', () => {
  const h = home();
  const mother = h.add('f', 70, 'แม่ก');
  h.ctx.state.familyNodes[h.me.familyNodeId]!.motherId = mother.familyNodeId;
  h.ctx.state.familyNodes[mother.familyNodeId]!.childIds.push(h.me.familyNodeId);
  const sister = h.add('f', 40, 'น้องก', mother);
  const kid = h.add('m', 10, 'ลูกก', h.me);
  const wife = h.add('f', 40, 'เมียก');
  marry(h.ctx, h.me, wife, h.ctx.state.meta.day - 4000);
  const out = spawnLocal(h.ctx, h.me, { sex: 'm', age: 40, distance: 'near' });
  const title = (id: string) => interactionView(h.ctx, id, text).title;
  assert.deepEqual([mother, sister, kid, wife, out].map((c) => title(c.id)), ['ปรนนิบัติแม่ก', 'คุยกับน้องก', 'ดูแลลูกก', 'ดูแลเมียก', `ไปหา${out.name}`]);
  h.me.skills = { literacy: 80 };
  teach(h, kid, { kind: 'skill', what: 'literacy', teacherId: h.me.id });
  h.year(); performRaise(h.ctx, h.me, kid, 'raise_stop');
  const v = interactionView(h.ctx, kid.id, text);
  assert.equal(v.past.length, 1);
  assert.match(v.about!, /ลูกชาย อายุ/);
  assert.ok(JSON.stringify(inspectView(h.ctx, kid.familyNodeId, text)).includes(v.past[0]!));
});

test('ทุกปุ่มอยู่ในหมวดหรือหน้าที่หน้าต่างรู้จัก และเปิดหน้าที่มีจริง', () => {
  for (const age of [8, 12, 15, 17, 25]) for (const sex of ['m', 'f'] as const) {
    const h = home(2420);
    applyCareer(h.ctx, h.me, 'enter_dept', 'royal_scholars');
    h.me.skills = { literacy: 80, combat: 50 };
    const kid = h.add(sex, age, 'ก', h.me);
    const v = interactionView(h.ctx, kid.id, text);
    const pages = new Set(v.pages.map((p) => p.id));
    const groups = new Set(v.groups.map((g) => g.id));
    for (const a of v.actions as Interaction[]) {
      assert.ok(groups.has(a.group ?? 'heart') && (!a.page || pages.has(a.page)) && (!a.opens || pages.has(a.opens)), JSON.stringify(a));
      if (a.opens && !a.problem) assert.ok(v.actions.some((x) => x.page === a.opens), a.opens);
    }
  }
});

test('เซฟรุ่น 10 ขึ้น 11 ได้ · บันทึกแล้วโหลดกลางแผนได้ผลเท่ากัน', () => {
  const h = home();
  h.me.skills = { literacy: 80 };
  const kid = h.add('m', 9, 'ก', h.me);
  teach(h, kid, { kind: 'skill', what: 'literacy', teacherId: h.me.id });
  promised(h, h.add('f', 17, 'ข', h.me));
  const old = structuredClone(h.ctx.state);
  old.meta.schemaVersion = 10;
  migrate(old);
  assert.equal(old.meta.schemaVersion, CURRENT_SCHEMA);
  // เรื่องเที่ยวหรือเกี้ยวที่ค้างอยู่และมีคนอายุไม่ถึง 18 ไม่ขึ้นหลังโหลด · ผู้ใหญ่ทั้งคู่ เรื่องที่จบแล้ว และเรื่องอื่นคงเดิม
  const teen = spawnLocal(h.ctx, h.me, { sex: 'f', age: 16, distance: 'near' });
  const adult = spawnLocal(h.ctx, h.me, { sex: 'f', age: 25, distance: 'near' });
  const pend = (def: string, bind: Record<string, Character>) => snapshotEvent(prepareEvent(h.ctx, def, Object.fromEntries(Object.entries({ actor: h.me, ...bind }).map(([k, c]) => [k, c.id])) as { actor: Character['id'] }));
  // บทบึงบัวไม่เปิดกับคนต่ำกว่า 18 อยู่แล้ว — ให้เขาอ่อนลงหลังเปิด เพื่อดูว่าตอนโหลดก็กันด้วย
  assert.throws(() => pend('outing.lotus_m', { stranger: teen }), /คุยเรื่องคู่กันไม่ได้/);
  const young = spawnLocal(h.ctx, h.me, { sex: 'f', age: 25, distance: 'near' });
  const lotus = pend('outing.lotus_m', { stranger: young });
  young.birthDay = teen.birthDay;
  const snaps = [pend('festival.temple_fair', { stranger: teen }), lotus, pend('festival.temple_fair', { stranger: adult }), pend('ritual.topknot', { child: kid })];
  const then = structuredClone(h.ctx.state);
  then.meta.schemaVersion = 10;
  migrate(then);
  const after = makeCtx(then, h.ctx.content);
  assert.deepEqual(snaps.map((s) => !!restoreEvent(after, s)), [false, false, true, true]);
  for (const s of snaps) delete h.ctx.state.eventLog[s.instanceId];
  h.ctx.state.meta.rngState = h.ctx.rng.state;
  const loaded = makeCtx(JSON.parse(JSON.stringify(h.ctx.state)), h.ctx.content);
  for (const c of [h.ctx, loaded]) for (let i = 0; i < 400; i++) advanceDay(c);
  assert.deepEqual(JSON.parse(JSON.stringify(loaded.state)), JSON.parse(JSON.stringify(h.ctx.state)));
});
