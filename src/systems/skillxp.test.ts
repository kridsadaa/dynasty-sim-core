// แต้มวิชา (PLAN ข้อ 18b ขั้น 2): เก็บแต้ม ราคาไต่ เพดานต่อปี เรื่องของสายที่กำลังเรียน · แบบหน้าตั้งต้นตาม seed
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { pickArt, type ArtManifest } from '../art/select';
import { buildContentDB } from '../content';
import { yearsToDays } from '../core/calendar';
import { makeCtx, type Ctx } from '../core/ctx';
import type { Character, SkillTrackId } from '../core/types';
import { eventView, inspectView, playerView } from '../engine/views';
import { chooseOption, prepareEvent, type PreparedEvent } from './events';
import { emptyState } from './factory';
import { lookOf, LOOKS } from './looks';
import { SKILL_TRACKS } from './perks';
import { bootstrapScenario } from './scenario';
import { setSkillFocus, skillsMonthTick, unlockNextPerk, unlockPerk } from './skills';
import { addSkillXp, canProgress, pointPrice, practice, skillPoints, totalXp, trainGain } from './skillxp';
import { advanceDay } from './world';

const load = (f: string) => JSON.parse(readFileSync(`public/content/${f}.json`, 'utf8'));
const content = buildContentDB({
  names: load('names'), tags: load('tags'), anatomy: load('anatomy'), traitKinds: load('traitKinds'), events: load('events'), rules: load('rules'),
  intents: load('intents'), offices: load('offices'), chores: load('chores'), balance: load('balance'), places: load('places'),
});
const text = load('text.th') as Record<string, string>;
const B = content.balance.skills;
const grown = (seed = 5): { ctx: Ctx; me: Character } => {
  const ctx = makeCtx(emptyState(seed), content);
  const me = bootstrapScenario(ctx);
  ctx.state.meta.day += yearsToDays(20);
  me.social.wealth = 500;
  return { ctx, me };
};
const STUDY = Object.values(content.events).filter((e) => e.id.startsWith('study.'));
const trackOf = (e: (typeof STUDY)[number]) => {
  const c = e.trigger?.requires?.find((r) => r.type === 'studying');
  return c?.type === 'studying' ? c.track : undefined;
};

test('หลอดเต็มเป็นแต้มเก็บไว้ ส่วนที่เกินทบไปหลอดถัดไป และราคาไต่ตามแต้มที่เคยได้ในสายนั้น', () => {
  const { ctx, me } = grown();
  const prices: number[] = [];
  for (let i = 0; i < 4; i++) {
    const price = pointPrice(ctx, me, 'martial');
    prices.push(price);
    assert.equal(addSkillXp(ctx, me, 'martial', price - (me.skillXp?.martial ?? 0) + 7), 1);
    assert.equal(me.skillXp!.martial, 7);
  }
  assert.deepEqual(prices, [0, 1, 2, 3].map((n) => B.firstPoint + B.pointStep * n));
  assert.equal(skillPoints(me, 'martial'), 4);
  // ใช้แต้มแล้วราคาไม่ลด (ดองไว้ก็ไม่ถูกลง) และสายอื่นยังเริ่มที่ราคาแรก
  const next = pointPrice(ctx, me, 'martial'), total = totalXp(ctx, me, 'martial');
  unlockNextPerk(me, 'martial');
  unlockNextPerk(me, 'martial');
  assert.equal(skillPoints(me, 'martial'), 2);
  assert.equal(pointPrice(ctx, me, 'martial'), next);
  assert.equal(totalXp(ctx, me, 'martial'), total);
  assert.equal(pointPrice(ctx, me, 'learning'), B.firstPoint);
  assert.throws(() => unlockPerk(me, 'learning_1'), /แต้ม/);
  // ก้อนใหญ่ข้ามได้หลายแต้ม
  assert.equal(addSkillXp(ctx, me, 'learning', 2 * B.firstPoint + B.pointStep + 3), 2);
  assert.equal(me.skillXp!.learning, 3);
});

test('แต้มพอเรียนทั้งสายแล้วหยุดสะสม ไม่เก็บเกินที่ใช้ได้', () => {
  const { ctx, me } = grown();
  addSkillXp(ctx, me, 'learning', 1e6);
  assert.equal(canProgress(me, 'learning'), false);
  const had = skillPoints(me, 'learning');
  assert.equal(addSkillXp(ctx, me, 'learning', 1e6), 0);
  for (const t of SKILL_TRACKS) addSkillXp(ctx, me, t.id, 1e6);
  for (let moved = true; moved; ) {
    moved = false;
    for (const t of SKILL_TRACKS) try { unlockNextPerk(me, t.id); moved = true; } catch { /* รอวิชาจากสายอื่น หรือครบแล้ว */ }
  }
  assert.equal(me.perks!.filter((p) => p.startsWith('learning_')).length, had);
  assert.ok(SKILL_TRACKS.every((t) => skillPoints(me, t.id) === 0), 'แต้มเหลือค้างใช้ไม่ได้');
});

test('การกระทำตรงสายได้ความชำนาญนิดหน่อย ไม่เกินเพดานต่อปีของสาย และน้อยกว่าสายที่ฝึกมาก', () => {
  const { ctx, me } = grown();
  for (let i = 0; i < 50; i++) practice(ctx, me, 'diplomacy', 5);
  assert.equal(me.skillXp!.diplomacy, B.practiceYearCap);
  assert.equal(practice(ctx, me, 'stewardship', 1), B.practiceShare);
  ctx.state.meta.day += yearsToDays(1) + 2;
  assert.ok(practice(ctx, me, 'diplomacy', 5) > 0, 'ขึ้นปีใหม่แล้วเพดานเริ่มใหม่');
  const other = Object.values(ctx.state.characters).find((c) => c.id !== me.id && c.deathDay === null)!;
  assert.equal(practice(ctx, other, 'diplomacy', 5), 0);
  setSkillFocus(ctx, me, 'martial');
  const before = totalXp(ctx, me, 'martial');
  for (let m = 0; m < 12; m++) skillsMonthTick(ctx);
  const year = totalXp(ctx, me, 'martial') - before;
  assert.ok(B.practiceYearCap <= year * 0.2, `เพดานต่อปี ${B.practiceYearCap} เทียบกับฝึกทั้งปี ${year}`);
});

test('ได้แต้มจากเรื่องระหว่างเดือน วันถัดไปมีบรรทัดบอกครั้งเดียว', () => {
  const { ctx, me } = grown();
  me.skillXp = { diplomacy: B.firstPoint - 1 };
  practice(ctx, me, 'diplomacy', 5);
  const lines = () => advanceDay(ctx).flatMap((s) => (s.type === 'log' && s.kind === 'skill' ? [s.line] : [])).filter((t) => t.includes('แต้มวิชา'));
  assert.equal(lines().length, 1);
  assert.equal(lines().length, 0);
});

test('เรื่องของสายวิชา: สายละอย่างน้อย 3 ทุกทางเลือกมีของแลก และเกิดเฉพาะสายที่กำลังเรียน', () => {
  for (const t of SKILL_TRACKS) assert.ok(STUDY.filter((e) => trackOf(e) === t.id).length >= 3, t.id);
  for (const e of STUDY) {
    assert.ok(e.options.length >= 3, e.id);
    const gains = e.options.map((o) => o.effects.reduce((n, x) => n + (x.op === 'train' ? x.delta : 0), 0));
    assert.ok(Math.max(...gains) > 0 && new Set(gains).size > 1, `${e.id} ความชำนาญไม่ต่างกัน`);
    // ทางที่ได้มากที่สุดต้องเสี่ยงหรือเสียอะไรสักอย่าง
    const top = e.options[gains.indexOf(Math.max(...gains))]!;
    assert.ok(top.risk || top.effects.some((x) => (x.op === 'stress' && x.delta > 0) || ((x.op === 'wealth' || x.op === 'prestige' || x.op === 'merit') && Number(x.delta) < 0)), `${e.id}.${top.id} ได้ฟรี`);
  }
  const seen: Record<string, Set<string>> = {};
  for (const focus of [null, ...SKILL_TRACKS.map((t) => t.id)]) {
    const got = (seen[String(focus)] = new Set());
    for (let seed = 1; seed <= 4; seed++) {
      const { ctx, me } = grown(seed);
      if (focus) setSkillFocus(ctx, me, focus);
      for (let d = 0; d < 360 * 12; d++) {
        me.social.wealth = 500;
        me.stress = 0;
        if (ctx.state.meta.playerCharacterId !== me.id || me.deathDay !== null) break;
        for (const s of advanceDay(ctx)) if (s.type === 'event') {
          if (s.prepared.def.id.startsWith('study.')) got.add(s.prepared.def.id);
          const o = s.prepared.options.find((x) => !s.prepared.locked.has(x.id) && !x.risk);
          if (o) chooseOption(ctx, s.prepared, o.id);
        }
      }
    }
    for (const id of got) assert.equal(trackOf(content.events[id as keyof typeof content.events]!), focus as SkillTrackId | null, id);
  }
  assert.equal(seen['null']!.size, 0);
  for (const t of SKILL_TRACKS) assert.ok(seen[t.id]!.size >= 2, `${t.id} ใน 48 ปีเจอเรื่องของสาย ${seen[t.id]!.size} เรื่อง`);
});

test('ตัวเลขความชำนาญที่บอกก่อนเลือกตรงกับที่ได้จริง และลดไม่เกินที่มีในหลอด', () => {
  for (const e of STUDY) for (const o of e.options) {
    const { ctx, me } = grown();
    const track = trackOf(e)!;
    setSkillFocus(ctx, me, track);
    me.skillXp = { [track]: 5 };
    const p: PreparedEvent = prepareEvent(ctx, e.id, { actor: me.id });
    const shown = eventView(ctx, p, text).options.find((x) => x.id === o.id)!;
    // ทางเสี่ยงบอกด้วยว่าพลาดแล้วความชำนาญเปลี่ยนเท่าไร
    const lost = o.risk?.fail.effects.some((x) => x.op === 'train');
    if (lost) assert.ok(shown.effects?.some((f) => f.fail?.some((x) => x.text.startsWith('ความชำนาญสาย'))), `${e.id}.${o.id} ไม่บอกผลเมื่อพลาด`);
    const chip = (shown.effects ?? []).map((f) => f.text).find((t) => t.startsWith('ความชำนาญสาย'));
    const before = totalXp(ctx, me, track);
    const opt = p.options.find((x) => x.id === o.id)!;
    opt.risk = undefined;
    chooseOption(ctx, p, o.id);
    const got = Math.round((totalXp(ctx, me, track) - before) * 10) / 10;
    assert.ok(me.skillXp![track]! >= 0);
    if (got) assert.ok(chip?.endsWith(`${got > 0 ? '+' : '−'}${Math.abs(got)}`), `${e.id}.${o.id}: บอก ${chip} ได้ ${got}`);
    else assert.equal(chip, undefined, `${e.id}.${o.id}`);
  }
});

test('เรื่องเสี่ยงของสายวิชา: พลาดแล้วความชำนาญเปลี่ยนเท่าที่บอกไว้ · แต้มสุดท้ายของสายบอกเท่าที่รับได้จริง', () => {
  const chip = (t: string | undefined) => (t ? Number(t.split(' ').at(-1)!.replace('−', '-')) : 0);
  for (const e of STUDY) for (const o of e.options.filter((x) => x.risk)) for (const xp of [5, 60]) {
    const { ctx, me } = grown();
    const track = trackOf(e)!;
    setSkillFocus(ctx, me, track);
    me.skillXp = { [track]: xp };
    const p = prepareEvent(ctx, e.id, { actor: me.id });
    const shown = eventView(ctx, p, text).options.find((x) => x.id === o.id)!;
    const said = (shown.effects ?? []).flatMap((f) => f.fail ?? []).map((f) => f.text).find((t) => t.startsWith('ความชำนาญสาย'));
    const opt = p.options.find((x) => x.id === o.id)!;
    opt.risk = { ...opt.risk!, base: 50 };
    const before = totalXp(ctx, me, track);
    chooseOption(ctx, p, o.id);
    assert.equal(Math.round((totalXp(ctx, me, track) - before) * 10) / 10, chip(said), `${e.id}.${o.id} มีในหลอด ${xp}`);
  }
  const { ctx, me } = grown();
  while (canProgress(me, 'learning')) addSkillXp(ctx, me, 'learning', pointPrice(ctx, me, 'learning'));
  me.skillPoints!.learning!--;
  me.skillXp!.learning = pointPrice(ctx, me, 'learning') - 4;
  const before = totalXp(ctx, me, 'learning');
  assert.equal(trainGain(ctx, me, 'learning', 16), 4);
  assert.equal(practice(ctx, me, 'learning', 5), 4);
  assert.equal(totalXp(ctx, me, 'learning') - before, 4);
});

test('หน้าวิชา: แสดงแต้ม ราคา และเตือนเมื่อสายที่ฝึกสะสมต่อไม่ได้', () => {
  const { ctx, me } = grown();
  setSkillFocus(ctx, me, 'martial');
  addSkillXp(ctx, me, 'martial', B.firstPoint + 40);
  const tr = () => playerView(ctx, text).skills.tracks.find((t) => t.id === 'martial')!;
  assert.deepEqual([tr().points, tr().xp, tr().price, tr().canUnlock], [1, 40, B.firstPoint + B.pointStep, true]);
  addSkillXp(ctx, me, 'martial', 1e6);
  assert.equal(playerView(ctx, text).skills.idle, 'done');
});

test('หน้าตั้งต้นต่างกันตาม seed พ่อกับตัวเอกหน้าเหมือนกัน และเลือกหน้าไหนโลกก็เหมือนเดิมทุกอย่าง', () => {
  const start = (seed: number, look?: number) => {
    const ctx = makeCtx(emptyState(seed), content);
    const me = bootstrapScenario(ctx, undefined, look);
    return { ctx, look: lookOf(ctx.state.familyNodes[me.familyNodeId]!), father: lookOf(ctx.state.familyNodes[ctx.state.familyNodes[me.familyNodeId]!.fatherId!]!) };
  };
  const looks = Array.from({ length: 60 }, (_, i) => start(i * 7919));
  for (const s of looks) assert.equal(s.look, s.father);
  for (let l = 0; l < LOOKS; l++) assert.ok(looks.filter((s) => s.look === l).length >= 4, `หน้าแบบ ${l} แทบไม่ออก`);
  assert.equal(start(42).look, start(42).look);
  const world = (look: number) => {
    const { ctx, look: got } = start(77, look);
    assert.equal(got, look);
    for (let d = 0; d < 360 * 8; d++) for (const s of advanceDay(ctx)) if (s.type === 'event') chooseOption(ctx, s.prepared, s.prepared.options.find((o) => !s.prepared.locked.has(o.id))!.id);
    return JSON.stringify(ctx.state, (k, v) => (k === 'look' ? undefined : v));
  };
  const first = world(0);
  for (let l = 1; l < LOOKS; l++) assert.ok(world(l) === first, `หน้าแบบ ${l} ทำให้ผลจำลองเปลี่ยน`);
});

test('พ่อในฉากเริ่ม (มีบรรดาศักดิ์ ไม่มีตำแหน่ง) ได้ภาพขุนนางที่หน้าเหมือนตัวเอกทั้งห้าแบบ', () => {
  const art = JSON.parse(readFileSync('public/art/manifest.json', 'utf8')) as ArtManifest;
  for (let look = 0; look < LOOKS; look++) {
    const ctx = makeCtx(emptyState(9), content);
    const me = bootstrapScenario(ctx, undefined, look);
    const father = inspectView(ctx, ctx.state.familyNodes[me.familyNodeId]!.fatherId!, text);
    const got = pickArt(art, 'portrait', father.portraitTags ?? []);
    assert.ok(got?.tags.includes('role:official') && got.tags.includes(`look:${look}`), `${look} → ${got?.id}`);
  }
});
