// คนในเรือนและการแยกเรือน (PLAN 18b ขั้น 4): ญาติทุกแบบแยกได้ · ใครอยู่ต่อ · ปลูกเรือนให้ · เรือนแน่นมีผล · เซฟเก่าทยอยแยก · ที่บอกก่อนกดตรงกับที่เกิด
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildContentDB } from '../content';
import { yearsToDays } from '../core/calendar';
import { isAlive, makeCtx, yearStart, type Ctx } from '../core/ctx';
import type { Character, GameState, Household } from '../core/types';
import { CURRENT_SCHEMA, migrate } from '../engine/persistence';
import { choiceResult, choiceSnapshot, eventView, heirChoiceView, playerView, treeView } from '../engine/views';
import {
  askBranch, askStay, careRequests, leaveHome, readyToLeave, sendProblem, branchHouses, branchYearTick, buildCost, buildFor, buildProblem, crowdDeath, crowding, crowdStress, crowdYear, familyCommand, helpProblem, keeperOf,
  kinGather, leavePerYear, moveProblem, ownPlots, sendAway, setKeeper, stayProblem, unitOf, unitsOf, visitBranch, visitProblem,
} from './branching';
import { inflictWound, selectPart } from './body';
import { chooseOption, prepareEvent } from './events';
import { createHousehold, emptyState, joinHousehold, marry, spawnCharacter } from './factory';
import { markDead, settleDeath } from './handover';
import { bootstrapScenario } from './scenario';
import { mortalityYearTick } from './mortality';
import { expandHouseCost, HOUSE_TIERS, houseCapacity, houseMembersCount, landHands, landOf, servantsYearTick } from './servants';
import { addStress } from './stress';
import { askLeaveEvent, crowdedQuarrelEvent, troubledKinEvent } from './troubles';
import { bond } from './will';
import { worstWorry, troubleText } from './worries';

const load = (f: string) => JSON.parse(readFileSync(`public/content/${f}.json`, 'utf8'));
const content = buildContentDB({
  names: load('names'), tags: load('tags'), anatomy: load('anatomy'), traitKinds: load('traitKinds'), events: load('events'), rules: load('rules'),
  intents: load('intents'), offices: load('offices'), chores: load('chores'), balance: load('balance'), places: load('places'),
});
const text = load('text.th') as Record<string, string>;
const H = content.balance.household;

interface Home { ctx: Ctx; me: Character; hh: Household; child: (sex: 'm' | 'f', age: number, parent: Character, name: string) => Character; couple: (c: Character, name: string, since?: number) => Character }

/** ผู้เล่นชายอายุ 60 เป็นหัวเรือนคนเดียว ขึ้นปี 2350 มีเงิน 1000 นา 6 แปลง */
function home(): Home {
  const ctx = makeCtx(emptyState(5), content);
  const me = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day = yearStart(ctx, 2350);
  for (const c of Object.values(S.characters)) if (c.id !== me.id) { markDead(ctx, c, 'situation:old_age'); c.householdId = null; }
  S.households = {};
  me.householdId = null;
  me.birthDay = S.meta.day - yearsToDays(60);
  me.social.wealth = 1000;
  delete me.office;
  S.familyNodes[me.familyNodeId]!.childIds = [];
  const hh = createHousehold(ctx, me);
  hh.placeId = 'bangkok';
  hh.land = 6;
  const add = (sex: 'm' | 'f', age: number, name: string, dynasty: boolean) => {
    const c = spawnCharacter(ctx, { name, sex, birthYear: 2350 - age, estate: 'noble', dynastyId: dynasty ? me.dynastyId : null, householdId: null });
    joinHousehold(ctx, c, hh);
    c.birthDay = S.meta.day - yearsToDays(age) - 5;
    return c;
  };
  return {
    ctx, me, hh,
    child: (sex, age, parent, name) => {
      const c = add(sex, age, name, true);
      S.familyNodes[parent.familyNodeId]!.childIds.push(c.familyNodeId);
      S.familyNodes[c.familyNodeId]![parent.sex === 'm' ? 'fatherId' : 'motherId'] = parent.familyNodeId;
      return c;
    },
    couple: (c, name, since = 5) => {
      const s = add(c.sex === 'm' ? 'f' : 'm', 25, name, false);
      marry(ctx, c, s, S.meta.day - yearsToDays(since));
      c.marriedDay = S.meta.day - yearsToDays(since);
      return s;
    },
  };
}
/** บ้านสามรุ่น: ลูกสาวคนสุดท้องอยู่ดูแล ลูกชายกับเมียและลูกสองคน หลานสาวแต่งแล้วกับเขย */
function threeGenerations() {
  const h = home();
  const son = h.child('m', 38, h.me, 'มั่น');
  const sonWife = h.couple(son, 'จัน', 15);
  const girl = h.child('f', 19, son, 'แก้ว');
  const girlHusband = h.couple(girl, 'ทอง', 3);
  const boy = h.child('m', 8, son, 'น้อย');
  const keeper = h.child('f', 24, h.me, 'บัว');
  return { ...h, son, sonWife, girl, girlHusband, boy, keeper };
}
const fill = (h: Home, n: number) => { for (let i = 0; i < n; i++) h.child('m', 10, h.me, `เด็ก${i}`); };

test('ต้นเหตุ: หลานที่แต่งแล้วแยกเรือนได้ พาคู่ไป และไม่พาคนของครอบครัวอื่น', () => {
  const h = threeGenerations();
  const lines = branchYearTick(h.ctx);
  const at = (c: Character) => c.householdId;
  assert.notEqual(at(h.girl), h.hh.id);
  assert.equal(at(h.girlHusband), at(h.girl));
  assert.notEqual(at(h.son), h.hh.id);
  assert.deepEqual([at(h.sonWife), at(h.boy)], [at(h.son), at(h.son)]);
  assert.notEqual(at(h.son), at(h.girl), 'หลานที่มีคู่เป็นครอบครัวของตัวเอง');
  assert.equal(at(h.keeper), h.hh.id);
  assert.equal(lines.length, 2);
  assert.match(lines.join(), /แก้วกับทองแยกเรือน.*2 คน.*มั่นกับจันแยกเรือน.*3 คน/s);
  assert.equal(h.ctx.state.households[at(h.girl)!]!.branchOf, h.hh.id);
});

test('ปีละไม่เกินกำหนด คนห่างจากหัวเรือนไปก่อน และแต่งใหม่ยังไม่ถึงคราวก็อยู่ต่อ', () => {
  const h = home();
  h.child('f', 20, h.me, 'บัว');
  const kids = ['ก', 'ข', 'ค', 'ง'].map((n, i) => { const c = h.child('m', 30 + i, h.me, n); h.couple(c, `เมีย${n}`, 4 + i); return c; });
  const grand = h.child('f', 18, kids[0]!, 'หลาน');
  h.couple(grand, 'เขย', 2);
  h.hh.tier = 4;
  branchYearTick(h.ctx);
  const gone = [...kids, grand].filter((c) => c.householdId !== h.hh.id);
  assert.equal(gone.length, H.perYear);
  assert.ok(gone.includes(grand) && gone.includes(kids[3]!), 'หลานก่อน แล้วลูกที่แต่งมานานสุด');
  kids[0]!.moveOutDay = h.ctx.state.meta.day + 400;
  branchYearTick(h.ctx);
  assert.equal(kids[0]!.householdId, h.hh.id);
});

test('คนอยู่ดูแล ผู้นำตระกูล และครอบครัวของผู้เล่นไม่ถูกย้ายเอง', () => {
  const h = threeGenerations();
  h.keeper.birthDay -= 1;
  h.couple(h.keeper, 'ปาน');
  setKeeper(h.ctx, h.me, h.hh, unitOf(h.ctx, h.hh, h.son.id)!);
  assert.equal(keeperOf(h.ctx, h.hh)!.id, h.son.id);
  branchYearTick(h.ctx);
  assert.equal(h.son.householdId, h.hh.id);
  assert.notEqual(h.keeper.householdId, h.hh.id, 'คนที่อยู่ดูแลเดิมแยกได้');
  assert.equal(h.girl.householdId, h.hh.id, 'หัวเรือนอายุ 60: ลูกหนึ่งคนของคนดูแลอยู่ต่อ');

  // ผู้นำตระกูลที่ไม่ใช่ผู้เล่น · ผู้เล่นที่ไม่ใช่ผู้นำตระกูล — แยกกันทดสอบ
  const lead = threeGenerations();
  lead.ctx.state.dynasties[lead.me.dynastyId!]!.headNodeId = lead.girl.familyNodeId;
  branchYearTick(lead.ctx);
  assert.equal(lead.girl.householdId, lead.hh.id);
  const mine = threeGenerations();
  mine.ctx.state.meta.playerCharacterId = mine.girl.id;
  branchYearTick(mine.ctx);
  assert.equal(mine.girl.householdId, mine.hh.id);

  const p = threeGenerations();
  p.ctx.state.dynasties[p.me.dynastyId!]!.headNodeId = p.girl.familyNodeId;
  p.ctx.state.meta.playerCharacterId = p.girl.id;
  branchYearTick(p.ctx);
  assert.equal(p.girl.householdId, p.hh.id);
  assert.notEqual(p.son.householdId, p.hh.id);
  const v = playerView(p.ctx, text).household!;
  assert.ok(v.leave && !v.leave.problem);
  familyCommand(p.ctx, p.girl, { type: 'family', act: 'leave' } as Parameters<typeof familyCommand>[2]);
  assert.notEqual(p.girl.householdId, p.hh.id);
  assert.equal(p.girlHusband.householdId, p.girl.householdId);
  assert.equal(p.hh.land, 6);
  assert.ok(branchHouses(p.ctx, p.girl).some((x) => x.id === p.hh.id), 'เรือนเดิมยังติดต่อได้');
});

test('ไม่ย้ายคนท้อง ป่วยหนัก แผลหนัก ไม่อยู่เรือน และช่วงกรุงแตกหรือหนีโรค', () => {
  const blocked = (change: (h: ReturnType<typeof threeGenerations>) => void, why: RegExp) => {
    const h = threeGenerations();
    change(h);
    assert.match(moveProblem(h.ctx, h.hh, unitOf(h.ctx, h.hh, h.girl.id)!) ?? '', why);
    branchYearTick(h.ctx);
    assert.equal(h.girl.householdId, h.hh.id, String(why));
    assert.match(buildProblem(h.ctx, h.me, h.hh, unitOf(h.ctx, h.hh, h.girl.id)!) ?? '', why);
  };
  blocked((h) => { h.girl.pregnantUntilDay = h.ctx.state.meta.day + 90; }, /ท้องอยู่/);
  blocked((h) => { h.girlHusband.illYear = 2350; }, /ป่วยหนัก/);
  blocked((h) => { inflictWound(h.ctx, h.girl, selectPart(h.ctx, h.girl, { tag: 'body:torso' })!, 'cut', 0.7, null, null); }, /แผล/);
  const siege = (year: number, day: number, why: RegExp) => blocked((h) => {
    const back = yearStart(h.ctx, year) + day - h.ctx.state.meta.day;
    h.ctx.state.meta.day += back;
    for (const id of h.hh.memberIds) { const c = h.ctx.state.characters[id]!; c.birthDay += back; if (c.marriedDay) c.marriedDay += back; }
    h.hh.placeId = 'ayutthaya';
  }, why);
  siege(2309, 60, /ล้อม/);
  siege(2310, 0, /เพิ่งแตก/);
});

test('พ่อแม่ม่ายที่ไม่เหลือลูกอยู่ด้วยไปกับลูก และม่ายที่มีลูกแยกเฉพาะตอนเรือนแน่น', () => {
  const h = home();
  h.child('f', 20, h.me, 'บัว');
  const son = h.child('m', 40, h.me, 'มั่น');
  const wife = h.couple(son, 'จัน', 20);
  const girl = h.child('f', 19, son, 'แก้ว');
  h.ctx.state.familyNodes[wife.familyNodeId]!.childIds.push(girl.familyNodeId);
  h.ctx.state.familyNodes[girl.familyNodeId]!.motherId = wife.familyNodeId;
  h.couple(girl, 'ทอง', 3);
  markDead(h.ctx, son, 'situation:old_age');
  settleDeath(h.ctx, son);
  assert.ok(unitOf(h.ctx, h.hh, girl.id)!.members.includes(wife), 'แม่ม่ายไปกับลูกคนเดียวที่เหลือ');
  h.child('m', 9, wife, 'น้อย');
  const u = unitOf(h.ctx, h.hh, wife.id)!;
  assert.equal(u.couple, false);
  girl.moveOutDay = h.ctx.state.meta.day + 900;
  branchYearTick(h.ctx);
  assert.equal(wife.householdId, h.hh.id);
  fill(h, 8);
  branchYearTick(h.ctx);
  branchYearTick(h.ctx);
  assert.notEqual(wife.householdId, h.hh.id);
});

test('ม่ายที่อยู่กับพ่อแม่ม่ายเป็นครอบครัวเดียวกัน ไม่ถูกนับสองครั้ง', () => {
  const h = home();
  const widow = (parent: Character, age: number, name: string) => {
    const c = h.child('f', age, parent, name);
    const man = h.couple(c, `ผัว${name}`, 10);
    markDead(h.ctx, man, 'situation:old_age');
    settleDeath(h.ctx, man);
    return c;
  };
  const mother = widow(h.me, 45, 'โม');
  const daughter = widow(mother, 25, 'รอด');
  h.child('m', 5, daughter, 'อิน');
  const units = unitsOf(h.ctx, h.hh);
  assert.deepEqual(units.map((u) => [u.root.name, u.members.length]), [['โม', 3]]);
});

test('ปลูกเรือนให้: จ่ายตามที่บอก ได้เรือนขนาดนั้น แบ่งนาแล้วหักจากเรือนเดิม และผูกพันขึ้น', () => {
  for (const [tier, land] of [[1, 0], [2, 1], [3, 2]] as const) {
    const h = threeGenerations();
    const seen = playerView(h.ctx, text).household!.families.find((f) => f.id === h.girl.id)!.build!;
    const cost = seen.sizes[tier - 1]!.cost;
    const before = { money: h.me.social.wealth, love: bond(h.ctx, h.girl, h.me, 'affection'), prestige: h.ctx.state.dynasties[h.me.dynastyId!]!.prestige };
    assert.equal(seen.landMax, 2);
    familyCommand(h.ctx, h.me, { act: 'build', id: h.girl.id, tier, land });
    const built = h.ctx.state.households[h.girl.householdId!]!;
    assert.equal(before.money - h.me.social.wealth, cost);
    assert.equal(cost, H.buildCost + HOUSE_TIERS.slice(1, tier).reduce((n, t) => n + t.cost, 0));
    assert.equal(built.tier ?? 1, tier);
    assert.equal(h.hh.land, 6 - land);
    assert.equal(landOf(h.ctx, built), 2 + land);
    assert.equal(built.builtBy, h.me.id);
    assert.ok(bond(h.ctx, h.girl, h.me, 'affection') > before.love + 0.05);
    assert.equal(h.ctx.state.dynasties[h.me.dynastyId!]!.prestige - before.prestige, H.buildPrestige[tier - 1]);
    assert.deepEqual(treeView(h.ctx).nodes.filter((n) => n.ownHouse).map((n) => [n.name, n.ownHouse]), [['แก้ว', 2350]]);
    assert.match(seen.sizes[tier - 1]!.hint, new RegExp(`บารมีตระกูล \\+${H.buildPrestige[tier - 1]}`));
    assert.throws(() => familyCommand(h.ctx, h.me, { act: 'build', id: h.girl.id }), /ไม่ได้อยู่เรือนเรา/);
  }
});

test('ปลูกเรือนไม่ได้เมื่อเงินหรือนาไม่พอ ขนาดแปลก ไม่ใช่หัวเรือน — และไม่มีอะไรเปลี่ยน', () => {
  const h = threeGenerations();
  const u = () => unitOf(h.ctx, h.hh, h.girl.id)!;
  h.me.social.wealth = buildCost(h.ctx, h.me, 1) - 1;
  assert.equal(buildProblem(h.ctx, h.me, h.hh, u()), 'เงินไม่พอ');
  assert.throws(() => buildFor(h.ctx, h.me, h.hh, u()));
  assert.equal(h.girl.householdId, h.hh.id);
  h.me.social.wealth = 1000;
  h.hh.land = H.keepLand + 1;
  assert.equal(buildProblem(h.ctx, h.me, h.hh, u(), 1, 2), 'ที่นาไม่พอแบ่ง');
  assert.equal(buildProblem(h.ctx, h.me, h.hh, u(), 1, 1), undefined);
  for (const [t, l] of [[0, 0], [4, 0], [1.5, 0], [1, -1], [1, 0.5]]) assert.match(buildProblem(h.ctx, h.me, h.hh, u(), t, l) ?? '', /ไม่ถูกต้อง/);
  assert.match(buildProblem(h.ctx, h.son, h.hh, u()) ?? '', /หัวเรือน/);
});

test('ขอให้อยู่ต่อ: เลื่อนห้าปี ขอซ้ำเสียใจ เรือนแน่นหรือไม่สนิทขอไม่ได้ · ให้ไปเองก่อนคราวน้อยใจ', () => {
  const h = threeGenerations();
  const u = () => unitOf(h.ctx, h.hh, h.girl.id)!;
  const day = h.ctx.state.meta.day;
  assert.match(askStay(h.ctx, h.me, h.hh, u()), /อีก 5 ปี/);
  assert.equal(h.girl.moveOutDay, day + yearsToDays(5));
  assert.match(stayProblem(h.ctx, h.me, h.hh, u()) ?? '', /รับปาก/);
  branchYearTick(h.ctx);
  assert.equal(h.girl.householdId, h.hh.id);
  h.ctx.state.meta.day += yearsToDays(4.5);
  const love = bond(h.ctx, h.girl, h.me, 'affection');
  askStay(h.ctx, h.me, h.hh, u());
  assert.ok(bond(h.ctx, h.girl, h.me, 'affection') < love - 0.03);
  const mid = bond(h.ctx, h.girl, h.me, 'affection');
  sendAway(h.ctx, h.me, h.hh, u());
  assert.ok(bond(h.ctx, h.girl, h.me, 'affection') < mid - 0.03);
  const g = threeGenerations();
  fill(g, 10);
  assert.match(stayProblem(g.ctx, g.me, g.hh, unitOf(g.ctx, g.hh, g.girl.id)!) ?? '', /แน่น/);
});

test('เรือนแน่น: ยิ่งเกินยิ่งหนักใจ ป่วยและเสี่ยงตายมากขึ้น ไม่เกินเพดาน · พอดีเรือนไม่มีผล', () => {
  const at = (n: number) => { const h = home(); h.me.stress = 0; fill(h, n - 1); return h; };
  const cap = 8;
  assert.equal(crowdStress(at(cap).ctx, at(cap).hh), 0);
  const [a, b, c] = [9, 12, 40].map((n) => { const h = at(n); return [crowdStress(h.ctx, h.hh), crowdDeath(h.ctx, h.me)] as const; }) as [readonly [number, number], readonly [number, number], readonly [number, number]];
  assert.ok(a[0] < b[0] && b[0] < c[0] && a[1] < b[1] && b[1] < c[1]);
  assert.equal(c[0], H.stressMax);
  assert.equal(c[1], 1 + H.deathMax);
  const h = at(12);
  h.hh.retainers = { that: 0, phrai: 0, loyalty: 0.5 };
  servantsYearTick(h.ctx, h.hh.id);
  assert.ok(Math.abs(h.me.stress - crowdStress(h.ctx, h.hh)) < 1e-9);
  assert.equal(h.me.troubles![0]!.cause, 'crowded');
  let ill = 0;
  for (let i = 0; i < 300; i++) { const x = h.hh.memberIds.map((id) => h.ctx.state.characters[id]!); for (const m of x) delete m.illYear; crowdYear(h.ctx, h.hh); ill += x.filter((m) => m.illYear).length; }
  assert.ok(Math.abs(ill / 3600 - H.sickPer * 0.5) < 0.008, `ป่วย ${ill / 3600}`);
});

test('ความเสี่ยงตายรายปีคูณเรือนแน่นจริง (เพิ่มเพดานในเทสต์ให้เห็นผลชัด) และเซฟเก่าไม่โดน', () => {
  const deaths = (n: number, old: boolean) => {
    const h = home();
    const ctx: Ctx = { ...h.ctx, content: { ...content, balance: { ...content.balance, household: { ...H, deathPer: 40, deathMax: 40 } } } };
    fill(h, n);
    for (const id of h.hh.memberIds) ctx.state.characters[id]!.birthDay -= yearsToDays(30);
    if (old) h.hh.oldCrowd = true;
    mortalityYearTick(ctx);
    return Object.values(ctx.state.characters).filter((c) => c.name.startsWith('เด็ก') && !isAlive(c)).length;
  };
  const [hit, spared] = [deaths(60, false), deaths(60, true)];
  assert.ok(hit > spared * 3 + 5, `ตาย ${hit} เทียบ ${spared}`);
});

test('คำแนะนำเรื่องเรือนแน่น: เรือนใหญ่สุดแล้วไม่บอกให้ขยาย', () => {
  const h = home();
  fill(h, 30);
  addStress(h.ctx, h.me, 0.2, 'crowded');
  const fix = () => troubleText(h.ctx, h.me, h.me.troubles![0]).fix;
  assert.match(fix(), /ขยายเรือน/);
  assert.match(servantsYearTick(h.ctx, h.hh.id).join() + servantsYearTick(h.ctx, h.hh.id).join(), /ขยายเรือน/);
  h.hh.tier = HOUSE_TIERS.length;
  assert.doesNotMatch(fix(), /ขยายเรือน/);
  assert.doesNotMatch(servantsYearTick(h.ctx, h.hh.id).join(), /ขยายเรือน/);
  assert.doesNotMatch(playerView(h.ctx, text).household!.crowd!, /ขยายเรือน/);
  assert.match(worstWorry(h.ctx, h.me), /แน่นเกิน/);
});

test('เซฟ schema 9 ที่คนล้น: ทยอยแยก ไม่ย้ายหมดในปีเดียว ไม่เจอผลใหม่จนกว่าคนจะพอดีเรือน', () => {
  const h = home();
  h.hh.tier = 4;
  h.child('f', 20, h.me, 'บัว');
  for (let i = 0; i < 20; i++) { const c = h.child('m', 25 + i, h.me, `ลูก${i}`); h.couple(c, `สะใภ้${i}`, 3 + i); h.child('m', 4, c, `หลาน${i}`); }
  const old = JSON.parse(JSON.stringify(h.ctx.state)) as GameState;
  old.meta.schemaVersion = 9;
  migrate(old);
  assert.equal(old.meta.schemaVersion, CURRENT_SCHEMA);
  assert.equal(old.households[h.hh.id]!.oldCrowd, true);
  const ctx = makeCtx(old, content);
  const hh = old.households[h.hh.id]!;
  const me = old.characters[h.me.id]!;
  assert.equal(houseMembersCount(ctx, hh), 62);
  assert.equal(crowdStress(ctx, hh), H.oldStress);
  assert.equal(crowdDeath(ctx, me), 1);
  const sizes: number[] = [];
  let most = 0;
  for (let y = 0; y < 12 && crowding(ctx, hh); y++) {
    const before = houseMembersCount(ctx, hh);
    const max = leavePerYear(ctx, hh);
    const lines = branchYearTick(ctx);
    assert.ok(lines.length >= 1 && lines.length <= max);
    most = Math.max(most, before - houseMembersCount(ctx, hh));
    servantsYearTick(ctx, hh.id);
    sizes.push(houseMembersCount(ctx, hh));
  }
  assert.ok(sizes.length >= 4 && sizes.length <= 9, `ใช้ ${sizes.length} ปี: ${sizes}`);
  assert.ok(most <= 15, `ปีเดียวไป ${most} คน`);
  crowdYear(ctx, hh);
  assert.equal(hh.oldCrowd, undefined);
});

test('คนแก่ที่ไม่เหลือใครมีลูกหลานกลับมาดูแล และเด็กที่ไม่เหลือผู้ใหญ่มีญาติรับไป', () => {
  const h = threeGenerations();
  h.keeper.birthDay = h.ctx.state.meta.day - yearsToDays(24);
  sendAway(h.ctx, h.me, h.hh, unitOf(h.ctx, h.hh, h.girl.id)!);
  sendAway(h.ctx, h.me, h.hh, unitOf(h.ctx, h.hh, h.son.id)!);
  markDead(h.ctx, h.keeper, 'situation:old_age');
  settleDeath(h.ctx, h.keeper);
  assert.equal(houseMembersCount(h.ctx, h.hh), 1);
  const grown = h.child('f', 20, h.son, 'อ่ำ');
  joinHousehold(h.ctx, h.child('f', 12, h.son, 'อร'), h.ctx.state.households[h.son.householdId!]!); // อรเป็นคนอยู่ดูแลเรือนนั้น
  joinHousehold(h.ctx, grown, h.ctx.state.households[h.son.householdId!]!);
  const land = h.hh.land;
  assert.match(branchYearTick(h.ctx).join(), /อ่ำมาอยู่ดูแล/);
  assert.equal(grown.householdId, h.hh.id);
  assert.equal(h.hh.land, land, 'ไม่มีนาย้ายตามมา');

  const house = h.ctx.state.households[h.son.householdId!]!;
  joinHousehold(h.ctx, Object.values(h.ctx.state.characters).find((c) => c.name === 'อร')!, h.hh);
  for (const c of [h.son, h.sonWife]) { markDead(h.ctx, c, 'situation:old_age'); settleDeath(h.ctx, c); }
  assert.deepEqual(house.memberIds, [h.boy.id]);
  branchYearTick(h.ctx);
  assert.notEqual(h.boy.householdId, house.id);
  const head = h.ctx.state.characters[h.ctx.state.households[h.boy.householdId!]!.headId]!;
  assert.ok(isAlive(head) && head.id !== h.boy.id);
});

test('ไปเยี่ยมปีละครั้ง · ขอแรงเงินได้เฉพาะตอนขัดสน เงินมาจากเรือนนั้นจริง และรวมทุกเรือนสามปีครั้ง', () => {
  const h = threeGenerations();
  buildFor(h.ctx, h.me, h.hh, unitOf(h.ctx, h.hh, h.girl.id)!);
  sendAway(h.ctx, h.me, h.hh, unitOf(h.ctx, h.hh, h.son.id)!);
  const [a, b] = branchHouses(h.ctx, h.me) as [Household, Household];
  assert.equal(h.ctx.state.characters[a.headId]!.name, 'แก้ว');
  const love = bond(h.ctx, h.girl, h.me, 'affection');
  visitBranch(h.ctx, h.me, a);
  assert.ok(bond(h.ctx, h.girl, h.me, 'affection') > love);
  assert.match(visitProblem(h.ctx, h.me, a) ?? '', /เพิ่งไปมา/);
  assert.equal(visitProblem(h.ctx, h.me, b), undefined);
  h.girl.social.wealth = 30;
  assert.match(helpProblem(h.ctx, h.me, a) ?? '', /พอมีเงิน/);
  h.me.social.wealth = 5;
  assert.match(askBranch(h.ctx, h.me, a), / 6 ตำลึง/);
  assert.deepEqual([h.girl.social.wealth, h.me.social.wealth], [24, 11]);
  h.son.social.wealth = 500;
  assert.match(helpProblem(h.ctx, h.me, b) ?? '', /รออีก/);
  b.placeId = 'thonburi';
  assert.equal(visitProblem(h.ctx, h.me, b), 'อยู่คนละเมือง');
  addStress(h.ctx, h.me, 0.3, 'grief');
  assert.match(kinGather(h.ctx, h.me, 'งานศพ') ?? '', /แก้ว.*งานศพ/);
  assert.ok(Math.abs(h.me.stress - 0.3) < 0.05);
  assert.doesNotMatch(kinGather(h.ctx, h.me, 'งานแต่ง')!, /มั่น/);
});

test('คนในเรือนวัยทำงานหลายคนทำนาเองได้มากขึ้น — เรือนเล็กเท่าเดิม และมีเพดาน', () => {
  const base = content.balance.servants.homePlots;
  const plots = (n: number) => { const h = home(); h.hh.land = 12; for (let i = 0; i < n; i++) h.child('m', 25, h.me, `ช${i}`); return [ownPlots(h.ctx, h.hh), landHands(h.ctx, h.hh).own]; };
  assert.deepEqual(plots(3), [base, base]); // รวมผู้เล่นอายุ 60 เป็นสี่คน
  assert.deepEqual(plots(6), [base + 1, base + 1]);
  assert.deepEqual(plots(30), [base + H.handsMax, base + H.handsMax]);
});

test('เหตุการณ์ขอแยกเรือนและทะเลาะกัน: เกิดเฉพาะเรือนแน่น เล่าตามจริง และผลตรงกับที่บอก', () => {
  const crowded = () => {
    const h = threeGenerations();
    fill(h, 8);
    for (const c of [h.son, h.girl]) addStress(h.ctx, c, 0.1, 'crowded');
    h.son.moveOutDay = h.girl.moveOutDay = h.ctx.state.meta.day + 300;
    h.ctx.state.meta.day += 74;
    return h;
  };
  const calm = threeGenerations();
  for (const c of [calm.son, calm.girl]) addStress(calm.ctx, c, 0.1, 'crowded');
  assert.equal(askLeaveEvent(calm.ctx), null);
  assert.equal(crowdedQuarrelEvent(calm.ctx), null);

  for (const id of ['build', 'go', 'expand', 'wait']) {
    const h = crowded();
    const p = askLeaveEvent(h.ctx)!;
    const kin = h.ctx.state.characters[p.instance.bindings['kin']!]!;
    const v = eventView(h.ctx, p, text);
    assert.match(v.text, new RegExp(`${houseMembersCount(h.ctx, h.hh)} คน`));
    assert.equal(/ลูกเล็ก/.test(v.text), kin.id === h.son.id);
    const said = v.options.find((o) => o.id === id)!.effects!.map((e) => e.text).join(' ');
    const [money, love, size, cost] = [h.me.social.wealth, bond(h.ctx, kin, h.me, 'affection'), houseMembersCount(h.ctx, h.hh), expandHouseCost(h.ctx, h.hh)];
    const u = unitOf(h.ctx, h.hh, kin.id)!;
    chooseOption(h.ctx, p, id);
    const paid = money - h.me.social.wealth;
    if (id === 'build') assert.equal(paid, buildCost(h.ctx, h.me, 1));
    if (id === 'expand') assert.equal(paid, cost);
    assert.equal(/จ่าย/.test(said), paid > 0);
    if (paid) assert.match(said, new RegExp(`จ่าย ${paid} ตำลึง`));
    const left = id === 'build' || id === 'go';
    assert.equal(kin.householdId !== h.hh.id, left);
    if (left) assert.match(said, new RegExp(`เรือนเหลือ ${size - u.members.length}/${houseCapacity(h.ctx, h.hh)} คน`));
    if (/น้อยใจ/.test(said)) assert.ok(bond(h.ctx, kin, h.me, 'affection') < love);
    assert.equal(askLeaveEvent(h.ctx), null, 'เว้นปี');
  }

  const q = crowded();
  const pq = crowdedQuarrelEvent(q.ctx)!;
  assert.deepEqual(['kin', 'other'].map((r) => q.ctx.state.characters[pq.instance.bindings[r]!]!.name).sort(), ['มั่น', 'แก้ว']);
  assert.doesNotMatch(eventView(q.ctx, pq, text).text, /ลูกของ/); // แก้วยังไม่มีลูก
  // หลานที่ยังไม่เคยมีเรื่องกับเรามีใจตั้งต้นอยู่แล้ว ถูกว่าต้องบอกว่าแย่ลง ไม่ใช่ดีขึ้นจากศูนย์
  const s = crowded();
  for (const bind of [{ kin: s.son, other: s.girl }, { kin: s.girl, other: s.son }]) {
    const ps = prepareEvent(s.ctx, 'home.crowded_quarrel', { actor: s.me.id, kin: bind.kin.id, other: bind.other.id });
    const before = choiceSnapshot(s.ctx, ps);
    const res = choiceResult(s.ctx, ps, before, chooseOption(s.ctx, ps, 'side'), text);
    const word = (c: Character) => res.relations.find((r) => r.who.startsWith(`${c.name}รู้สึก`))!;
    assert.ok(word(bind.other).after < word(bind.other).before, bind.other.name);
    assert.ok(word(bind.kin).after > word(bind.kin).before, bind.kin.name);
  }
  const k = crowded();
  k.child('f', 5, k.girl, 'หนู');
  assert.match(eventView(k.ctx, crowdedQuarrelEvent(k.ctx)!, text).text, /ลูกของ/);
  const far = crowded();
  const p = prepareEvent(far.ctx, 'home.ask_leave', { actor: far.me.id, kin: far.girl.id }, { people: '15' as never });
  sendAway(far.ctx, far.me, far.hh, unitOf(far.ctx, far.hh, far.girl.id)!);
  assert.match(chooseOption(far.ctx, p, 'build').notes.join(), /ทำไม่ได้แล้ว/);
});

test('ข้อเล็กจากการตรวจ 0.16.0: ญาติที่ท้องหรือป่วยเล่าอีกแบบและไม่เร่งงาน · ไปวัดซ้ำในปีเดียวไม่ได้', () => {
  const told = (change: (c: Character, ctx: Ctx) => void) => {
    const h = threeGenerations();
    addStress(h.ctx, h.keeper, 0.6, 'grief');
    change(h.keeper, h.ctx);
    const p = troubledKinEvent(h.ctx)!;
    assert.equal(p.instance.bindings['kin'], h.keeper.id);
    return { text: eventView(h.ctx, p, text).text, ids: p.options.map((o) => o.id) };
  };
  assert.ok(told(() => {}).ids.includes('brush'));
  for (const [change, state] of [[(c: Character, x: Ctx) => { c.pregnantUntilDay = x.state.meta.day + 60; }, 'กำลังท้อง'], [(c: Character) => { c.illYear = 2350; }, 'ป่วย']] as const) {
    const t = told(change);
    assert.match(t.text, new RegExp(state));
    assert.doesNotMatch(t.text, /งานในมือ|\{/);
    assert.ok(!t.ids.includes('brush'));
  }
  const h = threeGenerations();
  addStress(h.ctx, h.me, 0.6, 'grief');
  const ids = () => prepareEvent(h.ctx, 'adult.heavy_heart', { actor: h.me.id }).options.map((o) => o.id);
  assert.ok(ids().includes('temple'));
  h.me.lastActs = { ease_self: h.ctx.state.meta.day - 100 };
  assert.ok(!ids().includes('temple'));
  h.me.lastActs = { ease_self: h.ctx.state.meta.day - 400 };
  assert.ok(ids().includes('temple'));
});

test('เลือกผู้สืบ: บอกว่าอยู่เรือนเดียวกันหรือคนละเรือน · ลูกที่เลือกให้อยู่ดูแลได้เป็นหัวเรือนต่อ', () => {
  const h = threeGenerations();
  setKeeper(h.ctx, h.me, h.hh, unitOf(h.ctx, h.hh, h.son.id)!);
  sendAway(h.ctx, h.me, h.hh, unitOf(h.ctx, h.hh, h.girl.id)!);
  markDead(h.ctx, h.me, 'situation:old_age');
  const fx = heirChoiceView(h.ctx, {})!.options.map((o) => [o.id, o.effects!.some((e) => /เรือนเดียวกัน/.test(e.text))] as const);
  const map = new Map(fx);
  assert.equal(map.get(h.son.id), true);
  if (map.has(h.girl.id)) assert.equal(map.get(h.girl.id), false);
  settleDeath(h.ctx, h.me);
  assert.equal(h.hh.headId, h.son.id);
  assert.equal(h.hh.keeperId, undefined);
});

test('ข้อความหน้าเรือนไม่มีช่องว่างที่ยังไม่เติม และจำนวนคนรวมกันไม่เกินคนในเรือน', () => {
  const h = threeGenerations();
  const v = playerView(h.ctx, text).household!;
  assert.deepEqual(v.families.map((f) => f.name).sort(), ['มั่นกับจัน', 'แก้วกับทอง']);
  assert.ok(v.families.reduce((n, f) => n + f.count, 0) <= v.members);
  assert.ok(v.families.every((f) => /แยกเรือนต้นปีหน้า/.test(f.note) && f.leavingSoon));
  assert.doesNotMatch(JSON.stringify(v), /undefined|NaN/);
  assert.equal(unitsOf(h.ctx, h.hh).length, 2);
});

/** ผู้เล่นอายุ 45 กับเมีย และยายมา (แม่ของเรา อายุ 65) อยู่เรือนของตัวเองคนเดียวในเมืองเดียวกัน — แบบเดียวกับที่ผู้ตรวจใช้ */
function withGran() {
  const h = home();
  const S = h.ctx.state;
  h.me.birthDay = S.meta.day - yearsToDays(45);
  const wife = h.couple(h.me, 'จัน', 20);
  const gran = h.child('f', 65, h.me, 'ยายมา');
  S.familyNodes[h.me.familyNodeId]!.childIds = [];
  S.familyNodes[gran.familyNodeId]!.fatherId = null;
  S.familyNodes[h.me.familyNodeId]!.motherId = gran.familyNodeId;
  S.familyNodes[gran.familyNodeId]!.childIds.push(h.me.familyNodeId);
  const gh = createHousehold(h.ctx, gran);
  return { ...h, wife, gran, gh };
}

test('ผู้ตรวจ B1: ไม่ดึงคนจากเรือนผู้เล่นไปดูแลคนแก่เอง และไม่เสนอลูกคนเดียวหรือคนอายุไม่ถึง 18', () => {
  const h = withGran();
  const girl = h.child('f', 16, h.me, 'แก้ว');
  branchYearTick(h.ctx);
  assert.equal(girl.householdId, h.hh.id);
  assert.deepEqual(careRequests(h.ctx, h.me), []);
  girl.birthDay -= yearsToDays(5);
  assert.deepEqual(careRequests(h.ctx, h.me), [], 'ลูกคนเดียว');
  const uncle = h.child('m', 30, h.gran, 'ปาน'); // น้องของเรา เลือกให้อยู่ดูแลเรือนเราแทนลูก
  h.couple(uncle, 'อ่อน');
  setKeeper(h.ctx, h.me, h.hh, unitOf(h.ctx, h.hh, uncle.id)!);
  assert.deepEqual(careRequests(h.ctx, h.me), [], 'ลูกคนเดียว แม้ไม่ใช่คนที่อยู่ดูแล');
  delete h.hh.keeperId;
  uncle.moveOutDay = h.ctx.state.meta.day + 9999;
  uncle.askedStay = 1;
  h.child('m', 17, h.me, 'น้อย');
  h.child('f', 19, h.me, 'บัว'); // ลูกสาวคนสุดท้อง = คนอยู่ดูแลเรือนเรา
  assert.deepEqual(careRequests(h.ctx, h.me)[0]!.options.map((o) => o.name), ['แก้ว'], 'น้อยอายุ 17 กับบัวที่อยู่ดูแลไม่อยู่ในตัวเลือก');
});

test('ส่งคนไปดูแลญาติ: เตือนเมื่อเราที่สูงวัยจะไม่เหลือคนวัยทำงาน · คนที่หมั้นไว้ไม่อยู่ในตัวเลือก', () => {
  const setup = (age: number) => { const h = withGran(); h.me.birthDay = h.ctx.state.meta.day - yearsToDays(age); h.gran.birthDay = h.ctx.state.meta.day - yearsToDays(88); const girl = h.child('f', 22, h.me, 'แก้ว'); h.child('f', 14, h.me, 'บัว'); return { ...h, girl }; };
  const warn = (h: ReturnType<typeof setup>) => playerView(h.ctx, text).household!.elders[0]!.options.find((o) => o.who === h.girl.id)!.warn;
  const old = setup(63);
  for (const c of old.hh.memberIds.map((id) => old.ctx.state.characters[id]!)) if (c.id === old.wife.id) c.birthDay = old.ctx.state.meta.day - yearsToDays(64);
  assert.match(warn(old) ?? '', /เรา.*จะไม่เหลือคนวัยทำงานอยู่ดูแล/);
  assert.equal(warn(setup(45)), undefined);
  const h = setup(45);
  h.girl.promise = { toId: h.wife.id, byId: h.me.id, madeDay: 0, weddingDay: h.ctx.state.meta.day + 100, delays: 0 };
  assert.ok(!careRequests(h.ctx, h.me).some((r) => r.options.some((o) => o.who.includes(h.girl))));
});

test('ผู้ตรวจ B2: ครอบครัวที่เลือกให้อยู่ดูแลเรือนเราไม่ถูกดึงไป และ keeperId ยังชี้คนในเรือน', () => {
  const h = withGran();
  const son = h.child('m', 25, h.me, 'มั่น');
  h.couple(son, 'ทอง', 4);
  h.child('f', 14, h.me, 'แก้ว');
  setKeeper(h.ctx, h.me, h.hh, unitOf(h.ctx, h.hh, son.id)!);
  assert.deepEqual(careRequests(h.ctx, h.me), []);
  branchYearTick(h.ctx);
  assert.equal(son.householdId, h.hh.id);
  assert.equal(h.hh.keeperId, son.id);
});

test('ผู้เล่นเลือกส่งคนไปดูแลเอง: บอกว่าใครขาดคนดูแล เป็นอะไรกับเรา ใครไปได้ · ไม่ส่งก็ไม่มีอะไรเปลี่ยน', () => {
  const setup = () => { const h = withGran(); const girl = h.child('f', 22, h.me, 'แก้ว'); h.child('f', 15, h.me, 'บัว'); return { ...h, girl }; };
  const h = setup();
  const seen = playerView(h.ctx, text).household!.elders;
  assert.equal(seen.length, 1);
  assert.match(seen[0]!.text, /ยายมา แม่ของเรา อายุ 65 ปี อยู่เรือนคนเดียว ถ้าไม่ส่งใครไป/);
  assert.match(seen[0]!.options[0]!.label, /ให้แก้วไปอยู่ดูแล/);
  assert.match(seen[0]!.options[0]!.hint, /แก้ว 22 ปี/);
  // ไม่ส่ง: ข้ามปีแล้วคนครบ ใจของแม่และลูกไม่เปลี่ยน
  const [love, size] = [bond(h.ctx, h.gran, h.me, 'affection'), h.hh.memberIds.length];
  const lines = branchYearTick(h.ctx);
  assert.deepEqual([h.hh.memberIds.length, bond(h.ctx, h.gran, h.me, 'affection'), h.gran.householdId, lines], [size, love, h.gh.id, []]);
  // ส่ง
  familyCommand(h.ctx, h.me, { act: 'care', id: seen[0]!.id, who: seen[0]!.options[0]!.who });
  assert.equal(h.girl.householdId, h.gh.id);
  assert.ok(bond(h.ctx, h.gran, h.me, 'affection') > love);
  assert.deepEqual(playerView(h.ctx, text).household!.elders, []);
  assert.throws(() => familyCommand(h.ctx, h.me, { act: 'care', id: seen[0]!.id, who: seen[0]!.options[0]!.who }), /ไม่ได้แล้ว/);
  // ครอบครัวที่มีแต่คนแก่กับเด็กไปดูแลใครไม่ได้
  const old = withGran();
  const aunt = old.child('f', 62, old.gran, 'ป้า');
  const uncle = old.couple(aunt, 'ลุง');
  old.child('f', 19, old.me, 'บัว');
  aunt.moveOutDay = 0;
  uncle.birthDay = aunt.birthDay;
  assert.deepEqual(careRequests(old.ctx, old.me), []);
  uncle.birthDay += yearsToDays(20);
  assert.deepEqual(careRequests(old.ctx, old.me)[0]!.options.map((o) => o.name), ['ป้ากับลุง']);
  // ป่วย ท้อง หรือเรือนนั้นเต็ม → ไม่เสนอ
  const ill = setup(); ill.girl.illYear = 2350;
  assert.deepEqual(careRequests(ill.ctx, ill.me), []);
  const preg = setup(); preg.girl.pregnantUntilDay = preg.ctx.state.meta.day + 60;
  assert.deepEqual(careRequests(preg.ctx, preg.me), []);
  const full = setup();
  for (let i = 0; i < 7; i++) joinHousehold(full.ctx, full.child('m', 8, full.gran, `ด${i}`), full.gh);
  assert.equal(houseMembersCount(full.ctx, full.gh), houseCapacity(full.ctx, full.gh));
  assert.deepEqual(careRequests(full.ctx, full.me), []);
});

test('รายชื่อครอบครัวเรียงตามใครไปก่อน และจำนวนที่ไปก่อนตรงกับที่แยกจริง', () => {
  const h = home();
  h.hh.tier = 4;
  h.child('f', 20, h.me, 'บัว');
  const kids = Array.from({ length: 6 }, (_, i) => { const c = h.child('m', 24 + i, h.me, `ลูก${i}`); h.couple(c, `สะใภ้${i}`, 2 + i); return c; });
  kids[0]!.moveOutDay = h.ctx.state.meta.day + yearsToDays(3);
  const next = yearStart(h.ctx, 2351);
  kids[1]!.moveOutDay = next - 30; // ถึงคราวก่อนขึ้นปี ต้องนับเข้าแถวด้วย
  const fam = playerView(h.ctx, text).household!.families;
  assert.deepEqual(fam.map((f) => f.name.split('กับ')[0]), ['ลูก5', 'ลูก4', 'ลูก3', 'ลูก2', 'ลูก1', 'ลูก0']);
  assert.deepEqual(fam.map((f) => f.leavingSoon), [true, true, false, false, false, false]);
  assert.match(fam[2]!.note, /มีอีก 2 ครอบครัวไปก่อน/);
  assert.match(fam[4]!.note, /มีอีก 4 ครอบครัวไปก่อน/);
  assert.match(fam[0]!.people, /ลูก5 29 ปี · สะใภ้5/);
  h.ctx.state.meta.day = next;
  assert.deepEqual(readyToLeave(h.ctx, h.hh).map((u) => u.root.name), ['ลูก5', 'ลูก4', 'ลูก3', 'ลูก2', 'ลูก1']);
  branchYearTick(h.ctx);
  assert.deepEqual(kids.map((c) => c.householdId !== h.hh.id), [false, false, false, false, true, true]);
});

test('ให้ไปตั้งเรือนเองไม่ได้ตอนป่วยหรือกรุงถูกล้อม และไปเยี่ยมไม่ได้ตอนถูกล้อม', () => {
  const h = threeGenerations();
  h.girl.illYear = 2350;
  const u = () => unitOf(h.ctx, h.hh, h.girl.id)!;
  assert.match(sendProblem(h.ctx, h.me, h.hh, u()) ?? '', /ป่วยหนัก/);
  assert.throws(() => sendAway(h.ctx, h.me, h.hh, u()));
  delete h.girl.illYear;
  sendAway(h.ctx, h.me, h.hh, unitOf(h.ctx, h.hh, h.son.id)!);
  const branch = branchHouses(h.ctx, h.me)[0]!;
  assert.equal(visitProblem(h.ctx, h.me, branch), undefined);
  const back = yearStart(h.ctx, 2309) + 60 - h.ctx.state.meta.day;
  h.ctx.state.meta.day += back;
  for (const c of Object.values(h.ctx.state.characters)) c.birthDay += back;
  h.hh.placeId = branch.placeId = 'ayutthaya';
  assert.match(sendProblem(h.ctx, h.me, h.hh, u()) ?? '', /ล้อม/);
  assert.match(visitProblem(h.ctx, h.me, branch) ?? '', /ล้อม/);
});

test('ผู้เล่นที่เป็นลูกหัวเรือนแยกเองเมื่อถึงวันนัด ไม่ใช่ก่อนนั้น · เมืองที่นัดไว้ถูกใช้', () => {
  const at = (due: number) => {
    const h = threeGenerations();
    h.ctx.state.meta.playerCharacterId = h.son.id;
    h.son.moveOutDay = h.ctx.state.meta.day + due;
    h.son.moveOutTown = 'thonburi';
    const lines = branchYearTick(h.ctx);
    return { moved: h.son.householdId !== h.hh.id, town: h.ctx.state.households[h.son.householdId!]!.placeId, lines };
  };
  assert.equal(at(10).moved, false);
  const gone = at(-1);
  assert.deepEqual([gone.moved, gone.town], [true, 'thonburi']);
  assert.match(gone.lines.join(), /มั่นกับจันแยกเรือน/);
});

test('แยกปีละกี่ครอบครัว: ปกติ 2 · เกินสองเท่าอย่างน้อย 3 และตามจำนวนครอบครัว', () => {
  const at = (n: number) => { const h = home(); for (let i = 0; i < n; i++) h.couple(h.child('m', 25, h.me, `ล${i}`), `ม${i}`); return leavePerYear(h.ctx, h.hh); };
  assert.deepEqual([at(3), at(7), at(8), at(28)], [2, 2, 3, 4]); // 8 คู่ = 17 คน เกินสองเท่าของ 8
});

test('เรือนของคนอื่นขยายเรือนเองโดยจ่ายเงินจริง ไม่มีเงินไม่ขยาย', () => {
  for (const [money, tier, left] of [[HOUSE_TIERS[1]!.cost + H.npcSpare, 2, H.npcSpare], [HOUSE_TIERS[1]!.cost + H.npcSpare - 1, 1, HOUSE_TIERS[1]!.cost + H.npcSpare - 1]] as const) {
    const h = home();
    fill(h, 8);
    h.ctx.state.meta.playerCharacterId = Object.values(h.ctx.state.characters).find((c) => c.name === 'เด็ก0')!.id;
    h.me.social.wealth = money;
    branchYearTick(h.ctx);
    assert.deepEqual([h.hh.tier ?? 1, h.me.social.wealth], [tier, left]);
  }
});

test('แยกเรือนแล้วไม่ได้ทาสฟรีตามเงินที่ถือ · เตือนชื่อคนสูงวัยที่จะไม่เหลือคนดูแล', () => {
  const h = home();
  const son = h.child('m', 30, h.me, 'มั่น');
  h.couple(son, 'จัน');
  h.ctx.state.meta.playerCharacterId = son.id;
  son.social.wealth = 300;
  assert.match(playerView(h.ctx, text).household!.leave!.warn ?? '', new RegExp(`^${h.me.name}จะไม่เหลือ`));
  leaveHome(h.ctx, son);
  servantsYearTick(h.ctx, son.householdId!);
  assert.equal(h.ctx.state.households[son.householdId!]!.retainers!.that, H.startSlaves);
  const k = home();
  const boy = k.child('m', 30, k.me, 'มั่น');
  k.couple(boy, 'จัน');
  k.child('f', 20, k.me, 'บัว');
  k.ctx.state.meta.playerCharacterId = boy.id;
  assert.equal(playerView(k.ctx, text).household!.leave!.warn, undefined);
});

test('คำบอกของคนอยู่ดูแลและหน้าเลือกผู้สืบตรงกับที่เกิด: ใครได้เรือน ที่นา และทาส', () => {
  const h = threeGenerations();
  h.hh.retainers = { that: 5, phrai: 0, loyalty: 0.5 };
  const hint = (id: string) => playerView(h.ctx, text).household!.families.find((f) => f.id === id)!.actions.find((a) => a.id === 'keep')!.hint;
  assert.match(hint(h.son.id), /เรือน ที่นา และบ่าวทาสของเรือนนี้เป็นของมั่นต่อเมื่อเราสิ้น/);
  assert.match(hint(h.girl.id), /ไม่ได้สืบเรือนนี้/);
  setKeeper(h.ctx, h.me, h.hh, unitOf(h.ctx, h.hh, h.son.id)!);
  sendAway(h.ctx, h.me, h.hh, unitOf(h.ctx, h.hh, h.girl.id)!);
  joinHousehold(h.ctx, h.keeper, h.ctx.state.households[h.girl.householdId!]!); // ลูกสาวอีกคนไปอยู่เรือนอื่น
  markDead(h.ctx, h.me, 'situation:old_age');
  const opts = heirChoiceView(h.ctx, text)!.options;
  const say = (id: string) => opts.find((o) => o.id === id)!.effects!.map((e) => e.text).join(' ');
  assert.match(say(h.keeper.id), /ที่นา 6 แปลง ทาส 5 คนของเรือนนี้ไม่ตามไป/);
  assert.doesNotMatch(say(h.son.id), /ไม่ตามไป/);
  settleDeath(h.ctx, h.me);
  assert.deepEqual([h.hh.headId, h.hh.land, h.hh.retainers!.that], [h.son.id, 6, 5]);
});

test('รอขอเงินบอกเรื่องเงิน ไม่ใช่เรื่องไปเยี่ยม · ลูกชายที่ไปอยู่เรือนเมียยังไปเยี่ยมได้ · คนท้องหรือป่วยไม่ถูกเล่าว่าทะเลาะ', () => {
  const h = threeGenerations();
  const boy = h.child('m', 22, h.me, 'ปาน');
  createHousehold(h.ctx, boy);
  assert.deepEqual(branchHouses(h.ctx, h.me).map((x) => x.headId), [boy.id]);
  const b = branchHouses(h.ctx, h.me)[0]!;
  h.me.social.wealth = 0;
  boy.social.wealth = 100;
  askBranch(h.ctx, h.me, b);
  assert.match(helpProblem(h.ctx, h.me, b) ?? '', /^เพิ่งได้เงินช่วย.*รออีกราว/);
  for (const weak of [(c: Character, x: Ctx) => { c.illYear = 2350; void x; }, (c: Character, x: Ctx) => { c.pregnantUntilDay = x.state.meta.day + 60; }]) {
    const q = threeGenerations();
    fill(q, 8);
    for (const c of [q.son, q.girl]) addStress(q.ctx, c, 0.1, 'crowded');
    weak(q.girl, q.ctx);
    assert.equal(crowdedQuarrelEvent(q.ctx), null);
  }
});
