// หนึ่งพรรษาในวัด (vassa.ts, PLAN 20b ขั้น 1): วันตามปฏิทินจริง อยู่ครบ เจอฉากพอ ไม่มีบทที่อ้างคนที่ไม่มี และเรือนเดินต่อโดยไม่มีเรา
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { everyReply } from '../content';
import { ageOf, inRobe, isAlive, lunarOf, makeCtx, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { Character, RobeLean } from '../core/types';
import { eventView, interactionView, playerView } from '../engine/views';
import { loadContent } from '../simcompetent';
import { setRelation, spawnLocal } from './acquaintance';
import { chooseOption, prepareEvent, prepareFollowUp, type PreparedEvent } from './events';
import { emptyState, joinHousehold, livingSpouse, marry, spawnCharacter } from './factory';
import { stateOf } from './house';
import { yearlyIncome } from './livelihood';
import { bootstrapScenario } from './scenario';
import { remember } from './talk';
import { markDead } from './handover';
import { slaveConcubineProblem } from './interactions';
import { leaveMonkhood, ordainForLife } from './monk';
import { pruneState } from './prune';
import { askRobeEvent, askRobeProblem, leaveEarly, rainsAway, rainsOf, vassaToday } from './vassa';
import { whereabouts } from './whereabouts';
import { advanceDay } from './world';

const content = loadContent();
const text = JSON.parse(readFileSync('public/content/text.th.json', 'utf8')) as Record<string, string>;
const IDS = Object.keys(content.events).filter((id) => /^(ordain|vassa|rains)\./.test(id) && !['ordain.house', 'ordain.after_war', 'ordain.old_novice_monk'].includes(id));
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

function man(seed: number, year = 2330, age = 24): { ctx: Ctx; me: Character } {
  const ctx = makeCtx(emptyState(seed), content);
  bootstrapScenario(ctx);
  ctx.state.meta.day = yearStart(ctx, year) + 40;
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId]!;
  me.sex = 'm';
  me.birthDay = yearStart(ctx, year - age) + 5;
  me.social.wealth = 100;
  delete me.office;
  return { ctx, me };
}
function wifeOf(ctx: Ctx, me: Character, years = 3): Character {
  const w = spawnLocal(ctx, me, { sex: 'f', age: Math.max(20, ageOf(ctx, me) - 3), distance: 'near', single: true });
  marry(ctx, me, w, ctx.state.meta.day - years * 365);
  delete w.local; // เหมือน wed(): แต่งเข้ามาแล้วเป็นคนในเรือน
  joinHousehold(ctx, w, ctx.state.households[me.householdId!]!);
  return w;
}
function child(ctx: Ctx, me: Character, mother: Character, age: number): Character {
  const k = spawnCharacter(ctx, { name: 'จ้อย', sex: 'm', birthYear: yearOf(ctx, ctx.state.meta.day) - age, estate: 'phrai_som', father: me, mother, dynastyId: me.dynastyId, householdId: me.householdId } as never);
  k.birthDay = ctx.state.meta.day - age * 365 - 20;
  return k;
}
const answer = (ctx: Ctx, p: PreparedEvent, id?: string) => {
  const o = p.options.find((x) => (id ? x.id === id : !p.locked.has(x.id) && x.id !== 'drop'))!;
  return prepareFollowUp(ctx, p, chooseOption(ctx, p, o.id));
};
/** ข้ามไปจนถึงวันในวัด โดยไม่เดินโลกส่วนอื่น */
function enter(ctx: Ctx, me: Character, size: 'grand' | 'quiet' | 'bare' = 'quiet'): void {
  const day = rainsOf(ctx, yearOf(ctx, ctx.state.meta.day)).from;
  me.robeWish = { asked: ctx.state.meta.day, day, size };
  ctx.state.meta.day = day;
  const eve = vassaToday(ctx).event!;
  assert.equal(eve.def.id, 'vassa.eve');
  answer(ctx, eve, 'sleep');
  assert.ok(me.robe);
}

test('เข้าวัดก่อนเพ็ญเดือน 8 และออกได้หลังเพ็ญเดือน 11 ทุกปีของเกม', () => {
  const { ctx } = man(1);
  const B = content.balance.ordination.vassa;
  for (let y = 2288; y <= 2489; y++) {
    const { from, until } = rainsOf(ctx, y);
    assert.deepEqual([lunarOf(ctx, from + B.before).month, lunarOf(ctx, from + B.before).day], [8, 15], `${y}`);
    assert.deepEqual([lunarOf(ctx, until - B.after).month, lunarOf(ctx, until - B.after).day], [11, 15], `${y}`);
    assert.ok(until - from >= 90 && until - from <= 105, `${y}: ${until - from} วัน`);
  }
});

test('เล่นจริงตั้งแต่ขอบวชจนสึก: ชายอายุ 24 บวชได้ อยู่วัด 90 วันขึ้นไป เจออย่างน้อย 5 ฉาก ระหว่างนั้นไม่มีเรื่องที่เรือนและไม่มีรายได้', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const { ctx, me } = man(seed, 2335);
    me.occupation = content.trades.find((t) => t.work && !t.work.sex)!.id;
    assert.equal(askRobeProblem(ctx, me), '');
    answer(ctx, askRobeEvent(ctx, me), 'quiet');
    assert.ok(me.robeWish);
    let days = 0;
    const seen: string[] = [];
    let money: number | undefined;
    for (let d = 0; d < 330 && !me.rains && isAlive(me); d++) {
      const out = advanceDay(ctx);
      if (me.robe) {
        days++;
        assert.equal(whereabouts(ctx, me), 'temple');
        assert.match(playerView(ctx, text).vitals.find((r) => r.id === 'aim')!.word, /บวชอยู่/);
        if (money !== undefined) assert.ok(me.social.wealth <= money + 5, 'บวชอยู่ไม่มีรายได้จากงาน');
        money = me.social.wealth;
      }
      for (const s of out) if (s.type === 'event') {
        if (me.robe) {
          assert.ok((s.prepared.def.trigger.at ?? ['home']).includes('temple'), s.prepared.def.id);
          seen.push(s.prepared.def.id);
        }
        for (let p: PreparedEvent | null = s.prepared; p; ) p = answer(ctx, p, p.def.id === 'vassa.end' ? 'leave' : undefined);
        if (me.robe) money = me.social.wealth;
      }
    }
    assert.ok(isAlive(me), `seed ${seed} ตายก่อนจบ — เลือก seed อื่น`);
    assert.ok(me.rains?.full && !me.robe && whereabouts(ctx, me) === 'home', `seed ${seed}`);
    assert.ok(days >= 90, `อยู่ ${days} วัน`);
    assert.ok(seen.filter((id) => id.startsWith('vassa.')).length >= 5 && new Set(seen).size === seen.length, seen.join(' '));
    assert.ok(me.occupation && yearlyIncome(ctx, me) > 0, 'สึกแล้วกลับไปทำงานเดิม');
    assert.match(askRobeProblem(ctx, me)!, /เพิ่งสึก/);
  }
});

test('ขอบวชไม่ได้เมื่อมีเหตุจริง และหญิงหรือเด็กไม่เห็นเมนู', () => {
  const { ctx, me } = man(3);
  const why = () => askRobeProblem(ctx, me);
  me.sex = 'f';
  assert.equal(why(), null);
  me.sex = 'm';
  me.birthDay = ctx.state.meta.day - 15 * 365;
  assert.equal(why(), null);
  me.birthDay = ctx.state.meta.day - 60 * 366;
  assert.equal(why(), '', 'อายุ 60 ก็บวชได้');
  const estate = me.social.estate;
  me.social.estate = 'that';
  assert.match(why()!, /ทาส/);
  me.social.estate = estate;
  ctx.state.meta.day = yearStart(ctx, 2309) + 10;
  me.birthDay = ctx.state.meta.day - 30 * 366;
  assert.match(why()!, /ศึก/);
  // ลูกเล็กไม่มีผู้ใหญ่คนอื่นอยู่ที่เรือน
  const b = man(4);
  const w = wifeOf(b.ctx, b.me);
  child(b.ctx, b.me, w, 4);
  assert.equal(askRobeProblem(b.ctx, b.me), '');
  const hh = b.ctx.state.households[b.me.householdId!]!;
  for (const id of hh.memberIds) { const c = b.ctx.state.characters[id]!; if (c !== b.me && ageOf(b.ctx, c) >= 18) c.householdId = null; }
  hh.memberIds = hh.memberIds.filter((id) => b.ctx.state.characters[id]!.householdId === hh.id);
  assert.match(askRobeProblem(b.ctx, b.me)!, /ลูกยังเล็ก/);
});

test('ออกก่อนได้ เปลี่ยนใจได้ และระหว่างบวชทำเรื่องกับคนอื่นจากเมนูไม่ได้', () => {
  const { ctx, me } = man(5);
  const w = wifeOf(ctx, me);
  enter(ctx, me);
  assert.ok(interactionView(ctx, w.id, text).actions.every((a) => a.problem), 'ปุ่มของเมียปิดหมด');
  assert.deepEqual(interactionView(ctx, 'self', text).actions.filter((a) => a.group === 'robe').map((a) => a.id), ['disrobe']);
  const r = me.robe!;
  const was = r.peerEstate;
  leaveEarly(ctx, me);
  assert.equal(me.rains?.full, false);
  assert.ok(!inRobe(me));
  assert.equal(ctx.state.characters[r.peerId]!.social.estate, was, 'เพื่อนร่วมพรรษากลับไปเป็นอย่างเดิม');
});

test('พระอาจารย์หรือเพื่อนตายกลางพรรษา มีรูปอื่นมาแทนและบอกไว้', () => {
  const { ctx, me } = man(6);
  enter(ctx, me);
  const r = me.robe!;
  const gone = [r.mentorId, r.peerId];
  for (const id of gone) ctx.state.characters[id]!.deathDay = ctx.state.meta.day;
  ctx.state.meta.day += 4;
  const { lines, event } = vassaToday(ctx);
  assert.equal(lines.length, 2);
  assert.ok(!gone.includes(r.mentorId) && !gone.includes(r.peerId));
  assert.equal(event?.def.id, 'vassa.first_alms');
  for (const id of [r.mentorId, r.peerId]) assert.ok(inRobe(ctx.state.characters[id]!));
});

test('บวชต่อทั้งที่มีเมีย: พ้นจากผัวเมีย สินตกแก่นาง แบ่งไว้ก่อนแล้วไม่ตกซ้ำ', () => {
  for (const split of [false, true]) {
    const { ctx, me } = man(7);
    const w = wifeOf(ctx, me);
    const before = w.social.wealth;
    if (split) { const p = answer(ctx, askRobeEvent(ctx, me), 'ask')!; answer(ctx, p, 'split'); assert.equal(me.social.wealth, 50); delete me.robeWish; }
    enter(ctx, me);
    ctx.state.meta.day = me.robe!.until;
    const left = me.social.wealth;
    const end = vassaToday(ctx).event!;
    assert.equal(end.def.id, 'vassa.end');
    assert.ok(!end.options.some((o) => o.id === 'stay'), 'มีเมียต้องพูดกับนางก่อน');
    answer(ctx, answer(ctx, end, 'stay_wife')!, 'firm');
    assert.equal(me.social.estate, 'monk');
    assert.equal(livingSpouse(ctx, me), undefined);
    assert.equal(me.social.wealth, 0);
    assert.equal(w.social.wealth, before + (split ? 50 : left));
  }
});

test('เมียไม่ตั้งท้องช่วงที่ผัวอยู่วัด', () => {
  const { ctx, me } = man(8);
  const { from, until } = rainsOf(ctx, 2330);
  assert.equal(rainsAway(ctx, me, from + 10), undefined);
  me.rains = { year: 2330, full: true, mentorId: me.id, peerId: me.id };
  assert.equal(rainsAway(ctx, me, from + 10), until);
  assert.equal(rainsAway(ctx, me, from - 1), undefined);
  assert.equal(rainsAway(ctx, me, until), undefined);
});

/** สภาพหนึ่งแบบของเรื่องหนึ่งเรื่อง — สุ่มให้ครบทุกบท */
function scene(seed: number, id: string): { ctx: Ctx; b: Record<string, Character['id']> } {
  const old = seed % 5 === 0;
  const { ctx, me } = man(seed, seed % 3 ? 2330 : 2300, old ? 58 : 24);
  const S = ctx.state;
  const flip = (n = 0.5) => ctx.rng.chance(n);
  const kin = (key: 'motherId' | 'fatherId') => Object.values(S.characters).find((c) => c.familyNodeId === S.familyNodes[me.familyNodeId]![key]);
  const parents = seed % 6 !== 2;
  for (const c of [kin('motherId'), kin('fatherId')]) if (c && !parents) c.deathDay = S.meta.day - 3000;
  const wife = seed % 2 || id === 'ordain.wife' ? wifeOf(ctx, me, old ? 25 : 3) : undefined;
  if (wife && flip(0.25)) wife.pregnancy = { memberId: me.id, partnerId: wife.id, dueDay: S.meta.day + 40 };
  const kid = wife && flip() ? child(ctx, me, wife, 4) : undefined;
  me.stress = flip(0.3) ? 0.6 : 0.1;
  me.skills['literacy'] = flip() ? 60 : 0;
  me.social.wealth = flip(0.7) ? 100 : 3;
  if (flip(0.3)) me.wasNovice = true;
  for (const c of [me, wife]) if (c) for (const t of Object.keys(c.personality) as Array<keyof Character['personality']>) c.personality[t] = ctx.rng.next();
  if (flip(0.25)) { const gone = spawnCharacter(ctx, { sex: 'm', birthYear: 2300, estate: 'phrai_som', father: me } as never); S.familyNodes[gone.familyNodeId]!.deathYear = yearOf(ctx, S.meta.day); gone.deathDay = S.meta.day; }
  if (id.startsWith('ordain.') && flip(0.3)) me.rains = { year: 2290, full: true, mentorId: me.id, peerId: me.id };
  const love = spawnLocal(ctx, me, { sex: 'f', age: 21, distance: 'near', single: true });
  const foe = spawnLocal(ctx, me, { sex: 'm', age: 30, distance: 'near' });
  for (const c of [love, foe]) for (const t of Object.keys(c.personality) as Array<keyof Character['personality']>) c.personality[t] = ctx.rng.next();
  love.skills['literacy'] = flip() ? 40 : 0;
  if (flip()) setRelation(ctx, love.id, me.id, 'friend', 0.9);
  const mum = kin('motherId'), dad = kin('fatherId');
  for (const c of [wife, mum, dad]) if (c) S.relations[`${c.id}|${me.id}|affection`] = { id: `${c.id}|${me.id}|affection`, from: c.id, to: me.id, kind: 'affection', strength: flip(0.4) ? 0.1 : 0.7, sinceDay: 0 } as never;
  const b: Record<string, Character['id']> = { actor: me.id };
  const add = (role: string, c: Character | undefined) => { if (isAlive(c) && content.events[id]!.roles[role]) b[role] = c.id; };
  if (/^(vassa|rains)\./.test(id) && id !== 'vassa.eve') {
    enter(ctx, me, (['grand', 'quiet', 'bare'] as const)[seed % 3]);
    const r = me.robe!;
    const lean = ([undefined, 'study', 'still', 'people'] as const)[seed % 4] as RobeLean | undefined;
    if (lean || id === 'vassa.teacher_word') r.leans[lean ?? 'people'] = 3;
    const peer = S.characters[r.peerId]!;
    for (const t of Object.keys(peer.personality) as Array<keyof Character['personality']>) peer.personality[t] = ctx.rng.next();
    const topic = [undefined, 'rains.kind', 'rains.quarrel', 'rains.told', 'rains.chant'][Math.floor(ctx.rng.range(0, 5))];
    if (topic) remember(ctx, me, r.peerId, topic);
    if (id === 'rains.peer' && flip(0.4)) setRelation(ctx, r.peerId, me.id, 'friend', 0.5);
    const word = [undefined, 'rains.called', 'rains.home', 'rains.helped'][Math.floor(ctx.rng.range(0, 4))];
    if (word) remember(ctx, me, r.mentorId, word);
    if (id.startsWith('rains.')) { if (flip(0.2)) leaveEarly(ctx, me); else { S.meta.day = r.until; answer(ctx, prepareEvent(ctx, 'vassa.end', { actor: me.id, mentor: r.mentorId, peer: r.peerId }), 'leave'); } S.meta.day += 400; }
    add('mentor', S.characters[r.mentorId]); add('peer', peer);
    if (flip(0.2)) S.meta.epidemic = { places: Object.fromEntries(Object.keys(content.places).map((p) => [p, { arrivedDay: S.meta.day - 5 }])) } as never;
    if (id === 'vassa.home_trouble') {
      const k = seed % 4;
      if (k === 0) add('sick', mum ?? dad ?? foe); else if (k === 1) add('wife', wife); else if (k === 2) { const hh = S.households[me.householdId!]!; hh.house = { ...stateOf(ctx, hh), stormed: yearOf(ctx, S.meta.day) }; }
      return { ctx, b };
    }
  }
  if (id === 'vassa.eve') me.robeWish = { asked: S.meta.day, day: S.meta.day, size: (['grand', 'quiet', 'bare'] as const)[seed % 3]! };
  if (id === 'vassa.first_alms') { const g = seed % 5; if (g === 0) { delete me.wasNovice; me.robe!.first = true; } add(...((g < 2 ? ['mother', mum] : g === 2 ? ['father', dad] : g === 3 ? (wife ? ['wife', wife] : ['child', kid]) : ['child', kid]) as [string, Character | undefined])); return { ctx, b }; }
  add('mother', flip(0.7) ? mum : undefined); add('father', dad); add('wife', wife); add('child', kid); add('love', love); add('foe', foe);
  return { ctx, b };
}

test('เดินทุกบทและทุกทางเลือกในหลายสภาพ: มีทางเปิดเสมอ ไม่มีช่องว่าง และทุกบทกับทุกคำตอบมีคนได้ยินจริง', () => {
  const heard = new Set<string>();
  for (const id of IDS) for (let seed = 1; seed <= 90; seed++) {
    const { ctx, b } = scene(seed, id);
    const walk = (path: string[]) => {
      const c = makeCtx(copy(ctx.state), content);
      let p: PreparedEvent | null = prepareEvent(c, id, b);
      for (const o of path) {
        const report = chooseOption(c, p!, o);
        const said = JSON.stringify([report.talk?.reply ?? null, report.outcome ?? null, report.notes]);
        assert.doesNotMatch(said, /undefined|NaN|\[object/, `${id} ${path.join(' ')}: ${said}`);
        for (const r of everyReply(content.events[id]!)) if (said.includes(`"${r.key}"`)) heard.add(r.key);
        p = prepareFollowUp(c, p!, report);
      }
      if (!p) return;
      heard.add(p.instance.textKey ?? p.def.textKey);
      const v = eventView(c, p, text);
      for (const s of [v.text, v.title, ...v.options.flatMap((o) => [o.text, o.hint ?? '', o.note ?? ''])]) assert.doesNotMatch(s, /[{}]|undefined|event\./, `${id} seed ${seed} ${path.join(' ')}: ${s}`);
      const free = p.options.filter((o) => !p!.locked.has(o.id));
      assert.ok(free.length >= 1 && p.options.length <= 6, `${id} seed ${seed}: ${p.options.map((o) => o.id)}`);
      for (const o of free) walk([...path, o.id]);
    };
    walk([]);
  }
  const every = IDS.flatMap((id) => { const e = content.events[id]!; return [...e.texts!.map((t) => t.key), ...everyReply(e).map((r) => r.key)]; });
  assert.deepEqual(every.filter((k) => !heard.has(k)), []);
});

test('ครองผ้าอยู่ขึ้นภาพพระแม้เป็นลูกขุนนาง และคนในวัดมีป้ายบอกว่าเป็นใคร', () => {
  const { ctx, me } = man(5);
  const tags = () => playerView(ctx).portraitTags!;
  assert.ok(!tags().includes('role:monk'));
  enter(ctx, me);
  assert.ok(tags().includes('role:monk') && tags().includes('estate:monk'), tags().join(' '));
  const cast = eventView(ctx, prepareEvent(ctx, 'vassa.teacher_word', { actor: me.id, mentor: me.robe!.mentorId }), text).cast!;
  assert.deepEqual(cast.map((c) => c.tie), ['พระอาจารย์']);
});

test('อยู่วัดต่อแล้วเรื่องทางโลกจบจริง สึกกลับมามีเรือน และสินที่เมียรับไว้ยังได้คืน', () => {
  // หมั้นและเกี้ยวค้างอยู่ → เลิกตอนบวชต่อ
  const a = man(5);
  const love = spawnLocal(a.ctx, a.me, { sex: 'f', age: 20, distance: 'near', single: true });
  setRelation(a.ctx, a.me.id, love.id, 'acquaintance', 0.6);
  enter(a.ctx, a.me);
  a.me.betrothal = { toId: love.id, weddingDay: a.ctx.state.meta.day + 400, sinsot: 10 } as never;
  a.ctx.state.intents['int_t' as never] = { id: 'int_t', kind: 'court', approach: 'x', actorId: a.me.id, targetId: love.id, startDay: 0, progress: 0, months: 5, bonus: 0 } as never;
  const b0 = rainsOf(a.ctx, yearOf(a.ctx, a.ctx.state.meta.day)).until;
  a.ctx.state.meta.day = b0;
  delete a.me.robe;
  const said = ordainForLife(a.ctx, a.me).join(' ');
  assert.ok(!a.me.betrothal && !Object.values(a.ctx.state.intents).some((i) => i.actorId === a.me.id));
  assert.match(said, /การหมั้นกับ/);

  // อยู่กันสองคนผัวเมีย ไม่มีลูก
  const { ctx, me } = man(6);
  const w = wifeOf(ctx, me);
  const hh = ctx.state.households[me.householdId!]!;
  for (const id of [...hh.memberIds]) if (id !== me.id && id !== w.id) { const c = ctx.state.characters[id]!; hh.memberIds = hh.memberIds.filter((x) => x !== id); c.householdId = null; }
  ordainForLife(ctx, me);
  ctx.state.meta.day += 400;
  pruneState(ctx);
  assert.ok(ctx.state.characters[w.id], 'เมียเดิมต้องยังอยู่');
  leaveMonkhood(ctx, me);
  assert.ok(me.social.wealth >= 99);
  assert.ok(me.householdId && ctx.state.households[me.householdId]);
  assert.equal(askRobeProblem(ctx, me), 'เพิ่งสึกมาไม่นาน');
});

test('อยู่คนเดียวแล้วบวชต่อ สึกมาตั้งเรือนใหม่ · แบ่งสินแล้วเหลือลูกเล็ก สินไม่ตกวัด', () => {
  const { ctx, me } = man(7);
  const hh = ctx.state.households[me.householdId!]!;
  for (const c of Object.values(ctx.state.characters)) if (c.id !== me.id) c.deathDay = 1;
  hh.memberIds = [me.id];
  hh.headId = me.id;
  ordainForLife(ctx, me);
  const said = leaveMonkhood(ctx, me).join(' ');
  assert.ok(me.householdId && ctx.state.households[me.householdId]!.headId === me.id);
  assert.match(said, /ตั้งเรือนใหม่/);

  const b = man(8);
  const w = wifeOf(b.ctx, b.me);
  child(b.ctx, b.me, w, 6);
  const home = b.ctx.state.households[b.me.householdId!]!;
  for (const id of home.memberIds) { const c = b.ctx.state.characters[id]!; if (c.id !== b.me.id && c.id !== w.id && ageOf(b.ctx, c) >= 18) c.deathDay = 1; }
  b.me.splitWith = w.id;
  const before = w.social.wealth;
  assert.match(ordainForLife(b.ctx, b.me).join(' '), /ยกทรัพย์/);
  assert.equal(w.social.wealth, before + 100);
});

test('ครองผ้าอยู่รับเมียบ่าวไม่ได้ · ตายระหว่างพรรษา คนที่บวชพร้อมกันกลับเป็นอย่างเดิม', () => {
  const { ctx, me } = man(9);
  const hh = ctx.state.households[me.householdId!]!;
  hh.headId = me.id;
  hh.retainers = { ...(hh.retainers ?? {}), that: 3 } as never;
  enter(ctx, me);
  assert.equal(slaveConcubineProblem(ctx, me), 'บวชอยู่');
  const peer = ctx.state.characters[me.robe!.peerId]!;
  assert.equal(peer.social.estate, 'monk');
  markDead(ctx, me, 'cause.illness' as never);
  assert.notEqual(peer.social.estate, 'monk');
});
