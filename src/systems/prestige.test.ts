// บารมีจากทั้งตระกูล (docs/design-era-life.md ข้อ ง): ญาติให้เท่าไร เสียเท่าไร ขึ้นหลวงครั้งละคน และที่มาบวกกันได้เท่ายอดจริง
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { yearsToDays } from '../core/calendar';
import { isAlive, makeCtx, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { Character } from '../core/types';
import { dynastyView, eventView } from '../engine/views';
import { loadContent } from '../simcompetent';
import { applyCareer, postOf } from './career';
import { chooseOption, prepareEvent } from './events';
import { createHousehold, emptyState, joinHousehold, marry, spawnCharacter } from './factory';
import { markDead, performHandover } from './handover';
import { addPrestige, dynastyOf, kinFall, kinName, kinNear, kinPrestigeYearTick, kinRows } from './prestige';
import { bootstrapScenario } from './scenario';
import { luangPost, sonCareerYearTick } from './sonCareer';

const content = loadContent();
const text = JSON.parse(readFileSync('public/content/text.th.json', 'utf8')) as Record<string, string>;
const K = content.balance.kinPrestige;
const near = (a: number, b: number, why = '') => assert.ok(Math.abs(a - b) < 1e-9, `${why} ${a} ≠ ${b}`);

interface Clan { ctx: Ctx; me: Character; add: (name: string, o?: { sex?: 'm' | 'f'; age?: number; father?: Character }) => Character; serve: (c: Character, rank: number, dept?: string) => Character }
/** ผู้เล่นชาย 45 มีพ่อที่ตายแล้วและปู่ที่ตายแล้ว ไม่มีใครอื่น */
function clan(year = 2360): Clan & { father: Character; grandpa: Character } {
  const ctx = makeCtx(emptyState(5), structuredClone(content));
  const me = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day = yearStart(ctx, year);
  for (const c of Object.values(S.characters)) if (c !== me) { markDead(ctx, c, 'situation:old_age'); c.householdId = null; }
  S.households = {};
  me.householdId = null;
  me.birthDay = S.meta.day - yearsToDays(45);
  me.social.wealth = 500;
  delete me.office;
  const root = S.familyNodes[me.familyNodeId]!;
  root.childIds = []; root.spouseIds = []; root.fatherId = null; root.motherId = null; root.birthYear = year - 45;
  const hh = createHousehold(ctx, me);
  hh.placeId = 'bangkok';
  const add: Clan['add'] = (name, o = {}) => {
    const c = spawnCharacter(ctx, { name, sex: o.sex ?? 'm', birthYear: year - (o.age ?? 40), estate: 'noble', dynastyId: me.dynastyId, householdId: null });
    joinHousehold(ctx, c, hh);
    c.skills = {};
    if (o.father) link(ctx, c, o.father);
    return c;
  };
  const grandpa = add('ปู่', { age: 95 });
  const father = add('พ่อ', { age: 70, father: grandpa });
  link(ctx, me, father);
  for (const c of [grandpa, father]) markDead(ctx, c, 'situation:old_age');
  const serve: Clan['serve'] = (c, rank, dept = 'royal_scholars') => {
    const post = ctx.content.offices.departments.find((d) => d.id === dept)!.posts.find((p) => p.rank === rank)!;
    c.office = { postId: post.id, deptId: dept, favor: 0.5, sinceDay: S.meta.day - yearsToDays(20) };
    c.marks = { ...c.marks, 'raise:office': S.meta.day };
    c.serviceYears = 20;
    return c;
  };
  dynastyOf(ctx, me)!.prestige = 10;
  delete dynastyOf(ctx, me)!.prestigeLog;
  return { ctx, me, add, serve, father, grandpa };
}
function link(ctx: Ctx, kid: Character, father: Character): void {
  ctx.state.familyNodes[father.familyNodeId]!.childIds.push(kid.familyNodeId);
  ctx.state.familyNodes[kid.familyNodeId]!.fatherId = father.familyNodeId;
}
const luck = (ctx: Ctx, f: (p: number) => boolean) => { ctx.rng.chance = f; };

test('ความใกล้: พี่น้องและลูกเต็ม หลานและอา 0.6 ลูกพี่ลูกน้องกับเขย 0.3 คนนอกไม่นับ', () => {
  const g = clan();
  const brother = g.add('คง', { age: 40, father: g.father });
  const uncle = g.add('ทอง', { age: 60, father: g.grandpa });
  const daughter = g.add('แก้ว', { sex: 'f', age: 22, father: g.me });
  const groom = g.add('มั่น', { age: 25 });
  marry(g.ctx, daughter, groom);
  const rows: Array<[Character, number, RegExp]> = [
    [brother, K.near[0], /^น้องชาย\(คง\)$/], [daughter, K.near[0], /แก้ว/], [g.add('อิน', { age: 15, father: brother }), K.near[1], /^หลานชาย\(อิน\)$/],
    [uncle, K.near[1], /^อา\(ทอง\)$/], [g.add('พูน', { age: 30, father: uncle }), K.near[2], /^ลูกพี่ลูกน้อง\(พูน\)$/], [groom, K.near[2], /^เขย\(/],
  ];
  for (const [c, n, word] of rows) { assert.equal(kinNear(g.ctx, g.me, c)?.near, n, c.name); assert.match(kinName(g.ctx, g.me, c), word); }
  assert.equal(kinNear(g.ctx, g.me, g.add('ไกล')), undefined);
});

test('ปีละเท่าไร: นับสามคนแรก รวมไม่เกินเพดาน เกิน 60 ได้ครึ่ง ไม่นับตัวที่เล่น ผู้หญิงที่ไม่มีตำแหน่งไม่นับ', () => {
  const g = clan();
  g.serve(g.me, 3);
  g.add('แก้ว', { sex: 'f', father: g.father });
  const kin = ['ก', 'ข', 'ค', 'ง'].map((n, i) => g.serve(g.add(n, { father: g.father }), i ? 1 : 2));
  assert.deepEqual(kinRows(g.ctx, g.me).map((r) => +r.perYear.toFixed(3)), [K.perYear[2], K.perYear[1], K.perYear[1], 0]);
  const dyn = dynastyOf(g.ctx, g.me)!;
  kinPrestigeYearTick(g.ctx);
  near(dyn.prestige, 10 + K.perYear[2]! + 2 * K.perYear[1]!);
  for (const c of kin) g.serve(c, 4);
  near(kinRows(g.ctx, g.me).reduce((n, r) => n + r.perYear, 0), K.cap);
  dyn.prestige = K.halfAbove + 1;
  near(kinRows(g.ctx, g.me).reduce((n, r) => n + r.perYear, 0), K.cap / 2);
});

test('บันทึกบอกชื่อคนที่ให้มากที่สุดเมื่อมากพอให้รู้สึก ปีละไม่เกินหนึ่งบรรทัด', () => {
  const g = clan();
  g.serve(g.add('ก', { father: g.father }), 1);
  assert.equal(kinPrestigeYearTick(g.ctx), undefined);
  g.serve(g.add('ข', { father: g.father }), 3);
  assert.match(kinPrestigeYearTick(g.ctx)!, /น้องชาย\(ข\).*บารมี \+0\.6$/);
});

test('ญาติต้องโทษ: ตามความใกล้ รวมไม่เกินเพดานต่อปี ไม่ต่ำกว่าศูนย์ ปีใหม่นับใหม่', () => {
  const g = clan();
  const brother = g.serve(g.add('คง', { father: g.father }), 3);
  const cousin = g.add('พูน', { father: g.add('ทอง', { age: 60, father: g.grandpa }) });
  const dyn = dynastyOf(g.ctx, g.me)!;
  near(kinFall(g.ctx, cousin, 'removed'), K.removed * K.near[2]);
  near(kinFall(g.ctx, brother, 'trial'), K.lossCap - K.removed * K.near[2]);
  assert.equal(kinFall(g.ctx, brother, 'removed'), 0);
  near(dyn.prestige, 10 - K.lossCap);
  g.ctx.state.meta.day = yearStart(g.ctx, 2361);
  dyn.prestige = 0.5;
  near(kinFall(g.ctx, brother, 'removed'), 0.5);
  assert.equal(dyn.prestige, 0);
});

test('ขึ้นขั้นสามได้ครั้งละคน ต้องวิชาถึง รับราชการนานพอ และไม่เพิ่งต้องโทษ', () => {
  const g = clan();
  const a = g.serve(g.add('ก', { father: g.father }), 2);
  const b = g.serve(g.add('ข', { father: g.father }), 2);
  for (const c of [a, b]) c.skills = { literacy: 90 };
  assert.ok(luangPost(g.ctx, a) && luangPost(g.ctx, b));
  a.marks!['office:blamed'] = g.ctx.state.meta.day - 365;
  assert.equal(luangPost(g.ctx, a), undefined, 'เพิ่งต้องโทษ');
  delete a.marks!['office:blamed'];
  a.serviceYears = K.luang.years - 1;
  assert.equal(luangPost(g.ctx, a), undefined, 'ยังรับราชการไม่นานพอ');
  a.serviceYears = 20;
  // กองตระเวน: ขั้นสามคือเจ้ากรม → ย้ายไปกรมที่วิชาถึง ไม่มีวิชาอื่นก็อยู่ที่เดิม
  const guard = g.serve(g.add('ค', { father: g.father }), 2, 'patrol');
  guard.skills = { combat: 90 };
  assert.equal(luangPost(g.ctx, guard), undefined);
  guard.skills = { combat: 90, literacy: K.luang.skill };
  assert.equal(luangPost(g.ctx, guard)!.dept.id, 'royal_scholars');
  delete guard.office;
  luck(g.ctx, (p) => p === K.luang.chance);
  const { lines, events } = sonCareerYearTick(g.ctx);
  assert.deepEqual([a, b].map((c) => postOf(g.ctx, c)!.rank).sort(), [2, 3]);
  assert.deepEqual(events.map((e) => e.event), ['kin.raised']);
  assert.ok(lines.length);
  for (let i = 0; i < 20; i++) { g.ctx.state.meta.day += 366; sonCareerYearTick(g.ctx); }
  assert.ok([a, b].filter((c) => (postOf(g.ctx, c)?.rank ?? 0) >= 3).length === 1 && [a, b].every((c) => (postOf(g.ctx, c)?.rank ?? 0) <= 3));
});

test('ตำแหน่งที่มีคนเดียว: ผู้เล่นขึ้นถึงเมื่อไร ญาติขอพักให้ ไม่มีสองคนในที่เดียว', () => {
  const g = clan();
  const brother = g.serve(g.add('คง', { father: g.father }), 3, 'royal_treasury');
  g.serve(g.me, 2, 'royal_treasury');
  const lines = applyCareer(g.ctx, g.me, 'promote');
  assert.equal(postOf(g.ctx, g.me)!.rank, 3);
  assert.equal(brother.office, undefined);
  assert.ok(lines.some((l) => l.includes('คงขอออกจากตำแหน่ง')), lines.join('|'));
});

test('ผัวของตัวที่เล่น: ได้เลื่อนตระกูลได้หน้า ถูกลดเสียเท่ากัน ไม่มีตำแหน่งแล้วไม่ขยับ และปุ่มบอกไว้ก่อน', () => {
  const start = (rank?: number) => {
    const g = clan();
    const me = g.add('แก้ว', { sex: 'f', father: g.father });
    const him = g.add('มั่น');
    him.dynastyId = null; // เขยคนนอก
    marry(g.ctx, me, him);
    g.ctx.state.meta.playerCharacterId = me.id;
    if (rank !== undefined) g.serve(him, rank);
    return { ctx: g.ctx, him, dyn: dynastyOf(g.ctx, me)!, ask: (id: string) => prepareEvent(g.ctx, id, { actor: me.id, spouse: him.id }) };
  };
  const step = content.balance.raising.office.prestige * K.near[0];
  const fame = (g: ReturnType<typeof start>, p: ReturnType<typeof g.ask>, id: string) =>
    eventView(g.ctx, p, text).options.find((o) => o.id === id)!.effects!.map((e) => e.text).filter((t) => t.startsWith('บารมีตระกูล'));
  // เลขบนปุ่ม = เลขที่ได้จริง ทั้งตอนเลื่อน ลดขั้น และถูกถอด
  const up = start(1);
  const news = up.ask('husband.promoted');
  assert.deepEqual([fame(up, news, 'quiet'), fame(up, news, 'decline')], [[`บารมีตระกูล +${step}`], []]);
  chooseOption(up.ctx, news, 'quiet');
  assert.equal(postOf(up.ctx, up.him)!.rank, 2);
  near(up.dyn.prestige, 10 + step);
  assert.match(up.dyn.prestigeLog!.recent[0]!.what!, /^ผัว\(มั่น\)ได้เป็น/);
  for (const [rank, loss] of [[2, step], [0, K.removed * K.near[0]]] as const) {
    const down = start(rank);
    const blame = down.ask('husband.punished');
    assert.deepEqual(fame(down, blame, 'accept'), [`บารมีตระกูล −${loss}`]);
    chooseOption(down.ctx, blame, 'accept');
    near(down.dyn.prestige, 10 - loss);
  }
  // เรื่องค้างไว้จนเขาออกจากราชการไปแล้ว
  for (const [id, option] of [['husband.promoted', 'quiet'], ['husband.punished', 'accept']] as const) {
    const gone = start();
    chooseOption(gone.ctx, gone.ask(id), option);
    assert.equal(gone.dyn.prestige, 10, id);
  }
});

test('คดีหลังผลัดแผ่นดิน: เฉพาะญาติขั้นสามขึ้นไปและปีถัดจากผลัดแผ่นดิน บทบอกยุคตรง', () => {
  for (const [year, word] of [[2368, 'ผลัดแผ่นดิน'], [2476, 'เปลี่ยนการปกครอง'], [2380, '']] as const) {
    const g = clan(year);
    const c = g.serve(g.add('คง', { father: g.father }), 3);
    const low = g.serve(g.add('ต่ำ', { father: g.father }), 2);
    luck(g.ctx, (p) => p === K.trialChance);
    const { events } = sonCareerYearTick(g.ctx);
    assert.equal(events.length, word ? 1 : 0, String(year));
    assert.ok(low.office);
    if (!word) continue;
    assert.equal(c.office, undefined);
    near(dynastyOf(g.ctx, g.me)!.prestige, 10 - K.trial);
    const n = events[0]!;
    const v = eventView(g.ctx, prepareEvent(g.ctx, n.event, n.bindings, n.vars), text);
    assert.match(v.text, new RegExp(word));
    assert.doesNotMatch(v.text, /[{}]|undefined/);
  }
});

test('เรื่องของญาติ: ทุกบทกรอกคำครบ ทั้งอยู่เรือนเดียวกันและคนละเรือน และช่วยแล้วพ้นโทษจริง', () => {
  for (const home of [true, false]) for (const [id, vars] of [['kin.raised', {}], ['kin.case', { upheaval: 'หลังผลัดแผ่นดิน' }]] as const) {
    const g = clan();
    const kin = g.serve(g.add('คง', { father: g.father }), 3);
    if (!home) createHousehold(g.ctx, kin), joinHousehold(g.ctx, kin, createHousehold(g.ctx, kin));
    if (id === 'kin.case') applyCareer(g.ctx, kin, 'remove');
    const p = prepareEvent(g.ctx, id, { actor: g.me.id, kinsman: kin.id }, { tie: 'kin:younger_brother', post: 'หลวงคง', ...vars } as never);
    const v = eventView(g.ctx, p, text);
    assert.match(v.text, /น้องชาย\(คง\)/);
    assert.doesNotMatch(v.text, /[{}]|undefined/);
    if (id === 'kin.case') { assert.ok(kin.disgrace); chooseOption(g.ctx, p, 'help'); assert.ok(!kin.disgrace); }
  }
});

test('ที่มา: บวกกันได้เท่าที่เปลี่ยนจริง เก็บสิบสองรายการ เรื่องประจำปีไม่ดันเรื่องอื่นตก เปลี่ยนรุ่นแล้วเริ่มนับใหม่', () => {
  const g = clan();
  const dyn = dynastyOf(g.ctx, g.me)!;
  const heir = g.add('ลูก', { age: 20, father: g.me });
  addPrestige(g.ctx, dyn, 3, 'post', 'ได้เป็นหลวง');
  for (let i = 0; i < 30; i++) { g.ctx.state.meta.day += 366; addPrestige(g.ctx, dyn, 0.1, 'skill', 'วิชาของเรา', true); addPrestige(g.ctx, dyn, i % 5 ? 0 : -1, 'deed', `เรื่อง ${i}`); }
  const sum = () => Object.values(dyn.prestigeLog!.sum).reduce((a, b) => a + b, 0);
  near(dyn.prestige, 10 + sum());
  assert.ok(dyn.prestigeLog!.recent.some((r) => r.what === 'ได้เป็นหลวง'));
  for (let i = 0; i < 20; i++) addPrestige(g.ctx, dyn, 1, 'deed', `อีก ${i}`);
  assert.equal(dyn.prestigeLog!.recent.length, K.recent);
  const before = dyn.prestige;
  markDead(g.ctx, g.me, 'situation:old_age');
  performHandover(g.ctx, g.me.id, heir.id);
  assert.equal(dyn.prestigeLog!.since, yearOf(g.ctx, g.ctx.state.meta.day));
  assert.ok(dyn.prestigeLog!.sum.decay! < 0 && !dyn.prestigeLog!.sum.post);
  near(dyn.prestige, before + sum());
});

test('เซฟเก่าไม่มีที่มา: เปิดดูได้ บารมีไม่กระโดด และคนที่ไม่ได้รับราชการก็ดูได้', () => {
  const g = clan();
  g.me.social.estate = 'phrai_som';
  const v = dynastyView(g.ctx, text);
  assert.deepEqual([v.prestige, v.fame.year, v.fame.since, v.fame.sums, v.fame.kin], [10, null, null, [], []]);
  assert.match(v.fame.decay, /20%/);
  g.serve(g.add('คง', { father: g.father }), 2);
  kinPrestigeYearTick(g.ctx);
  const w = dynastyView(g.ctx, text).fame;
  assert.equal(w.kin.length, 1);
  assert.match(w.thisYear[0]!.text, /^น้องชาย\(คง\)เป็น/);
  assert.equal(w.thisYear[0]!.amount, `+${K.perYear[2]}`);
  assert.ok(isAlive(g.me));
});
