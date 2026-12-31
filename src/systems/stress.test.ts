// ความหนักใจ บุญ และที่นา (PLAN 18b ขั้น 3): ทางเข้าเดียว · แต่ละระดับมีผลกับทั้งผู้เล่นและคนอื่น · ทางคลายมีราคาและทำซ้ำไม่ได้ · ที่บอกก่อนเลือกตรงกับที่เกิด
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildContentDB } from '../content';
import { yearsToDays } from '../core/calendar';
import { makeCtx, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { Character, Household, TagId } from '../core/types';
import { eventView, inspectView, interactionView, knownView, playerView } from '../engine/views';
import { inflictWound, selectPart } from './body';
import { chooseOption, meritEffectiveness, prepareEvent, type PreparedEvent } from './events';
import { emptyState, marry, spawnCharacter } from './factory';
import { markDead, settleDeath } from './handover';
import { interactionsFor, performInteraction, type InteractionId } from './interactions';
import { yearlyIncome } from './livelihood';
import { kinYearTick } from './lifeEvents';
import { kinMonkYearTick, ordainForLife } from './monk';
import { mortalityYearTick } from './mortality';
import { bootstrapScenario } from './scenario';
import { buyHouseholdLand, householdMonth, householdMonthTick, landHands, nextPlotYield, servantsYearTick } from './servants';
import { setSkillFocus, skillsMonthTick } from './skills';
import { addStress, bandOf, easeStress, meritWeight, restYear } from './stress';
import { neighboursHelpEvent, snapEvent, troubledKinEvent } from './troubles';
import { bond, riskChance } from './will';
import { YEARLY_HOME_EVENTS } from './world';

const load = (f: string) => JSON.parse(readFileSync(`public/content/${f}.json`, 'utf8'));
const content = buildContentDB({
  names: load('names'), tags: load('tags'), anatomy: load('anatomy'), traitKinds: load('traitKinds'), events: load('events'), rules: load('rules'),
  intents: load('intents'), offices: load('offices'), chores: load('chores'), balance: load('balance'), places: load('places'),
});
const text = load('text.th') as Record<string, string>;
const B = content.balance.stress;
const R = B.relief;

/** ผู้เล่นชายอายุ 30 เป็นหัวเรือนของตัวเองกับเมียหนึ่งคน อยู่กลางปี 2330 */
function home(seed = 5): { ctx: Ctx; me: Character; wife: Character; hh: Household } {
  const ctx = makeCtx(emptyState(seed), content);
  const me = bootstrapScenario(ctx);
  ctx.state.meta.day = yearStart(ctx, 2330) + 100;
  me.birthDay = ctx.state.meta.day - yearsToDays(30);
  me.sex = 'm';
  me.social.wealth = 500;
  me.personality.neuroticism = 0.5;
  delete me.office;
  const hh = ctx.state.households[me.householdId!]!;
  for (const id of [...hh.memberIds]) if (id !== me.id) { ctx.state.characters[id]!.householdId = null; hh.memberIds = hh.memberIds.filter((x) => x !== id); }
  hh.headId = me.id;
  hh.placeId = 'bangkok';
  const wife = spawnCharacter(ctx, { name: 'จัน', sex: 'f', birthYear: 2305, estate: 'noble', dynastyId: null, householdId: hh.id });
  if (!hh.memberIds.includes(wife.id)) hh.memberIds.push(wife.id);
  marry(ctx, me, wife);
  wife.householdId = hh.id;
  wife.personality.neuroticism = 0.5;
  me.stress = wife.stress = 0;
  return { ctx, me, wife, hh };
}
const heavy = (ctx: Ctx, ch: Character, v: number, cause: Parameters<typeof addStress>[3] = 'money') => { easeStress(ctx, ch, 1); addStress(ctx, ch, v, cause); };
const act = (ctx: Ctx, me: Character, target: Character, id: InteractionId) => interactionsFor(ctx, me, target).find((a) => a.id === id);
const near = (a: number, b: number, why: string, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${why}: ${a} กับ ${b}`);
/** วันที่ 60 ของปี 2309 ในกรุง — เลื่อนวันเกิดตามให้อายุเท่าเดิม */
const siege = (ctx: Ctx, hh: Household) => {
  const back = yearStart(ctx, 2309) + 60 - ctx.state.meta.day;
  ctx.state.meta.day += back;
  for (const id of hh.memberIds) ctx.state.characters[id]!.birthDay += back;
  hh.placeId = 'ayutthaya';
};

test('ความหนักใจทุกแหล่งผ่าน addStress: ไม่มีไฟล์อื่นเขียนค่านี้ตรงๆ', () => {
  const files = [...readdirSync('src/systems').map((f) => `src/systems/${f}`), ...readdirSync('src/engine').map((f) => `src/engine/${f}`)];
  const bad = files.filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'src/systems/stress.ts' && /\.stress\s*[-+*]?=[^=]/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(bad, []);
});

test('จำสาเหตุ: เรื่องเดียวกันรวมกัน เรื่องหนักสุดมาก่อน และจางตามใจที่คลาย', () => {
  const { ctx, me } = home();
  addStress(ctx, me, 0.1, 'grief');
  addStress(ctx, me, 0.15, 'money');
  addStress(ctx, me, 0.1, 'grief');
  assert.deepEqual(me.troubles!.map((x) => x.cause), ['grief', 'money']);
  near(me.troubles!.reduce((n, x) => n + x.amount, 0), me.stress, 'ผลรวมของสาเหตุ');
  easeStress(ctx, me, me.stress / 2);
  near(me.troubles![0]!.amount, 0.1, 'ครึ่งหนึ่งของเดิม');
  easeStress(ctx, me, 1);
  assert.equal(me.stress, 0);
  assert.equal(me.troubles, undefined);
  addStress(ctx, me, 5, 'grief');
  assert.equal(me.stress, 1);
  near(me.troubles![0]!.amount, 1, 'ไม่จดเกินที่ขึ้นจริง');
});

test('แต่ละระดับมีผล: ฝึกวิชา รายได้ ผลผลิตนา และตัวเลือกเสี่ยง — ทั้งผู้เล่นและคนอื่น', () => {
  const xp = (stress: number) => {
    const { ctx, me } = home();
    setSkillFocus(ctx, me, 'learning');
    heavy(ctx, me, stress);
    skillsMonthTick(ctx);
    return me.skillXp!.learning!;
  };
  for (const [v, band] of [[0.3, 'troubled'], [0.5, 'heavy'], [0.8, 'breaking']] as const) near(xp(v) / xp(0), B.bands[band].work, `ฝึกวิชา ${band}`, 0.02);

  const { ctx, me, wife, hh } = home();
  wife.occupation = 'cloth_trader';
  const trade = content.trades.find((t) => 'work' in t && t.work)!;
  const pay = () => yearlyIncome(ctx, wife, trade as Parameters<typeof yearlyIncome>[2]);
  const rested = [pay(), householdMonth(ctx, hh).landYield];
  heavy(ctx, wife, 0.8);
  near(pay() / rested[0]!, B.bands.breaking.work, 'รายได้ของเมีย');
  near(householdMonth(ctx, hh).landYield / rested[1]!, (1 + B.bands.breaking.work) / 2, 'นาที่ช่วยกันทำสองคน');

  // ตัวเลือกเสี่ยงที่ไม่มีปัจจัยความหนักใจของตัวเองก็พลาดง่ายขึ้น และหน้าจอบอกโอกาสเดียวกับที่ใช้ทอย
  const seen = (stress: number) => {
    heavy(ctx, me, stress);
    const p = prepareEvent(ctx, 'home.kin_drinks', { actor: me.id, kin: wife.id }, { worry: 'เรื่องเงินในเรือน' as TagId });
    const risk = p.options.find((o) => o.id === 'talk')!.risk!;
    const shown = eventView(ctx, p, text).options.find((o) => o.id === 'talk')!.effects!.find((f) => f.chance !== undefined)!;
    const used = riskChance(ctx, me, risk, (r) => ctx.state.characters[p.instance.bindings[r]!]);
    near(shown.chance! / 100, used, 'โอกาสที่บอก', 0.026);
    return [used, shown.text] as const;
  };
  near(seen(0.8)[0] - seen(0)[0], B.bands.breaking.risk, 'พลาดง่ายขึ้น');
  assert.match(seen(0.5)[1], /ใจหนักอยู่/);
  assert.doesNotMatch(seen(0.3)[1], /ใจหนักอยู่/);
});

test('คนอื่นที่ใจหนักมากตายง่ายขึ้นด้วย ไม่ใช่เฉพาะผู้เล่น', () => {
  const deaths = (stress: number) => {
    let n = 0;
    for (let i = 0; i < 40; i++) {
      const { ctx, me, hh } = home(100 + i);
      ctx.state.meta.day = yearStart(ctx, 2331);
      const kin = Array.from({ length: 60 }, () => spawnCharacter(ctx, { name: 'ญาติ', sex: 'f', birthYear: 2271, estate: 'noble', dynastyId: me.dynastyId, householdId: hh.id }));
      for (const k of kin) k.stress = stress;
      mortalityYearTick(ctx);
      n += kin.filter((k) => k.deathDay !== null).length;
    }
    return n;
  };
  const [calm, breaking] = [deaths(0), deaths(0.9)];
  assert.ok(breaking > calm * 1.08 && breaking < calm * 1.5, `${calm} → ${breaking}`);
});

test('ต้นเหตุประจำปีมาจากสถานะจริง และแก้แล้วไม่กลับมา', () => {
  const causes = (change: (h: ReturnType<typeof home>) => void, who: 'me' | 'wife' = 'me') => {
    const h = home();
    h.ctx.state.meta.day = yearStart(h.ctx, 2331);
    change(h);
    kinYearTick(h.ctx);
    return (h[who].troubles ?? []).map((x) => x.cause);
  };
  assert.deepEqual(causes(() => {}), []);
  assert.deepEqual(causes(() => {}, 'wife'), []);
  const poor = (h: ReturnType<typeof home>) => { h.me.social.wealth = 0; h.wife.social.wealth = 0; };
  assert.deepEqual([causes(poor), causes(poor, 'wife')], [['money'], ['money']]);
  const cold = (h: ReturnType<typeof home>) => { h.ctx.state.relations[`${h.wife.id}|${h.me.id}|affection`] = { id: 'x', from: h.wife.id, to: h.me.id, kind: 'affection', strength: 0.1, sinceDay: 0 }; };
  assert.deepEqual([causes(cold), causes(cold, 'wife')], [['spouse'], ['spouse']]);
  const ill = (h: ReturnType<typeof home>) => { h.wife.illYear = 2330; };
  assert.deepEqual([causes(ill), causes(ill, 'wife')], [['kin_ill'], ['ill']]);
  assert.deepEqual(causes((h) => { inflictWound(h.ctx, h.me, selectPart(h.ctx, h.me, { tag: 'body:torso' })!, 'cut', 0.7, null, null); }), ['wound']);
  assert.deepEqual(causes((h) => { inflictWound(h.ctx, h.me, selectPart(h.ctx, h.me, { tag: 'body:torso' })!, 'cut', 0.1, null, null); }), [], 'แผลเล็กน้อย');
});

test('ใจหนักปีแล้วปีเล่า: คนใกล้ตัวห่างออกไปและบางปีล้มป่วย · ใจสบายไม่เป็น', () => {
  let ill = 0;
  for (let i = 0; i < 60; i++) {
    const { ctx, me, wife } = home(300 + i);
    heavy(ctx, me, 0.95);
    const before = bond(ctx, wife, me, 'affection');
    const lines = kinYearTick(ctx);
    assert.ok(bond(ctx, wife, me, 'affection') < before, 'เมียห่างจากผู้เล่นที่ใจหนัก');
    assert.ok(lines.some((l) => l.includes(me.name)), 'บันทึกบอกว่าเกิดอะไร');
    if (me.illYear === 2330) ill++;
  }
  assert.ok(ill >= 2 && ill <= 20, `ล้มป่วย ${ill}/60`);
  const { ctx, me, wife } = home();
  const before = bond(ctx, wife, me, 'affection');
  assert.deepEqual(kinYearTick(ctx), []);
  assert.equal(bond(ctx, wife, me, 'affection'), before);
});

test('คลายใจเอง: จ่ายเงินจริง ได้ตามที่บอก ปีละครั้งรวมทุกทาง และบุญไม่ปั๊มได้', () => {
  for (const [id, cost, ease] of [['rest', R.restCost, R.rest], ['temple', R.templeCost, R.temple]] as const) {
    const { ctx, me, wife } = home();
    assert.equal(act(ctx, me, me, id)!.problem, 'ตอนนี้สบายใจดี');
    heavy(ctx, me, 0.6);
    const a = act(ctx, me, me, id)!;
    assert.equal(a.problem, undefined);
    assert.ok(a.hint!.includes(`${cost} ตำลึง`));
    const [money, merit] = [me.social.wealth, me.merit];
    performInteraction(ctx, me, me, id);
    near(money - me.social.wealth, cost, 'ราคา');
    near(me.stress, 0.6 - ease, 'ใจที่เบาลง');
    near(me.merit - merit, id === 'temple' ? R.templeMerit : 0, 'บุญ');
    for (const other of ['rest', 'temple'] as const) assert.match(act(ctx, me, me, other)!.problem!, /เพิ่งทำไป/);
    assert.match(act(ctx, me, wife, 'confide')!.problem!, /เพิ่งทำไป/);
    assert.throws(() => performInteraction(ctx, me, me, id));
    ctx.state.meta.day += R.days;
    assert.equal(act(ctx, me, me, id)!.problem, undefined, 'ครบปีแล้วทำได้อีก');
  }
});

test('คลายใจตามสถานะจริง: กรุงถูกล้อม ท้อง ป่วย ไม่มีเงิน รับราชการ', () => {
  const problem = (id: InteractionId, change: (h: ReturnType<typeof home>) => void, target: 'me' | 'wife' = 'me') => {
    const h = home();
    heavy(h.ctx, h[target], 0.6);
    change(h);
    return act(h.ctx, h.me, h[target], id)!.problem;
  };
  assert.equal(problem('temple', (h) => siege(h.ctx, h.hh)), 'กรุงถูกล้อมอยู่');
  assert.equal(problem('rest', (h) => siege(h.ctx, h.hh)), undefined, 'อยู่กับเรือนยังทำได้');
  assert.equal(problem('respite', (h) => siege(h.ctx, h.hh), 'wife'), 'กรุงถูกล้อมอยู่');
  assert.equal(problem('comfort', (h) => siege(h.ctx, h.hh), 'wife'), undefined);
  assert.match(problem('respite', (h) => { h.wife.pregnancy = { dueDay: h.ctx.state.meta.day + 90 } as Character['pregnancy']; }, 'wife')!, /ท้องอยู่/);
  assert.equal(problem('respite', (h) => { h.wife.illYear = 2330; }, 'wife'), 'ป่วยหนักอยู่');
  assert.equal(problem('temple', (h) => { h.me.illYear = 2330; }), 'ป่วยหนักอยู่');
  assert.equal(problem('temple', (h) => { inflictWound(h.ctx, h.me, selectPart(h.ctx, h.me, { tag: 'body:torso' })!, 'cut', 0.7, null, null); }), 'แผลหนักยังไม่หาย');
  // ขาเสียถาวรแต่แผลหายแล้ว: หน้าจอว่าแข็งแรงดี จึงต้องไปวัดได้ ทั้งจากปุ่มและจากเหตุการณ์
  const lame = (h: ReturnType<typeof home>) => {
    for (const def of ['leg.l', 'leg.r']) { const id = `${h.me.id}/${def}` as Character['bodyPartIds'][number]; h.me.bodyPartIds.push(id); h.ctx.state.bodyParts[id] = { id, ownerId: h.me.id, defId: def, status: 'missing', integrity: 0 } as unknown as (typeof h.ctx.state.bodyParts)[typeof id]; }
  };
  assert.equal(problem('temple', lame), undefined);
  // ปุ่มกับตัวเลือกในเหตุการณ์ใช้กฎเดียวกัน
  const stay = (change: (h: ReturnType<typeof home>) => void) => {
    const h = home();
    heavy(h.ctx, h.me, 0.6);
    change(h);
    const p = prepareEvent(h.ctx, 'adult.heavy_heart', { actor: h.me.id });
    return [act(h.ctx, h.me, h.me, 'temple')!.problem === undefined, p.options.some((o) => o.id === 'temple') && !p.locked.has('temple')];
  };
  assert.deepEqual(stay(() => {}), [true, true]);
  assert.deepEqual(stay(lame), [true, true]);
  for (const change of [
    (h: ReturnType<typeof home>) => { h.me.illYear = 2330; },
    (h: ReturnType<typeof home>) => { h.me.pregnantUntilDay = h.ctx.state.meta.day + 60; },
    (h: ReturnType<typeof home>) => siege(h.ctx, h.hh),
    (h: ReturnType<typeof home>) => { inflictWound(h.ctx, h.me, selectPart(h.ctx, h.me, { tag: 'body:torso' })!, 'cut', 0.7, null, null); },
  ]) assert.deepEqual(stay(change), [false, false]);
  assert.equal(problem('temple', (h) => { h.me.social.wealth = h.wife.social.wealth = 0; }), 'เงินไม่พอ');
  assert.equal(problem('temple', (h) => { ordainForLife(h.ctx, h.me); }), 'อยู่วัดอยู่แล้ว');
});

test('ช่วยคนอื่น: ขึ้นเมื่อเขาหนักใจจริง เราต้องแบกบ้างหรือจ่ายเงิน และทำได้ปีละครั้งต่อคน', () => {
  const { ctx, me, wife } = home();
  assert.ok(!act(ctx, me, wife, 'comfort') && !act(ctx, me, wife, 'respite') && !act(ctx, me, wife, 'confide'), 'สบายใจกันอยู่ ไม่มีรายการ');
  heavy(ctx, wife, 0.6);
  const love = bond(ctx, wife, me, 'affection');
  performInteraction(ctx, me, wife, 'comfort');
  near(wife.stress, 0.6 - R.comfort, 'เมีย');
  near(me.stress, R.comfortCarry, 'เรา');
  assert.ok(bond(ctx, wife, me, 'affection') > love);
  assert.match(act(ctx, me, wife, 'respite')!.problem!, /เพิ่งทำไป/);
  heavy(ctx, me, 0.5);
  easeStress(ctx, wife, 1);
  performInteraction(ctx, me, wife, 'confide');
  near(me.stress, 0.5 - R.confide, 'ปรับทุกข์แล้ว');
  assert.deepEqual([wife.stress, wife.troubles![0]!.cause], [R.confideCarry, 'listen']);
});

test('คนในเรือนที่ใจหนักมาหาเรา: เลือกคนที่หนักสุด บอกเรื่องจริงของเขา เว้นปี และไม่เกินสามครั้งต่อคน', () => {
  const { ctx, me, wife, hh } = home();
  heavy(ctx, wife, 0.4);
  assert.equal(troubledKinEvent(ctx), null, 'ยังไม่ถึงขั้นใจหนัก');
  heavy(ctx, wife, 0.8, 'grief');
  const p = troubledKinEvent(ctx)!;
  assert.equal(p.def.id, 'home.kin_troubled', 'หญิงไม่ได้เรื่องดื่มเหล้า');
  const v = eventView(ctx, p, text);
  assert.match(v.text, /เรื่องคนที่จากไป/);
  assert.doesNotMatch(v.text, /\{/);
  assert.ok(!p.options.some((o) => o.id === 'money') || p.locked.has('money'), 'ไม่ได้ทุกข์เรื่องเงิน จึงไม่มีทางให้เงิน');
  chooseOption(ctx, p, 'listen');
  near(wife.stress, 0.68, 'เบาลงตามที่บอก');
  assert.equal(troubledKinEvent(ctx), null, 'ยังไม่ครบสองปี');
  for (let i = 0; i < 2; i++) {
    ctx.state.meta.day += 730;
    heavy(ctx, wife, 0.6);
    const again = troubledKinEvent(ctx)!;
    assert.ok(again.options.some((o) => o.id === 'money') && !again.locked.has('money'), 'ทุกข์เรื่องเงิน ให้เงินได้');
    chooseOption(ctx, again, 'brush');
  }
  ctx.state.meta.day += 730;
  heavy(ctx, wife, 0.6);
  assert.equal(troubledKinEvent(ctx), null, 'ครั้งที่สี่');
  // ชายที่ใจหนักมากดื่มจนทิ้งงาน หนเดียว · ในกรุงที่ถูกล้อมหรือป่วยอยู่ไม่ดื่ม และไปวัดไม่ได้
  const man = (change: (ctx: Ctx, b: Character, hh: Household) => void) => {
    const h = home();
    const b = spawnCharacter(h.ctx, { name: 'มั่น', sex: 'm', birthYear: 2290, estate: 'noble', dynastyId: h.me.dynastyId, householdId: h.hh.id });
    if (!h.hh.memberIds.includes(b.id)) h.hh.memberIds.push(b.id);
    heavy(h.ctx, b, 0.8);
    change(h.ctx, b, h.hh);
    return { ...h, b, p: troubledKinEvent(h.ctx)! };
  };
  const first = man(() => {});
  assert.equal(first.p.def.id, 'home.kin_drinks');
  chooseOption(first.ctx, first.p, 'leave');
  first.ctx.state.meta.day += 730;
  heavy(first.ctx, first.b, 0.8);
  assert.equal(troubledKinEvent(first.ctx)!.def.id, 'home.kin_troubled');
  assert.equal(man((c, b) => { b.illYear = yearOf(c, c.state.meta.day); }).p.def.id, 'home.kin_troubled');
  const shut = man((c, _, house) => siege(c, house)).p;
  assert.equal(shut.def.id, 'home.kin_troubled');
  assert.ok(!shut.options.some((o) => o.id === 'temple') || shut.locked.has('temple'), 'กรุงถูกล้อม ไปวัดไม่ได้');
  assert.equal(hh.headId, me.id);
});

test('พลั้งปากเฉพาะตอนใจหนักมาก · ใจหนักแล้วเจอเรื่องใจหนักโดยทำงานหรือดื่มไม่ได้ถ้าป่วย', () => {
  const { ctx, me, wife } = home();
  heavy(ctx, me, 0.6);
  assert.equal(snapEvent(ctx), null);
  heavy(ctx, me, 0.8);
  wife.birthDay -= yearsToDays(25);
  assert.equal(snapEvent(ctx), null, 'ไม่ตวาดคนรุ่นพ่อแม่');
  wife.birthDay += yearsToDays(25);
  const p = snapEvent(ctx)!;
  assert.match(eventView(ctx, p, text).text, /รู้เรื่องเงินที่ผ่านมา/, 'เรือนมีเงินแล้ว');
  chooseOption(ctx, p, 'silent');
  assert.equal(snapEvent(ctx), null);
  me.illYear = 2330;
  me.social.wealth = 500;
  const open = (e: PreparedEvent) => e.options.filter((o) => !e.locked.has(o.id)).map((o) => o.id);
  assert.deepEqual(open(prepareEvent(ctx, 'adult.heavy_heart', { actor: me.id })), ['bear']);
  assert.ok(YEARLY_HOME_EVENTS.some((y) => y.day === 60) && YEARLY_HOME_EVENTS.some((y) => y.day === 280) && YEARLY_HOME_EVENTS.some((y) => y.day === 330));
});

test('หน้าจอบอกว่าใครหนักใจ เพราะอะไร และทำอะไรได้', () => {
  const { ctx, me, wife } = home();
  heavy(ctx, me, 0.5);
  heavy(ctx, wife, 0.75, 'grief');
  const v = playerView(ctx, text);
  const mind = v.vitals.find((r) => r.id === 'mind')!;
  assert.match(mind.detail!, /หนักใจเรื่องเงินที่ผ่านมา.*70%.*พลาดและล้มป่วยง่ายขึ้น/);
  assert.equal(mind.ease, true);
  assert.deepEqual([interactionView(ctx, 'self', {}).title, interactionView(ctx, 'self', {}).actions.map((a) => a.id)], ['เรื่องของตัวเอง', ['rest', 'temple', 'ordain']]);
  assert.equal(knownView(ctx, text).find((k) => k.id === wife.id)!.worry, 'หนักใจเรื่องคนที่จากไป');
  const items = inspectView(ctx, wife.familyNodeId, text).sections.find((s) => s.title === 'เรื่องที่หนักใจอยู่')!.items;
  assert.match(items[0]!, /เรื่องคนที่จากไป \(หนัก\) — ต้องใช้เวลา/);
  easeStress(ctx, me, 1);
  assert.equal(playerView(ctx, text).vitals.find((r) => r.id === 'mind')!.ease, undefined);
});

test('บุญ: ผลทุกอย่างมีเพดาน ช่วยให้ใจคลายเร็วขึ้น และบาปทำให้ช้าลง', () => {
  assert.ok(meritWeight(50) > 0.7 && meritWeight(1000) <= 1 && meritWeight(1000) - meritWeight(150) < 0.01);
  const left = (merit: number) => { const { ctx, me } = home(); me.merit = merit; heavy(ctx, me, 0.8); restYear(ctx, me); return me.stress; };
  assert.ok(left(60) < left(0) && left(-60) > left(0));
  near(left(10000), 0.8 - (0.8 - 0.5 * content.balance.life.stressRest) * content.balance.life.stressRecovery * (1 + B.meritEase), 'เพดาน');
  const { me } = home();
  me.merit = 10000;
  near(meritEffectiveness(me), 1.5, 'เพดานบารมี');
  const funeral = (merit: number) => {
    const { ctx, me: h } = home();
    const dyn = ctx.state.dynasties[h.dynastyId!]!;
    dyn.headNodeId = h.familyNodeId;
    h.merit = merit;
    h.social.wealth = 0;
    for (const it of Object.values(ctx.state.items)) delete ctx.state.items[it.id];
    const before = dyn.prestige;
    markDead(ctx, h, 'situation:old_age');
    const lines = settleDeath(ctx, h).lines;
    return [dyn.prestige - before, lines.some((l) => l.includes('มาส่งกันเต็มวัด'))] as const;
  };
  assert.deepEqual(funeral(0), [0, false]);
  near(funeral(10000)[0], content.balance.life.meritFuneralPrestige, 'งานศพ');
  assert.equal(funeral(60)[1], true);
});

test('เพื่อนบ้านช่วยเฉพาะเรือนที่ขัดสนจริงของคนที่เคยเกื้อกูลไว้ และไม่ใช่ในกรุงที่ถูกล้อม', () => {
  const help = (merit: number, money: number, change: (h: ReturnType<typeof home>) => void = () => {}) => {
    let n = 0;
    for (let i = 0; i < 12; i++) {
      const h = home(500 + i);
      h.me.merit = merit;
      h.me.social.wealth = money;
      h.wife.social.wealth = 0;
      change(h);
      if (neighboursHelpEvent(h.ctx)) n++;
    }
    return n;
  };
  assert.ok(help(60, 2) >= 5);
  assert.equal(help(5, 2), 0);
  assert.equal(help(60, 50), 0);
  assert.equal(help(60, 2, (h) => siege(h.ctx, h.hh)), 0);
  assert.equal(help(60, 2, (h) => { h.me.seen = { 'home.neighbours': B.helpMax }; }), 0);
});

/** ลูกชายที่โตแล้วเป็นหัวเรือน ถือเงินของเรือน พ่อไม่มีเงินติดตัว */
function childHeads(seed: number, wealth: number) {
  const h = home(seed);
  const son = spawnCharacter(h.ctx, { name: 'มั่น', sex: 'm', birthYear: 2300, estate: 'noble', father: h.me, mother: h.wife, dynastyId: h.me.dynastyId, householdId: h.hh.id });
  if (!h.hh.memberIds.includes(son.id)) h.hh.memberIds.push(son.id);
  h.me.birthDay -= yearsToDays(29);
  h.me.merit = 200;
  h.me.social.wealth = h.wife.social.wealth = 0;
  son.social.wealth = wealth;
  h.hh.headId = son.id;
  h.hh.land = 2;
  delete h.hh.retainers;
  return { ...h, son };
}

test('ขัดสนดูทั้งเรือน: ลูกที่เป็นหัวเรือนมีเงิน หรือเรือนมีนามากหรือมีทาส ไม่มีใครเอาข้าวมาให้', () => {
  const help = (wealth: number, change: (h: ReturnType<typeof childHeads>) => void = () => {}) =>
    Array.from({ length: 12 }, (_, i) => { const h = childHeads(600 + i, wealth); change(h); return neighboursHelpEvent(h.ctx); }).filter(Boolean).length;
  assert.equal(help(356), 0);
  assert.equal(help(6), 0);
  assert.ok(help(1) >= 8);
  assert.equal(help(1, (h) => { h.hh.land = 4; }), 0);
  assert.equal(help(1, (h) => { h.hh.retainers = { that: 1, phrai: 0, loyalty: 0.5 }; }), 0);
  assert.equal(help(1, (h) => { h.wife.social.wealth = 40; }), 0, 'คนอื่นในเรือนมีเงิน');
  // ความหนักใจเรื่องเงิน: ลูกกับเมียของลูกเป็นคนดูแลเงิน และต้องไม่มีเงินทั้งเรือน
  const money = (wealth: number, headless = false) => {
    const h = childHeads(5, wealth);
    if (headless) h.hh.headId = h.me.id;
    h.ctx.state.meta.day = yearStart(h.ctx, 2331);
    kinYearTick(h.ctx);
    return [h.me, h.son].map((c) => !!c.troubles?.some((x) => x.cause === 'money'));
  };
  assert.deepEqual(money(356), [false, false]);
  assert.deepEqual(money(356, true), [false, false], 'พ่อเป็นหัวเรือนมือเปล่า แต่ลูกในเรือนมีเงิน');
  assert.deepEqual(money(1), [false, true]);
});

test('ต้นเหตุหมดแล้ว: เรียกเป็นเรื่องที่ผ่านมา ไม่แนะนำให้แก้สิ่งที่แก้ไปแล้ว ทั้งหน้าจอและเหตุการณ์', () => {
  const { ctx, me, wife, hh } = home();
  heavy(ctx, wife, 0.8, 'crowded');
  const line = () => inspectView(ctx, wife.familyNodeId, text).sections.find((s) => s.title === 'เรื่องที่หนักใจอยู่')!.items[0]!;
  assert.match(line(), /เคยแน่นเกิน.*ผ่านไปแล้ว/);
  assert.doesNotMatch(line(), /ขยายเรือน/);
  assert.match(eventView(ctx, troubledKinEvent(ctx)!, text).text, /เรื่องที่เรือนเคยแน่นเกิน/);
  assert.match(knownView(ctx, text).find((k) => k.id === wife.id)!.worry!, /เคยแน่นเกิน/);
  hh.tier = 1;
  for (let i = 0; i < 12; i++) { const c = spawnCharacter(ctx, { name: `หลาน${i}`, sex: 'f', birthYear: 2320, estate: 'noble', dynastyId: me.dynastyId, householdId: hh.id }); if (!hh.memberIds.includes(c.id)) hh.memberIds.push(c.id); }
  assert.match(line(), /เรื่องเรือนที่แน่นเกิน .*ขยายเรือน/);
  heavy(ctx, wife, 0.8, 'money');
  assert.match(line(), /เรื่องเงินที่ผ่านมา/);
  me.social.wealth = 0;
  assert.match(line(), /เรื่องเงินในเรือน .*มีเงินเหลือ/);
});

test('ญาติชายไร้คู่ที่ใจหนักบวชไม่สึกบ่อยขึ้นตามที่ตั้งไว้', () => {
  const monks = (stress: number) => {
    let n = 0;
    for (let i = 0; i < 20; i++) {
      const { ctx, me, hh } = home(900 + i);
      const kin = Array.from({ length: 50 }, () => spawnCharacter(ctx, { name: 'น้า', sex: 'm', birthYear: 2290, estate: 'noble', dynastyId: me.dynastyId, householdId: hh.id }));
      for (const k of kin) k.stress = stress;
      kinMonkYearTick(ctx);
      n += kin.filter((k) => k.social.estate === 'monk').length;
    }
    return n;
  };
  const [calm, breaking] = [monks(0), monks(0.9)];
  assert.ok(calm > 20 && breaking > calm * 3, `${calm} → ${breaking} (ตั้งไว้ ${B.bands.breaking.ordain} เท่า)`);
});

test('ข้าราชการพักงานหรือไปวัดแล้วเจ้ากรมไม่พอใจตามที่บอกไว้', () => {
  for (const id of ['rest', 'temple'] as const) {
    const { ctx, me } = home();
    assert.doesNotMatch((heavy(ctx, me, 0.6), act(ctx, me, me, id)!.hint!), /เจ้ากรม/);
    me.office = { deptId: 'patrol', rank: 0, favor: 0.3, sinceDay: ctx.state.meta.day } as unknown as NonNullable<Character['office']>;
    assert.match(act(ctx, me, me, id)!.hint!, /เจ้ากรมไม่ค่อยพอใจ/);
    performInteraction(ctx, me, me, id);
    near(me.office.favor, 0.3 - R.dutyFavor, 'ความโปรดปราน');
  }
});

test('ที่นา: สามแปลงแรกได้เท่าเดิม ที่เกินแรงคนได้ส่วนแบ่ง ทาสที่ทำนาช่วยได้ และที่บอกก่อนซื้อตรงกับที่ได้', () => {
  const S = content.balance.servants;
  const { ctx, me, hh } = home();
  hh.tier = 4;
  hh.retainers = { that: 0, phrai: 0, loyalty: 0.5 };
  const yearly = (land: number, change: () => void = () => {}) => { hh.land = land; change(); return householdMonth(ctx, hh).landYield * 12; };
  const plot = yearly(1);
  for (const n of [2, 3]) near(yearly(n), n * plot, `${n} แปลง`);
  near(yearly(4), (3 + S.shareRate) * plot, '4 แปลง');
  near(yearly(15), (3 + 12 * S.shareRate) * plot, '15 แปลง');
  near(yearly(15, () => { hh.retainers!.that = 6; }), (5 + 10 * S.shareRate) * plot, 'ทาสทำนา 6 คน');
  hh.slaveTask = 'house';
  near(yearly(15), (3 + 12 * S.shareRate) * plot, 'ทาสรับใช้ในเรือนไม่ได้ทำนา');
  hh.slaveTask = 'farm';
  hh.retainers.that = 3;
  for (hh.land = 2; hh.land < 7; ) {
    const [told, before] = [nextPlotYield(ctx, hh), householdMonth(ctx, hh).landYield * 12];
    const view = playerView(ctx, text).household!.buyLand!;
    near(view.yearly, told, 'หน้าจอ');
    assert.equal(!!view.shared, hh.land >= 4, `มี ${hh.land} แปลง`);
    me.social.wealth = 500;
    buyHouseholdLand(ctx, me);
    near(householdMonth(ctx, hh).landYield * 12 - before, told, `แปลงที่ ${hh.land}`);
  }
  // เงินเข้าจริงเท่ากับที่แผงบอก
  me.social.wealth = 1000;
  const m = householdMonth(ctx, hh);
  householdMonthTick(ctx, hh.id);
  near(me.social.wealth - 1000, m.landYield + m.slaveYield + m.phraiGifts - m.upkeep - m.slaveCost, 'รอบเดือน', 1e-6);
});

test('เซฟเก่าที่มีนามาก: รายได้ไม่หายทันที แล้วค่อยลดปีละแปลง ซื้อเพิ่มไม่ได้สิทธิ์เดิม', () => {
  const { ctx, hh } = home();
  hh.tier = 4;
  hh.retainers = { that: 0, phrai: 0, loyalty: 0.5 };
  hh.slaveTask = 'house'; // ได้ทาสเพิ่มระหว่างปีก็ไม่เข้ามาช่วยทำนา
  hh.land = 9;
  hh.oldDealPlots = 6;
  assert.deepEqual(landHands(ctx, hh), { own: 3, bySlaves: 0, oldDeal: 6, shared: 0 });
  assert.equal(landHands(ctx, hh, 10).shared, 1);
  assert.ok(servantsYearTick(ctx, hh.id).some((l) => l.includes('แบ่งข้าว')), 'ปีแรกบอกผู้เล่น');
  assert.equal(landHands(ctx, hh).shared, 1);
  for (let i = 0; i < 5; i++) assert.ok(!servantsYearTick(ctx, hh.id).some((l) => l.includes('แบ่งข้าว')), 'บอกครั้งเดียว');
  assert.deepEqual([landHands(ctx, hh).shared, hh.oldDealPlots], [6, undefined]);
  assert.equal(bandOf({ stress: 0.2 }), 'troubled');
});
