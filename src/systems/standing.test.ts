// ฐานะของคนต่อคน และเมียที่เคยเป็นทาสขอลาหรือหนี (PLAN 19a, issue 8)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ageOf, makeCtx, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { Character } from '../core/types';
import { eventView, inspectView } from '../engine/views';
import { loadContent } from '../simcompetent';
import { chooseOption, prepareEvent } from './events';
import { emptyState, spawnCharacter, wed } from './factory';
import { raisedFromSlave } from './facts';
import { takeSlaveConcubine } from './interactions';
import { leavingCauses, raisedWifeEvent } from './raisedWife';
import { capitalAt } from './places';
import { bootstrapScenario } from './scenario';
import { standing } from './standing';
import { adjustBond, bond } from './will';
import { divorceEvent, jealousyEvent, takeMinorWife } from './wives';

const content = loadContent();
const text = JSON.parse(readFileSync('public/content/text.th.json', 'utf8')) as Record<string, string>;
const adult = (ctx: Ctx, sex: 'm' | 'f', age: number, estate: Character['social']['estate'] = 'phrai_luang') => {
  const c = spawnCharacter(ctx, { name: `${sex}${age}`, sex, birthYear: yearOf(ctx, ctx.state.meta.day) - age, estate });
  c.birthDay = ctx.state.meta.day - age * 365 - 60;
  return c;
};

/** ผู้เล่นชาย เมียหลวง และเมียที่เคยเป็นทาส */
function home(seed = 1, year = 2340): { ctx: Ctx; me: Character; first: Character; wife: Character } {
  const ctx = makeCtx(emptyState(seed), content);
  bootstrapScenario(ctx);
  ctx.state.meta.day = yearStart(ctx, year) + 30;
  for (const h of Object.values(ctx.state.households)) h.placeId = capitalAt(ctx);
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId]!;
  me.sex = 'm'; me.birthDay = ctx.state.meta.day - 40 * 365; me.social.wealth = 100; me.social.estate = 'phrai_luang';
  const hh = ctx.state.households[me.householdId!]!;
  hh.headId = me.id; hh.retainers = { that: 3, phrai: 0 } as never;
  const first = adult(ctx, 'f', 38);
  wed(ctx, me, first);
  if (first.householdId !== me.householdId) { hh.memberIds.push(first.id); first.householdId = hh.id; }
  const wife = adult(ctx, 'f', 26, 'that');
  takeMinorWife(ctx, me, wife);
  wife.raisedBy = me.id;
  return { ctx, me, first, wife };
}
const cold = (ctx: Ctx, w: Character, me: Character) => adjustBond(ctx, w, me, 'affection', -5);
/** ลองพันครั้งจากสภาพเดียวกัน → สัดส่วนที่เกิด */
function rate(make: () => { ctx: Ctx; run: () => unknown }, n = 1500): number {
  const { ctx, run } = make();
  const before = structuredClone(ctx.state);
  let hits = 0;
  for (let i = 0; i < n; i++) {
    if (run()) hits++;
    ctx.state = structuredClone(before) as never;
  }
  return hits / n;
}

test('ฐานะมาจากข้อเท็จจริง และเปลี่ยนตามข้อเท็จจริงทันที', () => {
  const { ctx, me, first, wife } = home();
  const s = () => standing(ctx, wife, me);
  assert.ok(s().voice < standing(ctx, first, me).voice);
  const bound = s();
  assert.ok(bound.facts.some((f) => f.text.includes('ค่าตัว')));
  wife.social.estate = 'phrai_som';
  assert.ok(s().voice > bound.voice, 'พ้นค่าตัวแล้วพูดได้มากขึ้น');
  assert.ok(raisedFromSlave(ctx, wife, me), 'ยังเป็นคนที่เคยเป็นทาส');
  const before = s();
  const kid = adult(ctx, 'm', 4);
  Object.assign(ctx.state.familyNodes[kid.familyNodeId]!, { motherId: wife.familyNodeId, fatherId: me.familyNodeId });
  for (const n of [wife, me]) ctx.state.familyNodes[n.familyNodeId]!.childIds.push(kid.familyNodeId);
  assert.ok(s().voice > before.voice && s().away < before.away, 'มีลูกด้วยกัน: เสียงดังขึ้น ไปยากขึ้น');
  const away = s().away;
  const mum = adult(ctx, 'f', 50);
  ctx.state.familyNodes[wife.familyNodeId]!.motherId = mum.familyNodeId;
  mum.householdId = 'hh_else' as never;
  assert.ok(s().away > away, 'มีเรือนแม่ให้ไป');
  mum.deathDay = ctx.state.meta.day;
  assert.equal(s().away, away, 'แม่ตายแล้วไม่นับ');
  assert.ok(!JSON.stringify(ctx.state).includes('"voice"'), 'ไม่เก็บลงเซฟ');
});

test('ใจต่ำอย่างเดียวไม่พอ ต้องมีเหตุ และมีเหตุแล้วยังยากกว่าเมียที่เป็นไท', () => {
  const at = (mood: (h: ReturnType<typeof home>) => void, run: (ctx: Ctx) => unknown) => rate(() => { const h = home(); mood(h); return { ctx: h.ctx, run: () => run(h.ctx) }; });
  const none = at(({ ctx, me, wife }) => cold(ctx, wife, me), raisedWifeEvent);
  assert.equal(none, 0, 'เพิ่งแต่งไม่นาน ไม่มีเหตุ');
  const sidelined = ({ ctx, me, wife }: ReturnType<typeof home>) => {
    cold(ctx, wife, me);
    wife.marriedDay = ctx.state.meta.day - 6 * 365;
    wife.stress = 0.95;
    me.seen = { [`marriage.wife_jealousy_slave.principal@${wife.id}`]: 1 };
  };
  const leaving = at(sidelined, raisedWifeEvent);
  const asEqual = at(({ ctx, me, first }) => cold(ctx, first, me), divorceEvent);
  assert.ok(leaving > 0.02, String(leaving));
  assert.ok(leaving < asEqual / 2, `${leaving} ต้องต่ำกว่าครึ่งของ ${asEqual}`);
  assert.equal(at((h) => { sidelined(h); adjustBond(h.ctx, h.wife, h.me, 'affection', 2); }, raisedWifeEvent), 0, 'ยังผูกพัน = ไม่ขอ');
  assert.equal(at(sidelined, divorceEvent), 0, 'ไม่มาทางขอหย่า');
  assert.equal(at((h) => { sidelined(h); h.wife.pregnancy = { dueDay: h.ctx.state.meta.day + 90 } as never; }, raisedWifeEvent), 0);
});

test('เหตุอ่านจากสิ่งที่เกิดจริง และแก้แล้วหาย', () => {
  const { ctx, me, wife } = home();
  assert.deepEqual(leavingCauses(ctx, me, wife), []);
  wife.marriedDay = ctx.state.meta.day - 5 * 365;
  assert.deepEqual(leavingCauses(ctx, me, wife), ['neglected']);
  me.lastActs = { [`visit@${wife.id}`]: ctx.state.meta.day - 100 } as never;
  assert.deepEqual(leavingCauses(ctx, me, wife), [], 'ไปหาแล้ว');
  me.seen = { [`marriage.wife_jealousy_slave.ignore@${wife.id}`]: 1 };
  assert.deepEqual(leavingCauses(ctx, me, wife), ['bullied']);
  me.seen[`slavewife.beg.mend@${wife.id}`] = 1;
  assert.deepEqual(leavingCauses(ctx, me, wife), []);
  wife.stress = 0.95;
  assert.deepEqual(leavingCauses(ctx, me, wife), ['heavy']);
});

test('เลิกทาสแล้ว (2448) ไม่มีเรื่องขอลาหรือหนี ใช้ทางหย่าเหมือนคนอื่น', () => {
  const { ctx, me, wife } = home(2, 2450);
  wife.social.estate = 'phrai_som';
  cold(ctx, wife, me); wife.stress = 0.95; wife.marriedDay = ctx.state.meta.day - 6 * 365;
  let divorced = 0;
  for (let i = 0; i < 400; i++) { assert.equal(raisedWifeEvent(ctx), null); if (divorceEvent(ctx)?.instance.bindings['spouse'] === wife.id) divorced++; }
  assert.ok(divorced > 0);
  assert.ok(!standing(ctx, wife, me).facts.some((f) => f.text.includes('ทาส') || f.text.includes('ค่าตัว')));
  assert.throws(() => takeSlaveConcubine(ctx, me));
});

test('แต่ละทางให้ผลต่างกัน ตรงกับที่บอกไว้ก่อนเลือก และต่างจากหย่า', () => {
  const child = (h: ReturnType<typeof home>, age: number) => {
    const k = adult(h.ctx, 'f', age);
    k.name = `ลูก${age}`;
    Object.assign(h.ctx.state.familyNodes[k.familyNodeId]!, { motherId: h.wife.familyNodeId, fatherId: h.me.familyNodeId });
    for (const n of [h.wife, h.me]) h.ctx.state.familyNodes[n.familyNodeId]!.childIds.push(k.familyNodeId);
    k.householdId = h.me.householdId; h.ctx.state.households[h.me.householdId!]!.memberIds.push(k.id);
    return k;
  };
  const beg = (h: ReturnType<typeof home>) => prepareEvent(h.ctx, 'slavewife.beg', { actor: h.me.id, spouse: h.wife.id }, { tell: 'neglected' } as never);
  // ไม่มีลูก: ให้หาค่าตัวมาส่งได้
  let h = home();
  let p = beg(h);
  assert.deepEqual(p.options.map((o) => o.id), ['release', 'redeem', 'mend', 'refuse']);
  let v = eventView(h.ctx, p, text);
  assert.ok(v.footing?.includes('ค่าตัว') && v.text.includes('ขอลา') && !v.text.includes('หย่า'));
  const eff = (id: string) => v.options.find((o) => o.id === id)!.effects!.map((e) => `${e.text}${e.fail?.map((f) => f.text).join() ?? ''}`).join(' · ');
  assert.ok(eff('release').includes('พ้นค่าตัว') && eff('release').includes('ออกจากเรือน'));
  assert.ok(eff('redeem').includes(String(content.balance.servants.slavePrice)));
  const purse = h.me.social.wealth;
  chooseOption(h.ctx, p, 'release');
  assert.equal(h.wife.social.estate, 'phrai_som');
  assert.notEqual(h.wife.householdId, h.me.householdId);
  assert.equal(h.me.social.wealth, purse, 'ไม่มีการแบ่งทรัพย์แบบหย่า');
  assert.ok(!h.ctx.state.familyNodes[h.me.familyNodeId]!.spouseIds.includes(h.wife.familyNodeId));
  // ขอให้อยู่ต่อ: นางตอบตามเหตุจริงของนาง
  h = home(); p = beg(h);
  assert.ok(text[chooseOption(h.ctx, p, 'mend').outcome!.textKey!]!.includes('ไม่มีใครเดินมาหา'));
  // มีลูก: ไม่มีทางเรียกค่าตัว · ลูกเล็กไปกับแม่ได้ ลูกโตอยู่กับพ่อและน้อยใจ
  h = home();
  const small = child(h, 3), big = child(h, 11);
  p = beg(h); v = eventView(h.ctx, p, text);
  assert.deepEqual(p.options.map((o) => o.id), ['release', 'release_child', 'mend', 'refuse']);
  assert.ok(eff('release_child').includes('ลูก3ไปกับแม่') && eff('release_child').includes('ลูก11อยู่กับพ่อ') && eff('release_child').includes('ลูก11น้อยใจ'));
  const felt = bond(h.ctx, big, h.me, 'affection');
  chooseOption(h.ctx, p, 'release_child');
  assert.equal(small.householdId, h.wife.householdId);
  assert.equal(big.householdId, h.me.householdId);
  assert.ok(bond(h.ctx, big, h.me, 'affection') < felt);
  // ไม่ให้ไป / แก้เหตุ: นางยังอยู่ ใจไปคนละทาง
  for (const [id, up] of [['refuse', false], ['mend', true]] as const) {
    h = home(); p = beg(h);
    adjustBond(h.ctx, h.wife, h.me, 'affection', -0.3);
    const was = bond(h.ctx, h.wife, h.me, 'affection');
    chooseOption(h.ctx, p, id);
    assert.equal(h.wife.householdId, h.me.householdId);
    assert.equal(bond(h.ctx, h.wife, h.me, 'affection') > was, up);
  }
});

test('หนี: ตามได้เฉพาะคนที่ยังมีค่าตัว อาจไม่ได้คืน และเคยปฏิเสธแล้วบทเล่าตามจริง', () => {
  const fled = (h: ReturnType<typeof home>) => prepareEvent(h.ctx, 'slavewife.fled', { actor: h.me.id, spouse: h.wife.id }, { tell: 'bullied' } as never);
  let h = home();
  assert.ok(fled(h).options.some((o) => o.id === 'search'));
  h.wife.social.estate = 'phrai_som';
  assert.ok(!fled(h).options.some((o) => o.id === 'search'), 'พ้นค่าตัวแล้วไม่มีสิทธิ์ตาม');
  h.me.seen = { [`slavewife.beg@${h.wife.id}`]: 1 };
  assert.equal(fled(h).instance.textKey, 'event.raised_wife_fled.refused');
  let back = 0, gone = 0;
  for (let seed = 1; seed <= 24; seed++) {
    h = home(seed);
    const p = fled(h);
    chooseOption(h.ctx, p, 'search');
    if (h.wife.householdId === h.me.householdId) back++; else { gone++; assert.ok(!h.ctx.state.familyNodes[h.wife.familyNodeId]!.spouseIds.length); }
  }
  assert.ok(back > 0 && gone > 0, `${back}/${gone}`);
});

test('ถูกปฏิเสธแล้วครั้งต่อไปหนี และไม่ถามถี่', () => {
  const h = home();
  cold(h.ctx, h.wife, h.me); h.wife.stress = 0.95; h.wife.marriedDay = h.ctx.state.meta.day - 9 * 365;
  h.me.seen = { [`slavewife.beg.refuse@${h.wife.id}`]: 1 };
  let got = null as ReturnType<typeof raisedWifeEvent>;
  for (let i = 0; i < 400 && !got; i++) got = raisedWifeEvent(h.ctx);
  assert.equal(got?.def.id, 'slavewife.fled');
  for (let i = 0; i < 400; i++) assert.equal(raisedWifeEvent(h.ctx), null, 'เว้นปี');
});

test('เมียที่เคยเป็นทาสมีป้ายฐานะในหน้าคน คู่อื่นไม่มี · เซฟเก่าที่ไม่มี raisedBy ยังรู้', () => {
  const h = home();
  delete h.wife.raisedBy;
  assert.ok(raisedFromSlave(h.ctx, h.wife, h.me));
  const badge = (c: Character) => JSON.stringify(inspectView(h.ctx, c.familyNodeId, text)).includes('ค่าตัว');
  assert.ok(badge(h.wife));
  assert.ok(!badge(h.first));
  assert.ok(ageOf(h.ctx, h.wife) >= 18);
});

test('เมียหลวงกีดกันเมียที่ฐานะห่างกว่าบ่อยกว่า', () => {
  const of = (raised: boolean) => rate(() => { const h = home(); if (!raised) { h.wife.social.estate = 'phrai_luang'; delete h.wife.raisedBy; } return { ctx: h.ctx, run: () => jealousyEvent(h.ctx) }; }, 800);
  assert.ok(of(true) > of(false) * 1.4);
  // บทตรงกับที่มาของนาง: เคยเป็นทาสในเรือน หรือเป็นไทมาแต่แรก
  const told = (raised: boolean) => {
    const h = home();
    if (!raised) { h.wife.social.estate = 'phrai_luang'; delete h.wife.raisedBy; }
    for (let i = 0; i < 400; i++) { const e = jealousyEvent(h.ctx); if (e) return e.def.id; }
    return undefined;
  };
  assert.equal(told(true), 'marriage.wife_jealousy_slave');
  assert.equal(told(false), 'marriage.wife_jealousy');
});
