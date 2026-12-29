// บทต้องไม่ขัดกับชีวิตจริงของตัวละคร (docs/design-event-context.md ขั้น 0–1, issue 6) — ตัวเลือกบท ตัวตรวจ และเรื่องที่แก้ไว้
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ageOf, isAlive, makeCtx, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { Character, ContentDB, EventInstance } from '../core/types';
import { migrate } from '../engine/persistence';
import { eventView } from '../engine/views';
import { loadContent, playCompetent } from '../simcompetent';
import { bargeToday } from './barge';
import { claimsIn, lintTexts, untrue, versionsOf } from './claims';
import { checkCondition, chooseOption, prepareEvent, prepareFollowUp, type PreparedEvent } from './events';
import { emptyState, spawnCharacter, wed } from './factory';
import { canRead, householdHas } from './facts';
import { fitToVisit, historyEventsToday, historyNewsToday } from './historyEvents';
import { capitalAt } from './places';
import { bootstrapScenario } from './scenario';

const content = loadContent();
const text = JSON.parse(readFileSync('public/content/text.th.json', 'utf8')) as Record<string, string>;

function game(seed: number, year = 2330): { ctx: Ctx; me: Character } {
  const ctx = makeCtx(emptyState(seed), content);
  bootstrapScenario(ctx);
  ctx.state.meta.day = yearStart(ctx, year) + 20;
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId]!;
  for (const hh of Object.values(ctx.state.households)) hh.placeId = capitalAt(ctx);
  return { ctx, me };
}
const aged = (ctx: Ctx, ch: Character, years: number) => { ch.birthDay = ctx.state.meta.day - years * 365 - 40; };
const told = (ctx: Ctx, id: string, b: Record<string, Character['id']>, vars = {}) => prepareEvent(ctx, id, b, vars).instance.textKey;
/** คนใหม่ในเรือนเดียวกับ me */
function guest(ctx: Ctx, me: Character, sex: 'm' | 'f', age: number): Character {
  const c = spawnCharacter(ctx, { sex, birthYear: yearOf(ctx, ctx.state.meta.day) - age, estate: me.social.estate } as never);
  if (me.householdId && !ctx.state.households[me.householdId]!.memberIds.includes(c.id)) ctx.state.households[me.householdId]!.memberIds.push(c.id);
  c.householdId = me.householdId;
  aged(ctx, c, age);
  return c;
}

test('บททุกฉบับประกาศสิ่งที่อ้าง และคำที่ยกเว้นยังมีอยู่จริง', () => {
  assert.deepEqual(lintTexts(content, text), []);
});

test('ตัวตรวจจับบทที่ไม่ประกาศได้: ลบคำประกาศออกแล้วต้องฟ้อง', () => {
  const broken = { ...content, events: { ...content.events } } as ContentDB;
  const def = content.events['newyear2484.january']!;
  broken.events['newyear2484.january'] = { ...def, texts: undefined } as typeof def;
  assert.ok(lintTexts(broken, text).some((l) => l.startsWith('newyear2484.january')));
  assert.ok(lintTexts(content, { ...text, 'event.newborn.mother': 'เด็กร้อง' }).length === 0, 'role child ประกาศแล้ว');
  assert.ok(lintTexts(content, { ...text, 'event.husband_promoted': 'บ่าววิ่งมา' }).length > 0);
});

test('คำที่คล้ายกันแต่ไม่ใช่คำอ้าง', () => {
  const ids = (s: string) => claimsIn(s).map((c) => c.id);
  assert.deepEqual(ids('จุดโคมกระดาษทาสี'), []);
  assert.deepEqual(ids('ขอหย่าขาดกัน'), []);
  assert.deepEqual(ids('พ่อค้ากับแม่ค้านั่งริมแม่น้ำ'), []);
  assert.deepEqual(ids('บ่าววิ่งมาบอกแม่'), ['servant', 'parent']);
});

test('เลือกบทไม่ใช้ rng และเอาฉบับที่เล่าไปนานที่สุด', () => {
  const { ctx, me } = game(1);
  const def = { ...content.events['husband.promoted']!, id: 't.t', textKey: 'a', texts: [{ key: 'b', when: [{ type: 'year', min: 1 }] }, { key: 'c', when: [{ type: 'year', min: 1 }] }, { key: 'a' }] };
  ctx.content = { ...content, events: { ...content.events, 't.t': def as never } };
  const other = makeCtx(structuredClone(ctx.state), { ...content, events: { ...content.events, 't.t': { ...def, texts: undefined } as never } });
  const pick = () => told(ctx, 't.t', { actor: me.id });
  const before = JSON.stringify(ctx.rng);
  const got = [pick(), pick(), pick()];
  assert.equal(JSON.stringify(ctx.rng), before, 'ไม่ขยับ rng');
  assert.deepEqual(got, ['b', 'c', 'a'], 'ยังไม่เคยเล่ามาก่อน');
  ctx.state.meta.told!['b'] = [2300, 1];
  assert.equal(pick(), 'b');
  assert.equal(told(other, 't.t', { actor: me.id }), undefined);
  assert.equal(other.state.meta.told, undefined, 'เรื่องที่ไม่มี texts ไม่จดอะไร');
});

test('ช่องคำตามยุค: คำเดียวกันเปลี่ยนตามปีของเรื่อง และช่องที่คำไม่ครบถูกฟ้อง', () => {
  const words = { 's.old': 'ก', 's.early': 'ข', 's.turn': 'ค', 's.modern': 'ง', 't.slot': 'จุด{light}' };
  const def = { ...content.events['husband.promoted']!, id: 't.slot', textKey: 't.slot', texts: undefined, slots: { light: 's' }, options: [] };
  for (const [year, word] of [[2324, 'ก'], [2325, 'ข'], [2410, 'ข'], [2411, 'ค'], [2453, 'ค'], [2454, 'ง']] as const) {
    const { ctx, me } = game(1, year);
    ctx.content = { ...content, events: { ...content.events, 't.slot': def as never } };
    assert.equal(eventView(ctx, prepareEvent(ctx, 't.slot', { actor: me.id }), { ...text, ...words }).text, `จุด${word}`, String(year));
  }
  const db = { ...content, events: { 't.slot': def } } as never as ContentDB;
  assert.ok(lintTexts(db, { ...words, 's.turn': undefined } as never).some((l) => l.includes('turn')));
});

test('บทฉบับที่เลือกไว้ไม่เปลี่ยนเมื่อสภาพเปลี่ยน และเซฟเก่าที่ค้างเรื่องอยู่ยังเปิดได้', () => {
  const { ctx, me } = game(2, 2484);
  const kid = guest(ctx, me, 'f', 6);
  const p = prepareEvent(ctx, 'war2484.morning', { actor: me.id });
  const shown = eventView(ctx, p, text).text;
  kid.deathDay = ctx.state.meta.day;
  assert.equal(eventView(ctx, p, text).text, shown);
  delete (p.instance as EventInstance).textKey;
  assert.ok(eventView(ctx, p, text).text.length > 20);
  const old = structuredClone(ctx.state);
  delete old.meta.told;
  assert.doesNotThrow(() => migrate(old as never));
});

test('content ผิด (ไม่มีบทกลาง เงื่อนไขไม่รู้จัก role ไม่มีจริง) หยุดตั้งแต่โหลด', async () => {
  const { buildContentDB, MAX_TEXTS } = await import('../content');
  const load = (f: string) => JSON.parse(readFileSync(`public/content/${f}.json`, 'utf8'));
  const raw = () => Object.fromEntries(['names', 'tags', 'anatomy', 'traitKinds', 'events', 'rules', 'intents', 'offices', 'chores', 'balance', 'places'].map((f) => [f, load(f)])) as never as Parameters<typeof buildContentDB>[0];
  const breaks: Array<[RegExp, (t: Array<Record<string, unknown>>) => void]> = [
    [/บทกลาง/, (t) => { t.pop(); }],
    [/ไม่รู้จักเงื่อนไข/, (t) => { t[0]!['when'] = [{ type: 'nope' }]; }],
    [/role ghost/, (t) => { t[0]!['when'] = [{ type: 'reads', role: 'ghost' }]; }],
    [/ไม่มี when/, (t) => { delete t[0]!['when']; }],
    [/บทเกิน/, (t) => { for (let i = 0; i < MAX_TEXTS; i++) t.unshift({ ...t[0], key: `x${i}` }); }],
  ];
  assert.doesNotThrow(() => buildContentDB(raw()));
  for (const [says, spoil] of breaks) {
    const r = raw();
    spoil(((r as never as ContentDB).events['war.levy'] as never as { texts: Array<Record<string, unknown>> }).texts);
    assert.throws(() => buildContentDB(r), says);
  }
});

test('ลูกชายแต่งงานไม่เล่าเหมือนฝ่ายหญิง · แม่ที่คลอดเองไม่ยืนรอรับลูก', () => {
  const { ctx, me } = game(3);
  const son = guest(ctx, me, 'm', 20), girl = guest(ctx, me, 'f', 19);
  assert.equal(told(ctx, 'family.child_wedding', { actor: me.id, child: son.id, spouse: girl.id }), 'event.child_wedding.son_fruit');
  assert.equal(told(ctx, 'family.child_wedding', { actor: me.id, child: girl.id, spouse: son.id }), 'event.child_wedding.boats');
  const p = prepareEvent(ctx, 'family.child_wedding', { actor: me.id, child: son.id, spouse: girl.id });
  assert.ok(eventView(ctx, p, text).options.every((o) => !o.text.includes('ยกให้')));
  ctx.state.familyNodes[son.familyNodeId]!.motherId = girl.familyNodeId;
  for (let i = 0; i < 6; i++) {
    assert.match(told(ctx, 'family.newborn', { actor: girl.id, child: son.id, spouse: me.id })!, /^event\.newborn\.mother/);
    assert.ok(!/mother|widow/.test(told(ctx, 'family.newborn', { actor: me.id, child: son.id, spouse: girl.id })!));
  }
  // ไม่มีคู่ครองผูกมา = อีกฝ่ายตายแล้ว: ไม่เล่าบทดีใจ
  for (let i = 0; i < 3; i++) {
    assert.equal(told(ctx, 'family.newborn', { actor: girl.id, child: son.id }), 'event.newborn.widow');
    assert.equal(told(ctx, 'family.newborn', { actor: me.id, child: son.id }), 'event.newborn.mother_died');
  }
});

test('ท้องอ่อนไม่เล่าเป็นท้องแก่ · แม่ที่ตายแล้วไม่ได้แต่งตัวให้เจ้าสาว · คนอ่านไม่ออกไม่ยืนอ่านหมาย', () => {
  const { ctx, me } = game(4);
  const w = guest(ctx, me, 'f', 24);
  const day = ctx.state.meta.day;
  for (const [left, key] of [[230, '.early'], [120, '.mid'], [40, '']] as const) {
    w.pregnancy = { dueDay: day + left, fatherId: me.id } as never;
    assert.equal(told(ctx, 'marriage.visit_pregnant', { actor: me.id, spouse: w.id }), `event.visit_pregnant${key}`);
  }
  assert.equal(told(ctx, 'marriage.wedding_f', { actor: w.id, target: me.id }), 'event.marriage_wedding_f.no_mother');
  me.social.estate = 'phrai_luang';
  me.skills['literacy'] = 0;
  assert.equal(told(ctx, 'war2328.levy', { actor: me.id }), 'event.war2328_levy.unread');
  me.skills['literacy'] = 60;
  assert.equal(told(ctx, 'war2328.levy', { actor: me.id }), 'event.war2328_levy');
});

test('ลูกขุนนางไม่มีตำแหน่ง: ไม่ได้หมายฝีพายและก่อกำแพง แต่ได้หมายศึกแบบของตัวเอง', () => {
  const levied = (estate: Character['social']['estate']) => {
    let n = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const { ctx, me } = game(seed, 2340);
      me.sex = 'm'; me.social.estate = estate; aged(ctx, me, 25); delete me.office;
      for (let d = 0; d < 365; d++) { ctx.state.meta.day++; n += bargeToday(ctx).events.filter((e) => e.event === 'barge.levy').length; }
    }
    return n;
  };
  assert.equal(levied('noble'), 0);
  assert.ok(levied('phrai_luang') > 0);
  const { ctx, me } = game(5, 2326);
  me.sex = 'm'; delete me.office; me.social.estate = 'noble';
  const need = content.events['city2326.levy']!.trigger.requires!;
  assert.ok(!need.every((c) => checkCondition(ctx, me, c, { actor: me.id })));
  for (const y of [2328, 2330, 2336, 2352, 2369, 2376, 2384]) assert.equal(told(ctx, `war${y}.levy`, { actor: me.id }), `event.war${y}_levy.noble`);
  me.social.estate = 'phrai_luang';
  assert.ok(need.every((c) => checkCondition(ctx, me, c, { actor: me.id })));
});

test('อยู่ต่างเมือง: เรื่องใหญ่เป็นข่าว งานใหญ่เลือกเดินทางไปดูได้ และไปแล้วเห็นจริง', () => {
  const { ctx, me } = game(6, 2328);
  me.sex = 'm'; me.social.estate = 'phrai_luang'; delete me.office; aged(ctx, me, 30); me.social.wealth = 40;
  const hh = ctx.state.households[me.householdId!]!;
  ctx.state.meta.day = yearStart(ctx, 2328) + 100;
  assert.deepEqual(historyEventsToday(ctx).map((p) => p.def.id), ['festival.city_celebration']);
  hh.placeId = Object.keys(content.places).find((id) => id !== hh.placeId && content.places[id]!.inLaws)!;
  assert.ok(fitToVisit(ctx, me));
  const [ask] = historyEventsToday(ctx);
  assert.equal(ask!.def.id, 'visit.capital');
  assert.deepEqual(historyNewsToday(ctx), [], 'ถามแล้วไม่ลงข่าวซ้ำ');
  assert.ok(eventView(ctx, ask!, text).text.includes('สมโภช'));
  const next = prepareFollowUp(ctx, ask!, chooseOption(ctx, ask!, 'go'));
  assert.equal(next?.def.id, 'festival.city_celebration');
  assert.deepEqual(untrue(ctx, next!, text[next!.def.textKey]!), []);
  for (const c of Object.values(ctx.state.characters)) c.social.wealth = 0;
  assert.deepEqual(historyEventsToday(ctx), []);
  assert.equal(historyNewsToday(ctx).length, 1, 'ไม่มีเงินไป = ได้ข่าว');
  ctx.state.meta.day = yearStart(ctx, 2328) + 101;
  assert.ok(untrue(ctx, next!, text['event.city_celebration']!).some((l) => l.includes('capital')), 'กลับมาแล้วไม่นับว่าอยู่ในกรุง');
  // กระบวนเรือ: ถามครั้งเดียว ปีต่อไปเป็นข่าว
  me.social.wealth = 40; delete me.seen;
  const seen: string[] = [], news: string[] = [];
  ctx.state.meta.day = yearStart(ctx, 2340);
  for (let d = 0; d < 365 * 12; d++) {
    ctx.state.meta.day++;
    aged(ctx, me, 30);
    const t = bargeToday(ctx);
    for (const e of t.events) if (e.event !== 'barge.levy') { seen.push(e.event); chooseOption(ctx, prepareEvent(ctx, e.event, e.bindings as never, e.vars as never), 'stay'); }
    news.push(...t.lines);
  }
  assert.deepEqual(seen, ['visit.capital']);
  assert.ok(news.length > 2);
});

test('เดินทางไปดูกระบวนเรือแล้ว: ตัวเลือกไม่พูดเหมือนอยู่หน้าเรือนหรือไม่ได้ไป', () => {
  const { ctx, me } = game(6, 2340);
  me.sex = 'm'; me.social.estate = 'phrai_luang'; delete me.office; aged(ctx, me, 30); me.social.wealth = 40;
  const open = () => {
    const v = eventView(ctx, prepareEvent(ctx, 'festival.barge_watch', { actor: me.id }, { rowerNote: '' } as never), text);
    return v.options.map((o) => `${o.id}:${o.text}`);
  };
  const home = open();
  assert.ok(home.includes(`porch:${text['event.barge_watch.porch']}`) && home.some((o) => o.startsWith('work:')));
  const hh = ctx.state.households[me.householdId!]!;
  hh.placeId = Object.keys(content.places).find((id) => id !== hh.placeId && content.places[id]!.inLaws)!;
  const ask = prepareEvent(ctx, 'visit.capital', { actor: me.id }, { go: 'festival.barge_watch', rowerNote: '', news: '' } as never);
  const next = prepareFollowUp(ctx, ask, chooseOption(ctx, ask, 'go'));
  assert.equal(next?.def.id, 'festival.barge_watch');
  const there = eventView(ctx, next!, text).options.map((o) => `${o.id}:${o.text}`);
  assert.deepEqual(there, [`close:${text['event.barge_watch.close.visit']}`, `porch:${text['event.barge_watch.porch.visit']}`]);
});

test('ตายร้าย: บอกว่าตายในคราวไหน', () => {
  const { ctx, me } = game(6, 2340);
  const v = eventView(ctx, prepareEvent(ctx, 'family.death_bad', { actor: me.id, deceased: me.id }, { tie: 'พ่อ', cause: 'situation:smallpox' } as never), text);
  assert.ok(v.text.includes(ctx.tags.label('situation:smallpox')), v.text);
});

test('ทุกเรื่องที่มีหลายบท: ในสภาพที่คับที่สุดยังมีบทที่จริง', () => {
  const states: Array<[string, (ctx: Ctx, me: Character) => void]> = [
    ['อยู่คนเดียว ไม่มีบ่าว', (ctx, me) => { const hh = ctx.state.households[me.householdId!]!; hh.memberIds = [me.id]; hh.retainers = { that: 0, phrai: 0 } as never; }],
    ['อ่านไม่ออก', (_c, me) => { me.skills['literacy'] = 0; }],
    ['อ่านคล่อง', (_c, me) => { me.skills['literacy'] = 80; }],
    ['ต่างเมือง', (ctx, me) => { const hh = ctx.state.households[me.householdId!]!; hh.placeId = Object.keys(content.places).find((id) => content.places[id]!.inLaws && id !== hh.placeId)!; }],
    ['มีเด็กในเรือน', (ctx, me) => { guest(ctx, me, 'f', 5); }],
    ['มีคนแก่และบ่าว', (ctx, me) => { guest(ctx, me, 'f', 70); ctx.state.households[me.householdId!]!.retainers = { that: 3, phrai: 0 } as never; }],
    ['เคยเจอมาแล้ว', (_c, me) => { me.seen = Object.fromEntries(Object.keys(content.events).map((id) => [id, 1])); }],
  ];
  const bad: string[] = [];
  for (const [name, set] of states) for (const def of Object.values(content.events)) {
    if (!def.texts) continue;
    const { ctx, me } = game(7, 2330);
    set(ctx, me);
    const b: Record<string, Character['id']> = { actor: me.id };
    for (const r of Object.keys(def.roles)) if (r !== 'actor') b[r] = guestAway(ctx, r).id;
    if (def.courting && me.sex === 'f') continue; // คู่ในบทต้องต่างเพศ คนแทนข้างบนเป็นหญิง
    if ('spouse' in b) ctx.state.characters[b['spouse']!]!.pregnancy = { dueDay: ctx.state.meta.day + 60 } as never;
    if ((def.trigger.requires ?? []).some((c) => !checkCondition(ctx, me, c, b))) continue;
    const place = content.historyEvents.filter((h) => h.event === def.id);
    if (name === 'ต่างเมือง' && place.length && place.every((h) => h.place)) continue;
    const p = prepareEvent(ctx, def.id, b, ('rowerNote' in (def.variables ?? {}) ? { rowerNote: '' } : {}) as never);
    for (const l of untrue(ctx, p, text[p.instance.textKey!]!)) if (!l.includes('อายุ')) bad.push(`${name} → ${l}`);
  }
  assert.deepEqual(bad, []);
});
const guestAway = (ctx: Ctx, role: string) => spawnCharacter(ctx, { sex: ['spouse', 'principal', 'target', 'stranger', 'wife', 'mother', 'love'].includes(role) ? 'f' : 'm', birthYear: yearOf(ctx, ctx.state.meta.day) - (role === 'child' ? 20 : 30), estate: 'phrai_luang' } as never);

test('เล่นสุ่มจริง: เรื่องที่ขึ้นไม่ขัดกับสภาพของตัวละคร และตัวตรวจเห็นของที่จงใจทำผิด', () => {
  const bad = new Map<string, number>();
  let checked = 0, caught = 0;
  for (const seed of [11, 12]) playCompetent(content, seed, 'random', {
    event: (ctx, p: PreparedEvent) => {
      const key = p.instance.vars['tell'] && text[`${p.def.textKey}.${p.instance.vars['tell']}`] ? `${p.def.textKey}.${p.instance.vars['tell']}` : p.instance.textKey ?? eventView(ctx, p, text).artTags?.find((t) => t.startsWith('text:'))?.slice(5) ?? p.def.textKey;
      checked++;
      for (const l of untrue(ctx, p, text[key] ?? '')) bad.set(l, (bad.get(l) ?? 0) + 1);
      if (untrue(ctx, p, 'บ่าวพาเด็กกับคนแก่มาอยู่คนเดียวในพระนครเป็นครั้งแรก').length) caught++;
    },
  });
  assert.ok(checked > 300);
  assert.ok(caught > checked * 0.9, 'มีบ่าวกับอยู่คนเดียวจริงพร้อมกันไม่ได้ (นอกจากเรื่องที่ยกเว้นคำนั้น)');
  assert.deepEqual([...bad], []);
});

test('ตัวช่วยของตัวตรวจตรงกับข้อเท็จจริง', () => {
  const { ctx, me } = game(8);
  me.skills['literacy'] = content.balance.facts.readsAt;
  assert.ok(canRead(ctx, me));
  const kid = guest(ctx, me, 'm', content.balance.facts.childUnder - 1);
  assert.ok(ageOf(ctx, kid) < content.balance.facts.childUnder && householdHas(ctx, me, 'child'));
  assert.ok(isAlive(kid));
  assert.ok(versionsOf(content.events['war.levy']!, text).length === 3);
  void wed;
});
