// แบบเรือนตามยุคและคนมองเรือน (docs/design-era-life.md ค4 ค5)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { yearsToDays } from '../core/calendar';
import { makeCtx, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { Character, GameState, Household, HouseStyle } from '../core/types';
import { migrate } from '../engine/persistence';
import { eventView, inspectView, playerView } from '../engine/views';
import { loadContent } from '../simcompetent';
import { setRelation } from './acquaintance';
import { branchYearTick } from './branching';
import { createHousehold, emptyState, spawnCharacter } from './factory';
import { growProblem, homeProblem, houseName, houseYearTick, lookOf, moveHouse, rainsTick, repairEvent, saleOf, stateOf } from './house';
import { buildingTick, eyesOn, houseEyes, houseReason, newStyleLines, npcStyle, openHere, startStyle, styleCost, stylePlan, styleProblem, stylesFor } from './houseStyle';
import { yearlyIncome } from './livelihood';
import { opinion } from './opinion';
import { capitalAt } from './places';
import { bootstrapScenario } from './scenario';
import { expandHousehold, houseCapacity, landHands } from './servants';
import { advanceDay } from './world';

const content = loadContent();
const text = JSON.parse(readFileSync('public/content/text.th.json', 'utf8')) as Record<string, string>;
const H = content.balance.house;
const ALL: HouseStyle[] = ['raft', 'shop', 'panya', 'brick'];

interface Game { ctx: Ctx; me: Character; hh: Household; add: (age: number, o?: { estate?: string; home?: Household | null; wealth?: number }) => Character }
/** ผู้เล่นเป็นหัวเรือนอายุ 40 ในเมืองหลวง มีเงิน 500 เรือนไทยใหม่ */
function game(at: number, tier = 1, style: HouseStyle = 'thai'): Game {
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
  S.relations = {}; // คนที่ผู้เล่นรู้จักมีแต่ที่แต่ละข้อเพิ่มเอง
  hh.headId = me.id;
  hh.placeId = capitalAt(ctx);
  hh.tier = tier;
  hh.house = { style, wear: 0, at, since: at, ...(style === 'thai' ? {} : { by: me.id }) };
  const add: Game['add'] = (age, o = {}) => {
    const c = spawnCharacter(ctx, { sex: 'f', birthYear: at - age, estate: o.estate ?? 'noble', name: `คน${Object.keys(S.characters).length}`, dynastyId: null, householdId: null, wealth: o.wealth ?? 400 } as never);
    c.birthDay = S.meta.day - yearsToDays(age) - 30;
    Object.assign(c.personality, { pride: 0.5, piety: 0.5 });
    const home = o.home === undefined ? hh : o.home;
    if (home) { c.householdId = home.id; home.memberIds.push(c.id); }
    return c;
  };
  return { ctx, me, hh, add };
}
const later = (g: Game, months: number) => { g.ctx.state.meta.day += months * 30; return buildingTick(g.ctx); };
const office = (c: Character, ctx: Ctx, rank: number) => {
  const dept = content.offices.departments.find((d) => d.posts.some((p) => p.rank === rank))!;
  const post = dept.posts.find((p) => p.rank === rank)!;
  c.office = { postId: post.id, deptId: dept.id, sinceDay: ctx.state.meta.day, favor: 0 };
  return c;
};

test('แต่ละปีแต่ละเมืองปลูกได้คนละแบบ เรือนไทยปลูกได้ทุกปี', () => {
  const at = (year: number, place?: string) => { const g = game(year); if (place) g.hh.placeId = place as never; return stylesFor(g.ctx, g.hh); };
  assert.deepEqual(at(2300), []);
  assert.deepEqual(at(2330), ['raft']);
  assert.deepEqual(at(2370), ['raft', 'brick']);
  assert.deepEqual(at(2420), ['raft', 'shop', 'brick']);
  assert.deepEqual(at(2440), ['raft', 'shop', 'panya', 'brick']);
  assert.deepEqual(at(2440, 'nakhonchaisi'), ['raft', 'shop']);
  assert.deepEqual(at(2446, 'pakkret'), ['raft', 'panya', 'brick'], 'บ้านริมน้ำที่ไม่ใช่เมืองไม่มีห้องแถว');
  assert.deepEqual(at(2470), ['shop', 'panya', 'brick']);
  for (const y of [2330, 2420, 2488]) { const g = game(y, 1, 'raft'); assert.ok(stylesFor(g.ctx, g.hh).includes('thai')); assert.ok(openHere(g.ctx, 'thai', g.hh.placeId)); }
});

test('ตึก: ก่อน 2411 ต้องเป็นผู้ใหญ่ในราชการ ต่อมาคนมีเงินก็ก่อได้', () => {
  const old = game(2380, 3);
  assert.match(styleProblem(old.ctx, old.me, 'brick')!, /ผู้ใหญ่ในราชการ/);
  office(old.me, old.ctx, 4);
  assert.equal(styleProblem(old.ctx, old.me, 'brick'), undefined);
  const rich = game(2415, 3);
  assert.equal(styleProblem(rich.ctx, rich.me, 'brick'), undefined);
  rich.me.social.wealth = 250;
  assert.match(styleProblem(rich.ctx, rich.me, 'brick')!, /300/);
  office(rich.me, rich.ctx, 3);
  assert.equal(styleProblem(rich.ctx, rich.me, 'brick'), undefined);
});

test('ปลูกแบบใหม่: จ่ายก่อน รอช่าง ระหว่างนั้นเรือนคับลงและสั่งงานเรือนอื่นไม่ได้ ย้ายเข้าแล้วเรือนเก่าขายได้', () => {
  const g = game(2440, 3);
  g.hh.house!.wear = 0.3;
  const cap = houseCapacity(g.ctx, g.hh);
  const p = stylePlan(g.ctx, g.me, g.hh, 'panya');
  assert.equal(p.cost, Math.round(85 * 1.3));
  assert.match(startStyle(g.ctx, g.me, 'panya'), /8 เดือน/);
  assert.equal(g.me.social.wealth, 500 - p.cost);
  assert.equal(g.hh.house!.style, 'thai');
  assert.equal(houseCapacity(g.ctx, g.hh), cap - H.unsafeRoom);
  assert.match(growProblem(g.ctx, g.hh)!, /ช่าง/);
  assert.match(homeProblem(g.ctx, g.me, 'hire')!, /ช่าง/);
  assert.match(styleProblem(g.ctx, g.me, 'brick')!, /กำลังปลูก/);
  assert.deepEqual(playerView(g.ctx, text).household!.styles, []);
  assert.ok(playerView(g.ctx, text).household!.state.notes.some((n) => n.includes('ช่างกำลังปลูก')));
  assert.deepEqual(later(g, 7), []);
  const sale = saleOf(g.ctx, g.hh);
  assert.ok(sale > 0 && sale < 85 * H.saleRate);
  const calm = g.me.stress;
  const money = g.me.social.wealth;
  const [line] = later(g, 1);
  assert.match(line!, new RegExp(`เรือนปั้นหยา.*ขายได้ ${sale} ตำลึง`));
  assert.equal(g.me.social.wealth, money + sale);
  assert.ok(Math.abs(g.me.stress - calm - H.buildStress) < 1e-9, 'คนในเรือนเหนื่อยกับงานช่าง');
  assert.deepEqual([g.hh.house!.style, g.hh.house!.wear, g.hh.tier, g.hh.building], ['panya', 0, 3, undefined]);
  assert.equal(houseCapacity(g.ctx, g.hh), cap);
});

test('ปลูกแล้วขายวนไปมาขาดทุนทุกครั้ง แม้มีส่วนลดค่าปลูกทุกอย่าง', () => {
  const g = game(2440, 2);
  g.me.perks = ['stewardship_1'] as never;
  for (const s of ['shop', 'raft', 'panya', 'thai'] as const) {
    const before = g.me.social.wealth;
    const old = saleOf(g.ctx, g.hh);
    startStyle(g.ctx, g.me, s);
    later(g, 12);
    const now = saleOf(g.ctx, g.hh);
    assert.ok(before + old > g.me.social.wealth + now, s);
  }
});

test('บารมีได้ครั้งเดียวต่อแบบต่อตระกูล เรือนไทยไม่ได้และไม่เสีย', () => {
  const g = game(2440, 3);
  g.me.social.wealth = 3000;
  const dyn = g.ctx.state.dynasties[g.me.dynastyId!]!;
  const go = (s: HouseStyle) => { const was = dyn.prestige; startStyle(g.ctx, g.me, s); later(g, 12); return dyn.prestige - was; };
  assert.equal(go('panya'), 1);
  assert.equal(go('brick'), 1.5);
  assert.equal(go('panya'), 0);
  assert.equal(go('thai'), 0);
  assert.equal(go('brick'), 0);
  assert.deepEqual(dyn.homeStyles, ['panya', 'brick']);
  assert.equal(dyn.prestigeLog!.sum.house, dyn.prestigeLog!.recent.reduce((n, r) => n + r.amount, 0), 'ลงที่มาว่าเรือน');
  assert.match(dyn.prestigeLog!.recent.map((r) => r.what).join('|'), /ตึก.*หลังแรกของตระกูล.*ปั้นหยา.*หลังแรกของตระกูล/);
  const far = game(2450, 3);
  far.hh.placeId = 'nakhonchaisi' as never;
  assert.equal(stylePlan(far.ctx, far.me, far.hh, 'panya').prestige, 1.5);
});

test('อยู่เรือนไทยจนปลายเกมไม่ถูกหักอะไร', () => {
  const g = game(2488, 4);
  g.hh.house!.care = 'keep';
  const dyn = g.ctx.state.dynasties[g.me.dynastyId!]!;
  const was = [dyn.prestige, g.me.stress];
  assert.deepEqual(houseYearTick(g.ctx), []);
  assert.deepEqual([dyn.prestige, g.me.stress], was);
  office(g.add(40, { home: null }), g.ctx, 2);
  assert.ok(eyesOn(g.ctx, g.hh, 'thai', g.me).every((e) => e.v >= 0));
});

test('หน้าแพหน้าห้องแถวขายของได้เพิ่ม แต่ทำนาเองได้น้อยลง ห้องแถวจุคนน้อยกว่า', () => {
  const of = (style: HouseStyle) => { const g = game(2440, 2, style); g.hh.land = 3; g.me.occupation = 'boat_trader'; return { g, trade: yearlyIncome(g.ctx, g.me), own: landHands(g.ctx, g.hh).own, cap: houseCapacity(g.ctx, g.hh) }; };
  const [thai, raft, shop] = [of('thai'), of('raft'), of('shop')];
  assert.ok(Math.abs(raft.trade / thai.trade - 1.05) < 1e-9 && Math.abs(shop.trade / thai.trade - 1.08) < 1e-9);
  assert.deepEqual([thai.own, raft.own, shop.own], [3, 2, 2]);
  assert.deepEqual([thai.cap, raft.cap, shop.cap], [12, 12, 10]);
  raft.g.me.occupation = content.trades.find((t) => t.work && t.work.rice !== 'trades')!.id;
  const craft = yearlyIncome(raft.g.ctx, raft.g.me);
  raft.g.hh.house!.style = 'thai';
  assert.equal(yearlyIncome(raft.g.ctx, raft.g.me), craft, 'คนไม่ได้ค้าขายไม่ได้เพิ่ม');
});

test('ขยายตามแบบเดิมจนสุดแบบ แล้วต้องปลูกแบบอื่น', () => {
  const g = game(2440, 1, 'raft');
  const before = g.me.social.wealth;
  assert.match(expandHousehold(g.ctx, g.me), /เรือนแพแฝด/);
  assert.equal(before - g.me.social.wealth, Math.round(25 * 0.7));
  assert.equal(g.hh.house!.style, 'raft');
  assert.match(growProblem(g.ctx, g.hh)!, /เรือนแพใหญ่ได้เท่านี้/);
  assert.equal(stylePlan(g.ctx, g.me, g.hh, 'brick').tier, 3);
  const big = game(2440, 4);
  assert.deepEqual([stylePlan(big.ctx, big.me, big.hh, 'raft').tier, stylePlan(big.ctx, big.me, big.hh, 'raft').capacity], [2, 12]);
  for (let i = 0; i < 14; i++) big.add(30);
  assert.ok(playerView(big.ctx, text).household!.styles.find((s) => s.id === 'raft')!.notes.some((n) => n.text.includes('เล็กไป')));
});

test('ย้ายเมือง: เรือนแพล่องไปทั้งหลัง ตึกกับห้องแถวต้องขาย เรือนที่ปลูกค้างอยู่ได้เงินคืนบางส่วน', () => {
  const raft = game(2440, 2, 'raft');
  raft.hh.placeId = 'ayutthaya' as never;
  assert.match(moveHouse(raft.ctx, raft.hh, 'bangkok' as never), /ล่องเรือนแพแฝดไปทั้งหลัง/);
  assert.deepEqual([raft.hh.tier, raft.hh.house!.style, raft.hh.house!.wear, raft.me.social.wealth], [2, 'raft', 0, 500]);
  const sea = game(2440, 2, 'raft');
  sea.hh.placeId = 'phetchaburi' as never;
  assert.match(moveHouse(sea.ctx, sea.hh, 'bangkok' as never), /ขายไว้ที่เดิม/);
  for (const [style, tier] of [['brick', 3], ['shop', 1], ['panya', 2]] as const) {
    const g = game(2450, tier, style);
    g.hh.placeId = 'nakhonchaisi' as never;
    const got = saleOf(g.ctx, g.hh);
    assert.match(moveHouse(g.ctx, g.hh, 'bangkok' as never), /ขายไว้ที่เดิม/);
    assert.deepEqual([g.hh.house!.style, g.hh.tier ?? 1, g.me.social.wealth], ['thai', 1, 500 + got - H.boardValue], style);
  }
  const half = game(2440, 2);
  half.hh.placeId = 'ayutthaya' as never;
  startStyle(half.ctx, half.me, 'shop');
  assert.match(moveHouse(half.ctx, half.hh, 'bangkok' as never), /ปลูกค้างไว้ขายได้/);
  assert.equal(half.hh.building, undefined);
});

test('คนมองเรือน: มาจากอายุ ตำแหน่ง อาชีพ ฐานะ และนิสัยของคนนั้น แถวเดียวต่อคน ไม่เกิน 5', () => {
  const g = game(2440, 3, 'panya');
  const elder = g.add(70);
  const officer = office(g.add(40, { home: null }), g.ctx, 2);
  const trader = g.add(40, { home: null, estate: 'merchant' });
  trader.occupation = 'boat_trader';
  const poor = g.add(40, { home: null, estate: 'phrai_som', wealth: 5 });
  const peer = g.add(40, { home: null });
  const see = (c: Character, s: HouseStyle) => houseEyes(g.ctx, c, g.me, s)?.v;
  assert.deepEqual([elder, officer, trader, poor, peer].map((c) => see(c, 'panya')), [-3, 4, 2, -2, undefined]);
  assert.deepEqual([elder, officer, trader, poor, peer].map((c) => see(c, 'raft')), [-1, -2, 3, 1, undefined]);
  assert.deepEqual([elder, officer, trader, poor, peer].map((c) => see(c, 'thai')), [3, undefined, undefined, undefined, undefined]);
  officer.personality.pride = 0.9;
  elder.personality.pride = 0.1;
  assert.deepEqual([see(officer, 'brick'), see(elder, 'brick')], [5, -4]);
  // เข้ากับ opinion ครั้งเดียว ไม่สะสม และเปลี่ยนตามคน
  assert.equal(houseReason(g.ctx, elder, g.me)!.v, -4);
  assert.equal(opinion(g.ctx, elder.id, g.me.id, false), -4);
  assert.equal(opinion(g.ctx, elder.id, g.me.id, false), -4);
  g.ctx.state.meta.day = yearStart(g.ctx, 2455);
  assert.equal(houseReason(g.ctx, elder, g.me), undefined, 'พ้นปี 2454 คนแก่ก็ชินแล้ว');
  // คนต่างเมืองไม่ได้เห็น เรือนที่ไม่ได้เลือกแบบเองไม่มีใครพูดถึง
  const far = createHousehold(g.ctx, officer);
  far.placeId = 'nakhonchaisi' as never;
  assert.equal(houseReason(g.ctx, officer, g.me), undefined);
  far.placeId = g.hh.placeId;
  assert.equal(houseReason(g.ctx, officer, g.me)!.v, 5);
  delete g.hh.house!.by;
  assert.equal(houseReason(g.ctx, officer, g.me), undefined);
});

test('บอกก่อนกดว่าใครคงไม่ชอบ เฉพาะเมื่อมีคนนั้นอยู่จริง และหน้าคนบอกเหตุผลหลังปลูก', () => {
  const alone = game(2440, 3);
  const lines = (g: Game, id: HouseStyle) => playerView(g.ctx, text).household!.styles.find((s) => s.id === id)!.notes.map((n) => n.text);
  assert.ok(!lines(alone, 'panya').some((l) => l.includes('ไม่ชอบ')));
  const g = game(2440, 3);
  const elder = g.add(70);
  assert.ok(lines(g, 'panya').includes(`${elder.name}คงไม่ชอบ ว่าร้อน ไม่มีชานให้ลมเดิน`));
  const friend = office(g.add(40, { home: null }), g.ctx, 2);
  assert.ok(!lines(g, 'panya').some((l) => l.includes(friend.name)), 'คนที่ไม่รู้จักไม่ขึ้น');
  setRelation(g.ctx, g.me.id, friend.id, 'acquaintance', 0.5);
  assert.ok(lines(g, 'panya').includes(`${friend.name}คงชอบ ว่ารับแขกได้สมหน้า`));
  startStyle(g.ctx, g.me, 'panya');
  assert.match(later(g, 8)[0]!, new RegExp(`${elder.name}เดินดูจนทั่วแล้วว่าร้อน`));
  const v = playerView(g.ctx, text).household!;
  assert.equal(v.eyes.length, 2);
  assert.equal(v.art, 'house-style:panya');
  assert.ok(inspectView(g.ctx, elder.familyNodeId, text).sections.some((s) => s.title.startsWith('ทำไม') && s.items.some((x) => x.includes('เห็นเรือน') && x.endsWith('ร้อน ไม่มีชานให้ลมเดิน −3'))));
});

test('ทุกแบบมีคำบอกสภาพ เรื่องซ่อม และภาพของตัวเอง ไม่พูดถึงเรือนไทย', () => {
  for (const style of ALL) {
    const tier = H.styles[style].tiers[0];
    const g = game(2440, tier, style);
    const seen = new Set([0, 0.3, 0.5, 0.8, 0.95].map((wear) => { g.hh.house!.wear = wear; return lookOf(g.ctx, g.hh).text; }));
    assert.equal(seen.size, 5, style);
    for (const s of seen) assert.doesNotMatch(s, /จาก|นอกชาน/);
    assert.equal(playerView(g.ctx, text).household!.art, `house-style:${style}`);
    g.hh.house!.wear = 0.8;
    assert.equal(eventView(g.ctx, repairEvent(g.ctx)!, text).text, text[`event.repair.${style}`]!.replaceAll('{actor}', g.me.name), style);
  }
  const worn = game(2440, 2);
  assert.equal(playerView(worn.ctx, text).household!.art, 'house:2');
  worn.hh.house!.wear = 0.8;
  assert.equal(playerView(worn.ctx, text).household!.art, 'house-worn:thai');
});

test('ปล่อยไว้แล้วทรุดเร็วช้าตามแบบ ทุกแบบเตือนก่อนหนึ่งปี ตึกลมไม่เปิดหลังคา', () => {
  const years = (style: HouseStyle) => { const g = game(2440, H.styles[style].tiers[0], style); g.hh.house!.care = 'leave'; let n = 0; const out: string[] = []; while (!g.hh.house!.unsafe && n < 200) { g.ctx.state.meta.day = yearStart(g.ctx, yearOf(g.ctx, g.ctx.state.meta.day) + 1); out.push(...houseYearTick(g.ctx)); n++; } return { n, out }; };
  const [raft, shop, panya, thai, brick] = (['raft', 'shop', 'panya', 'thai', 'brick'] as const).map(years);
  assert.ok(raft!.n < shop!.n && shop!.n < panya!.n && panya!.n < thai!.n && thai!.n < brick!.n);
  for (const y of [raft, shop, panya, brick]) { assert.equal(y!.out.length, 4); assert.equal(new Set(y!.out).size, 4); assert.ok(y!.out.some((l) => l.includes('ปีหน้า'))); }
  const g = game(2440, 3, 'brick');
  Object.assign(g.hh.house!, { care: 'leave', wear: 1 });
  for (let i = 0; i < 40; i++) assert.deepEqual(rainsTick(g.ctx), []);
});

test('เรือนคนอื่น: แบบตามปี เมือง และฐานะ เลือกซ้ำได้คำตอบเดิม ไม่ใช้ลูกเต๋า เรือนผู้เล่นไม่เปลี่ยนเอง', () => {
  const g = game(2440);
  const head = g.add(40, { home: null, wealth: 400 });
  const rng = JSON.stringify(g.ctx.state.meta);
  const pick = (year: number, tier: number, place = 'bangkok') => { g.ctx.state.meta.day = yearStart(g.ctx, year); return Array.from({ length: 300 }, (_, i) => npcStyle(g.ctx, { ...g.hh, id: `hh_${i}` as never, placeId: place as never }, head, tier)); };
  assert.deepEqual(new Set(pick(2320, 1)), new Set(['thai']));
  assert.deepEqual(new Set(pick(2370, 3)), new Set(['thai']), 'ไม่มีตำแหน่งก่อตึกไม่ได้');
  assert.deepEqual(new Set(pick(2440, 1)), new Set(['thai', 'raft', 'shop']));
  assert.deepEqual(new Set(pick(2440, 3)), new Set(['thai', 'panya', 'brick']));
  assert.ok(pick(2440, 3).filter((s) => s === 'thai').length > 100);
  assert.deepEqual(pick(2440, 2), pick(2440, 2));
  assert.equal(JSON.stringify(g.ctx.state.meta), rng);
  // ลูกหลานของเราเป็นหัวเรือน: ขยายตามแบบเดิม
  const son = g.add(45, { wealth: 400 });
  g.hh.headId = son.id;
  for (let i = 0; i < 8; i++) g.add(30);
  g.ctx.state.meta.day = yearStart(g.ctx, 2440);
  branchYearTick(g.ctx);
  assert.equal(g.hh.tier, 2);
  assert.equal(stateOf(g.ctx, g.hh).style, 'thai');
});

test('แบบใหม่มาถึงเมืองบอกในบันทึกครั้งเดียว', () => {
  const seen: string[] = [];
  for (let y = 2311; y < 2489; y++) { const g = game(y); seen.push(...newStyleLines(g.ctx, g.hh)); }
  assert.equal(seen.length, 4, seen.join('\n'));
});

test('เล่นจริงทีละวัน: สั่งปลูกแล้วย้ายเข้าในปีเดียวกัน เซฟเก่าเปิดได้และเป็นเรือนไทย', () => {
  const g = game(2440, 2);
  startStyle(g.ctx, g.me, 'shop');
  const log: string[] = [];
  for (let i = 0; i < 160 && g.hh.building; i++) for (const o of advanceDay(g.ctx)) if (o.type === 'log') log.push(o.line);
  assert.equal(g.hh.house!.style, 'shop');
  assert.ok(log.some((l) => l.includes('ห้องแถวสองห้องเสร็จแล้ว')), log.join('\n'));
  const old = structuredClone(game(2440, 2).ctx.state) as GameState;
  for (const hh of Object.values(old.households)) delete hh.house;
  old.meta.schemaVersion = 11 as never;
  migrate(old);
  const back = old;
  const hh = back.households[back.characters[back.meta.playerCharacterId]!.householdId!]!;
  assert.deepEqual([hh.house!.style, hh.building, houseName(hh)], ['thai', undefined, 'เรือนเครื่องสับมีชานแล่น']);
  const ctx = makeCtx(back, content);
  assert.equal(playerView(ctx, text).household!.styles.length, 4);
  assert.equal(houseReason(ctx, Object.values(back.characters)[1], back.characters[back.meta.playerCharacterId]), undefined);
  assert.ok(styleCost(ctx, hh, 'panya') > 0);
});

test('หนีไข้อยู่ต่างเมือง เรือนที่ปลูกเสร็จรอจนกลับมาแล้วจึงย้ายเข้า', () => {
  const g = game(2446, 3);
  startStyle(g.ctx, g.me, 'panya');
  g.ctx.state.meta.plague = { householdId: g.hh.id, placeId: 'phetchaburi' } as never;
  assert.deepEqual(later(g, 24), []);
  assert.ok(g.hh.building);
  delete g.ctx.state.meta.plague;
  assert.match(later(g, 0)[0]!, /เสร็จแล้ว/);
});

test('คนในเรือนคนมีเงินไม่ถูกนับว่าจนกว่า เด็กก็ไม่ว่าอะไร คนจนจริงยังไม่กล้าขึ้นไปหา', () => {
  const g = game(2446, 3, 'panya');
  const rich = g.add(45, { home: null, wealth: 500 });
  const home = createHousehold(g.ctx, rich);
  const wife = g.add(40, { home, wealth: 3 });
  assert.equal(houseEyes(g.ctx, wife, g.me, 'panya'), undefined);
  const poor = g.add(40, { home: null, wealth: 3 });
  createHousehold(g.ctx, poor);
  assert.equal(houseEyes(g.ctx, poor, g.me, 'panya')!.why, 'ไม่กล้าขึ้นไปหา');
  assert.equal(houseEyes(g.ctx, g.add(4, { home: null, wealth: 0 }), g.me, 'panya'), undefined);
});

test('ปลูกแบบอื่นแล้วเสียสิทธิ์ปลูกคืนที่เดิม บอกก่อนกด', () => {
  const notes = (g: Game) => playerView(g.ctx, text).household!.styles[0]!.notes.map((n) => n.text).join('|');
  const g = game(2330);
  assert.doesNotMatch(notes(g), /ที่เดิม/);
  g.hh.lostHouse = { tier: 3, style: 'thai', placeId: g.hh.placeId, year: 2310 };
  assert.match(notes(g), /จะไม่ได้ปลูกคืนบนที่เดิมในราคาถูกอีก/);
  g.hh.lostHouse.placeId = 'ayutthaya';
  assert.match(notes(g), /กลับไปปลูกบนที่เดิมที่.+ไม่ได้อีก/);
  g.hh.tier = 2;
  assert.doesNotMatch(notes(g), /ที่เดิม/, 'กลับไม่ได้อยู่แล้ว ไม่มีอะไรให้เสีย');
});

test('ย้ายเมืองตอนไม่มีเงิน บอกเท่าที่จ่ายจริง', () => {
  const g = game(2446, 1, 'shop');
  g.me.social.wealth = 0;
  const got = saleOf(g.ctx, g.hh);
  const line = moveHouse(g.ctx, g.hh, 'nakhonchaisi');
  const paid = Number(/จ่ายไป (\d+) /.exec(line)![1]);
  assert.equal(paid, Math.min(H.boardValue, got));
  assert.equal(g.me.social.wealth, got - paid);
});

test('เรือนที่ใหญ่สุดของแบบนี้ไม่มีปุ่มขยาย บอกแต่เหตุผล', () => {
  const v = playerView(game(2446, H.styles.shop.tiers[1], 'shop').ctx, text).household!;
  assert.equal(v.expand, undefined);
  assert.match(v.full!, /ใหญ่ได้เท่านี้/);
  assert.ok(playerView(game(2446, 1).ctx, text).household!.expand);
});

test('คำบอกบนหน้าเรือนตรงกับที่เกิดจริง', () => {
  const near = game(2320, 3, 'panya');
  near.hh.placeId = 'bangkok';
  assert.match(playerView(near.ctx, text).household!.state.notes.join('|'), /ข้ามฟากไปได้ทั้งหลัง/);
  const row = game(2446, 1, 'shop');
  const before = houseCapacity(row.ctx, row.hh);
  row.hh.building = { style: 'thai', tier: 1, ready: 1e9, by: row.me.id, cost: 1 };
  assert.equal(houseCapacity(row.ctx, row.hh), before);
  assert.doesNotMatch(playerView(row.ctx, text).household!.state.notes.join('|'), /จุคนได้น้อยลง/);
  const thai = game(2446, 2);
  thai.hh.building = { style: 'panya', tier: 3, ready: 1e9, by: thai.me.id, cost: 1 };
  assert.match(playerView(thai.ctx, text).household!.state.notes.join('|'), /จุคนได้น้อยลง 2 คน/);
  assert.match(playerView(game(2430).ctx, text).household!.styles.find((s) => s.id === 'raft')!.notes.map((n) => n.text).join('|'), /ตอนนี้ไม่มีใครค้าขาย/);
});
