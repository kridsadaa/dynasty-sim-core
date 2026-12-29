// 14 เรื่องที่เจอบ่อยที่สุด (docs/design-dialogue.md ข้อ 8 รุ่น 2): บทตามช่วงยุคและสภาพจริง คำตามปี และการถามให้น้อยลง
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ageOf, makeCtx, yearOf, yearStart, type Ctx } from '../core/ctx';
import { yearsToDays } from '../core/calendar';
import type { Character, Period } from '../core/types';
import { eraWord, eventView } from '../engine/views';
import { loadContent } from '../simcompetent';
import { checkCondition, chooseOption, prepareEvent } from './events';
import { emptyState, marry, spawnCharacter } from './factory';
import { offspringCount, periodOf, tieClass } from './facts';
import { goodsYearTick, isGoodsLine } from './goods';
import { habitOption, routineOption } from './festivals';
import { capitalAt } from './places';
import { bootstrapScenario } from './scenario';
import { adjustBond } from './will';
import { lifeMilestones, namingEvent } from './world';

const content = loadContent();
const text = JSON.parse(readFileSync('public/content/text.th.json', 'utf8')) as Record<string, string>;
const FOURTEEN = ['family.grandchild_naming', 'family.newborn', 'festival.holy_day', 'festival.temple_fair', 'festival.lanterns', 'festival.bathing', 'family.teach_child', 'ritual.topknot', 'family.death', 'family.death_bad', 'skill.muay_sparring', 'family.child_wedding', 'career.gift_offered', 'trade.junk_offer', 'career.rival_accuses'];
/** เรื่องที่เล่าตามยุค — คนตายเล่าตามความสัมพันธ์ (ข5) สำเภามีเฉพาะ 2352–2398 */
const BY_ERA = FOURTEEN.filter((id) => !['family.death', 'family.death_bad', 'trade.junk_offer', 'family.grandchild_naming'].includes(id));

function game(year: number, away = false, age = 30): { ctx: Ctx; me: Character; add: (sex: 'm' | 'f', age: number, more?: object) => Character } {
  const ctx = makeCtx(emptyState(9), content);
  bootstrapScenario(ctx);
  ctx.state.meta.day = yearStart(ctx, year) + 20;
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId]!;
  me.birthDay = ctx.state.meta.day - yearsToDays(age) - 40;
  me.sex = 'm';
  me.social.wealth = 50;
  const cap = capitalAt(ctx);
  const place = away ? Object.keys(content.places).find((id) => content.places[id]!.inLaws && id !== cap)! : cap;
  for (const hh of Object.values(ctx.state.households)) hh.placeId = place;
  const add = (sex: 'm' | 'f', a: number, more: object = {}) => {
    const c = spawnCharacter(ctx, { sex, birthYear: year - a, estate: me.social.estate, name: `คน${Object.keys(ctx.state.characters).length}`, ...more } as never);
    c.birthDay = ctx.state.meta.day - yearsToDays(a) - 40;
    ctx.state.households[me.householdId!]!.memberIds.push(c.id);
    c.householdId = me.householdId;
    return c;
  };
  return { ctx, me, add };
}
const tell = (ctx: Ctx, id: string, b: Record<string, Character['id']>, vars = {}) => prepareEvent(ctx, id, b, vars).instance.textKey!;

test('ทุกปีและทุกเมือง: บทของช่วงอื่นไม่หลุดมา และคำในบทไม่มาก่อนปีของมัน', () => {
  const rules = JSON.parse(readFileSync('lore/anachronisms.json', 'utf8')) as Array<{ term: string; validFrom?: number }>;
  const bad = new Set<string>();
  for (const year of [2300, 2330, 2400, 2415, 2427, 2433, 2438, 2450, 2455, 2458, 2465, 2488]) for (const away of [false, true]) {
    for (const id of FOURTEEN) {
      if (id === 'trade.junk_offer' && (year < 2352 || year > 2398)) continue;
      const { ctx, me, add } = game(year, away, 58);
      const b: Record<string, Character['id']> = { actor: me.id };
      for (const r of Object.keys(content.events[id]!.roles)) if (r !== 'actor') b[r] = add(['spouse', 'beloved', 'stranger'].includes(r) ? 'f' : 'm', ['child'].includes(r) ? 11 : r === 'parent' || r === 'elder' ? 78 : 40).id;
      for (let i = 0; i < 22; i++) {
        const p = prepareEvent(ctx, id, b, id === 'family.death_bad' ? { cause: 'situation:smallpox', tie: 'kin:son' } : {});
        const def = content.events[id]!;
        const version = def.texts!.find((t) => t.key === p.instance.textKey)!;
        for (const c of version.when ?? []) if (!checkCondition(ctx, me, c, b)) bad.add(`${version.key} ${year}`);
        const v = eventView(ctx, p, text);
        const all = [v.text, ...v.options.map((o) => o.text)].join(' ');
        if (/[{}]/.test(all)) bad.add(`${version.key}: ${all.slice(0, 200)}`);
        for (const r of rules) if (r.validFrom && year < r.validFrom && all.includes(r.term)) bad.add(`${version.key} ปี ${year}: ${r.term}`);
        if (away && /รถราง|ไฟฟ้า|เรือนแพ/.test(all)) bad.add(`${version.key}: ของในเมืองหลวงไปอยู่หัวเมือง`);
      }
    }
  }
  assert.deepEqual([...bad], []);
});

test('ทุกช่วงมีบทของตัวเอง: เล่าสามครั้งแรกได้บทที่ช่วงอื่นไม่มี และบทไม่ซ้ำก่อนใช้ครบ', () => {
  const thin: string[] = [];
  for (const id of BY_ERA) for (const [period, year] of [['old', 2300], ['early', 2380], ['turn', 2438], ['modern', 2465]] as Array<[Period, number]>) {
    const { ctx, me, add } = game(year);
    const b: Record<string, Character['id']> = { actor: me.id };
    for (const r of Object.keys(content.events[id]!.roles)) if (r !== 'actor') b[r] = add(r === 'spouse' ? 'f' : 'm', r === 'child' ? 11 : r === 'parent' ? 60 : 30).id;
    const got = [1, 2, 3].map(() => tell(ctx, id, b));
    assert.equal(new Set(got).size, 3, `${id} ${year}: ${got.join()}`);
    const mine = content.events[id]!.texts!.filter((t) => t.when?.some((c) => c.type === 'period' && c.in.includes(period)) || t.when?.some((c) => c.type === 'year'));
    if (!mine.length) thin.push(`${id} ${period}`);
  }
  assert.deepEqual(thin, []);
  assert.equal(periodOf(2411), 'turn');
});

test('คำในช่องเปลี่ยนตรงปีของมัน ไม่ใช่ตรงวันเปลี่ยนช่วง', () => {
  assert.deepEqual([2300, 2380, 2424, 2425, 2460].map((y) => eraWord(text, 'era.light', y)), ['ไต้', 'ตะเกียงน้ำมันมะพร้าว', 'ตะเกียงน้ำมันมะพร้าว', 'ตะเกียงน้ำมันก๊าด', 'ตะเกียงน้ำมันก๊าด']);
});

test('คนตาย: บทตามความสัมพันธ์จริง ไม่ใช่บทเดียวทุกคน', () => {
  const { ctx, me, add } = game(2440, false, 50);
  const wife = add('f', 48);
  marry(ctx, me, wife, ctx.state.meta.day - yearsToDays(25));
  assert.equal(tieClass(ctx, me, wife), 'spouse');
  adjustBond(ctx, me, wife, 'affection', 0.8);
  const three = () => [1, 2, 3].map(() => tell(ctx, 'family.death', { actor: me.id, deceased: wife.id }, { tie: 'kin:wife' }));
  assert.deepEqual(three().slice(0, 2), ['event.death.two_plates', 'event.death.water_jar']);
  // อยู่กันมานานเท่ากัน แต่ใจห่าง → ไม่มีบทตักข้าวสองจาน
  delete ctx.state.meta.told;
  for (let i = 0; i < 12; i++) adjustBond(ctx, me, wife, 'affection', -0.4);
  assert.ok(!three().some((k) => /two_plates|water_jar/.test(k)));
  // แยกเรือนกันอยู่ → ไม่เล่าของในเรือน
  delete ctx.state.meta.told;
  adjustBond(ctx, me, wife, 'affection', 3);
  wife.householdId = null;
  assert.ok(!three().some((k) => /two_plates|water_jar/.test(k)));
  const baby = add('m', 1, { father: me, mother: wife }), grown = add('f', 24, { father: me, mother: wife });
  assert.equal(tell(ctx, 'family.death', { actor: me.id, deceased: baby.id }), 'event.death.cradle');
  assert.equal(tell(ctx, 'family.death', { actor: me.id, deceased: grown.id }), 'event.death.fingers');
  assert.equal(offspringCount(ctx, me, 'child'), 2);
  const stranger = add('m', 40);
  assert.equal(tell(ctx, 'family.death', { actor: me.id, deceased: stranger.id }), 'event.death');
});

test('ตั้งชื่อหลาน: ถามหลานคนแรกเสมอ คนต่อไปเฉพาะเมื่อไม่มีหลานเหลือหรือเพิ่งเสียคนใกล้ตัว', () => {
  const { ctx, me, add } = game(2380, false, 60);
  const wife = add('f', 55);
  const son = add('m', 30, { father: me, mother: wife }), bride = add('f', 28);
  marry(ctx, son, bride);
  const born = () => add('m', 0, { father: son, mother: bride });
  const asks = (kid: Character) => { let n = 0; for (let i = 0; i < 40; i++) if (namingEvent(ctx, kid, son, bride)) n++; return n; };
  assert.equal(asks(born()), 40);
  const second = born();
  assert.equal(asks(second), 0, 'มีหลานอยู่แล้วและไม่มีใครตาย');
  wife.deathDay = ctx.state.meta.day - 100; wife.deathCause = 'situation:illness' as never;
  marry(ctx, me, wife);
  const n = asks(second);
  assert.ok(n > 5 && n < 35, String(n));
  const p = Array.from({ length: 40 }, () => namingEvent(ctx, second, son, bride)).find(Boolean)!;
  assert.match(eventView(ctx, p, text).text, new RegExp(`${wife.name}.*จากไปยังไม่ถึงปี`));
  assert.equal(p.instance.vars['tell'], son.householdId === me.householdId ? 'after_death' : 'after_death_away');
  son.householdId = son.householdId === me.householdId ? null : me.householdId;
  const q = Array.from({ length: 40 }, () => namingEvent(ctx, second, son, bride)).find(Boolean)!;
  assert.notEqual(q.instance.vars['tell'], p.instance.vars['tell'], 'อยู่คนละเรือนใช้คนละบท');
  assert.match(eventView(ctx, q, text).text, new RegExp(`เมีย\\(${wife.name}\\)`));
  wife.deathDay = ctx.state.meta.day - 800;
  assert.equal(asks(second), 0, 'พ้นปีแล้ว');
});

test('บันทึกตั้งครรภ์มีเฉพาะคนใกล้ตัว', () => {
  const { ctx, me, add } = game(2380, false, 60);
  const near = add('f', 25), far = add('f', 25);
  near.dynastyId = far.dynastyId = me.dynastyId;
  ctx.content = { ...content, balance: { ...content.balance, world: { ...content.balance.world, births: { ...content.balance.world.births, maxMotherAge: 50 } } } };
  for (const w of [near, far]) { const h = add('m', 28); marry(ctx, w, h, ctx.state.meta.day - yearsToDays(3)); w.marriedDay = ctx.state.meta.day - yearsToDays(3); }
  far.householdId = null;
  for (const c of Object.values(ctx.state.characters)) if (c !== near && c !== me && c.householdId && c !== far && c.sex === 'm' && ctx.state.familyNodes[c.familyNodeId]!.spouseIds.includes(far.familyNodeId)) c.householdId = null;
  const lines: string[] = [];
  let farDid = false;
  for (let y = 0; y < 30; y++) {
    near.householdId = me.householdId;
    for (const w of [near, far]) { delete w.pregnancy; w.birthDay = ctx.state.meta.day - yearsToDays(25); }
    lines.push(...lifeMilestones(ctx).filter((l) => l.includes('ตั้งครรภ์')));
    farDid ||= !!far.pregnancy;
  }
  assert.ok(farDid, 'คนไกลตั้งครรภ์จริง');
  assert.ok(lines.some((l) => l.startsWith(near.name)));
  assert.ok(!lines.some((l) => l.startsWith(far.name)));
});

test('ของกำนัลและลานมวย: ตอบอย่างเดิมสองครั้งแล้วทำตามเคย · มีทางเลือกใหม่ของยุคถามใหม่ · ทางที่เจ็บตัวถามทุกครั้ง', () => {
  const { ctx, me } = game(2430);
  const ask = (id: string) => prepareEvent(ctx, id, { actor: me.id });
  for (let i = 0; i < 3; i++) chooseOption(ctx, ask('career.gift_offered'), 'accept');
  assert.equal(habitOption(ctx, me, ask('career.gift_offered')), undefined, 'เกมไม่รับของแทนเรา');
  delete me.habits;
  for (let i = 0; i < 2; i++) { assert.equal(habitOption(ctx, me, ask('career.gift_offered')), undefined); chooseOption(ctx, ask('career.gift_offered'), 'refuse'); }
  assert.equal(habitOption(ctx, me, ask('career.gift_offered')), 'refuse');
  ctx.state.meta.day = yearStart(ctx, 2435) + 5;
  assert.equal(habitOption(ctx, me, ask('career.gift_offered')), undefined, 'ปี 2435 มีทางแจ้งนาย');
  assert.ok(ask('career.gift_offered').options.some((o) => o.id === 'report'));
  for (let i = 0; i < 3; i++) chooseOption(ctx, ask('skill.muay_sparring'), 'spar');
  assert.equal(habitOption(ctx, me, ask('skill.muay_sparring')), undefined, 'ลงซ้อมอาจเจ็บตัว');
  for (let i = 0; i < 2; i++) chooseOption(ctx, ask('skill.muay_sparring'), 'watch');
  assert.equal(habitOption(ctx, me, ask('skill.muay_sparring')), 'watch');
});

test('ชวนลงหุ้น: ไม่เอาสองครั้งแล้วไม่ถามทุกปี แต่ไม่ลงเงินแทนผู้เล่น', () => {
  const { ctx, me } = game(2370);
  const ask = () => prepareEvent(ctx, 'trade.junk_offer', { actor: me.id });
  for (let i = 0; i < 3; i++) chooseOption(ctx, ask(), 'small');
  me.social.wealth = 50;
  assert.equal(habitOption(ctx, me, ask()), undefined);
  for (let i = 0; i < 2; i++) chooseOption(ctx, ask(), 'decline');
  assert.equal(habitOption(ctx, me, ask()), 'decline');
});

test('ของใหม่เข้าเรือน: ปีละอย่าง อย่างละครั้ง ไม่มาก่อนปีของมัน เซฟที่เลยปีนั้นไปนานไม่ย้อนเล่า ไม่แตะตัวสุ่ม', () => {
  const run = (from: number, to: number, away = false, wealth = 200) => {
    const { ctx, me } = game(from, away);
    const got: Array<[number, string]> = [];
    const rng = JSON.stringify(ctx.rng);
    for (let y = from; y <= to; y++) {
      ctx.state.meta.day = yearStart(ctx, y);
      for (const c of Object.values(ctx.state.characters)) c.social.wealth = 0;
      me.social.wealth = wealth;
      const lines = goodsYearTick(ctx);
      assert.ok(lines.length <= 1);
      for (const l of lines) { assert.ok(isGoodsLine(l)); got.push([y, l]); }
    }
    assert.equal(JSON.stringify(ctx.rng), rng);
    return got;
  };
  const city = run(2390, 2489), town = run(2390, 2489, true);
  assert.equal(new Set(city.map(([, l]) => l)).size, city.length);
  const rules = JSON.parse(readFileSync('lore/anachronisms.json', 'utf8')) as Array<{ term: string; validFrom?: number }>;
  for (const [y, l] of [...city, ...town]) for (const r of rules) assert.ok(!(r.validFrom && y < r.validFrom && l.includes(r.term)), `${y} ${l}`);
  assert.ok(city.some(([, l]) => l.includes('ไฟฟ้า')) && !town.some(([, l]) => l.includes('ไฟฟ้า')));
  assert.deepEqual(run(2390, 2489, false, 1), []);
  assert.ok(!run(2488, 2489).some(([, l]) => /ก๊าด|เหรียญ/.test(l)));
});

test('ย่างเข้าวัยชราไม่ใช่เหตุให้ถามงานประจำปีใหม่', () => {
  const { ctx, me } = game(2380, false, 54);
  chooseOption(ctx, prepareEvent(ctx, 'festival.holy_day', { actor: me.id }), 'temple');
  ctx.state.meta.day += yearsToDays(2);
  assert.equal(ageOf(ctx, me) >= 55, true);
  assert.ok(routineOption(ctx, me, prepareEvent(ctx, 'festival.holy_day', { actor: me.id })));
  assert.equal(yearOf(ctx, ctx.state.meta.day), 2382);
});

test('ทางเลือกของยุค: รถราง ตัดจุกเอง และท่าดูกระบวนเรือ', () => {
  const opts = (year: number, id: string, away = false) => {
    const { ctx, me, add } = game(year, away);
    return eventView(ctx, prepareEvent(ctx, id, { actor: me.id, child: add('m', 11).id }, { rowerNote: '' } as never), text).options;
  };
  const has = (year: number, id: string, o: string, away = false) => opts(year, id, away).some((x) => x.id === o);
  assert.deepEqual([has(2430, 'festival.temple_fair', 'tram'), has(2431, 'festival.temple_fair', 'tram'), has(2440, 'festival.temple_fair', 'tram', true)], [false, true, false]);
  assert.deepEqual([has(2450, 'ritual.topknot', 'home'), has(2454, 'ritual.topknot', 'home')], [false, true]);
  assert.match(opts(2415, 'festival.barge_watch').find((o) => o.id === 'porch')!.text, /หมอบ/);
  for (const o of opts(2416, 'festival.barge_watch')) assert.doesNotMatch(o.text, /หมอบ/);
  assert.doesNotMatch(opts(2465, 'festival.temple_fair').find((o) => o.id === 'box')!.text, /คาดเชือก/);
});

test('บทที่พูดถึงหลานคนก่อนขึ้นได้จริงเมื่อหลานตายและถูกตัดออกจากรายชื่อแล้ว', () => {
  const { ctx, me, add } = game(2380, false, 60);
  const wife = add('f', 55), bride = add('f', 28);
  const son = add('m', 30, { father: me, mother: wife });
  marry(ctx, son, bride);
  const lost = add('m', 3, { father: son, mother: bride }), kid = add('m', 0, { father: son, mother: bride });
  const pick = () => tell(ctx, 'family.grandchild_naming', { actor: me.id, parent: son.id, child: kid.id });
  assert.equal(pick(), 'event.grandchild_naming', 'หลานคนก่อนยังอยู่');
  const node = ctx.state.familyNodes[lost.familyNodeId]!;
  node.deathYear = 2379;
  node.characterId = null as never;
  delete ctx.state.characters[lost.id];
  assert.match(pick(), /\.(spirit|again)$/);
});
