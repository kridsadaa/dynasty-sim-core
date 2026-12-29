// ตัวเรือน (docs/design-era-life.md ค): ทรุด ซ่อม กรุงแตก ย้ายเมือง เรือนคนอื่น เซฟเก่า และจักรเย็บผ้า
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { yearsToDays } from '../core/calendar';
import { ageOf, isAlive, makeCtx, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { Character, GameState, Household } from '../core/types';
import { CURRENT_SCHEMA, migrate } from '../engine/persistence';
import { eventView, playerView } from '../engine/views';
import { loadContent } from '../simcompetent';
import { branchYearTick, crowding } from './branching';
import { untrue } from './claims';
import { chooseOption, checkCondition, type PreparedEvent } from './events';
import { createHousehold, emptyState, spawnCharacter } from './factory';
import { goodsYearTick, sewingEvent } from './goods';
import {
  boardCost, careCost, growProblem, homeAct, homeProblem, houseName, houseValue, houseYearTick, isHut, lookOf, loseHouses, moveHouse, plantIfHut, repairEvent, repairPlan, resettleEvent, setHouseCare, sheltered, stateOf,
  awaitsPlayer, headSettles, houseFace, leaning, lostRoom, rainsTick, restFactor,
} from './house';
import { followCapital } from './places';
import { bootstrapScenario } from './scenario';
import { expandHouseCost, expandHousehold, houseCapacity, landHands, servantsYearTick } from './servants';
import { advanceDay } from './world';

const content = loadContent();
const text = JSON.parse(readFileSync('public/content/text.th.json', 'utf8')) as Record<string, string>;
const B = content.balance.house;

interface Game { ctx: Ctx; me: Character; hh: Household; add: (sex: 'm' | 'f', age: number) => Character; year: (n?: number) => string[] }
/** ผู้เล่นเป็นหัวเรือนอายุ 40 มีเงิน 500 */
function game(at: number, tier = 1, wear = 0): Game {
  const ctx = makeCtx(emptyState(7), content);
  bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day = yearStart(ctx, at);
  const me = S.characters[S.meta.playerCharacterId]!;
  me.birthDay = S.meta.day - yearsToDays(40) - 30;
  me.social.wealth = 500;
  delete me.office;
  const hh = S.households[me.householdId!]!;
  for (const id of hh.memberIds) if (id !== me.id) S.characters[id]!.householdId = null;
  hh.memberIds = [me.id];
  hh.headId = me.id;
  hh.tier = tier;
  hh.house = { style: 'thai', wear, at, since: at };
  const add = (sex: 'm' | 'f', age: number) => {
    const c = spawnCharacter(ctx, { sex, birthYear: at - age, estate: 'noble', name: `คน${hh.memberIds.length}` } as never);
    c.birthDay = S.meta.day - yearsToDays(age) - 30;
    c.householdId = hh.id;
    hh.memberIds.push(c.id);
    return c;
  };
  const year = (n = 1) => { const out: string[] = []; for (let i = 0; i < n; i++) { S.meta.day = yearStart(ctx, yearOf(ctx, S.meta.day) + 1); out.push(...houseYearTick(ctx)); } return out; };
  return { ctx, me, hh, add, year };
}

test('ปล่อยไว้ทรุดทุกปี ซ่อมตามควรอยู่แถวกลาง ดูแลอย่างดีแทบไม่ทรุด — ยิ่งดีกว่ายิ่งจ่ายมาก', () => {
  const after = (care: 'leave' | 'mend' | 'keep', years: number) => { const g = game(2350, 2); setHouseCare(g.ctx, g.me, care); g.year(years); return { wear: g.hh.house!.wear, paid: 500 - g.me.social.wealth }; };
  const [l, m, k] = (['leave', 'mend', 'keep'] as const).map((c) => after(c, 20));
  assert.ok(l!.wear > 0.45 && l!.paid === 0, JSON.stringify(l));
  assert.ok(m!.wear < l!.wear && k!.wear < m!.wear, JSON.stringify([l, m, k]));
  assert.ok(k!.paid > m!.paid && m!.paid > 0);
  assert.ok(after('mend', 50).wear > B.askAt, 'ซ่อมตามควรนานเข้าก็ต้องซ่อมใหญ่');
  assert.ok(after('keep', 40).wear < B.bands[0]);
});

test('เงินไม่พอซ่อมปีไหนก็ทรุดปีนั้น บอกครั้งเดียวจนกว่าจะซ่อมได้อีก และเงินไม่ติดลบ', () => {
  const g = game(2350, 3, 0.6);
  g.me.social.wealth = 0;
  const lines = g.year(3).filter((l) => l.includes('ไม่มีเงินซื้อของ'));
  assert.equal(lines.length, 1);
  assert.equal(g.me.social.wealth, 0);
  assert.ok(g.hh.house!.wear > 0.67);
});

test('เตือนก่อนหนึ่งปีเสมอ แล้วห้องริมจึงนอนไม่ได้ ซ่อมแล้วกลับมาเท่าเดิม', () => {
  const g = game(2350, 2, 0.8);
  setHouseCare(g.ctx, g.me, 'leave');
  const cap = houseCapacity(g.ctx, g.hh);
  const seen: string[] = [];
  for (let i = 0; i < 6 && !g.hh.house!.unsafe; i++) {
    const lines = g.year();
    if (lines.some((l) => l.includes('เล็บจิก'))) { seen.push('warn'); assert.equal(houseCapacity(g.ctx, g.hh), cap); }
    if (lines.some((l) => l.includes('ยุบลงแล้ว'))) seen.push('lost');
  }
  assert.deepEqual(seen, ['warn', 'lost']);
  assert.equal(houseCapacity(g.ctx, g.hh), cap - B.unsafeRoom);
  homeAct(g.ctx, g.me, 'hire');
  assert.equal(houseCapacity(g.ctx, g.hh), cap);
  assert.ok(g.hh.house!.wear <= B.hireTo + 1e-9);
});

test('เรือนเล็กที่สุดไม่จุน้อยกว่าขั้นต่ำ และบ้านเก่าโทรมให้คนหนักใจ ตระกูลเสียหน้า', () => {
  const g = game(2350, 1, 0.75);
  g.hh.house!.unsafe = true;
  assert.ok(houseCapacity(g.ctx, g.hh) >= B.unsafeFloor);
  delete g.hh.house!.unsafe;
  setHouseCare(g.ctx, g.me, 'leave');
  const dyn = g.ctx.state.dynasties[g.me.dynastyId!]!;
  const before = [g.me.stress, dyn.prestige];
  g.year();
  assert.ok(g.me.stress > before[0]! && dyn.prestige < before[1]!);
  assert.ok(g.me.troubles!.some((t) => t.cause === 'house'));
});

test('ซ่อมใหญ่: จ้างจ่ายมากกว่าแต่ดีทั้งหลัง ลงแรงกันเองต้องมีคนพอ เหนื่อย และปีละครั้ง', () => {
  const g = game(2350, 1, 0.8);
  assert.match(homeProblem(g.ctx, g.me, 'hands')!, /คนลงแรงไม่พอ/);
  const son = g.add('m', 20);
  assert.equal(homeProblem(g.ctx, g.me, 'hands'), undefined);
  assert.ok(repairPlan(g.ctx, g.hh, 'hire').cost > repairPlan(g.ctx, g.hh, 'hands').cost);
  const stress = son.stress;
  homeAct(g.ctx, g.me, 'hands');
  assert.ok(son.stress > stress && g.hh.house!.wear > B.hireTo && g.hh.house!.wear < 0.8);
  assert.match(homeProblem(g.ctx, g.me, 'hands')!, /ปีนี้/);
  const money = g.me.social.wealth, cost = repairPlan(g.ctx, g.hh, 'hire').cost;
  homeAct(g.ctx, g.me, 'hire');
  assert.equal(g.me.social.wealth, money - cost);
  assert.equal(homeProblem(g.ctx, g.me, 'hire'), 'เรือนยังดีอยู่');
});

test('ขยายเรือนไม่ได้เรือนใหม่ทั้งหลัง ความทรุดเฉลี่ยตามมูลค่า', () => {
  const g = game(2350, 1, 0.6);
  expandHousehold(g.ctx, g.me);
  assert.equal(+g.hh.house!.wear.toFixed(4), +(0.6 * houseValue(g.ctx, 1) / houseValue(g.ctx, 2)).toFixed(4));
});

test('ค่าดูแลที่บอกก่อนเลือก ตรงกับที่จ่ายจริงเมื่ออยู่ตัว', () => {
  const g = game(2350, 3, B.care.keep.to);
  setHouseCare(g.ctx, g.me, 'keep');
  const told = careCost(g.ctx, g.hh, 'keep');
  g.year();
  const paid = 500 - g.me.social.wealth;
  assert.ok(Math.abs(paid - told) < 0.25 * told, `${paid} ${told}`);
});

// ---- กรุงแตก ----

/** เล่นจริงผ่านวันกรุงแตก */
function fall(tier: number) {
  const g = game(2310, tier);
  g.ctx.state.meta.day--;
  g.hh.placeId = 'ayutthaya';
  g.hh.land = 10;
  g.hh.retainers = { that: 12, phrai: 0, loyalty: 0.5 } as never;
  for (let i = 0; i < 10; i++) g.add(i % 2 ? 'f' : 'm', 18 + i);
  const other = spawnCharacter(g.ctx, { sex: 'm', birthYear: 2270, estate: 'noble', name: 'เพื่อนบ้าน' } as never);
  const near = createHousehold(g.ctx, other); near.placeId = 'ayutthaya'; near.tier = 3;
  const farmer = spawnCharacter(g.ctx, { sex: 'm', birthYear: 2270, estate: 'noble', name: 'คนเพชรบุรี' } as never);
  const far = createHousehold(g.ctx, farmer); far.placeId = 'phetchaburi'; far.tier = 3;
  return { ...g, near, far };
}

test('กรุงแตก: เรือนในกรุงเสียทุกหลังทั้งของเราและคนอื่น เมืองอื่นไม่เสีย เรือนที่สืบมาก็หาย', () => {
  const g = fall(3);
  const lines: string[] = [];
  for (let d = 0; d < 366; d++) for (const s of advanceDay(g.ctx)) if (s.type === 'log') lines.push(s.line);
  assert.ok(isHut(g.hh) && houseName(g.hh) === 'เรือนเครื่องผูก' && (g.hh.tier ?? 1) === 1);
  assert.deepEqual([g.hh.lostHouse?.tier, g.hh.lostHouse?.placeId], [3, 'ayutthaya']);
  assert.equal(g.hh.placeId, 'thonburi');
  assert.equal(lines.filter((l) => l.includes('ไม่เหลือแล้ว')).length, 1);
  assert.equal(lines.filter((l) => l.includes('ตัดไม้ไผ่')).length, 1);
  if (g.ctx.state.households[g.near.id] && isAlive(g.ctx.state.characters[g.near.headId])) assert.ok(isHut(g.near) && g.near.lostHouse?.tier === 3);
  assert.ok(!isHut(g.far) && g.far.tier === 3 && !g.far.lostHouse);
  assert.ok(!Object.values(g.ctx.state.items).some((i) => i.kind === 'house' && i.ownerCharacterId === g.me.id));
});

const fallen = (tier: number) => {
  const g = fall(tier);
  g.ctx.state.meta.day++;
  loseHouses(g.ctx, 'ayutthaya');
  g.hh.placeId = 'thonburi';
  return g;
};

test('ช่วงผ่อนผัน: คนล้นเรือนไม่นับว่าแน่น นายังทำได้ แล้วค่อยลดปีละแปลง', () => {
  const old = fall(3);
  const before = landHands(old.ctx, old.hh).shared;
  const g = fallen(3);
  assert.ok(g.hh.memberIds.length > houseCapacity(g.ctx, g.hh));
  assert.ok(sheltered(g.ctx, g.hh) && crowding(g.ctx, g.hh) === 0);
  const l = landHands(g.ctx, g.hh);
  assert.equal(l.shared, before);
  const extra = g.hh.oldDealPlots!;
  assert.ok(extra > 0);
  servantsYearTick(g.ctx, g.hh.id);
  assert.equal(g.hh.oldDealPlots, extra);
  g.ctx.state.meta.day = g.hh.shelterUntil!;
  assert.ok(crowding(g.ctx, g.hh) > 0);
  servantsYearTick(g.ctx, g.hh.id);
  assert.equal(g.hh.oldDealPlots ?? 0, extra - 1);
  assert.equal(g.hh.shelterUntil, undefined);
});

test('ปีที่กรุงแตกปลูกอะไรไม่ได้ ปีรุ่งขึ้นได้', () => {
  const g = fallen(2);
  assert.ok(growProblem(g.ctx, g.hh) && homeProblem(g.ctx, g.me, 'board'));
  assert.throws(() => expandHousehold(g.ctx, g.me));
  g.ctx.state.meta.day = yearStart(g.ctx, 2311);
  assert.equal(growProblem(g.ctx, g.hh), undefined);
  assert.equal(homeProblem(g.ctx, g.me, 'board'), undefined);
});

test('กลับที่เดิม: ทุกขั้นถูกลงเหลือ 60 ใน 100 จนเท่าหลังเก่า แล้วราคาเต็ม', () => {
  const g = fallen(3);
  g.ctx.state.meta.day = yearStart(g.ctx, 2311);
  assert.equal(homeAct(g.ctx, g.me, 'return').includes('ที่เดิม'), true);
  assert.equal(g.hh.placeId, 'ayutthaya');
  assert.ok(!isHut(g.hh));
  const paid: number[] = [];
  for (let i = 0; i < 3; i++) { paid.push(expandHouseCost(g.ctx, g.hh)!); expandHousehold(g.ctx, g.me); }
  assert.deepEqual(paid, [15, 30, 90]);
  assert.equal(g.hh.lostHouse, undefined);
});

test('ตั้งเรือนที่ใหม่: ราคาเต็ม ห้าปีแรกไม่เกินขั้นสอง · มีราชการกลับที่เดิมไม่ได้', () => {
  const g = fallen(4);
  g.ctx.state.meta.day = yearStart(g.ctx, 2311);
  homeAct(g.ctx, g.me, 'board');
  assert.equal(expandHouseCost(g.ctx, g.hh), 25);
  expandHousehold(g.ctx, g.me);
  assert.match(growProblem(g.ctx, g.hh)!, /2315/);
  g.ctx.state.meta.day = yearStart(g.ctx, 2315);
  assert.equal(growProblem(g.ctx, g.hh), undefined);
  servantsYearTick(g.ctx, g.hh.id);
  assert.equal(g.hh.lostHouse, undefined);
  const h = fallen(2);
  h.ctx.state.meta.day = yearStart(h.ctx, 2311);
  h.me.office = { deptId: 'treasury' } as never;
  assert.match(homeProblem(h.ctx, h.me, 'return')!, /ตำแหน่งราชการ/);
});

test('เรือนไม้ไผ่: ข้ามขั้นไม่ได้ราคาถูก และทรุดเร็วกว่าเรือนไม้หลายเท่า', () => {
  const g = fallen(1);
  g.ctx.state.meta.day = yearStart(g.ctx, 2311);
  assert.equal(expandHouseCost(g.ctx, g.hh), 25 + boardCost(g.ctx, g.hh));
  setHouseCare(g.ctx, g.me, 'leave');
  g.year(4);
  assert.ok(g.hh.house!.wear > 0.4);
});

test('ย้ายเมืองครั้งอื่น: รื้อไปได้หลังเดียว ที่เหลือขายตามสภาพ เรือนชั้นเดียวไปด้วยกันเฉยๆ', () => {
  const g = game(2325, 3, 0.5);
  g.hh.placeId = 'phetchaburi';
  const money = g.me.social.wealth;
  const line = moveHouse(g.ctx, g.hh, 'bangkok');
  const got = Math.round((houseValue(g.ctx, 3) - houseValue(g.ctx, 1)) * 0.5 * B.saleRate);
  assert.equal(g.me.social.wealth, money + got);
  assert.ok(line.includes(String(got)) && g.hh.placeId === 'bangkok' && (g.hh.tier ?? 1) === 1 && !isHut(g.hh) && sheltered(g.ctx, g.hh));
  const s = game(2325, 1, 0.5);
  assert.equal(moveHouse(s.ctx, s.hh, 'bangkok'), '');
  assert.equal(s.hh.house!.wear, 0.5);
  assert.equal(s.hh.shelterUntil, undefined);
});

test('เมืองหลวงย้าย 2325 แค่ข้ามฟาก: เรือนใหญ่ไปได้ทุกหลัง ทรุดขึ้นนิดหน่อย ไม่มีอะไรต้องขาย และบันทึกบอก', () => {
  const g = game(2325, 3, 0.2);
  g.hh.placeId = 'thonburi';
  g.ctx.state.meta.day = yearStart(g.ctx, 2325) + 120;
  const lines = followCapital(g.ctx);
  assert.equal(g.hh.placeId, 'bangkok');
  assert.ok(lines.length === 1 && /ลงแพข้ามฟาก/.test(lines[0]!), lines.join());
  assert.deepEqual([g.hh.tier, Math.round(100 * g.hh.house!.wear), g.me.social.wealth, sheltered(g.ctx, g.hh)], [3, 25, 500, false]);
});

// ---- หัวเรือนเป็นคนอื่น ----

/** ปีหลังกรุงแตก ผู้เล่นเป็นลูกในเรือน พ่ออายุ headAge เป็นหัวเรือน */
function underHead(age: number, headAge = 50, money = 200) {
  const g = fallen(3);
  const at = yearStart(g.ctx, 2311);
  g.ctx.state.meta.day = at;
  g.me.birthDay = at - yearsToDays(age) - 30;
  const dad = g.add('m', headAge);
  dad.social.wealth = money;
  g.me.social.wealth = 0;
  g.hh.headId = dad.id;
  g.ctx.state.familyNodes[g.me.familyNodeId]!.fatherId = dad.familyNodeId;
  const ask = () => { g.ctx.state.meta.day = yearStart(g.ctx, yearOf(g.ctx, g.ctx.state.meta.day)) + 25; return resettleEvent(g.ctx); };
  return { ...g, dad, ask };
}

test('หัวเรือนรอถามผู้เล่นที่โตแล้วก่อนปลูก ถามแล้วทำตามที่พูด เงินเป็นของหัวเรือน', () => {
  for (const [id, cost] of [['return', 6], ['board', 10], ['wait', 0]] as const) {
    const g = underHead(24);
    branchYearTick(g.ctx);
    assert.ok(isHut(g.hh) && awaitsPlayer(g.ctx, g.hh));
    const p = g.ask()!;
    assert.equal(p.def.id, 'house.resettle_heard');
    const v = shown(g, p);
    assert.match(v.options.find((o) => o.id === 'board')!.hint!, new RegExp(`${g.dad.name}จ่าย 10 ตำลึง.*${g.dad.name}คิดไว้ทางนี้`));
    assert.match(homeProblem(g.ctx, g.me, 'board')!, /หัวเรือน/, 'ปุ่มหน้าเรือนยังเป็นของคนจัดการเรือน');
    chooseOption(g.ctx, p, id);
    assert.deepEqual([g.dad.social.wealth, g.me.social.wealth, isHut(g.hh), g.hh.placeId], [200 - cost, 0, id === 'wait', id === 'return' ? 'ayutthaya' : 'thonburi']);
    assert.equal(awaitsPlayer(g.ctx, g.hh), false);
  }
});

test('ผู้เล่นยังเด็ก: หัวเรือนตัดสินเอง บันทึกบอก · คนแก่กลับที่เดิม ไม่มีเงินก็รอ', () => {
  const settle = (headAge: number, money: number) => { const g = underHead(12, headAge, money); assert.equal(g.ask(), null); return { g, line: headSettles(g.ctx, g.hh, g.dad) }; };
  const near = settle(45, 200);
  assert.ok(near.line!.includes(near.g.dad.name) && !isHut(near.g.hh) && near.g.hh.placeId === 'thonburi');
  const old = settle(66, 200);
  assert.match(old.line!, /กลับไป/);
  assert.equal(old.g.hh.placeId, 'ayutthaya');
  const poor = settle(45, 5);
  assert.match(poor.line!, /ไปก่อน/);
  assert.ok(isHut(poor.g.hh));
});

test('หัวเรือนที่แก่แล้วไม่ยอมปลูกที่อื่น บอกเหตุที่ปุ่ม และรอไปก่อนได้เสมอ', () => {
  const g = underHead(24, 66);
  const v = shown(g, g.ask()!);
  const board = v.options.find((o) => o.id === 'board')!;
  assert.ok(board.locked && /ไม่ยอม/.test(board.note!), JSON.stringify(board));
  assert.ok(!v.options.find((o) => o.id === 'wait')!.locked && !v.options.find((o) => o.id === 'return')!.locked);
});

test('หัวเรือนที่แก่แล้ว: ให้รอก็กลับที่เดิมในปีหน้าตามที่พูด · ผู้เล่นติดราชการก็ไม่ดึงดันจะกลับ', () => {
  const g = underHead(24, 66);
  chooseOption(g.ctx, g.ask()!, 'wait');
  headSettles(g.ctx, g.hh, g.dad);
  assert.deepEqual([isHut(g.hh), g.hh.placeId], [false, 'ayutthaya']);
  const o = underHead(24, 66);
  o.me.office = {} as never;
  assert.equal(leaning(o.ctx, o.hh, o.dad).to, 'board');
});

test('หน้าเรือนบอกผลของการดูแลตามที่ได้จริง: เรือนไม้ไผ่และเรือนที่ทรุดไปแล้ว', () => {
  const note = (g: ReturnType<typeof game>, id: string) => playerView(g.ctx, text).household!.state.care!.options.find((o) => o.id === id)!.note;
  const hut = fallen(1);
  assert.ok(!/หายเหนื่อย|สู่ขอ/.test(note(hut, 'keep')) && !/หลังคา/.test(note(hut, 'leave')));
  assert.match(note(game(2350, 2, 0.1), 'keep'), /ไปสู่ขอใครก็มีหน้า/);
  assert.match(note(game(2350, 2, 0.5), 'keep'), /กลับมาดีแล้ว/);
});

test('หนีไข้ไปอยู่ที่อื่น: ฝนไม่ทำอะไรคนในเรือน', () => {
  for (const g of [fallen(1), game(2350, 3, 0.6)]) {
    setHouseCare(g.ctx, g.me, 'leave');
    g.ctx.state.meta.plague = { householdId: g.hh.id, placeId: 'phetchaburi' } as never;
    for (let i = 0; i < 100; i++) assert.deepEqual(rainsTick(g.ctx), []);
  }
});

test('ได้พูดตอนเป็นลูก ต่อมาเป็นหัวเรือนแล้วยังอยู่เรือนไม้ไผ่: ถามอีก และกลับที่เดิมได้', () => {
  const g = underHead(24);
  chooseOption(g.ctx, g.ask()!, 'wait');
  g.ctx.state.meta.day = yearStart(g.ctx, 2313);
  g.hh.headId = g.me.id;
  g.me.social.wealth = 100;
  const p = g.ask()!;
  assert.equal(p.instance.textKey, 'event.resettle.again');
  chooseOption(g.ctx, p, 'return');
  assert.equal(g.hh.placeId, 'ayutthaya');
});

test('ติดราชการ: กลับเองไม่ได้และบอกเหตุ แต่ให้ญาติในเรือนกลับไปตั้งเรือนบนที่เดิมได้', () => {
  const g = fallen(3);
  g.ctx.state.meta.day = yearStart(g.ctx, 2311) + 25;
  g.me.office = { deptId: 'treasury' } as never;
  assert.match(homeProblem(g.ctx, g.me, 'send')!, /ไม่มีครอบครัวไหน/);
  const [he, she] = [g.add('m', 28), g.add('f', 25)];
  const nodes = g.ctx.state.familyNodes;
  nodes[he.familyNodeId]!.fatherId = g.me.familyNodeId;
  nodes[he.familyNodeId]!.spouseIds.push(she.familyNodeId);
  nodes[she.familyNodeId]!.spouseIds.push(he.familyNodeId);
  const p = resettleEvent(g.ctx)!;
  const v = shown(g, p);
  assert.ok(v.options.find((o) => o.id === 'return')!.note!.includes(g.me.name));
  const money = g.me.social.wealth;
  chooseOption(g.ctx, p, 'send');
  const home = g.ctx.state.households[he.householdId!]!;
  assert.deepEqual([home.placeId, home.id === g.hh.id, she.householdId === home.id, home.lostHouse?.tier, g.hh.lostHouse, money - g.me.social.wealth], ['ayutthaya', false, true, 3, undefined, 6]);
  assert.ok(isHut(g.hh) && !isHut(home));
});

// ---- ผลที่คนในเรือนรู้สึก ----

test('เรือนไม้ไผ่: หน้าฝนลำบากทุกปี พ้นผ่อนผันแล้วจุคนน้อยลง ผู้ใหญ่อีกบ้านลังเล และบอกเมื่อเงินพอปลูก', () => {
  const g = fallen(1);
  g.ctx.state.meta.day = yearStart(g.ctx, 2311) + 183;
  const before = g.me.stress;
  assert.match(rainsTick(g.ctx).join(), /ปลูกเรือนไม้ได้แล้ว/);
  assert.ok(g.me.stress > before && houseFace(g.ctx, g.me) < 0);
  assert.equal(lostRoom(g.ctx, g.hh, 8), 0);
  g.ctx.state.meta.day = yearStart(g.ctx, 2313);
  delete g.hh.shelterUntil;
  assert.equal(lostRoom(g.ctx, g.hh, 8), B.unsafeRoom);
  g.me.social.wealth = 0;
  assert.ok(!/ปลูกเรือนไม้ได้แล้ว/.test(rainsTick(g.ctx).join()));
});

test('ดูแลอย่างดี: คนในเรือนหายเหนื่อยเร็วและไปสู่ขอใครก็มีหน้า · ซ่อมตามควรไม่ได้', () => {
  for (const [care, rest, face] of [['keep', B.keptRest, B.keptMatch], ['mend', 1, 0]] as const) {
    const g = game(2350, 2, 0.1);
    setHouseCare(g.ctx, g.me, care);
    assert.deepEqual([restFactor(g.ctx, g.me), houseFace(g.ctx, g.me)], [rest, face]);
  }
});

test('ปล่อยไว้: เรือนเก่าหลังคาอาจเปิดกลางฝน ของเสีย คนอ่อนแอเจ็บ แล้วถามเรื่องซ่อม · เรือนที่ซ่อมอยู่ไม่เป็น', () => {
  const g = game(2350, 3, 0.55);
  g.hh.placeId = 'bangkok';
  const kid = g.add('m', 5);
  g.ctx.state.meta.day += 183;
  for (let i = 0; i < 40; i++) assert.deepEqual(rainsTick(g.ctx), []);
  setHouseCare(g.ctx, g.me, 'leave');
  let lines: string[] = [];
  for (let i = 0; i < 200 && !lines.length; i++) lines = rainsTick(g.ctx);
  assert.ok(lines[0]!.includes(kid.name), lines.join());
  assert.equal(kid.illYear, 2350);
  assert.ok(g.me.social.wealth < 500 && g.hh.house!.wear > 0.64);
  assert.equal(repairEvent(g.ctx)!.instance.textKey, 'event.repair.storm');
});

// ---- เรื่องที่ถาม ----

const shown = (g: { ctx: Ctx }, p: PreparedEvent) => {
  const v = eventView(g.ctx, p, text);
  const all = [v.text, ...v.options.map((o) => `${o.text} ${JSON.stringify(o)}`)].join('\n');
  assert.ok(!/\{\w+\}/.test(all), all);
  assert.deepEqual(untrue(g.ctx, p, text[p.instance.textKey!] ?? ''), []);
  return v;
};

test('เล่นจริง: ปีหลังกรุงแตกถามครั้งเดียวว่าจะตั้งเรือนที่ไหน ทุกทางทำได้และทำตามที่บอก', () => {
  const g = fall(2);
  const asked: PreparedEvent[] = [];
  while (yearOf(g.ctx, g.ctx.state.meta.day) < 2313) for (const s of advanceDay(g.ctx)) if (s.type === 'event' && s.prepared.def.id === 'house.resettle') asked.push(s.prepared);
  const me = g.ctx.state.characters[g.me.id];
  assert.ok(isAlive(me), 'ผู้เล่นของ seed นี้ต้องรอดกรุงแตก');
  assert.equal(asked.length, 1);
  assert.equal(yearOf(g.ctx, asked[0]!.instance.day), 2311);
  for (const id of ['return', 'board', 'wait']) {
    const f = fallen(2);
    f.ctx.state.meta.day = yearStart(f.ctx, 2311) + 25;
    const p = resettleEvent(f.ctx)!;
    assert.equal(resettleEvent(f.ctx), null);
    shown(f, p);
    const cost = id === 'wait' ? 0 : id === 'return' ? 6 : 10;
    const money = f.me.social.wealth;
    chooseOption(f.ctx, p, id);
    assert.equal(money - f.me.social.wealth, cost);
    assert.equal(isHut(f.hh), id === 'wait');
    assert.equal(f.hh.placeId, id === 'return' ? 'ayutthaya' : 'thonburi');
  }
});

test('เล่นจริง: ปล่อยเรือนไว้จนทรุดแล้วถามเรื่องซ่อม ไม่ถามซ้ำก่อนแปดปีเว้นแต่หลังคาเพิ่งเปิด', () => {
  const g = game(2350, 1, 0.55);
  g.hh.placeId = 'bangkok';
  setHouseCare(g.ctx, g.me, 'leave');
  const asked: number[] = [];
  const storms = new Set<number>();
  while (yearOf(g.ctx, g.ctx.state.meta.day) < 2362 && isAlive(g.ctx.state.characters[g.me.id])) {
    for (const s of advanceDay(g.ctx)) if (s.type === 'event' && s.prepared.def.id === 'house.repair') asked.push(yearOf(g.ctx, s.prepared.instance.day));
    const at = g.hh.house!.stormed;
    if (at) storms.add(at);
  }
  assert.ok(asked.length >= 1, 'ต้องถามอย่างน้อยครั้งหนึ่ง');
  for (let i = 1; i < asked.length; i++) assert.ok(storms.has(asked[i]!) || asked[i]! - asked[i - 1]! >= B.askEveryYears, asked.join());
  const at = [...storms];
  for (let i = 1; i < at.length; i++) assert.ok(at[i]! - at[i - 1]! >= B.stormEvery, at.join());
});

test('บทซ่อมเรือนทุกฉบับขึ้นได้จริงตามสภาพ และทุกทางเลือกทำได้', () => {
  const make: Record<string, () => Game> = {
    'event.repair.hut': () => { const g = game(2350, 1, 0.65); g.hh.house!.style = 'bamboo'; return g; },
    'event.repair.storm': () => { const g = game(2350, 1, 0.5); g.hh.house!.stormed = 2350; return g; },
    'event.repair.worn': () => { const g = game(2350, 1, 0.75); g.add('m', 25); return g; },
    'event.repair.worn_alone': () => game(2350, 1, 0.75),
    'event.repair.child': () => { const g = game(2350, 1, 0.65); g.add('m', 8); return g; },
    'event.repair.elder': () => { const g = game(2350, 1, 0.65); g.add('f', 70); return g; },
    'event.repair': () => game(2350, 1, 0.65),
    ...Object.fromEntries((['raft', 'shop', 'panya', 'brick'] as const).map((style) => [`event.repair.${style}`, () => { const g = game(2440, B.styles[style].tiers[0], 0.65); g.hh.house!.style = style; for (let i = 0; i < 4; i++) g.add('m', 25); return g; }])),
  };
  assert.deepEqual(Object.keys(make).sort(), content.events['house.repair']!.texts!.map((t) => t.key).sort());
  for (const [key, of] of Object.entries(make)) {
    const g = of();
    if (key !== 'event.repair.worn_alone') g.add('m', 25);
    const p = repairEvent(g.ctx)!;
    assert.equal(p.instance.textKey, key);
    assert.deepEqual(shown(g, p).options.length, 3);
    assert.equal(repairEvent(g.ctx), null);
    if (key === 'event.repair.worn_alone') assert.match(eventView(g.ctx, p, text).options.find((o) => o.id === 'hands')!.note!, /ต้องมี 2 คน/);
    chooseOption(g.ctx, p, p.locked.has('hands') ? 'hire' : 'hands');
    assert.ok(g.hh.house!.wear < 0.5);
  }
});

test('บทตั้งเรือนหลังกรุงแตกทุกฉบับขึ้นได้จริง', () => {
  const got = new Set<string>();
  for (const [tier, elder] of [[1, false], [3, false], [1, true]] as const) {
    const g = fallen(tier);
    if (elder) g.add('f', 72);
    g.ctx.state.meta.day = yearStart(g.ctx, 2311) + 25;
    const p = resettleEvent(g.ctx)!;
    shown(g, p);
    got.add(p.instance.textKey!);
    if (elder) {
      g.ctx.state.meta.day = yearStart(g.ctx, 2311 + B.hutAskYears) + 25;
      const again = resettleEvent(g.ctx)!;
      shown(g, again);
      got.add(again.instance.textKey!);
    }
  }
  assert.deepEqual([...got].sort(), content.events['house.resettle']!.texts!.map((t) => t.key).sort());
});

test('บทที่คนในเรือนได้ออกความเห็นทุกฉบับขึ้นได้จริง', () => {
  const got = [underHead(24), underHead(24, 66), underHead(24, 45, 15)].map((g) => { const p = g.ask()!; shown(g, p); return p.instance.textKey!; });
  assert.deepEqual([...got].sort(), content.events['house.resettle_heard']!.texts!.map((t) => t.key).sort());
});

test('หลังคารั่วในเรื่องอื่นมีเฉพาะเรือนที่ทรุดแล้ว และซ่อมในเรื่องลดความทรุดจริง', () => {
  const roof = content.events['study.stewardship_roof']!;
  const need = roof.trigger.requires!.find((c) => c.type === 'homeIs')!;
  for (const [wear, ok] of [[0.05, false], [0.5, true]] as const) { const g = game(2350, 1, wear); assert.equal(checkCondition(g.ctx, g.me, need, { actor: g.me.id }), ok); }
  assert.ok(roof.options.find((o) => o.id === 'roof')!.effects.some((e) => e.op === 'wear' && e.delta < 0));
  assert.ok(content.events['family.newborn']!.texts!.find((t) => t.key === 'event.newborn.rain')!.when!.some((c) => c.type === 'homeIs'));
});

// ---- เรือนคนอื่นและเซฟเก่า ----

test('เรือนที่ไม่ใช่ของผู้เล่น: ถามสภาพแล้วไม่แก้อะไร ไม่ถึงขั้นอยู่ไม่ได้ คนมีเงินเรือนดีกว่า', () => {
  const g = game(2350);
  const head = spawnCharacter(g.ctx, { sex: 'm', birthYear: 2310, estate: 'noble', name: 'คนอื่น' } as never);
  const hh = createHousehold(g.ctx, head);
  g.ctx.state.meta.day = yearStart(g.ctx, 2400);
  const before = JSON.stringify(hh);
  head.social.wealth = 200; const rich = stateOf(g.ctx, hh);
  head.social.wealth = 0; const poor = stateOf(g.ctx, hh);
  assert.equal(JSON.stringify(hh), before);
  assert.ok(rich.wear < poor.wear && poor.wear < B.bands[1] && !poor.unsafe);
});

test('เรือนคนอื่นหลังกรุงแตกปลูกเรือนไม้เองเมื่อมีเงินเหลือ', () => {
  const g = fallen(3);
  g.ctx.state.meta.day = yearStart(g.ctx, 2312);
  g.near.placeId = 'thonburi';
  const head = g.ctx.state.characters[g.near.headId]!;
  head.social.wealth = 5;
  assert.equal(plantIfHut(g.ctx, g.near, head), undefined);
  head.social.wealth = 100;
  assert.ok(plantIfHut(g.ctx, g.near, head));
  assert.ok(!isHut(g.near) && head.social.wealth === 90);
});

test('เซฟรุ่นก่อน: ทุกเรือนได้สภาพกลางๆ ขนาดเดิม ไม่เสียเรือนย้อนหลัง และเล่นต่อได้', () => {
  for (const year of [2305, 2312, 2400]) {
    const g = game(year, 3);
    const old = structuredClone(g.ctx.state) as GameState;
    old.meta.schemaVersion = 11;
    for (const hh of Object.values(old.households)) { delete hh.house; delete hh.lostHouse; delete hh.shelterUntil; }
    migrate(old);
    assert.equal(old.meta.schemaVersion, CURRENT_SCHEMA);
    for (const hh of Object.values(old.households)) assert.deepEqual([hh.house!.style, hh.house!.wear, hh.lostHouse], ['thai', 0.3, undefined]);
    const hh = old.households[g.hh.id]!;
    assert.equal(hh.tier, 3);
    const ctx = makeCtx(old, content);
    playerView(ctx, text as never);
    for (let i = 0; i < 400; i++) advanceDay(ctx);
    if (year !== 2305) assert.equal(old.households[g.hh.id]?.tier ?? 3, 3);
  }
});

test('หน้าเรือน: สภาพ การดูแล และงานใหญ่ พร้อมเหตุที่ทำไม่ได้ · ก่อนกรุงแตกเตือนไว้', () => {
  const g = game(2350, 2, 0.75);
  const s = playerView(g.ctx, text as never).household!.state;
  assert.equal(s.label, 'ทรุดมาก');
  assert.equal(s.care!.options.length, 3);
  assert.deepEqual(s.acts.map((a) => a.id), ['hire', 'hands']);
  assert.match(s.acts[1]!.problem!, /ต้องมี 4 คน/);
  const w = game(2309, 2); w.hh.placeId = 'ayutthaya';
  assert.ok(playerView(w.ctx, text as never).household!.state.notes.some((n) => n.includes('กรุงแตก')));
  const looks = [0, 0.3, 0.5, 0.75, 0.9].flatMap((wear) => (['thai', 'bamboo'] as const).map((style) => { const h = game(2350); h.hh.house = { style, wear, at: 2350, since: 2350 }; return lookOf(h.ctx, h.hh).text; }));
  assert.equal(new Set(looks).size, 10);
});

// ---- ของเข้าเรือน ----

test('จักรเย็บผ้า: ถามครั้งเดียว รับเย็บได้เงินทุกปีแต่คนเย็บเหนื่อย คนเย็บไม่อยู่แล้วจักรหยุด', () => {
  const g = game(2433);
  g.hh.placeId = 'bangkok';
  assert.equal(sewingEvent(g.ctx), null, 'ไม่มีคนเย็บก็ไม่ถาม');
  const wife = g.add('f', 30);
  const early = game(2420); early.add('f', 30);
  assert.equal(sewingEvent(early.ctx), null);
  const p = sewingEvent(g.ctx)!;
  shown(g, p);
  assert.equal(p.instance.bindings['kin'], wife.id);
  assert.equal(sewingEvent(g.ctx), null);
  const money = g.me.social.wealth;
  chooseOption(g.ctx, p, 'work');
  assert.equal(money - g.me.social.wealth, 12);
  g.ctx.state.meta.goods = Object.fromEntries(['glass', 'kerosene', 'mirror', 'tram', 'dollar'].map((id) => [id, 2433]));
  const [purse, stress] = [g.me.social.wealth, wife.stress];
  assert.deepEqual(goodsYearTick(g.ctx), []);
  assert.ok(g.me.social.wealth === purse + B.sewing.yearly && wife.stress > stress);
  const daughter = g.add('f', 20);
  assert.match(playerView(g.ctx, text).household!.state.notes.join(), new RegExp(`${wife.name}รับเย็บผ้า`));
  wife.householdId = null;
  assert.equal(goodsYearTick(g.ctx)[0], `${daughter.name}รับจักรเย็บผ้าต่อจาก${wife.name}`);
  daughter.householdId = null;
  assert.match(goodsYearTick(g.ctx)[0]!, /คลุมผ้า/);
  assert.equal(g.hh.sewerId, undefined);
});

test('จักรให้คนที่มีคู่แล้วเย็บก่อนลูกสาวที่ยังโสด', () => {
  const g = game(2433);
  g.hh.placeId = 'bangkok';
  g.add('f', 18);
  const wed = g.add('f', 34);
  const nodes = g.ctx.state.familyNodes;
  nodes[wed.familyNodeId]!.spouseIds.push(g.me.familyNodeId);
  assert.equal(sewingEvent(g.ctx)!.instance.bindings['kin'], wed.id);
});

test('อยู่คนเดียว: บันทึกไม่พูดถึงคนอื่นในเรือน · ซ่อมทางไหนก็ไม่ได้ก็ไม่ถามและไม่กินรอบแปดปี', () => {
  const lines = (n: number, wear: number) => { const g = game(2350, 1, wear); for (let i = 0; i < n; i++) g.add('m', 25); setHouseCare(g.ctx, g.me, 'leave'); return g.year(1).join(); };
  assert.ok(!/คนในเรือน/.test(lines(0, 0.39)) && /คนในเรือน/.test(lines(1, 0.39)));
  assert.ok(!/น้ำกัน/.test(lines(0, 0.69)) && /น้ำกัน/.test(lines(1, 0.69)));
  const tram = (n: number) => { const g = game(2433); g.hh.placeId = 'bangkok'; for (let i = 0; i < n; i++) g.add('m', 25); g.ctx.state.meta.goods = Object.fromEntries(['glass', 'kerosene', 'dollar'].map((id) => [id, 2433])); return goodsYearTick(g.ctx).join(); };
  assert.match(tram(1), /ลับโค้ง/);
  assert.match(tram(2), /เถียงกัน/);
  const poor = game(2350, 1, 0.65);
  poor.me.social.wealth = 1;
  assert.equal(repairEvent(poor.ctx), null);
  poor.me.social.wealth = 100;
  assert.ok(repairEvent(poor.ctx));
});

test('ทารกยังวิ่งไม่ได้: บทเด็กวิ่งบนนอกชานไม่ขึ้น', () => {
  const g = game(2350, 1, 0.65);
  g.add('m', 1);
  assert.notEqual(repairEvent(g.ctx)!.instance.textKey, 'event.repair.child');
});

test('ปลูกบนที่เดิมราคาถูกแล้วย้ายไกล ขายได้ตามที่จ่าย ไม่มีกำไร', () => {
  const g = fallen(4);
  g.ctx.state.meta.day = yearStart(g.ctx, 2311);
  const money = g.me.social.wealth;
  homeAct(g.ctx, g.me, 'return');
  while ((g.hh.tier ?? 1) < 4) { expandHousehold(g.ctx, g.me); g.ctx.state.meta.day += 400; }
  const spent = money - g.me.social.wealth;
  const before = g.me.social.wealth;
  moveHouse(g.ctx, g.hh, 'thonburi');
  assert.ok(g.me.social.wealth - before < spent * B.saleRate, `${spent} ${g.me.social.wealth - before}`);
});

test('โคมแก้วกับกระจกบานใหญ่เข้าเฉพาะเรือนขุนนางขั้นสูง รถรางเฉพาะเมืองหลวง', () => {
  const g = game(2370); g.hh.placeId = 'bangkok';
  assert.deepEqual(goodsYearTick(g.ctx), []);
  const tram = game(2434); tram.hh.placeId = 'bangkok';
  const lines = [0, 1, 2, 3].flatMap(() => goodsYearTick(tram.ctx));
  assert.ok(lines.some((l) => l.includes('รถราง')));
  const away = game(2434); away.hh.placeId = 'phetchaburi';
  assert.ok(![0, 1, 2, 3].flatMap(() => goodsYearTick(away.ctx)).some((l) => l.includes('รถราง')));
  assert.ok(ageOf(g.ctx, g.me) >= 40);
});
