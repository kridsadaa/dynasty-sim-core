// อยู่วัดยาว (cloister.ts, PLAN 20b ขั้น 2): ฉากพอ ไม่ซ้ำ ค่าสามค่าเปลี่ยนจริง ส่งเรือนได้ หมายเกณฑ์ สึกแล้วกลับไปหาเมียเดิม และเซฟเก่า
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { everyReply } from '../content';
import { ageOf, inRobe, isAlive, makeCtx, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { Character } from '../core/types';
import { eventView, interactionView, playerView } from '../engine/views';
import { loadContent } from '../simcompetent';
import { relationStrength, spawnLocal } from './acquaintance';
import { lifeEpithet } from './achievements';
import { afterWarEvent, cloisterToday, examEvent, kinMonkEvent, monkKin } from './cloister';
import { chooseOption, prepareEvent, prepareFollowUp, type PreparedEvent } from './events';
import { emptyState, joinHousehold, livingSpouse, marry, spawnCharacter } from './factory';
import { performInteraction } from './interactions';
import { markDead } from './handover';
import { isMonk, lateOrdinationEvent, leaveMonkhood, ordainForLife } from './monk';
import { pruneState } from './prune';
import { bootstrapScenario } from './scenario';
import { rainsOf, vassaToday } from './vassa';
import { whereabouts } from './whereabouts';
import { advanceDay } from './world';

const content = loadContent();
const text = JSON.parse(readFileSync('public/content/text.th.json', 'utf8')) as Record<string, string>;
const IDS = Object.keys(content.events).filter((id) => /^(monk|kinmonk|leave|end|temple2326)\.|^temple\.exam/.test(id) || ['ordain.house', 'ordain.after_war', 'ordain.old_novice_monk', 'ritual.late_ordination'].includes(id));
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

function man(seed: number, year = 2335, age = 45): { ctx: Ctx; me: Character } {
  const ctx = makeCtx(emptyState(seed), content);
  bootstrapScenario(ctx);
  ctx.state.meta.day = yearStart(ctx, year) + 40;
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId]!;
  me.sex = 'm';
  me.birthDay = yearStart(ctx, year - age) + 5;
  me.social.wealth = 100;
  delete me.office;
  ctx.state.households[me.householdId!]!.headId = me.id;
  return { ctx, me };
}
function wifeOf(ctx: Ctx, me: Character, years = 22): Character {
  const w = spawnLocal(ctx, me, { sex: 'f', age: Math.max(20, ageOf(ctx, me) - 3), distance: 'near', single: true });
  marry(ctx, me, w, ctx.state.meta.day - years * 365);
  delete w.local;
  joinHousehold(ctx, w, ctx.state.households[me.householdId!]!);
  return w;
}
function child(ctx: Ctx, me: Character, age: number, mother?: Character): Character {
  const k = spawnCharacter(ctx, { name: `ลูก${age}`, sex: 'm', birthYear: yearOf(ctx, ctx.state.meta.day) - age, estate: 'phrai_som', father: me, ...(mother ? { mother } : {}), dynastyId: me.dynastyId, householdId: me.householdId } as never);
  k.birthDay = ctx.state.meta.day - age * 365 - 20;
  return k;
}
const answer = (ctx: Ctx, p: PreparedEvent, id?: string) => {
  const o = p.options.find((x) => (id ? x.id === id : !p.locked.has(x.id) && !['disrobe', 'go'].includes(x.id)))!;
  assert.ok(o, `${p.def.id}: ไม่มี ${id}`);
  return prepareFollowUp(ctx, p, chooseOption(ctx, p, o.id));
};
const set = (ctx: Ctx, from: Character, to: Character, kind: string, strength: number) => { ctx.state.relations[`${from.id}|${to.id}|${kind}`] = { id: `${from.id}|${to.id}|${kind}`, from: from.id, to: to.id, kind, strength, sinceDay: 0 } as never; };

test('อยู่วัดสิบปี: ปีละราวสามเรื่อง อย่างน้อย 14 แบบ ทุกเรื่องเกิดที่วัด และไม่ซ้ำเรื่องเดิมติดกัน', () => {
  const rates: number[] = [];
  for (let seed = 1; seed <= 5; seed++) {
    const { ctx, me } = man(seed, 2340);
    const w = wifeOf(ctx, me);
    for (const a of [24, 21]) child(ctx, me, a, w);
    me.skills['literacy'] = 40;
    ordainForLife(ctx, me);
    const seen: string[] = [];
    let days = 0;
    for (; days < 3650 && isAlive(me); days++) {
      me.illYear = undefined as never;
      for (const s of advanceDay(ctx)) if (s.type === 'event') {
        assert.ok((s.prepared.def.trigger.at ?? ['home']).includes('temple'), s.prepared.def.id);
        assert.notEqual(seen.at(-1), s.prepared.def.id);
        seen.push(s.prepared.def.id);
        for (let p: PreparedEvent | null = s.prepared; p; ) p = answer(ctx, p, p.def.id === 'monk.leave' ? 'stay' : undefined);
      }
    }
    if (days < 3650) continue;
    rates.push(seen.length / 10);
    assert.ok(new Set(seen).size >= 14, `seed ${seed}: ${new Set(seen).size} แบบ ${[...new Set(seen)].join(' ')}`);
    assert.ok(me.cloister!.rains >= 9 && me.cloister!.rains <= 10, `${me.cloister!.rains} พรรษา`);
  }
  assert.ok(rates.length >= 2, 'ต้องมีคนอยู่ครบสิบปี');
  for (const r of rates) assert.ok(r >= 2.4 && r <= 3.5, `ปีละ ${r}`);
});

test('บวชไม่สึกจากเมนู: เมียที่มีลูกเล็กไม่ยอมนอกจากแบ่งสิน และวันเข้าวัดกลายเป็นพระไม่กำหนดวันสึก', () => {
  const { ctx, me } = man(3, 2335, 40);
  const w = wifeOf(ctx, me, 8);
  child(ctx, me, 5, w);
  const p = answer(ctx, prepareEvent(ctx, 'ordain.wife', { actor: me.id, wife: w.id }), 'life')!;
  assert.deepEqual(p.options.map((o) => o.id), ['life_split', 'life_go', 'life_later']);
  for (const o of eventView(ctx, p, text).options.slice(0, 2)) assert.match(o.hint!, /พ้นจากการเป็นผัวเมีย/);
  answer(ctx, p, 'life_go');
  assert.ok(relationStrength(ctx, w.id, me.id, 'grudge') >= 0.3);
  assert.equal(me.robeWish?.life, true);
  ctx.state.meta.day = me.robeWish!.day;
  const eve = vassaToday(ctx).event!;
  answer(ctx, eve, 'sleep');
  assert.ok(isMonk(me) && !me.robe && me.cloister?.mentorId && me.cloister.peerId);
  assert.equal(livingSpouse(ctx, me), undefined);
  assert.equal(whereabouts(ctx, me), 'temple');
  assert.equal(ctx.state.characters[me.cloister!.peerId!]!.social.estate, 'monk');
});

test('ไม่มีคนสืบเรือน เกมบอกก่อนกด', () => {
  const { ctx, me } = man(4);
  for (const c of Object.values(ctx.state.characters)) if (c.id !== me.id) c.deathDay = 1;
  const v = eventView(ctx, prepareEvent(ctx, 'ordain.wish', { actor: me.id }), text);
  assert.ok(!v.options.some((o) => o.id === 'life'));
  assert.match(v.options.find((o) => o.id === 'life_last')!.hint!, /เรื่องของตระกูลจบที่นั่น/);
});

test('ส่งเรือนให้คนสืบทั้งที่ยังอยู่: ผู้เล่นเปลี่ยนเป็นลูก พระไม่ตาย บารมีลดเท่าเปลี่ยนรุ่น และพระกลับมาในเรื่องของลูก', () => {
  const { ctx, me } = man(5);
  const heir = child(ctx, me, 25);
  const dyn = ctx.state.dynasties[me.dynastyId!]!;
  dyn.prestige = 40;
  dyn.headNodeId = me.familyNodeId;
  ordainForLife(ctx, me);
  cloisterToday(ctx);
  const menu = interactionView(ctx, 'self', text).actions.filter((a) => a.group === 'robe');
  assert.ok(menu.some((a) => a.id === 'pass_house' && a.confirm), menu.map((a) => a.id).join());
  performInteraction(ctx, me, me, 'pass_house', heir.id);
  assert.equal(ctx.state.meta.playerCharacterId, heir.id);
  assert.ok(isAlive(me) && isMonk(me));
  assert.ok(dyn.prestige < 40 && dyn.prestige > 0);
  assert.equal(dyn.headNodeId, heir.familyNodeId);
  assert.equal(ctx.state.households[heir.householdId!]!.headId, heir.id, 'ผู้รับเป็นหัวเรือน');
  assert.ok(!Object.values(ctx.state.items).some((i) => i.ownerCharacterId === me.id));
  playerView(ctx, text);
  assert.equal(monkKin(ctx, heir), me);
  heir.birthDay = ctx.state.meta.day - 25 * 365;
  let got: PreparedEvent | null = null;
  for (let i = 0; i < 60 && !got; i++) got = kinMonkEvent(ctx);
  assert.match(got!.def.id, /^kinmonk\./);
  for (let d = 0; d < 400; d++) advanceDay(ctx);
  pruneState(ctx);
  assert.ok(ctx.state.characters[me.id], 'พระยังอยู่ในเกม');
  if (isAlive(me)) { assert.ok(!dyn.lives?.length); markDead(ctx, me, 'cause.illness' as never); }
  assert.equal(dyn.lives?.length, 1, 'ชีวิตของพระจดตอนตายจริง');
});

test('หมายเกณฑ์: บวชไม่ครบปีถูกสอบ คนที่ท่องไม่ได้ต้องสึกแล้วได้เรื่องเกณฑ์ · ครบปีพ้น', () => {
  for (const lit of [60, 0]) {
    const { ctx, me } = man(6, 2335, 30);
    ctx.state.meta.day = rainsOf(ctx, 2335).until + 10;
    ordainForLife(ctx, me);
    me.skills['literacy'] = lit;
    ctx.state.meta.day += 20;
    cloisterToday(ctx);
    const levy = content.events['war2336.levy']!;
    const p = examEvent(ctx, me, levy)!;
    assert.equal(p.def.id, 'temple.exam_dodge');
    const next = answer(ctx, p, 'exam');
    if (lit) { assert.ok(inRobe(me)); assert.equal(next, null); }
    else { assert.ok(!inRobe(me) && whereabouts(ctx, me) === 'home'); assert.equal(next?.def.id, 'war2336.levy'); assert.ok(!me.homecoming); }
    if (lit) { ctx.state.meta.day += 366; assert.equal(examEvent(ctx, me, levy), null); }
  }
});

test('สึกแล้วเมียเดิมยังครองตัว: รุ่งขึ้นถาม นางยอมก็เป็นผัวเมียกันอีก · หลัง 2478 ไม่ถาม', () => {
  for (const [year, warm] of [[2335, true], [2335, false], [2480, true]] as const) {
    const { ctx, me } = man(7, year);
    const w = wifeOf(ctx, me);
    set(ctx, w, me, 'affection', warm ? 0.8 : -0.2);
    ordainForLife(ctx, me);
    ctx.state.meta.day += 400;
    leaveMonkhood(ctx, me);
    ctx.state.meta.day++;
    const { event } = cloisterToday(ctx);
    if (year > 2478) { assert.equal(event, null); continue; }
    assert.equal(event?.def.id, 'leave.home');
    answer(ctx, event!, 'wife');
    assert.equal(livingSpouse(ctx, me)?.id, warm ? w.id : undefined);
    if (warm) assert.equal(me.householdId, w.householdId);
    assert.ok(me.householdId && ctx.state.households[me.householdId]);
    playerView(ctx, text);
  }
});

test('เซฟเก่าที่เป็นพระอยู่แล้ว: เปิดได้ นับพรรษาจากปีที่บวช และไม่ถามเรื่องกุญแจย้อนหลัง', () => {
  const { ctx, me } = man(8);
  child(ctx, me, 25); child(ctx, me, 22);
  ordainForLife(ctx, me);
  delete me.cloister;
  me.ordainedYear = 2325;
  playerView(ctx, text);
  cloisterToday(ctx);
  assert.equal(me.cloister!.rains, 10);
  assert.ok(me.cloister!.keysAsked);
  assert.match(playerView(ctx, text).vitals.find((r) => r.id === 'office')!.word, /10 พรรษา/);
});

test('พรรษาที่นับได้มีผลจริง และคำสรุปชีวิตมาจากสิ่งที่เลือกตอนท้าย', () => {
  const { ctx, me } = man(9);
  ordainForLife(ctx, me);
  Object.assign(me.cloister!, { discipline: 0.9, learning: 0.9, following: 0.9, next: 1e9 });
  ctx.state.meta.day = yearStart(ctx, 2335) + 302;
  me.stress = 0.5;
  const [merit, lit] = [me.merit, me.skills['literacy'] ?? 0];
  const { lines } = cloisterToday(ctx);
  assert.match(lines.join(), /ออกพรรษาที่ 1/);
  assert.ok(me.merit > merit && me.skills['literacy']! > lit && me.stress < 0.5);
  assert.equal(cloisterToday(ctx).lines.filter((l) => /ออกพรรษา/.test(l)).length, 0, 'นับปีละครั้ง');
  answer(ctx, prepareEvent(ctx, 'end.last_teaching', { actor: me.id }), 'pupils');
  assert.match(lifeEpithet(ctx, me), /ศิษย์/);
});

test('บทเฉพาะขึ้นทุกครั้งที่เรื่องนั้นจริง ไม่สลับไปเป็นบทกลาง', () => {
  const { ctx, me } = man(10);
  ordainForLife(ctx, me);
  cloisterToday(ctx);
  const love = spawnLocal(ctx, me, { sex: 'f', age: 45, distance: 'near' });
  for (let i = 0; i < 3; i++) assert.equal(prepareEvent(ctx, 'monk.leave', { actor: me.id, love: love.id }).instance.textKey, 'event.monk_leave.love');
  me.cloister!.place = 'ruin';
  const boy = spawnLocal(ctx, me, { sex: 'm', age: 9, distance: 'near' });
  for (let i = 0; i < 3; i++) assert.equal(prepareEvent(ctx, 'monk.temple_boy', { actor: me.id, boy: boy.id }).instance.textKey, 'event.monk_boy.ruin');
});

test('ครูตาย: ฉากที่ถามว่าจะอยู่ต่อไหมและคำตอบพูดเรื่องครูจริง ถามครั้งเดียว', () => {
  const { ctx, me } = man(11);
  ordainForLife(ctx, me);
  cloisterToday(ctx);
  const c = me.cloister!;
  Object.assign(c, { keysAsked: true, since: c.since - 800 });
  ctx.state.characters[c.mentorId!]!.deathDay = ctx.state.meta.day;
  c.next = ctx.state.meta.day;
  const p = cloisterToday(ctx).event!;
  assert.equal(p.instance.textKey, 'event.monk_leave.teacher');
  assert.equal(chooseOption(ctx, p, 'stay').outcome?.textKey, 'event.monk_leave.stay.teacher');
  c.next = ctx.state.meta.day;
  assert.notEqual(cloisterToday(ctx).event?.def.id, 'monk.leave');
});

test('ตั้งแต่ 2478 ไม่มีทางให้การเป็นผัวเมียจบด้วยการบวช · ลาราชการไปแล้วขอลาอีกไม่ได้', () => {
  const { ctx, me } = man(12, 2480, 55);
  const w = wifeOf(ctx, me);
  const ids = () => prepareEvent(ctx, 'ordain.wife', { actor: me.id, wife: w.id });
  assert.ok(!ids().options.some((o) => o.id === 'life'));
  const b = man(12, 2335, 55);
  b.me.office = { dept: 'x' } as never;
  b.me.rains = { year: 2320, full: true, mentorId: b.me.id, peerId: b.me.id };
  const p = prepareEvent(b.ctx, 'ritual.late_ordination', { actor: b.me.id });
  assert.ok(p.locked.has('rains') && !p.locked.has('ordain'));
});

test('บวชไม่สึกตอนบั้นปลายไม่ถามระหว่างศึกหรือเมื่อลูกเล็กไม่มีคนดูแล · หลังศึกถามเฉพาะปีถัดไปและคนที่บวชได้', () => {
  const { ctx, me } = man(13, 2335, 55);
  child(ctx, me, 25);
  const asked = () => { for (let i = 0; i < 80; i++) { delete me.askedOrdainYear; if (lateOrdinationEvent(ctx)) return true; } return false; };
  assert.ok(asked());
  ctx.state.meta.day = yearStart(ctx, 2309) + 105;
  me.birthDay = ctx.state.meta.day - 55 * 366;
  assert.ok(!asked());
  const key = content.historyEvents.find((h) => h.resolve)!;
  for (const [years, age, want] of [[1, 30, true], [12, 45, false], [1, 18, false]] as const) {
    const b = man(14, key.year + years, age);
    b.me.stress = 0.6;
    b.ctx.state.meta.campaigns = { [key.resolve!]: { mode: 'self', soldier: b.me.id } };
    assert.equal(!!afterWarEvent(b.ctx), want, `${years} ปี อายุ ${age}`);
  }
});

/** สภาพหลายแบบของเรื่องหนึ่งเรื่อง */
function scene(seed: number, id: string): { ctx: Ctx; b: Record<string, Character['id']> } {
  const { ctx, me } = man(seed, id === 'temple2326.papers' ? 2326 : 2335, id === 'temple.exam_dodge' ? 30 : 58);
  const S = ctx.state;
  const flip = (n = 0.5) => ctx.rng.chance(n);
  const w = wifeOf(ctx, me, seed % 2 ? 25 : 4);
  const kids = [child(ctx, me, 26, w), child(ctx, me, 23, w)];
  const love = spawnLocal(ctx, me, { sex: 'f', age: 50, distance: 'near' });
  const foe = spawnLocal(ctx, me, { sex: 'm', age: 40, distance: 'near' });
  const boy = spawnLocal(ctx, me, { sex: 'm', age: 9, distance: 'near', single: true });
  const mum = Object.values(S.characters).find((c) => c.familyNodeId === S.familyNodes[me.familyNodeId]!.fatherId);
  me.social.wealth = flip(0.6) ? 100 : 3;
  me.skills['literacy'] = flip() ? 60 : 0;
  const kin = kids[seed % 2]!;
  if (seed % 5 === 0) baby(ctx, kin);
  if (seed % 5 === 1) kin.stress = 0.8;
  if (seed % 5 === 2) for (const c of Object.values(S.characters)) if (c !== me && c.householdId === kin.householdId) c.social.wealth = 0;
  for (const c of [...kids, foe]) for (const t of Object.keys(c.personality) as Array<keyof Character['personality']>) c.personality[t] = ctx.rng.next();
  set(ctx, w, me, 'affection', flip() ? 0.7 : 0);
  const b: Record<string, Character['id']> = { actor: me.id };
  const roles = content.events[id]!.roles;
  const add = (role: string, c: Character | undefined, chance = 1) => { if (isAlive(c) && roles[role] && flip(chance)) b[role] = c.id; };
  if (id.startsWith('kinmonk.')) {
    const monk = seed % 3 === 0 ? kids[0]! : seed % 3 === 1 && isAlive(mum) ? mum : spawnLocal(ctx, me, { sex: 'm', age: 50, distance: 'near' });
    monk.social.estate = 'monk';
    add('kinMonk', monk);
    return { ctx, b };
  }
  if (['ordain.after_war', 'ritual.late_ordination'].includes(id)) { add('wife', w, 0.5); return { ctx, b }; }
  if (id === 'leave.home') { ordainForLife(ctx, me); S.meta.day += 400; leaveMonkhood(ctx, me); add('wife', w); add('child', kids[1], 0.5); return { ctx, b }; }
  ordainForLife(ctx, me);
  if (seed % 5 === 2) for (const c of Object.values(S.characters)) if (c !== me && c.householdId === kin.householdId) c.social.wealth = 0;
  me.cloister!.keysAsked = true;
  cloisterToday(ctx);
  const c = me.cloister!;
  c.place = (['near', 'teacher', 'ruin'] as const)[seed % 3]!;
  if (flip(0.3)) c.unlisted = true;
  if (flip()) c.pupilId = boy.id;
  add('mentor', S.characters[c.mentorId!], 0.8); add('peer', S.characters[c.peerId!], 0.7); add('pupil', c.pupilId ? boy : undefined);
  if (id === 'monk.leave') { const k = seed % 4; c.teacherGone = 'asked'; if (k === 0) add('love', love); else if (k === 1) add('kin', kin); else if (k === 2) delete c.teacherGone; }
  else {
    add('eldest', kids[0], 0.7); add('able', b['eldest'] ? kids[1] : undefined, 0.6); add('wife', w, 0.8); add('kin', kin); add('a', kids[0]); add('b', kids[1]);
    add('foe', foe, 0.5); add('boy', boy); add('child', kids[0], 0.6);
  }
  if (id === 'temple.exam_dodge') return { ctx, b };
  return { ctx, b };
}
function baby(ctx: Ctx, parent: Character): void { const k = child(ctx, parent, 0); k.birthDay = ctx.state.meta.day - 40; }

test('เดินทุกบทและทุกทางเลือกของชีวิตพระ: มีทางเปิดเสมอ ไม่มีช่องว่าง และทุกบทกับทุกคำตอบมีคนได้ยินจริง', () => {
  const heard = new Set<string>();
  for (const id of IDS) for (let seed = 1; seed <= 40; seed++) {
    const { ctx, b } = scene(seed, id);
    const walk = (path: string[]) => {
      const c = makeCtx(copy(ctx.state), content);
      let p: PreparedEvent | null = prepareEvent(c, id, b, id === 'temple.exam_dodge' ? ({ levy: 'war2336.levy' } as never) : undefined);
      for (const o of path) {
        const report = chooseOption(c, p!, o);
        const said = JSON.stringify([report.talk?.reply ?? null, report.outcome ?? null, report.notes]);
        assert.doesNotMatch(said, /undefined|NaN|\[object/, `${id} ${path.join(' ')}: ${said}`);
        for (const r of everyReply(content.events[id]!)) if (said.includes(`"${r.key}"`)) heard.add(r.key);
        p = prepareFollowUp(c, p!, report);
        if (p && p.def.id !== id) return void eventView(c, p, text);
      }
      if (!p) return void playerView(c, text);
      heard.add(p.instance.textKey ?? p.def.textKey);
      const v = eventView(c, p, text);
      for (const s of [v.text, v.title, ...v.options.flatMap((o) => [o.text, o.hint ?? '', o.note ?? ''])]) assert.doesNotMatch(s, /[{}]|undefined|event\./, `${id} seed ${seed}: ${s}`);
      const free = p.options.filter((o) => !p!.locked.has(o.id));
      assert.ok(free.length >= 1 && p.options.length <= 6, `${id} seed ${seed}: ${p.options.map((o) => o.id)}`);
      for (const o of free) walk([...path, o.id]);
    };
    walk([]);
  }
  const every = IDS.flatMap((id) => { const e = content.events[id]!; return [...(e.texts ?? [{ key: e.textKey }]).map((t) => t.key), ...everyReply(e).map((r) => r.key)]; });
  assert.deepEqual(every.filter((k) => !heard.has(k)), []);
});
