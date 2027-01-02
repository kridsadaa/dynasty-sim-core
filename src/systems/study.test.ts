// เณรและธุระเรียน (study.ts, PLAN 20b ขั้น 3): ส่งไปวัดเลือกเอง เณรยาวอยู่ถึง 20 สอบตามปี นาคหลวงไม่มีก่อน 2374 และเดินได้ทุกบททุกทาง
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { everyReply } from '../content';
import { ageOf, inRobe, isAlive, isNovice, makeCtx, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { Character, TempleLife } from '../core/types';
import { eventView, interactionView, playerView } from '../engine/views';
import { loadContent } from '../simcompetent';
import { spawnLocal } from './acquaintance';
import { untrue } from './claims';
import { cloisterToday, startCloister } from './cloister';
import { chooseOption, prepareEvent, prepareFollowUp, type PreparedEvent } from './events';
import { emptyState, livingParents, marry, spawnCharacter } from './factory';
import { performInteraction } from './interactions';
import { isMonk, leaveMonkhood, ordainForLife } from './monk';
import { kinDeathEvent } from './mourning';
import { bootstrapScenario } from './scenario';
import { examYear, gradeText, learningOf, noviceMourning, noviceSendEvent, passChance, studyScenes, studyToday } from './study';
import { lifeMilestones, advanceDay } from './world';

const content = loadContent();
const S = content.balance.ordination.study;
const text = JSON.parse(readFileSync('public/content/text.th.json', 'utf8')) as Record<string, string>;
const IDS = Object.keys(content.events).filter((id) => /^(pali\.|novice\.(send|send_child|friend|master_eye|stay|grown|little_one|home_visit|dye|fair|mourning)$|leave\.scholar$)/.test(id));

function boy(seed: number, year: number, age: number): { ctx: Ctx; me: Character } {
  const ctx = makeCtx(emptyState(seed), content);
  bootstrapScenario(ctx);
  ctx.state.meta.day = yearStart(ctx, year) + 60;
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId]!;
  me.birthDay = yearStart(ctx, year - age) + 20;
  return { ctx, me };
}
/** เณรที่อยู่ต่อแล้ว */
function longNovice(seed: number, year: number, age: number, t: Partial<TempleLife> = {}): { ctx: Ctx; me: Character } {
  const { ctx, me } = boy(seed, year, age);
  me.wasNovice = true;
  me.noviceUntilYear = year + Math.max(1, 21 - age);
  const master = spawnLocal(ctx, me, { sex: 'm', age: 55, distance: 'near' });
  master.social.estate = 'monk';
  const friend = spawnLocal(ctx, me, { sex: 'm', age: age + 1, distance: 'near', single: true });
  me.temple = { place: 'near', since: year - 3, next: ctx.state.meta.day, recent: [], learn: 0.4, grade: 0, stay: true, stayAsked: true, masterId: master.id, friendId: friend.id, ...t };
  me.skills['literacy'] = 45;
  return { ctx, me };
}
const answer = (ctx: Ctx, p: PreparedEvent, id?: string) => {
  const o = p.options.find((x) => (id ? x.id === id : !p.locked.has(x.id)))!;
  assert.ok(o && !p.locked.has(o.id), `${p.def.id}: เลือก ${id} ไม่ได้`);
  const report = chooseOption(ctx, p, o.id);
  return { report, next: prepareFollowUp(ctx, p, report) };
};
test('เด็กเจ็ดขวบถูกถามก่อนไปวัด: เลือกวัดใกล้ วัดใหญ่ หรือไม่ไปก็ได้ ถามครั้งเดียว และไม่มีการทอยแทน', () => {
  for (const [pick, place] of [['near', 'near'], ['city', 'city'], ['no', undefined]] as const) {
    const { ctx, me } = boy(3, 2289, 8);
    const e = noviceSendEvent(ctx)!;
    assert.equal(e.def.id, 'novice.send');
    answer(ctx, e, pick);
    assert.equal(isNovice(ctx, me), !!place);
    assert.equal(me.temple?.place, place);
    assert.equal(inRobe(me), false, 'เณรเล็กยังนับเป็นเด็ก ไม่ใช่คนครองผ้าเต็มตัว');
    if (place) assert.equal(me.skills['literacy']! >= 40, true);
    else assert.equal(noviceSendEvent(ctx), null, 'ไม่ไปแล้วไม่ถามซ้ำ');
  }
  for (let i = 0; i < 12; i++) {
    const { ctx, me } = boy(40 + i, 2289, 8);
    lifeMilestones(ctx);
    assert.equal(me.noviceUntilYear, undefined, 'ตัวผู้เล่นไม่ถูกส่งไปเองโดยไม่ถาม');
  }
  const war = boy(4, 2308, 8);
  assert.equal(noviceSendEvent(war.ctx), null, 'ช่วงศึกไม่ส่ง');
});

test('ลูกชายวัยเรียนถามพ่อแม่ก่อน และเรื่องที่เลือกเกิดกับลูกไม่ใช่กับเรา', () => {
  const { ctx, me } = boy(5, 2335, 40);
  const wife = spawnCharacter(ctx, { name: 'แก้ว', sex: 'f', birthYear: 2301, estate: 'phrai_luang', householdId: me.householdId });
  marry(ctx, me, wife);
  const son = spawnCharacter(ctx, { name: 'ทอง', sex: 'm', birthYear: 2327, estate: 'phrai_luang', dynastyId: me.dynastyId, householdId: me.householdId, father: me, mother: wife });
  const e = noviceSendEvent(ctx);
  assert.equal(e?.def.id, 'novice.send_child');
  answer(ctx, e!, 'city');
  assert.ok(isNovice(ctx, son) && !isNovice(ctx, me));
  assert.equal(noviceSendEvent(ctx), null);
});

test('เณรสามปีเจอเพื่อน ครู แล้วถูกถามว่าจะอยู่ต่อไหม — อยู่ต่อแล้วเป็นเณรถึง 20 และไม่มีเรื่องที่เรือนแทรก', () => {
  const { ctx, me } = boy(7, 2289, 8);
  me.stress = 0;
  answer(ctx, noviceSendEvent(ctx)!, 'near');
  const seen: string[] = [];
  let stayed = false;
  while (yearOf(ctx, ctx.state.meta.day) < 2303 && isAlive(me) && me.id === ctx.state.meta.playerCharacterId) {
    for (const s of advanceDay(ctx)) {
      if (s.type !== 'event') continue;
      let p: PreparedEvent | null = s.prepared;
      while (p) {
        const at: PreparedEvent = p;
        assert.deepEqual(untrue(ctx, p, text[p.instance.textKey!] ?? ''), [], `${p.def.id} บทไม่จริง`);
        if (isNovice(ctx, me)) { seen.push(p.def.id); assert.match(p.def.id, /^(novice|pali|body|family\.death)/, `เป็นเณรอยู่แต่ได้ ${p.def.id}`); }
        const want: string | undefined = ({ 'novice.stay': 'stay', 'novice.grown': 'ordain' } as Record<string, string>)[p.def.id];
        if (p.def.id === 'novice.stay') stayed = true;
        p = answer(ctx, p, want ?? p.options.find((o) => !at.locked.has(o.id) && !['go_home', 'leave'].includes(o.id))!.id).next;
      }
    }
    if (stayed && !isMonk(me) && ageOf(ctx, me) < 20) assert.ok(isNovice(ctx, me) && inRobe(me));
  }
  if (!isAlive(me) || me.id !== ctx.state.meta.playerCharacterId) return assert.fail('seed นี้ตายก่อน เลือก seed อื่น');
  assert.ok(stayed);
  for (const id of ['novice.friend', 'novice.master_eye', 'novice.stay', 'novice.grown', 'pali.first_book']) assert.ok(seen.includes(id), `ไม่เจอ ${id}`);
  const long = seen.slice(seen.indexOf('novice.stay'));
  assert.ok(long.length >= 18 && long.length <= 45, `เก้าปีเจอ ${long.length} เรื่อง`);
  assert.ok(isMonk(me) && me.cloister);
});

test('บวชพระแล้วเพื่อนเณรกับครูตามมา ความรู้ต่อจากเดิม · เพื่อนเณรตายแล้วมีรูปใหม่มา', () => {
  const a = longNovice(8, 2300, 20, { learn: 0.6 });
  answer(a.ctx, prepareEvent(a.ctx, 'novice.grown', { actor: a.me.id, mentor: a.me.temple!.masterId! }), 'ordain');
  assert.equal(a.me.cloister!.peerId, a.me.temple!.friendId);
  assert.equal(a.me.cloister!.mentorId, a.me.temple!.masterId);
  assert.ok(learningOf(a.me) >= 0.6);
  const b = longNovice(8, 2300, 14, { book: 'none', bookYear: 2300, friendName: 'จัน' });
  b.ctx.state.characters[b.me.temple!.friendId!]!.deathDay = b.ctx.state.meta.day;
  const r = studyToday(b.ctx);
  assert.ok(r.lines.some((l) => l.includes('จัน')));
  assert.equal(r.event?.def.id, 'novice.friend');
});

test('เณรยาว: ทำเรื่องกับคนอื่นไม่ได้ ลาสึกเองได้ และศึก 2308 ส่งกลับเรือน', () => {
  const { ctx, me } = longNovice(9, 2340, 17);
  const girl = spawnLocal(ctx, me, { sex: 'f', age: 17, distance: 'near', single: true });
  assert.ok(interactionView(ctx, girl.id, text).actions.every((a) => a.problem), 'ครองผ้าอยู่ทำเรื่องกับคนอื่นไม่ได้');
  const out = performInteraction(ctx, me, me, 'disrobe');
  assert.ok('lines' in out && out.lines![0]!.includes('ลาสึก'));
  assert.ok(!inRobe(me) && !isNovice(ctx, me));
  const war = longNovice(10, 2308, 15);
  const r = studyToday(war.ctx);
  assert.ok(r.lines.length && !isNovice(war.ctx, war.me));
});

test('ผัดบวช: ก่อน 2326 ไม่มีโทษ หลังนั้นบางครั้งถูกเรียก และผัดได้ไม่เกินสามหน', () => {
  const caught = (year: number) => Array.from({ length: 60 }, (_, i) => {
    const { ctx, me } = longNovice(100 + i, year, 20);
    const e = prepareEvent(ctx, 'novice.grown', { actor: me.id, mentor: me.temple!.masterId! });
    const { report } = answer(ctx, e, year >= 2326 ? 'put_risk' : 'put');
    assert.equal(report.outcome!.failed, !isNovice(ctx, me));
    return report.outcome!.failed;
  }).filter(Boolean).length;
  assert.equal(caught(2300), 0);
  const n = caught(2330);
  assert.ok(n > 8 && n < 36, `ถูกเรียก ${n} จาก 60`);
  // ผัดจริงทีละปีผ่านเกมรายวัน: ได้สามหน หนที่สี่ปิด
  const { ctx, me } = longNovice(11, 2290, 19, { book: 'none', bookYear: 2290 });
  let puts = 0;
  for (let i = 0; i < 365 * 6 && isNovice(ctx, me); i++) {
    ctx.state.meta.day++;
    const e = studyToday(ctx).event;
    if (e?.def.id !== 'novice.grown') continue;
    if (e.locked.has('put')) break;
    answer(ctx, e, 'put');
    puts++;
  }
  assert.equal(puts, 3);
});

test('ปีที่ไม่มีสอบ 2308–2324 · สามชั้นก่อน เก้าประโยคทีหลัง · เทียบชั้นเมื่อเปลี่ยนวิธี', () => {
  const { ctx, me } = longNovice(12, 2330, 18, { learn: 0.95, book: 'slow', bookYear: 2322 });
  for (let y = 2308; y <= 2324; y++) assert.equal(examYear(ctx, y), false, String(y));
  const held = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i).filter((y) => examYear(ctx, y)).length;
  assert.deepEqual([held(2325, 2365), held(2367, 2397), held(2441, 2451)], [8, 10, 10], 'นานๆ ครั้ง แล้วทุกสามปี แล้วทุกปี');
  me.temple!.grade = 1;
  me.temple!.old = true;
  assert.equal(gradeText(me.temple), 'เปรียญตรี');
  ctx.state.meta.day = yearStart(ctx, S.nineFrom + 1);
  studyScenes(ctx, me);
  assert.equal(gradeText(me.temple), 'เปรียญ 3 ประโยค');
  let year = 2367;
  while (!examYear(ctx, year)) year++;
  let whole = 0;
  for (let i = 0; i < 40; i++) {
    const b = longNovice(200 + i, year, 18, { learn: 0.97, book: 'slow', bookYear: year - 6 });
    let e: PreparedEvent | null = studyToday(b.ctx).event;
    assert.equal(e?.def.id, 'pali.call');
    e = answer(b.ctx, e!, 'sit').next;
    assert.equal(e?.def.id, 'pali.oral');
    let rounds = 0;
    while (e) { rounds++; e = answer(b.ctx, e, 'literal').next; }
    assert.ok(rounds <= 7);
    assert.ok(b.me.temple!.grade === 0 || b.me.temple!.grade >= 3);
    assert.equal(b.me.temple!.examFrom, undefined);
    if (b.me.temple!.grade >= 5) whole++;
  }
  assert.ok(whole > 10, 'สอบได้หลายชั้นในคราวเดียว');
  const late = longNovice(12, year, 18, { learn: 0.97, book: 'slow', bookYear: year - 6, calledYear: year });
  assert.notEqual(studyToday(late.ctx).event?.def.id, 'pali.call', 'ปีละครั้ง');
});

test('ทางเรียนและสายตาเปลี่ยนโอกาสสอบ ความรู้มากกว่าผ่านง่ายกว่า', () => {
  const at = (t: Partial<TempleLife>) => { const { ctx, me } = longNovice(13, 2365, 17, t); return (how: 'literal' | 'taught') => passChance(ctx, me, how); };
  assert.ok(at({ learn: 0.5, book: 'slow' })('literal') > at({ learn: 0.5, book: 'fast' })('literal'));
  assert.ok(at({ learn: 0.6, book: 'slow' })('taught') > at({ learn: 0.5, book: 'slow' })('taught'));
  assert.ok(at({ learn: 0.5, eyes: 'hurt' })('taught') < at({ learn: 0.5 })('taught'));
});

test('ก่อนเก้าประโยคสอบสามชั้นจริง ตรี โท เอก · รอคราวหน้าแล้วถูกถามใหม่ในรอบถัดไป', () => {
  let top = 0;
  for (let i = 0; i < 30; i++) {
    const { ctx, me } = longNovice(600 + i, 2330, 18, { learn: 0.95, book: 'slow', bookYear: 2322 });
    let e: PreparedEvent | null = studyToday(ctx).event;
    assert.equal(e?.def.id, 'pali.call');
    e = answer(ctx, e!, 'sit').next;
    while (e) e = answer(ctx, e, 'literal').next;
    assert.ok(me.temple!.grade <= 3 && (!me.temple!.grade || me.temple!.old));
    if (me.temple!.grade === 3) top++;
  }
  assert.ok(top > 5);
  const { ctx, me } = boy(15, 2369, 24);
  ordainForLife(ctx, me);
  startCloister(ctx, me);
  me.cloister!.learning = 0.9;
  me.temple = { place: 'near', since: 2369, next: 0, recent: [], learn: 0.9, grade: 0, book: 'slow', bookYear: 2360 };
  const years: number[] = [];
  while (yearOf(ctx, ctx.state.meta.day) < 2380) {
    ctx.state.meta.day++;
    const e = cloisterToday(ctx).event;
    if (!e) continue;
    if (e.def.id === 'pali.call') years.push(yearOf(ctx, ctx.state.meta.day));
    answer(ctx, e, e.def.id === 'pali.call' ? 'wait' : e.options.find((o) => !e.locked.has(o.id) && !['disrobe', 'go'].includes(o.id))!.id);
  }
  assert.deepEqual(years, [2370, 2373, 2376, 2379]);
});

test('เณรเปรียญเลือกวัดแล้วย้ายจริง คนนับถือตามไปตอนบวช · เพื่อนที่สึกแล้วไม่มานั่งเรียนกับพระ', () => {
  const go = (to: string, place: 'near' | 'city') => {
    const { ctx, me } = longNovice(21, 2340, 19, { grade: 1, old: true, passYear: 2340, book: 'slow', bookYear: 2335, place });
    const e = studyToday(ctx).event!;
    assert.equal(e.def.id, 'pali.maha');
    answer(ctx, e, to);
    return { ctx, me };
  };
  assert.equal(go('capital', 'near').me.temple!.place, 'city');
  assert.equal(go('home', 'city').me.temple!.place, 'near');
  const base = longNovice(21, 2340, 19);
  for (const x of [base, go('home', 'city')]) ordainForLife(x.ctx, x.me);
  const { ctx, me } = go('home', 'city');
  ordainForLife(ctx, me);
  assert.ok(startCloister(ctx, me).following > startCloister(base.ctx, base.me).following);
  const old = ctx.state.characters[me.temple!.friendId!]!;
  old.social.estate = 'phrai_luang';
  me.temple!.eyes = 'rest';
  const roles = studyScenes(ctx, me).pool.flatMap((s) => Object.values(s.roles ?? {}));
  assert.ok(!roles.includes(old.id));
});

test('เณรยาวที่ไม่เรียนบาลีมีเรื่องทุกปี และถูกถามตอนอายุ 20 แม้เกิดปลายปี', () => {
  for (let s = 0; s < 12; s++) {
    const { ctx, me } = longNovice(700 + s, 2335, 13, { book: 'none', bookYear: 2335 });
    me.birthDay = yearStart(ctx, 2322) + 330;
    me.noviceUntilYear = 2343;
    const per: Record<number, number> = {};
    let grown = false;
    while (yearOf(ctx, ctx.state.meta.day) < 2343) {
      ctx.state.meta.day++;
      const e = studyToday(ctx).event;
      if (!e) continue;
      const y = yearOf(ctx, ctx.state.meta.day);
      per[y] = (per[y] ?? 0) + 1;
      if (e.def.id === 'novice.grown') { grown = true; break; }
      answer(ctx, e);
    }
    assert.ok(grown, `seed ${s} ไม่ถูกถามก่อนพ้นเณร`);
    for (let y = 2336; y < 2342; y++) assert.ok((per[y] ?? 0) >= 2, `seed ${s} ปี ${y} มี ${per[y] ?? 0} เรื่อง`);
  }
});

test('แม่ตายระหว่างเป็นเณรยาวได้ฉากงานศพของเณร · ไม่มีพ่อแม่แล้วคนเลี้ยงเป็นคนถาม · ช่วงศึกไม่ถามเรื่องอยู่ต่อ', () => {
  const { ctx, me } = longNovice(22, 2340, 15);
  const mother = livingParents(ctx, me)[0]!;
  mother.deathDay = ctx.state.meta.day;
  const e = noviceMourning(ctx, me, kinDeathEvent(ctx))!;
  assert.equal(e.def.id, 'novice.mourning');
  assert.equal(e.instance.bindings['deceased'], mother.id);
  const b = boy(3, 2289, 8);
  const parents = livingParents(b.ctx, b.me);
  const nurse = spawnCharacter(b.ctx, { name: 'อิ่ม', sex: 'f', birthYear: 2239, estate: 'phrai_luang', householdId: b.me.householdId });
  b.me.caregiverIds = [nurse.id];
  for (const p of parents) p.deathDay = b.ctx.state.meta.day;
  assert.equal(noviceSendEvent(b.ctx)?.instance.bindings['elder'], nurse.id);
  const w = boy(4, 2307, 10);
  w.me.noviceUntilYear = 2308;
  w.ctx.state.meta.day = yearStart(w.ctx, 2307) + 321;
  w.me.temple = { place: 'near', since: 2305, next: 0, recent: [], learn: 0.3, grade: 0 };
  assert.notEqual(studyToday(w.ctx).event?.def.id, 'novice.stay');
});

test('คนที่สึกก่อนตั้งกรุงใหม่ไม่ถูกตามตัวย้อนหลังในปี 2325', () => {
  const { ctx, me } = boy(23, 2305, 30);
  me.temple = { place: 'near', since: 2290, next: 0, recent: [], learn: 0.8, grade: 2, old: true, passYear: 2300 };
  assert.equal(studyToday(ctx).event, null);
  ctx.state.meta.day = yearStart(ctx, 2326);
  assert.equal(studyToday(ctx).event, null);
});

test('นาคหลวง: ก่อน 2374 ไม่มี · 2374–2451 หายากมาก · ตั้งแต่ 2452 ถามทุกคนที่ได้เก้าประโยคก่อน 22', () => {
  const asked = (year: number) => Array.from({ length: 150 }, (_, i) => {
    const { ctx, me } = longNovice(300 + i, year, 20, { learn: 0.95, book: 'slow', bookYear: year - 8, grade: 9, maha: 'capital' });
    return studyScenes(ctx, me).due?.id === 'pali.naklaung';
  }).filter(Boolean).length;
  for (const y of [2359, 2365, 2373]) assert.equal(asked(y), 0, String(y));
  const rare = asked(2380);
  assert.ok(rare > 3 && rare < 32, `หายากมาก: ${rare}/150`);
  assert.equal(asked(2455), 150);
  const young = longNovice(14, 2455, 19, { grade: 9, book: 'slow', maha: 'capital' });
  assert.notEqual(studyScenes(young.ctx, young.me).due?.id, 'pali.naklaung', 'อายุ 20 ก่อนจึงบวชพระได้');
  const not = longNovice(14, 2455, 20, { grade: 9, book: 'slow', maha: 'capital' });
  answer(not.ctx, studyToday(not.ctx).event!, 'later');
  assert.ok(isNovice(not.ctx, not.me));
  not.ctx.state.meta.day++;
  assert.equal(studyToday(not.ctx).event?.def.id, 'novice.grown', 'ยังไม่บวชก็ถูกถามตามปกติ');
  const { ctx, me } = longNovice(14, 2455, 20, { grade: 9, book: 'slow', maha: 'capital' });
  const e = prepareEvent(ctx, 'pali.naklaung', { actor: me.id, mentor: me.temple!.masterId! });
  answer(ctx, e, 'royal');
  assert.ok(isMonk(me) && me.marks?.['monk:naklaung'] !== undefined);
});

test('พระที่เรียน: ความรู้ไม่ถอย ฉากบาลีปนกับฉากวัด และสึกแล้วเป็นเปรียญมีคนมาตาม เข้ากรมได้ที่ขั้นหมื่น', () => {
  const { ctx, me } = boy(15, 2340, 24);
  ordainForLife(ctx, me);
  startCloister(ctx, me);
  const ids = new Set<string>();
  while (yearOf(ctx, ctx.state.meta.day) < 2356) {
    ctx.state.meta.day++;
    studyToday(ctx);
    let e = cloisterToday(ctx).event;
    while (e) {
      ids.add(e.def.id);
      const at = e;
      const want = e.def.id === 'pali.first_book' ? 'slow' : e.def.id === 'pali.call' ? 'sit' : e.def.id === 'pali.oral' ? 'literal' : undefined;
      e = answer(ctx, e, want ?? e.options.find((o) => !at.locked.has(o.id) && !['disrobe', 'go'].includes(o.id))!.id).next;
    }
  }
  for (const id of ['pali.first_book', 'pali.call', 'pali.oral', 'pali.maha', 'pali.rival', 'pali.eyes']) assert.ok(ids.has(id), `สิบหกปีไม่เจอ ${id}`);
  assert.ok(me.temple!.grade >= 1 && learningOf(me) > 0.6);
  leaveMonkhood(ctx, me);
  delete me.homecoming;
  const e = studyToday(ctx).event;
  assert.equal(e?.def.id, 'leave.scholar');
  answer(ctx, e!, 'scholar');
  assert.equal(me.office?.deptId, 'royal_scholars');
  assert.equal(me.office?.postId, 'muen');
  assert.equal(studyToday(ctx).event, null, 'ถามครั้งเดียว');
});

test('แผงบอกว่าเป็นเณรและเรียนถึงไหน', () => {
  const { ctx, me } = longNovice(16, 2365, 15, { book: 'slow', grade: 4, learn: 0.7 });
  const v = JSON.stringify(playerView(ctx, text));
  assert.match(v, /เณร/);
  assert.match(v, /เปรียญ 4 ประโยค/);
  void me;
});

test('ทุกบท ทุกทางเลือก ทุกคำตอบของขั้นนี้เดินถึงได้', () => {
  const texts = new Set<string>();
  const options = new Set<string>();
  const outcomes = new Set<string>();
  for (let i = 0; i < 2400; i++) {
    const id = IDS[i % IDS.length]!;
    const year = [2300, 2330, 2366, 2400, 2460][Math.floor(i / IDS.length) % 5]!;
    const flip = (n: number) => (i * 7919 + n * 104729) % 97 < 48;
    const send = id.startsWith('novice.send');
    const { ctx, me } = send ? boy(1000 + i, year, id === 'novice.send' ? 8 : 35)
      : longNovice(1000 + i, year, id === 'novice.friend' ? (flip(1) ? 9 : 14) : 20, { learn: flip(2) ? 0.95 : 0.3, grade: flip(3) ? 3 : 0, place: flip(4) ? 'city' : 'near', ...(flip(5) ? { put: 3 } : {}), ...(flip(6) ? { examFrom: 0 } : {}), book: 'slow' });
    if (flip(7)) me.marks = { ...me.marks, 'novice.study': 0 };
    const parent = livingParents(ctx, me)[0];
    if (parent && flip(8)) ctx.state.relations[`${parent.id}|${me.id}|affection`] = { id: `${parent.id}|${me.id}|affection`, from: parent.id, to: me.id, kind: 'affection', strength: 0.9, sinceDay: 0 } as never;
    const f = me.temple?.friendId;
    if (f && flip(9)) ctx.state.relations[`${me.id}|${f}|rival`] = { id: `${me.id}|${f}|rival`, from: me.id, to: f, kind: 'rival', strength: 0.6, sinceDay: 0 } as never;
    if (id === 'leave.scholar' ) delete me.noviceUntilYear;
    if (id === 'pali.maha' && flip(10)) { delete me.noviceUntilYear; ordainForLife(ctx, me); }
    const gone = id === 'novice.mourning' ? spawnLocal(ctx, me, { sex: 'f', age: 50, distance: 'near' }) : undefined;
    const child = id === 'novice.send_child' ? spawnLocal(ctx, me, { sex: 'm', age: 8, distance: 'near', single: true }) : undefined;
    if (id === 'novice.grown' && flip(12)) for (const c of Object.values(ctx.state.characters)) if (c.dynastyId && c !== me) c.deathDay = ctx.state.meta.day;
    const e = prepareEvent(ctx, id, {
      actor: me.id, ...(me.temple?.masterId ? { mentor: me.temple.masterId } : {}), ...(f ? { friend: f } : {}), ...(child ? { child: child.id } : {}), ...(gone ? { deceased: gone.id } : {}),
      ...(parent && (id === 'novice.send' || id === 'novice.home_visit' || flip(11)) ? { elder: parent.id } : {}),
    });
    const view = eventView(ctx, e, text);
    assert.ok(!/\{|undefined/.test(view.text + view.options.map((o) => o.text).join()), `${id}: ${view.text}`);
    texts.add(e.instance.textKey!);
    const open = e.options.filter((o) => !e.locked.has(o.id));
    const o = open[Math.floor(i / IDS.length / 5) % open.length]!;
    options.add(`${id}/${o.id}`);
    const r = chooseOption(ctx, e, o.id);
    if (r.outcome) { outcomes.add(r.outcome.textKey!); assert.ok(text[r.outcome.textKey!], r.outcome.textKey); }
  }
  const all = IDS.map((id) => content.events[id]!);
  assert.deepEqual(all.flatMap((e) => e.texts!.map((t) => t.key)).filter((k) => !texts.has(k)), []);
  assert.deepEqual(all.flatMap((e) => e.options.map((o) => `${e.id}/${o.id}`)).filter((k) => !options.has(k)), []);
  for (const k of ['first', 'pass', 'fail', 'fail_keep']) assert.ok(outcomes.has(`outcome.pali_oral.${k}.written`) && outcomes.has(`outcome.pali_oral.${k}`), k);
  const said = [...all.flatMap((e) => everyReply(e).map((r) => r.key)), ...Object.keys(text).filter((k) => /^outcome\.(pali_oral|novice_grown)\./.test(k))];
  assert.deepEqual(said.filter((k) => !outcomes.has(k)), []);
});
