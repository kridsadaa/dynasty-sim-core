// ภาพความสำเร็จ (PLAN 19ค): ทุกอันมีเหรียญ · อันลับไม่หลุดเข้าหน้าจอ · อันลับใหม่ปลดจากสิ่งที่เกิดจริงเท่านั้น
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeCtx, yearStart, type Ctx } from '../core/ctx';
import type { Character, EventInstance } from '../core/types';
import { achievementsView } from '../engine/views';
import { loadContent } from '../simcompetent';
import { ACHIEVEMENTS, newAchievements } from '../systems/achievements';
import { foundBranch, unitsOf } from '../systems/branching';
import { emptyState, marry, spawnCharacter } from '../systems/factory';
import { ordainForLife } from '../systems/monk';
import { addNote } from '../systems/raising';
import { bootstrapScenario } from '../systems/scenario';
import { buryValuables } from '../systems/war';
import { achItem, achRow, achToast } from './achieve';
import { MEDALS } from './medal';

/** document เท่าที่ el / medal ใช้ */
class Fake {
  kids: Array<Fake | string> = [];
  className = '';
  innerHTML = '';
  attrs: Record<string, string> = {};
  constructor(public tag: string) {}
  set textContent(t: string) { this.kids = [t]; }
  append(...k: Array<Fake | string>) { this.kids.push(...k); }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  remove() {}
}
(globalThis as { document?: unknown }).document = { createElement: (t: string) => new Fake(t), createElementNS: (_: string, t: string) => new Fake(t) };
const html = (n: unknown) => JSON.stringify(n);

test('ความสำเร็จทุกอันมีเหรียญของตัวเอง ไม่มีเหรียญเกิน', () => {
  assert.deepEqual(Object.keys(MEDALS).filter((m) => m.startsWith('ach.')).sort(), [...ACHIEVEMENTS.map((a) => `ach.${a.id}`), 'ach.closed'].sort());
});

test('อันลับที่ยังไม่ปลดไม่มีชื่อ วิธี ภาพ หรือ id ในหน้าจอ และทุกอันหน้าตาเหมือนกัน', () => {
  const locked = achievementsView(null).map((a) => ({ a, dom: html(achItem(achRow(a, new Set()))) }));
  const secrets = locked.filter((x) => x.a.secret);
  assert.equal(secrets.length, 12);
  assert.equal(new Set(secrets.map((x) => x.dom)).size, 1);
  for (const { a, dom } of secrets) {
    for (const leak of [a.id, a.name, a.desc]) assert.ok(!dom.includes(leak), `${a.id} หลุด "${leak}"`);
    assert.ok(dom.includes('icon.ach.closed.webp') && dom.includes('locked'));
  }
  for (const { a, dom } of locked.filter((x) => !x.a.secret)) assert.ok(dom.includes(a.name) && dom.includes(`icon.ach.${a.id}.webp`) && dom.includes('locked'), a.id);
});

test('ปลดแล้วเห็นชื่อ ภาพ และปี ทั้งที่ปลดในเกมนี้และเกมก่อน · ป้ายมุมจอมีภาพ', () => {
  for (const a of achievementsView(null)) {
    for (const dom of [html(achItem(achRow(a, new Set([a.id])))), html(achItem(achRow({ ...a, year: 2300 }, new Set()))), html(achToast(a))]) {
      assert.ok(dom.includes(a.name) && dom.includes(`icon.ach.${a.id}.webp`) && !dom.includes('locked'), a.id);
    }
    assert.ok(html(achItem(achRow({ ...a, year: 2300 }, new Set()))).includes('พ.ศ. 2300'));
  }
});

const content = loadContent();
/** ผู้เล่นชายอายุ 45 ปี พ.ศ. 2333 */
function start(year = 2333): { ctx: Ctx; me: Character } {
  const ctx = makeCtx(emptyState(11), content);
  const me = bootstrapScenario(ctx);
  ctx.state.meta.day = yearStart(ctx, year) + 100;
  me.birthDay = yearStart(ctx, year - 45);
  return { ctx, me };
}
type Person = Parameters<typeof spawnCharacter>[1];
const person = (ctx: Ctx, o: Omit<Person, 'birthYear' | 'estate'> & { birthDay: number }) => {
  const c = spawnCharacter(ctx, { estate: 'phrai_som', ...o, birthYear: 2300 } as Person);
  c.birthDay = o.birthDay;
  return c;
};
const got = (ctx: Ctx) => newAchievements(ctx).map((a) => a.id);
function answered(ctx: Ctx, defId: string, actor: string, optionId: string | null): void {
  const id = `evt_t${Object.keys(ctx.state.eventLog).length}`;
  ctx.state.eventLog[id as EventInstance['id']] = { id, defId, day: ctx.state.meta.day, bindings: { actor }, vars: {}, resolvedTags: [], optionId, injectedRuleIds: [] } as unknown as EventInstance;
}
const NEW = ['river_dive', 'life_monk', 'built_house', 'buried_jar', 'temple_child', 'light_again', 'raid_2487'];

test('อันลับใหม่: เริ่มเกมยังไม่ปลด และเป็นอันลับทุกอัน', () => {
  const { ctx } = start();
  assert.deepEqual(got(ctx).filter((id) => NEW.includes(id)), []);
  for (const id of NEW) assert.equal(ACHIEVEMENTS.find((a) => a.id === id)?.secret, true, id);
});

test('ช่วยคนจมน้ำ: ต้องเป็นเราที่ลงน้ำเอง และรอด', () => {
  const { ctx, me } = start();
  answered(ctx, 'life.drowning', 'chr_other', 'dive');
  answered(ctx, 'life.drowning', me.id, null);
  answered(ctx, 'life.drowning', me.id, 'shout');
  assert.ok(!got(ctx).includes('river_dive'));
  answered(ctx, 'life.drowning', me.id, 'dive');
  me.deathDay = ctx.state.meta.day;
  assert.ok(!got(ctx).includes('river_dive'));
  me.deathDay = null;
  assert.ok(got(ctx).includes('river_dive'));
  assert.ok(content.events['life.drowning' as keyof typeof content.events]!.options.some((o) => o.id === 'dive'));
});

test('บวชไม่สึก · ฝังไห · ปลูกเรือนให้', () => {
  const { ctx, me } = start();
  me.social.wealth = 200;
  const kin = person(ctx, { name: 'จัน', sex: 'm', birthDay: yearStart(ctx, 2305), dynastyId: me.dynastyId, householdId: me.householdId });
  buryValuables(ctx, kin, 0.5);
  kin.social.wealth = 50;
  buryValuables(ctx, kin, 0.5);
  assert.ok(!got(ctx).includes('buried_jar'), 'ไหของคนอื่นไม่นับ');
  buryValuables(ctx, me, 0.5);
  assert.ok(!got(ctx).includes('buried_jar'), 'ไหมรดกที่คนก่อนฝังไว้ไม่นับ');
  answered(ctx, 'war.prepare', me.id, 'bury_some');
  assert.ok(got(ctx).includes('buried_jar'));

  const hh = ctx.state.households[me.householdId!]!;
  const wife = person(ctx, { name: 'บัว', sex: 'f', birthDay: yearStart(ctx, 2307), dynastyId: null, householdId: me.householdId });
  marry(ctx, kin, wife);
  const unit = unitsOf(ctx, hh).find((u) => u.root.id === kin.id);
  assert.ok(unit, 'มีครอบครัวให้แยก');
  const home = foundBranch(ctx, hh, unit);
  assert.ok(!got(ctx).includes('built_house'), 'แยกไปเองไม่นับ');
  home.builtBy = me.id;
  assert.ok(got(ctx).includes('built_house'));

  assert.ok(!got(ctx).includes('life_monk'));
  ordainForLife(ctx, me);
  assert.ok(got(ctx).includes('life_monk'));
});

test('ลูกเรียนที่วัด: ต้องครบกำหนด', () => {
  const { ctx, me } = start();
  const wife = person(ctx, { name: 'บัว', sex: 'f', birthDay: yearStart(ctx, 2300), dynastyId: null, householdId: me.householdId });
  marry(ctx, me, wife);
  const son = person(ctx, { name: 'มั่น', sex: 'm', birthDay: yearStart(ctx, 2322), dynastyId: me.dynastyId, householdId: me.householdId, father: me, mother: wife });
  addNote(ctx, son, { year: 2331, kind: 'temple', result: 'partly' });
  addNote(ctx, son, { year: 2331, kind: 'skill', what: 'speech', result: 'done' });
  assert.ok(!got(ctx).includes('temple_child'));
  addNote(ctx, son, { year: 2331, kind: 'temple', result: 'done', byId: 'chr_other' as Character['id'] });
  assert.ok(!got(ctx).includes('temple_child'), 'คนอื่นเป็นคนส่งไม่นับ');
  addNote(ctx, son, { year: 2331, kind: 'temple', result: 'done', byId: me.id });
  assert.ok(got(ctx).includes('temple_child'));
});

test('วางลงได้: คนเดียวกันต้องเคยใจหนักมากก่อน แล้วกลับมาสบายใจ', () => {
  const { ctx, me } = start();
  me.stress = 0.6;
  got(ctx);
  me.stress = 0.1;
  assert.ok(!got(ctx).includes('light_again'), 'ใจหนักเฉยๆ ไม่นับ');
  me.stress = 0.75;
  assert.ok(!got(ctx).includes('light_again'));
  me.stress = 0.3;
  assert.ok(!got(ctx).includes('light_again'), 'ยังมีเรื่องในใจ');
  me.stress = 0.1;
  ctx.state.meta.lowPoint = 'chr_before' as Character['id'];
  assert.ok(!got(ctx).includes('light_again'), 'คนก่อนหน้าไม่นับ');
  ctx.state.meta.lowPoint = me.id;
  assert.ok(got(ctx).includes('light_again'));
});

test('ปีระเบิดลงพระนคร: ต้องอยู่ในเมืองตอนนั้น และผ่านปีนั้นมาได้', () => {
  const waiting = start(2488);
  answered(waiting.ctx, 'raid2487.leave', waiting.me.id, null);
  assert.ok(!got(waiting.ctx).includes('raid_2487'), 'ยังไม่ได้ตอบ');
  const { ctx, me } = start(2487);
  answered(ctx, 'raid2487.leave', me.id, 'temple');
  assert.ok(!got(ctx).includes('raid_2487'), 'ยังไม่พ้นปี');
  ctx.state.meta.day = yearStart(ctx, 2488) + 1;
  assert.ok(got(ctx).includes('raid_2487'));
  const away = start(2488);
  assert.ok(!got(away.ctx).includes('raid_2487'), 'อยู่หัวเมืองได้แต่ข่าว');
});
