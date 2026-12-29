// บทสนทนาหลายจังหวะ (docs/design-dialogue.md): เดินทุกทางในหลายสภาพ คำตอบตรงกับที่บอกไว้ก่อนเลือก จำได้ และไม่เกินวัย
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkTalk, everyOption, everyReply, MAX_EXCHANGES } from '../content';
import { ageOf, makeCtx, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { Character, GameEventDef, TroubleCause } from '../core/types';
import { eventView, inspectView } from '../engine/views';
import { loadContent } from '../simcompetent';
import { setRelation, spawnLocal } from './acquaintance';
import { tickOutings } from './chores';
import { chooseOption, prepareEvent, prepareFollowUp, replyTo, restoreEvent, snapshotEvent, type PendingEventSnapshot, type PreparedEvent } from './events';
import { emptyState, joinHousehold, livingSpouse, marry } from './factory';
import { startIntent } from './intent';
import { bootstrapScenario } from './scenario';
import { forget, leaning, mayCourt, recalled, remember } from './talk';

const content = loadContent();
const text = JSON.parse(readFileSync('public/content/text.th.json', 'utf8')) as Record<string, string>;
const TALKS = Object.values(content.events).filter((e) => e.nodes);
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** ผู้เล่นวัย age ในปี year กับคนแถวบ้าน — นิสัยสุ่มตาม seed */
function meet(seed: number, o: { year?: number; sex?: 'm' | 'f'; age?: number; friend?: boolean } = {}) {
  const ctx = makeCtx(emptyState(seed), content);
  bootstrapScenario(ctx);
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId]!;
  ctx.state.meta.day = yearStart(ctx, o.year ?? 2300) + 20;
  me.sex = o.sex ?? 'm';
  const age = o.age ?? 20;
  me.birthDay = yearStart(ctx, (o.year ?? 2300) - age) - 40;
  const them = spawnLocal(ctx, me, { sex: o.friend ? me.sex : me.sex === 'm' ? 'f' : 'm', age: o.friend ? age : 19, distance: 'near', single: true });
  for (const t of Object.keys(them.personality) as Array<keyof Character['personality']>) them.personality[t] = ctx.rng.next();
  me.stress = ctx.rng.next() * 0.6;
  return { ctx, me, them };
}
/** ใส่เรื่องหนักใจให้ พร้อมสภาพจริงที่ทำให้เรื่องนั้นยังเป็นอยู่ตอนนี้ */
function grieve(ctx: Ctx, who: Character, me: Character, cause: TroubleCause) {
  const day = ctx.state.meta.day;
  const house = ctx.state.households[me.householdId!]!;
  if (cause === 'money') for (const id of house.memberIds) ctx.state.characters[id]!.social.wealth = 0;
  if (cause === 'kin_ill') { if (!livingSpouse(ctx, me)) marry(ctx, me, who); me.illYear = yearOf(ctx, day); }
  if (cause === 'crowded') for (let i = 0; i < 30; i++) joinHousehold(ctx, spawnLocal(ctx, me, { sex: 'f', age: 30, distance: 'near' }), house);
  who.stress = Math.max(who.stress, 0.6);
  who.troubles = [{ cause, amount: 0.5, day }];
}
/** เคยไปด้วยกันมาแล้วหนหนึ่ง และจบไปอย่างเงียบๆ */
function met(ctx: Ctx, event: string, me: Character, role: string, them: Character) {
  const p = prepareEvent(ctx, event, { actor: me.id, [role]: them.id });
  chooseOption(ctx, p, p.options.filter((o) => !p.locked.has(o.id)).at(-1)!.id);
}
/** เรื่องเดียวกันจากสภาพที่คัดลอกมา เล่นไปตามทาง path */
function replay(state: Ctx['state'], open: (ctx: Ctx) => PreparedEvent, path: string[]) {
  const ctx = makeCtx(copy(state), content);
  let p: PreparedEvent | null = open(ctx);
  for (const id of path) p = prepareFollowUp(ctx, p!, chooseOption(ctx, p!, id));
  return { ctx, p };
}

test('ตัวตรวจเนื้อหาจับบทสนทนาที่ผิดได้ทุกแบบ', () => {
  const broken = (change: (e: GameEventDef) => void, why: RegExp) => {
    const e = copy(content.events['outing.lotus_m']!);
    change(e);
    assert.throws(() => checkTalk(e), why);
  };
  checkTalk(copy(content.events['outing.lotus_m']!));
  broken((e) => { e.options[0]!.talk = 'nowhere'; }, /ไม่มีจังหวะ/);
  broken((e) => { e.nodes!['wish']!.options.push({ id: 'x', textKey: 'x', effects: [], talk: 'warm' }); }, /วนกลับ|ยาวเกิน/);
  broken((e) => { e.nodes!['lost'] = copy(e.nodes!['home']!); }, /ไปไม่ถึง/);
  broken((e) => { e.nodes!['warm']!.replies.pop(); }, /คำตอบข้อสุดท้าย/);
  broken((e) => { e.nodes!['warm']!.replies[0]!.when = []; }, /บังข้อหลัง/);
  broken((e) => { const n = e.nodes!['warm']!; n.options = n.options.filter((o) => o.id !== 'lead'); }, /ไม่มีทางจบ/);
  broken((e) => { e.options[0]!.after = ['event.nothing']; }, /after/);
  broken((e) => { e.options[0]!.risk = { base: 0.5, hintKey: 'x', fail: { textKey: 'x', effects: [] } } as never; }, /ใส่ replies risk/);
  broken((e) => { e.courting = 'ghost'; }, /courting/);
});

test('ทุกข้อความของบทสนทนามีจริง และไม่มีคีย์ค้าง', () => {
  const used = new Set<string>();
  for (const e of TALKS) {
    for (const k of [e.textKey, `${e.textKey}.title`, ...(e.texts ?? []).map((t) => t.key)]) used.add(k);
    for (const r of everyReply(e)) for (const k of [r.key, r.why, r.sign]) if (k) used.add(k);
    for (const o of everyOption(e)) for (const k of [o.textKey, ...(o.texts ?? []).map((t) => t.key), ...(o.closed ?? []).map((c) => c.reason), o.risk?.successKey, o.risk?.fail.textKey]) if (k) used.add(k);
    for (const o of [...everyReply(e).flatMap((r) => r.effects ?? []), ...everyOption(e).flatMap((x) => x.effects)]) if (o.op === 'remember') used.add(`talk.topic.${o.topic}`);
  }
  assert.deepEqual([...used].filter((k) => text[k] === undefined && !/^talk\.topic\.still$/.test(k)), []);
  assert.deepEqual(Object.keys(text).filter((k) => /^(event\.(lotus_[mf]|pond_)|talk\.(sign|manner|closed)\.)/.test(k) && !used.has(k)), []);
});

test('เดินทุกทาง: มีทางเลือกเปิดเสมอ จบใน 4 จังหวะ ไม่มีช่องว่าง และคำตอบตรงกับที่บอกไว้ก่อนเลือก', () => {
  const heard = new Set<string>();
  let walked = 0;
  const explore = (state: Ctx['state'], open: (ctx: Ctx) => PreparedEvent) => {
    const visit = (path: string[]) => {
      const { ctx, p } = replay(state, open, path);
      if (!p) { walked++; return; }
      assert.ok(path.length < MAX_EXCHANGES, `${p.def.id}: ${path.join(' ')} ยาวเกิน`);
      const v = eventView(ctx, p, text);
      heard.add(p.instance.textKey ?? p.def.textKey);
      for (const s of [v.text, v.manner ?? '', ...v.options.flatMap((o) => [o.text, o.hint ?? '', o.note ?? ''])]) assert.doesNotMatch(s, /[{}]|undefined|event\.|talk\./, `${p.def.id} ${path.join(' ')}: ${s}`);
      const free = p.options.filter((o) => !p.locked.has(o.id));
      assert.ok(free.length >= 1 && p.options.length <= 5, `${p.def.id} ${path.join(' ')}: ${p.options.map((o) => o.id)}`);
      for (const o of free) {
        const said = replyTo(ctx, p, o);
        const there = replay(state, open, path);
        const report = chooseOption(there.ctx, there.p!, o.id);
        const got = report.talk ? report.talk.reply : report.outcome;
        if (said) { heard.add(said.key); assert.ok(JSON.stringify(got ?? null).includes(said.key), `${p.def.id} ${o.id}: บอกไว้ ${said.key} ได้ ${JSON.stringify(got)}`); }
        visit([...path, o.id]);
      }
    };
    visit([]);
  };
  for (let s = 1; s <= 120; s++) for (const sex of ['m', 'f'] as const) {
    const { ctx, me, them } = meet(s * 97 + (sex === 'm' ? 0 : 5), { sex, year: [2300, 2380, 2430, 2470][s % 4]! });
    const topics = sex === 'm' ? ['wish.far', 'wish.market', 'wish.temple', 'wish.quiet', 'wish.school'] : ['wish.rice', 'wish.house', 'wish.ferry', 'wish.pond'];
    const past: string[][] = [[], [], [], [], [topics[s % topics.length]!, 'still'], [topics[s % topics.length]!, 'promise'], ['date'], ['stood'], ['refused'], ['told'], [topics[s % topics.length]!, 'date', 'still', 'home']];
    const had = past[s % past.length]!;
    if (had.length) met(ctx, `outing.lotus_${sex}`, me, 'stranger', them);
    for (const t of had) remember(ctx, me, them.id, t);
    if (s % 5 === 0 || s % 7 === 1) setRelation(ctx, me.id, them.id, 'acquaintance', 0.5);
    if (ctx.rng.chance(0.4)) setRelation(ctx, them.id, me.id, 'friend', 0.8);
    // เคยได้ยินคำตอบแบบครั้งเดียวไปแล้ว — ต้องได้ยินคำอื่นแทน
    if (ctx.rng.chance(0.5)) (ctx.state.meta.told ??= {})[sex === 'm' ? 'event.lotus_m.stuck' : 'event.lotus_f.sunk'] = [2290, 1] as never;
    if (ctx.rng.chance(0.7)) { me.stress = 0.5; me.troubles = [{ cause: 'grief', amount: 0.4, day: ctx.state.meta.day }] as never; }
    if (ctx.rng.chance(0.5)) for (const e of TALKS) for (const r of everyReply(e)) if (r.once) (ctx.state.meta.told ??= {})[r.key] = [yearOf(ctx, ctx.state.meta.day) - 1, 1] as never;
    explore(ctx.state, (c) => prepareEvent(c, `outing.lotus_${sex}`, { actor: me.id, stranger: them.id }));
    // คู่ครอง: เคยเจอกันที่บึง เพิ่งแต่ง แต่งนาน เย็นชา และมีเรื่องในใจต่างกัน
    const pair = meet(s * 53, { sex, age: s % 4 === 2 ? 52 : 26 });
    const T = pair.ctx.state.meta.day;
    if (s % 4 === 2) pair.them.birthDay = T - 50 * 366;
    if (pair.ctx.rng.chance(0.5)) (pair.ctx.state.meta.told ??= {})[sex === 'm' ? 'event.lotus_m.stuck' : 'event.lotus_f.sunk'] = [2290, 1] as never;
    if (s % 4 === 0 || s % 4 === 3) {
      const m = prepareEvent(pair.ctx, `outing.lotus_${sex}`, { actor: pair.me.id, stranger: pair.them.id });
      chooseOption(pair.ctx, m, m.options.find((o) => ['laugh', 'dive', 'haul'].includes(o.id) && !m.locked.has(o.id) && pair.ctx.rng.chance(0.7))?.id ?? m.options.find((o) => !m.locked.has(o.id))!.id);
    }
    marry(pair.ctx, pair.me, pair.them, T - (s % 4 === 2 ? 25 : s % 8 === 1 ? 8 : 1) * 365);
    joinHousehold(pair.ctx, pair.them, pair.ctx.state.households[pair.me.householdId!]!);
    pair.ctx.state.relations[`${pair.them.id}|${pair.me.id}|affection`] = { from: pair.them.id, to: pair.me.id, kind: 'affection', strength: s % 5 === 0 ? 0.1 : 0.6, sinceDay: T } as never;
    pair.me.social.wealth = 20;
    const cause = (['money', 'kin_ill', 'crowded', 'labor', 'grief', undefined] as const)[s % 6];
    if (cause) grieve(pair.ctx, pair.them, pair.me, cause);
    explore(pair.ctx.state, (c) => prepareEvent(c, 'outing.pond_home', { actor: pair.me.id, spouse: pair.them.id }));
    const drunk = meet(s * 41, { sex });
    joinHousehold(drunk.ctx, drunk.them, drunk.ctx.state.households[drunk.me.householdId!]!);
    drunk.them.stress = 0.9;
    drunk.ctx.state.relations[`${drunk.them.id}|${drunk.me.id}|affection`] = { from: drunk.them.id, to: drunk.me.id, kind: 'affection', strength: s % 7 === 0 ? 0.1 : 0.6, sinceDay: 0 } as never;
    drunk.me.social.wealth = 20;
    const why = ([undefined, 'grief', 'money', 'kin_ill', 'crowded', 'labor'] as const)[s % 6];
    if (why) grieve(drunk.ctx, drunk.them, drunk.me, why);
    explore(drunk.ctx.state, (c) => prepareEvent(c, 'home.kin_drinks', { actor: drunk.me.id, kin: drunk.them.id }));
    const kid = meet(s * 31, { sex, age: 13, friend: true });
    if (s % 3 === 1) met(kid.ctx, 'outing.pond_friends', kid.me, 'friend', kid.them);
    if (s % 3 === 0) remember(kid.ctx, kid.me, kid.them.id, 'swear');
    explore(kid.ctx.state, (c) => prepareEvent(c, 'outing.pond_friends', { actor: kid.me.id, friend: kid.them.id }));
  }
  assert.ok(walked > 1200, `เดินได้ ${walked} ทาง`);
  const every = TALKS.map((e) => e.id).flatMap((id) => { const e = content.events[id]!; return [...e.texts!.map((t) => t.key), ...everyReply(e).map((r) => r.key)]; });
  const never = every.filter((k) => !heard.has(k));
  // เกี้ยวกันอยู่ต้องตั้งความตั้งใจจริง ทดสอบแยก · บทบ้านของแต่ละอาชีพขึ้นกับว่าสุ่มได้อาชีพไหน
  assert.deepEqual(never.filter((k) => !/courting|side\.court|\.home\./.test(k)), []);
});

test('ความจำ: นัดแล้วเดือนหน้าต้องมา ไปแล้วไม่ค้าง ปฏิเสธแล้วชวนซ้ำไม่ได้ และเรื่องที่ถามแล้วไม่ถามซ้ำ', () => {
  const { ctx, me, them } = meet(11);
  const open = () => prepareEvent(ctx, 'outing.lotus_m', { actor: me.id, stranger: them.id });
  remember(ctx, me, them.id, 'date');
  me.lastActs = { talk: ctx.state.meta.day };
  const next = tickOutings(ctx, 0);
  assert.deepEqual(next.map((r) => [r.event, r.bindings['stranger']]), [['outing.lotus_m', them.id]], 'นัดไม่ต้องทอยและไม่รอช่วงห่าง');
  const p = open();
  assert.equal(p.instance.textKey, 'event.lotus_m.kept');
  assert.deepEqual(p.options.map((o) => o.id), ['go', 'skip'], 'วันนัดเลือกได้แค่ไปหรือไม่ไป');
  chooseOption(ctx, p, 'skip');
  assert.equal(recalled(me, them.id, 'date'), undefined);
  assert.equal(open().instance.textKey, 'event.lotus_m.stood');
  forget(me, them.id);
  setRelation(ctx, me.id, them.id, 'acquaintance', 0.5);
  remember(ctx, me, them.id, 'wish.far');
  const q = open();
  const side = prepareFollowUp(ctx, q, chooseOption(ctx, q, 'greet'))!;
  assert.ok(!side.options.some((o) => o.id === 'wish') && side.options.some((o) => o.id === 'still'));
  remember(ctx, me, them.id, 'refused');
  const again = open();
  assert.equal(again.instance.textKey, 'event.lotus_m.refused');
  // คู่ไปแล้ว นัดเก่าหายไปเอง
  forget(me, them.id);
  remember(ctx, me, them.id, 'date');
  them.eloped = { withId: me.id, sinceDay: 0 } as never;
  them.local!.wed = true;
  assert.ok(!tickOutings(ctx, 0).some((r) => r.bindings['stranger'] === them.id));
  assert.equal(recalled(me, them.id, 'date'), undefined);
});

test('ความจำมีขนาดจำกัดในเซฟ', () => {
  const { ctx, me, them } = meet(12);
  const B = content.balance.talk;
  for (let i = 0; i < 60; i++) remember(ctx, me, them.id, `t${i}`);
  assert.equal(Object.keys(me.talks![them.id]!).length, B.topics);
  assert.ok(recalled(me, them.id, 't59') !== undefined, 'เรื่องล่าสุดยังอยู่');
  for (let i = 0; i < 40; i++) remember(ctx, me, `chr_x${i}` as Character['id'], 'wish.far');
  assert.equal(Object.keys(me.talks!).length, B.people);
  assert.ok(JSON.stringify(me.talks).length < 2500);
  // หน้าของเขาบอกสิ่งที่คุยกันไว้เป็นคำ ไม่ใช่ชื่อหัวข้อดิบ
  forget(me, them.id);
  for (const t of ['wish.temple', 'still', 'promise']) remember(ctx, me, them.id, t);
  const page = JSON.stringify(inspectView(ctx, them.familyNodeId, text));
  assert.ok(page.includes('ที่คุยกันไว้') && page.includes(`${them.name}อยากข้ามไปวัดฝั่งโน้น`));
  assert.doesNotMatch(page, /wish\.|"still|\{who\}/);
});

test('เซฟกลางบทสนทนาทุกจังหวะ: โหลดแล้วเห็นหน้าเดิมและจบเหมือนเดิม · เซฟเก่าเริ่มบทใหม่กับคนเดิม', () => {
  let nodes = 0;
  for (let s = 1; s <= 30; s++) {
    const { ctx, me, them } = meet(s * 13, { sex: s % 2 ? 'm' : 'f' });
    let p: PreparedEvent | null = prepareEvent(ctx, s % 2 ? 'outing.lotus_m' : 'outing.lotus_f', { actor: me.id, stranger: them.id });
    while (p) {
      const snap: PendingEventSnapshot = copy(snapshotEvent(p));
      ctx.state.meta.rngState = ctx.rng.state;
      const other: Ctx = makeCtx(copy(ctx.state), content);
      const back: PreparedEvent = restoreEvent(other, snap)!;
      assert.deepEqual(copy(eventView(other, back, text)), copy(eventView(ctx, p, text)));
      const o: PreparedEvent['options'][number] = p.options.filter((x) => !p!.locked.has(x.id)).sort((a, b) => Number(b.talk !== undefined) - Number(a.talk !== undefined))[0]!;
      const x: PreparedEvent | null = prepareFollowUp(ctx, p, chooseOption(ctx, p, o.id));
      const y: PreparedEvent | null = prepareFollowUp(other, back, chooseOption(other, back, o.id));
      assert.deepEqual(copy(other.state), copy(ctx.state));
      assert.equal(!!x, !!y);
      if (x) nodes++;
      p = x;
    }
  }
  assert.ok(nodes >= 45, `ผ่านจังหวะกลาง ${nodes}`);
  const { ctx, me, them } = meet(5);
  const p = prepareEvent(ctx, 'outing.lotus_m', { actor: me.id, stranger: them.id });
  const old = { ...snapshotEvent(p), options: [{ id: 'go', textKey: 'event.outing_lotus.go', effects: [], tags: [] }] };
  const back = restoreEvent(ctx, old)!;
  assert.notEqual(back.instance.id, p.instance.id);
  assert.equal(back.instance.bindings['stranger'], them.id);
  assert.ok(back.options.every((o) => text[o.textKey]));
  back.instance.defId = 'outing.lotus_fall_m';
  assert.equal(restoreEvent(ctx, snapshotEvent(back)), null, 'เรื่องที่ไม่มีแล้วหายไปเฉยๆ');
});

test('เรื่องของคนสองคนมีเฉพาะ 18 ขึ้นไปทั้งคู่ — สุ่ม 5,000 คู่ · เด็กได้ไปกับเพื่อนเพศเดียวกันเท่านั้น', () => {
  const { ctx, me, them } = meet(21);
  let yes = 0;
  for (let i = 0; i < 5000; i++) {
    me.birthDay = ctx.state.meta.day - Math.floor(ctx.rng.next() * 40 * 365);
    them.birthDay = ctx.state.meta.day - Math.floor(ctx.rng.next() * 40 * 365);
    const young = Math.min(ageOf(ctx, me), ageOf(ctx, them)) < 18;
    const ok = mayCourt(ctx, me, them);
    if (ok) yes++;
    if (young) {
      assert.equal(ok, false);
      if (i % 50 === 0) assert.throws(() => prepareEvent(ctx, 'outing.lotus_m', { actor: me.id, stranger: them.id }));
    }
  }
  assert.ok(yes > 500);
  // เซฟที่ค้างกลางเรื่อง แล้วคนหนึ่งอายุไม่ถึง 18 ตอนโหลด (ข้อมูลเพี้ยน) → เรื่องไม่ขึ้น
  me.birthDay = them.birthDay = ctx.state.meta.day - 20 * 366;
  const held = snapshotEvent(prepareEvent(ctx, 'outing.lotus_m', { actor: me.id, stranger: them.id }));
  assert.ok(restoreEvent(ctx, held));
  them.birthDay = ctx.state.meta.day - 16 * 365;
  assert.equal(restoreEvent(ctx, held), null);
  let trips = 0;
  for (let s = 1; s <= 40; s++) for (const sex of ['m', 'f'] as const) {
    const k = meet(s * 7, { sex, age: 11 + (s % 7), friend: true });
    setRelation(k.ctx, k.me.id, k.them.id, 'acquaintance', 0.4);
    for (let m = 0; m < 24; m++) for (const r of tickOutings(k.ctx, 0)) {
      trips++;
      assert.equal(r.event, 'outing.pond_friends');
      const f = k.ctx.state.characters[r.bindings['friend']!]!;
      assert.ok(f.sex === sex && ageOf(k.ctx, f) < 18);
    }
  }
  assert.ok(trips > 10, `เพื่อนชวนไป ${trips} ครั้ง`);
  const flirt = /ชอบใจ|ผู้ใหญ่ไปพูด|เกี้ยว|แต่งงาน/;
  const e = content.events['outing.pond_friends']!;
  for (const k of [...e.texts!.map((t) => t.key), ...everyReply(e).map((r) => r.key), ...everyOption(e).map((o) => o.textKey)]) assert.doesNotMatch(text[k]!, flirt);
});

test('ห้าครั้งกับคนเดิมไม่ได้ยินบทเดิมซ้ำเกินครึ่ง และท่าทีขยับตามที่ทำ', () => {
  let said = 0; const again: string[] = [];
  for (let s = 1; s <= 40; s++) {
    const { ctx, me, them } = meet(s * 17, { sex: s % 2 ? 'm' : 'f' });
    const seen = new Set<string>();
    const first = leaning(ctx, them, me);
    for (let i = 0; i < 5; i++) {
      let p: PreparedEvent | null = prepareEvent(ctx, s % 2 ? 'outing.lotus_m' : 'outing.lotus_f', { actor: me.id, stranger: them.id });
      while (p) {
        const free = p.options.filter((x) => !p!.locked.has(x.id));
        const o = free.find((x) => ['wish', 'still', 'home', 'fulfil', 'greet', 'go', 'promise'].includes(x.id)) ?? ctx.rng.pick(free)!;
        const key = replyTo(ctx, p, o)?.key;
        if (key) { said++; if (seen.has(key)) again.push(key); seen.add(key); }
        p = prepareFollowUp(ctx, p, chooseOption(ctx, p, o.id));
      }
      ctx.state.meta.day += recalled(me, them.id, 'date') === undefined ? 760 : 30;
    }
    if (!Object.keys(me.talks?.[them.id] ?? {}).some((t) => t === 'refused' || t === 'stood')) assert.ok(leaning(ctx, them, me) >= first, 'คุยกันดีๆ ห้าครั้งแล้วห่างกันกว่าเดิม');
  }
  assert.ok(again.length / said < 0.2, `ซ้ำ ${again.length}/${said}`);
});

test('กำลังเกี้ยวกันอยู่: บทเปิดของคนเกี้ยว คนที่ขึ้นเป็นคนนั้น และคนบ้านไกลไม่โผล่ที่บึง', () => {
  const { ctx, me, them } = meet(33);
  setRelation(ctx, me.id, them.id, 'acquaintance', 0.5);
  setRelation(ctx, them.id, me.id, 'friend', 0.9);
  setRelation(ctx, them.id, me.id, 'gratitude', 0.5);
  startIntent(ctx, 'court', me, them, 'visit');
  const p = prepareEvent(ctx, 'outing.lotus_m', { actor: me.id, stranger: them.id });
  assert.equal(p.instance.textKey, 'event.lotus_m.courting');
  const next = prepareFollowUp(ctx, p, chooseOption(ctx, p, 'greet'))!;
  assert.equal(next.instance.textKey, 'event.lotus_m.side.court');
  const who = (distance: string) => {
    them.local!.distance = distance as never;
    const met = new Set<string>();
    for (let i = 0; i < 200; i++) { delete me.lastActs; for (const r of tickOutings(ctx, 0)) met.add(r.bindings['stranger']!); }
    return [...met];
  };
  assert.deepEqual(who('near'), [them.id]);
  assert.deepEqual(who('far'), []);
});
