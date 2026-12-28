// ความชำนาญจากการกระทำในเกมจริง: ทุกทางที่ได้ ได้เท่าที่บอกก่อนเลือกทั้งตอนสำเร็จและพลาด · เรื่องของสายวิชาเกิดเฉพาะคนที่เรื่องเล่าตรงกับสถานะ
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildContentDB } from '../content';
import { yearsToDays } from '../core/calendar';
import { ageOf, lunarOf, makeCtx, yearOf, type Ctx } from '../core/ctx';
import type { Character, GameEventDef } from '../core/types';
import { eventView } from '../engine/views';
import { inflictWound, selectPart } from './body';
import { chooseOption, prepareEvent, requirementsMet } from './events';
import { emptyState, spawnCharacter } from './factory';
import { knownLocals } from './acquaintance';
import { planIntent, startIntent, targetProblem } from './intent';
import { findMatches } from './matchmaking';
import { bootstrapScenario } from './scenario';
import { buyHouseholdLand, expandHousehold } from './servants';
import { setSkillFocus } from './skills';
import { totalXp, trackOfSkill } from './skillxp';
import { advanceDay } from './world';

const load = (f: string) => JSON.parse(readFileSync(`public/content/${f}.json`, 'utf8'));
const content = buildContentDB({
  names: load('names'), tags: load('tags'), anatomy: load('anatomy'), traitKinds: load('traitKinds'), events: load('events'), rules: load('rules'),
  intents: load('intents'), offices: load('offices'), chores: load('chores'), balance: load('balance'), places: load('places'),
});
const text = load('text.th') as Record<string, string>;
const B = content.balance.skills;
const ACT = B.practiceShare * B.practiceAct;
const at = (age: number, seed = 5): { ctx: Ctx; me: Character } => {
  const ctx = makeCtx(emptyState(seed), content);
  const me = bootstrapScenario(ctx);
  ctx.state.meta.day += yearsToDays(age - 7);
  me.social.wealth = 5000;
  return { ctx, me };
};
const events = Object.values(content.events);
const r1 = (n: number) => Math.round(n * 10) / 10;

test('ตัวเลือกที่ได้ฝึกทักษะ: ความชำนาญที่บอกตรงกับที่ได้จริง ทั้งสำเร็จ พลาด ปีที่ใกล้เต็มเพดาน และวัยก่อน 12', () => {
  let checked = 0, failures = 0;
  for (const def of events) for (const opt of def.options) for (const failed of opt.risk ? [false, true] : [false]) {
    const effects = failed ? opt.risk!.fail.effects : opt.effects;
    // เฉพาะตัวเลือกที่ผลไปจบในตัวเอง — ฝึกสองสายพร้อมกันนับรวม
    const own = effects.flatMap((e) => (e.op === 'skill' && e.role === 'actor' && e.delta > 0 ? [[trackOfSkill(e.skill), e.delta * B.practiceShare] as const]
      : e.op === 'teach' && !e.manual && e.role !== 'actor' && (e.teacher ?? 'actor') === 'actor' ? [[trackOfSkill(e.skill), ACT] as const] : [])).filter(([t]) => t);
    if (!own.length || def.id.startsWith('study.')) continue;
    for (const [age, used] of [[30, 0], [30, B.practiceYearCap - 1], [10, 0]] as const) {
      const { ctx, me } = at(age);
      const bindings: Record<string, Character['id']> = { actor: me.id };
      for (const role of Object.keys(def.roles)) if (role !== 'actor') bindings[role] = spawnCharacter(ctx, { name: 'คนอื่น', sex: 'f', birthYear: yearOf(ctx, ctx.state.meta.day) - 25, estate: 'noble' }).id;
      if (used) me.practice = { year: yearOf(ctx, ctx.state.meta.day), xp: Object.fromEntries(own.map(([t]) => [t, used])) };
      for (const s of ['combat', 'speech', 'stewardship', 'literacy', 'medicine', 'trade', 'farming']) me.skills[s] = 50;
      const label = `${def.id}.${opt.id} ${failed ? 'พลาด' : 'สำเร็จ'} อายุ ${age} ใช้ไป ${used}`;
      const want = age < 12 ? 0 : r1(own.reduce((n, [, x]) => n + Math.min(x, B.practiceYearCap - used), 0));
      const p = prepareEvent(ctx, def.id, bindings);
      const o = p.options.find((x) => x.id === opt.id);
      if (!o) continue;
      const view = eventView(ctx, p, text).options.find((x) => x.id === opt.id)!;
      const chips = failed ? (view.effects ?? []).flatMap((f) => f.fail ?? []) : (view.effects ?? []);
      const shown = r1(chips.reduce((n, f) => n + Number(/\(ความชำนาญ[^+]*\+([\d.]+)\)/.exec(f.text)?.[1] ?? 0), 0));
      assert.equal(shown, want, `${label}: บอก ${shown}`);
      const sum = () => (['martial', 'diplomacy', 'stewardship', 'learning'] as const).reduce((n, t) => n + totalXp(ctx, me, t), 0);
      const before = sum();
      if (o.risk) o.risk = { ...o.risk, base: failed ? 50 : -50 };
      chooseOption(ctx, p, o.id);
      assert.equal(r1(sum() - before), want, `${label}: ได้จริง`);
      checked++;
      if (failed && want) failures++;
    }
  }
  assert.ok(checked > 60 && failures >= 8, `ตรวจ ${checked} ทาง พลาด ${failures}`);
});

test('พลาดแล้วไม่ได้ฝึกมากกว่าสำเร็จ', () => {
  for (const def of events) for (const o of def.options) {
    // ถูกเกณฑ์ทหารคือผลอีกทางหนึ่ง ไม่ใช่ทำงานเดิมแล้วพลาด
    if (!o.risk || def.id === 'draft.call') continue;
    const got = (list: typeof o.effects) => list.reduce((n, e) => n + (e.op === 'skill' && e.role === 'actor' ? e.delta : 0), 0);
    assert.ok(got(o.risk.fail.effects) <= got(o.effects), `${def.id}.${o.id}`);
  }
});

test('ขยายเรือนและซื้อที่นาได้ความชำนาญการเรือน ไม่เกินเพดานของปี', () => {
  for (const [label, run] of [['ขยายเรือน', expandHousehold], ['ซื้อที่นา', buyHouseholdLand]] as const) {
    const { ctx, me } = at(30);
    ctx.state.households[me.householdId!]!.headId = me.id;
    run(ctx, me);
    assert.equal(totalXp(ctx, me, 'stewardship'), ACT, label);
    run(ctx, me);
    assert.equal(totalXp(ctx, me, 'stewardship'), Math.min(2 * ACT, B.practiceYearCap), `${label}ครั้งที่สอง`);
  }
});

test('ผูกมิตรและเกี้ยวสำเร็จได้ความชำนาญถ้อยคำ ไม่สำเร็จไม่ได้', () => {
  const results = { befriend: { won: 0, lost: 0 }, court: { won: 0, lost: 0 } };
  for (const kind of ['befriend', 'court'] as const) for (let seed = 1; seed <= 40 && !(results[kind].won && results[kind].lost); seed++) {
    const { ctx, me } = at(22, seed);
    const people = kind === 'court' ? findMatches(ctx, me).people : knownLocals(ctx, me);
    const plan = people.filter((t) => !targetProblem(ctx, content.intents[kind]!, me, t))
      .flatMap((t) => planIntent(ctx, kind, me, t).filter((p) => !p.unavailable).map((p) => ({ t, id: p.def.id })))[0];
    if (!plan) continue;
    startIntent(ctx, kind, me, plan.t, plan.id);
    // เรื่องอื่นระหว่างทางไม่ตอบ — ความชำนาญที่ได้จึงมาจากความตั้งใจนี้อย่างเดียว
    for (let d = 0; d < 1200 && Object.keys(ctx.state.intents).length; d++) advanceDay(ctx);
    const ended = Object.values(ctx.state.eventLog).map((e) => e.defId as string).find((id) => new RegExp(`^intent\\.${kind}\\.(accepted|done|failed|refused|rejected)`).test(id));
    if (!ended) continue;
    const won = /accepted|done/.test(ended);
    assert.equal(totalXp(ctx, me, 'diplomacy'), won ? ACT : 0, `${kind} seed ${seed} ${ended}`);
    results[kind][won ? 'won' : 'lost']++;
  }
  for (const kind of ['befriend', 'court'] as const) assert.ok(results[kind].won && results[kind].lost, `${kind} ${JSON.stringify(results[kind])}`);
});

test('เรื่องของสายวิชาเล่าตามสถานะจริง: เกิดไม่เกินสองครั้งต่อคน และไม่เกิดกับคนที่เรื่องไม่ตรง', () => {
  const def = (id: string): GameEventDef => content.events[`study.${id}` as keyof typeof content.events]!;
  const can = (id: string, change: (ctx: Ctx, me: Character) => void = () => {}) => {
    const { ctx, me } = at(25);
    const c = def(id).trigger.requires!.find((r) => r.type === 'studying');
    if (c?.type === 'studying') setSkillFocus(ctx, me, c.track);
    Object.assign(me.skills, { literacy: 30, medicine: 20 });
    ctx.state.households[me.householdId!]!.headId = me.id;
    while (lunarOf(ctx).month !== 8) ctx.state.meta.day++;
    change(ctx, me);
    assert.ok(ageOf(ctx, me) >= 25);
    return requirementsMet(ctx, def(id), me, { actor: me.id });
  };
  const ids = events.filter((e) => e.id.startsWith('study.')).map((e) => e.id.slice(6));
  for (const id of ids) {
    assert.ok(can(id), `${id} ต้องเกิดได้กับคนปกติ`);
    assert.ok(can(id, (_, me) => { me.seen = { [`study.${id}`]: 1 }; }), id);
    assert.ok(!can(id, (_, me) => { me.seen = { [`study.${id}`]: 2 }; }), `${id} ครั้งที่สาม`);
  }
  const pregnant = (ctx: Ctx, me: Character) => { me.sex = 'f'; me.pregnantUntilDay = ctx.state.meta.day + 60; };
  const ill = (ctx: Ctx, me: Character) => { me.illYear = yearOf(ctx, ctx.state.meta.day); };
  const wounded = (severity: number) => (ctx: Ctx, me: Character) => { inflictWound(ctx, me, selectPart(ctx, me, { tag: 'body:torso' })!, 'cut', severity, null, null); };
  for (const id of ['martial_wrist', 'martial_rival', 'martial_juniors', 'diplomacy_errand']) {
    assert.ok(!can(id, pregnant), `${id} ขณะท้อง`);
    assert.ok(!can(id, ill), `${id} ขณะป่วยหนัก`);
    assert.ok(!can(id, wounded(0.7)), `${id} ขณะมีแผลหนัก`);
    assert.ok(can(id, wounded(0.1)), `${id} แผลเล็กน้อยยังทำได้`);
  }
  for (const id of ['stewardship_seed', 'stewardship_roof', 'learning_rain']) assert.ok(!can(id, (ctx) => { while (lunarOf(ctx).month !== 2) ctx.state.meta.day++; }), `${id} หน้าแล้ง`);
  assert.ok(!can('stewardship_seed', (ctx, me) => { ctx.state.households[me.householdId!]!.land = 0; }), 'ไม่มีที่นา');
  assert.ok(!can('stewardship_roof', (ctx, me) => { ctx.state.households[me.householdId!]!.headId = ctx.state.characters[me.id]!.caregiverIds[0]!; }), 'ไม่ใช่หัวเรือน');
  assert.ok(!can('learning_herb', (_, me) => { me.skills['medicine'] = 80; }), 'หมอที่ชำนาญแล้ว');
  assert.ok(!can('martial_rival', (_, me) => { me.sex = 'f'; }), 'ชายแปลกหน้าไม่ท้าหญิง');
});
