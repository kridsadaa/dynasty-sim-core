// หกแถวสภาพ (docs/design-ui-overhaul.md ข้อ 3): ครบทุกวัยทุกอาชีพ ไม่เผยค่าที่ซ่อน และเครื่องหมาย "เพิ่งเปลี่ยน"
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildContentDB } from '../content';
import { yearsToDays } from '../core/calendar';
import { ageOf, isAlive, makeCtx, yearOf, type Ctx } from '../core/ctx';
import type { Character, Trait, Wound } from '../core/types';
import { playerView } from '../engine/views';
import type { VitalRow } from '../engine/protocol';
import { knownLocals } from '../systems/acquaintance';
import { chooseOption, prepareFollowUp, type PreparedEvent } from '../systems/events';
import { emptyState, livingChildren, livingParents } from '../systems/factory';
import { heirCandidates, performHandover } from '../systems/handover';
import { abandonIntent, planIntent, startIntent, targetProblem } from '../systems/intent';
import { workTrades } from '../systems/livelihood';
import { bootstrapScenario } from '../systems/scenario';
import { advanceDay } from '../systems/world';
import { changeOf, changeText, remember, settle } from './vitals';

const load = (f: string) => JSON.parse(readFileSync(`public/content/${f}`, 'utf8'));
const text = load('text.th.json') as Record<string, string>;
const content = buildContentDB({
  names: load('names.json'), tags: load('tags.json'), anatomy: load('anatomy.json'), traitKinds: load('traitKinds.json'),
  events: load('events.json'), rules: load('rules.json'), intents: load('intents.json'), offices: load('offices.json'),
  chores: load('chores.json'), balance: load('balance.json'), places: load('places.json'),
});

const IDS = ['body', 'mind', 'money', 'office', 'family', 'aim'];
const newGame = (seed: number): Ctx => {
  const ctx = makeCtx(emptyState(seed), content);
  bootstrapScenario(ctx);
  return ctx;
};
const hero = (ctx: Ctx): Character => ctx.state.characters[ctx.state.meta.playerCharacterId]!;
const rows = (ctx: Ctx) => playerView(ctx, text).vitals;
const row = (ctx: Ctx, id: VitalRow['id']) => rows(ctx).find((r) => r.id === id)!;

function checkRows(vitals: VitalRow[], where: string) {
  assert.deepEqual(vitals.map((r) => r.id), IDS, where);
  for (const r of vitals) {
    assert.ok(r.label && r.word && r.detail, `${where}: แถว ${r.id} ว่าง ${JSON.stringify(r)}`);
    assert.doesNotMatch(`${r.label}${r.word}${r.detail}`, /undefined|null|NaN|wound\.stage|[{}]/, `${where}: ${JSON.stringify(r)}`);
    if (r.pips) assert.ok(r.pips[0] >= 1 && r.pips[0] <= r.pips[1], `${where}: จุดเกิน ${JSON.stringify(r)}`);
  }
}

test('ครบหกแถวทุกปีของเกมจริง ทุกวัยที่เล่นผ่าน', () => {
  const ages = new Set<string>();
  const labels = new Set<string>();
  for (const seed of [1, 2, 3]) {
    const ctx = newGame(seed * 7919);
    const resolve = (start: PreparedEvent | null) => {
      for (let p = start; p; ) {
        const open = p.options.filter((o) => !p!.locked.has(o.id));
        if (!open.length) break;
        p = prepareFollowUp(ctx, p, chooseOption(ctx, p, open[Math.floor(ctx.rng.next() * open.length)]!.id));
      }
    };
    let year = 0;
    play: while (yearOf(ctx, ctx.state.meta.day) < 2460) {
      for (const sig of advanceDay(ctx)) {
        if (sig.type === 'event') resolve(sig.prepared);
        else if (sig.type === 'playerDied') {
          if (!heirCandidates(ctx, hero(ctx)).length) break play;
          performHandover(ctx, hero(ctx).id);
        }
      }
      const now = yearOf(ctx, ctx.state.meta.day);
      if (now === year || !isAlive(hero(ctx))) continue;
      year = now;
      const v = rows(ctx);
      checkRows(v, `seed ${seed} ปี ${now}`);
      const age = ageOf(ctx, hero(ctx));
      ages.add(age < 15 ? 'เด็ก' : age < 55 ? 'ผู้ใหญ่' : 'ชรา');
      labels.add(v[3]!.label);
    }
  }
  assert.deepEqual([...ages].sort(), ['ชรา', 'ผู้ใหญ่', 'เด็ก'].sort());
  for (const want of ['ผู้ใหญ่ที่ดูแล', 'อาชีพ']) assert.ok(labels.has(want), `ไม่เคยเจอแถว ${want}`);
});

test('ครบหกแถวทุกอาชีพ ราชการ เกษียณ บวช และคนไม่มีเรือน', () => {
  const ctx = newGame(1);
  const me = hero(ctx);
  me.birthDay -= 25 * 360;
  for (const t of workTrades(ctx)) {
    me.occupation = t.id;
    checkRows(rows(ctx), t.id);
    assert.equal(row(ctx, 'office').word, t.label.th);
  }
  delete me.occupation;
  assert.equal(row(ctx, 'office').word, 'ยังไม่มีอาชีพ');

  const office = { sinceDay: ctx.state.meta.day, favor: 0, postId: content.offices.departments[0]!.posts[0]!.id } as unknown as NonNullable<Character['office']>;
  me.office = office;
  for (const [favor, word] of [[-0.5, 'กำลังถูกเพ่งเล็ง'], [0, 'ทรงตัว'], [0.5, 'เป็นที่โปรดปราน']] as const) {
    me.office.favor = favor;
    checkRows(rows(ctx), word);
    assert.equal(row(ctx, 'office').word, word);
  }
  delete me.office;
  me.retired = { year: 2446, pension: 12 } as unknown as NonNullable<Character['retired']>;
  checkRows(rows(ctx), 'เกษียณ');
  delete me.retired;
  Object.assign(me, { householdId: undefined });
  checkRows(rows(ctx), 'ไม่มีเรือน');
  me.social.estate = 'monk';
  checkRows(rows(ctx), 'บวช');
});

test('เด็ก 7 ขวบ: เงินเป็นของเรือน มีพ่อแม่ดูแล และยังไม่ถูกเร่งให้มีเป้าหมาย', () => {
  const ctx = newGame(1);
  assert.equal(row(ctx, 'money').label, 'เงินของเรือน');
  assert.match(row(ctx, 'money').detail, /ผู้ใหญ่เป็นคนดูแล/);
  assert.equal(row(ctx, 'office').word, 'พ่อ แม่');
  assert.equal(row(ctx, 'family').word, 'สบายดีทุกคน');
  assert.equal(row(ctx, 'aim').word, 'ยังไม่มี');
});

test('ค่าที่ซ่อนไม่เปลี่ยนแถวไหนเลย: พื้นฐานร่างกาย ความสามารถมีลูก และตัวเลขความโปรดปราน', () => {
  const ctx = newGame(1);
  const me = hero(ctx);
  const before = rows(ctx);
  for (const c of [me, ...livingParents(ctx, me)]) Object.assign(c, { constitution: -1, fecundity: -1 });
  assert.deepEqual(rows(ctx), before);
  for (const c of [me, ...livingParents(ctx, me)]) Object.assign(c, { constitution: 1, fecundity: 1 });
  assert.deepEqual(rows(ctx), before);

  me.office = { sinceDay: ctx.state.meta.day, favor: -0.29, postId: content.offices.departments[0]!.posts[0]!.id } as unknown as NonNullable<Character['office']>;
  const low = rows(ctx);
  me.office.favor = 0.29;
  assert.deepEqual(rows(ctx), low, 'ความโปรดปรานในคำเดียวกันต้องหน้าตาเหมือนกัน');
});

test('ครอบครัว: นับเรื่องที่มีวันจบ ไม่นับขี้โรคและเด็กเลี้ยงยาก', () => {
  const ctx = newGame(1);
  const [dad, mum] = livingParents(ctx, hero(ctx));
  Object.assign(dad!, { constitution: -1, hardToRaise: true });
  assert.equal(row(ctx, 'family').word, 'สบายดีทุกคน');
  dad!.illYear = yearOf(ctx, ctx.state.meta.day);
  assert.equal(row(ctx, 'family').word, 'ต้องดูแล 1 คน');
  mum!.stress = 0.8;
  assert.equal(row(ctx, 'family').word, 'ต้องดูแล 2 คน');
  assert.match(row(ctx, 'family').detail, /ป่วยหนัก.*ใจหนักมาก/);
  dad!.deathDay = mum!.deathDay = ctx.state.meta.day;
  hero(ctx).householdId = null as never;
  assert.doesNotMatch(row(ctx, 'family').detail, /undefined/);
});

test('ใจ: คำเปลี่ยนตามเส้น 0.2 / 0.45 / 0.7', () => {
  const ctx = newGame(1);
  const word = (s: number) => { hero(ctx).stress = s; return row(ctx, 'mind').word; };
  assert.deepEqual([0.19, 0.2, 0.44, 0.45, 0.69, 0.7].map(word), ['สบายใจ', 'มีเรื่องในใจ', 'มีเรื่องในใจ', 'ใจหนัก', 'ใจหนัก', 'ใจหนักมาก']);
});

test('เพิ่งเปลี่ยน: ขึ้นเมื่อคำเปลี่ยน ค้างจนตัดสินใจ และล้างเมื่อเปลี่ยนคนเล่น', () => {
  const r = (id: VitalRow['id'], word: string, rank?: number): VitalRow => ({ id, label: id, word, detail: 'x', tone: 'info', ...(rank === undefined ? {} : { rank }) });
  let m = remember(null, 'ก', [r('mind', 'สบายใจ', 4), r('money', '10 ตำลึง')]);
  assert.equal(changeOf(m, 'mind'), null);

  m = remember(m, 'ก', [r('mind', 'ใจหนัก', 2), r('money', '3 ตำลึง')]);
  assert.deepEqual(changeOf(m, 'mind'), { dir: 'down', from: 'สบายใจ' });
  assert.equal(changeOf(m, 'money'), null, 'เงินขึ้นลงไม่ขึ้นเครื่องหมาย');
  assert.match(changeText(changeOf(m, 'mind')!), /แย่ลง.*สบายใจ/);

  m = remember(m, 'ก', [r('mind', 'ใจหนัก', 2)]);
  assert.ok(changeOf(m, 'mind'), 'เวลาเดินต่อเครื่องหมายยังอยู่');
  m = settle(m)!;
  assert.equal(changeOf(m, 'mind'), null);

  m = remember(m, 'ก', [r('mind', 'สบายใจ', 4)]);
  assert.equal(changeOf(m, 'mind')?.dir, 'up');
  m = remember(m, 'ข', [r('mind', 'ใจหนักมาก', 1)]);
  assert.equal(changeOf(m, 'mind'), null, 'สืบทอดแล้วเริ่มเทียบใหม่');
});

test('กำลังตั้งใจ: ความตั้งใจที่ทำอยู่ขึ้นชื่อเรื่อง เวลาที่เหลือ และโอกาส เลิกแล้วกลับเป็นยังไม่มี', () => {
  const ctx = newGame(1);
  const me = hero(ctx);
  me.birthDay -= yearsToDays(12);
  const pick = knownLocals(ctx, me).flatMap((c) => Object.values(content.intents)
    .filter((def) => !targetProblem(ctx, def, me, c)).flatMap((def) => planIntent(ctx, def.id, me, c).map((p) => ({ def, c, p }))))[0]!;
  startIntent(ctx, pick.def.id, me, pick.c, pick.p.def.id);
  const v = playerView(ctx, text);
  checkRows(v.vitals, 'ตั้งใจ');
  assert.equal(v.vitals[5]!.word, v.intent!.title);
  assert.match(v.vitals[5]!.detail, /อีกราว \d+ เดือน · โอกาสสำเร็จ \d+%/);
  abandonIntent(ctx, me);
  assert.equal(row(ctx, 'aim').word, 'ยังไม่มี');
});

const marked = (ctx: Ctx, change: () => void, id: VitalRow['id']) => {
  const before = remember(null, 'ก', rows(ctx));
  change();
  return changeOf(remember(before, 'ก', rows(ctx)), id);
};
const wound = (ctx: Ctx, ch: Character, stage: string, severity = 0.2) => {
  const id = `wnd_${stage}_${ch.woundIds.length}` as Character['woundIds'][number];
  const partDefId = Object.keys(content.anatomies[ch.anatomyId]!.parts)[0]!;
  ctx.state.wounds[id] = { id, stage, severity, partDefId } as unknown as Wound;
  ch.woundIds.push(id);
};

test('กาย: ป่วย แผลแต่ละระยะ และหาย ขึ้นคำกับทิศถูก', () => {
  const ctx = newGame(1);
  const me = hero(ctx);
  assert.equal(marked(ctx, () => wound(ctx, me, 'open'), 'body')?.dir, 'down');
  assert.deepEqual([row(ctx, 'body').word, row(ctx, 'body').tone], ['มีแผล (แผลยังเปิด)', 'warn']);
  assert.equal(marked(ctx, () => wound(ctx, me, 'infected'), 'body')?.dir, 'down');
  assert.deepEqual([row(ctx, 'body').word, row(ctx, 'body').tone], ['มีแผล (แผลกำเริบ)', 'bad']);
  assert.equal(marked(ctx, () => { me.illYear = yearOf(ctx, ctx.state.meta.day); }, 'body')?.dir, 'down');
  const ill = rows(ctx);
  assert.equal(ill[0]!.word, 'ป่วยหนัก');
  for (const v of [-1, 1]) {
    Object.assign(me, { constitution: v, fecundity: v });
    assert.deepEqual(rows(ctx), ill, 'ค่าที่ซ่อนต้องไม่โผล่ตอนป่วยหรือมีแผล');
  }
  assert.equal(marked(ctx, () => { me.woundIds = []; delete me.illYear; }, 'body')?.dir, 'up');
});

test('ใจ ราชการ ครอบครัว: ทิศของเครื่องหมายตรงกับเรื่องจริง และเงินไม่มีเครื่องหมาย', () => {
  const ctx = newGame(1);
  const me = hero(ctx);
  assert.equal(marked(ctx, () => { me.stress = 0.8; }, 'mind')?.dir, 'down');
  assert.equal(marked(ctx, () => { me.stress = 0.1; }, 'mind')?.dir, 'up');
  assert.equal(marked(ctx, () => { me.social.wealth += 500; }, 'money'), null);

  const [dad, mum] = livingParents(ctx, me);
  const now = yearOf(ctx, ctx.state.meta.day);
  assert.equal(marked(ctx, () => { dad!.illYear = now; }, 'family')?.dir, 'down');
  assert.equal(marked(ctx, () => { delete dad!.illYear; }, 'family')?.dir, 'up');
  dad!.illYear = now;
  mum!.illYear = now;
  assert.equal(marked(ctx, () => { dad!.deathDay = ctx.state.meta.day; }, 'family')?.dir, 'same', 'คนป่วยตาย ห้ามขึ้นว่าดีขึ้น');
  const [kin] = livingChildren(ctx, mum!).filter((c) => c !== me);
  assert.equal(marked(ctx, () => { delete mum!.illYear; kin!.deathDay = ctx.state.meta.day; }, 'family')?.dir, 'same', 'คนหนึ่งหาย อีกคนตาย ก็ห้ามขึ้นว่าดีขึ้น');

  me.office = { sinceDay: ctx.state.meta.day, favor: 0, postId: content.offices.departments[0]!.posts[0]!.id } as NonNullable<Character['office']>;
  assert.equal(marked(ctx, () => { me.office!.favor = 0.5; }, 'office')?.dir, 'up');
  assert.equal(marked(ctx, () => { me.office!.favor = -0.5; }, 'office')?.dir, 'down');
  assert.match(row(ctx, 'money').detail, /ไม่รวมราชการและอาชีพ/);
});

test('เงินใช้ได้รวมเงินของเรือน ปมแฝงไม่โผล่ คนเกษียณและคนตายแสดงถูก', () => {
  const ctx = newGame(1);
  const me = hero(ctx);
  me.social.wealth = 0;
  assert.notEqual(row(ctx, 'money').word, '0 ตำลึง');

  const kind = Object.keys(content.traitKinds)[0]!;
  const id = 'trt_test' as Character['traitIds'][number];
  ctx.state.traits[id] = { id, kind, intensity: 0.9, latent: true } as unknown as Trait;
  const before = row(ctx, 'mind');
  me.traitIds.push(id);
  assert.deepEqual(row(ctx, 'mind'), before, 'ปมแฝงผู้เล่นยังไม่รู้');
  ctx.state.traits[id]!.latent = false;
  assert.notDeepEqual(row(ctx, 'mind'), before);

  me.birthDay -= yearsToDays(60);
  me.retired = { year: 2288, pension: 12 };
  assert.equal(row(ctx, 'office').word, 'ออกจากราชการแล้ว');
  assert.match(row(ctx, 'office').detail, /เบี้ยบำนาญปีละ 12 ตำลึง/);

  me.deathDay = ctx.state.meta.day;
  assert.deepEqual(rows(ctx), [], 'คนตายไม่มีแถวสภาพ');
});
