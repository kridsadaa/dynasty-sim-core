import assert from 'node:assert/strict';
import test from 'node:test';
import { inRobe, makeCtx, yearStart, type Ctx } from '../core/ctx';
import type { Character } from '../core/types';
import { everyReply } from '../content';
import { deathNotice, eventView, playerView } from '../engine/views';
import { loadContent } from '../simcompetent';
import { cloisterToday } from './cloister';
import { chooseOption, prepareEvent, prepareFollowUp } from './events';
import { emptyState } from './factory';
import { markDead } from './handover';
import { historyEventsToday } from './historyEvents';
import { interactionsFor } from './interactions';
import { matchProblem } from './matchmaking';
import { leaveMonkhood, ordainForLife } from './monk';
import { bootstrapScenario } from './scenario';
import { spawnLocal } from './acquaintance';
import { vassaToday } from './vassa';
import { CAPTIVE_TAG, leaveCity, warBadges, warWhere } from './war';
import { readFileSync } from 'node:fs';

const content = loadContent();
const text = JSON.parse(readFileSync('public/content/text.th.json', 'utf8')) as Record<string, string>;
function monk(seed: number): { ctx: Ctx; me: Character } {
  const ctx = makeCtx(emptyState(seed), content);
  bootstrapScenario(ctx);
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId]!;
  ctx.state.meta.day = yearStart(ctx, 2306) + 10;
  me.birthDay = ctx.state.meta.day - 30 * 366;
  me.topknotCutYear = 2290;
  delete me.noviceUntilYear;
  ordainForLife(ctx, me);
  cloisterToday(ctx);
  return { ctx, me };
}
const at = (ctx: Ctx, year: number, day: number) => {
  ctx.state.meta.day = yearStart(ctx, year) + day;
  return historyEventsToday(ctx);
};
const ids = (ctx: Ctx, year: number, day: number) => at(ctx, year, day).map((p) => p.def.id);

test('พระที่อยู่ในกรุงได้ตัดสินใจทุกช่วงของศึก และไม่มีฉากวันปกติแทรกระหว่างถูกล้อม', () => {
  const { ctx, me } = monk(1);
  const [go] = at(ctx, 2308, 320);
  assert.equal(go!.def.id, 'temple2308.go');
  chooseOption(ctx, go!, 'stay');
  assert.deepEqual(ids(ctx, 2309, 40), ['temple2309.gates']);
  assert.deepEqual(ids(ctx, 2309, 215), ['temple2309.road']);
  me.cloister!.next = ctx.state.meta.day;
  assert.equal(cloisterToday(ctx).event, null);
  const [pot] = at(ctx, 2309, 300);
  assert.equal(pot!.def.id, 'temple2309.pot');
  chooseOption(ctx, pot!, 'camp');
  assert.equal(warWhere(ctx, me.id), 'camp');
  assert.ok(inRobe(me), 'ยังเป็นพระอยู่');
});

test('พระที่ไปทางตะวันออกไม่เจอเรื่องในกรุง และหลังกรุงแตกได้บทของคนที่กลับมา', () => {
  const { ctx, me } = monk(2);
  const go = at(ctx, 2308, 320)[0]!;
  assert.ok(!JSON.stringify(eventView(ctx, go, text).options).includes('คนเดียว'), 'ไปกับพระอีกสองรูป');
  chooseOption(ctx, go, 'east');
  assert.equal(warWhere(ctx, me.id), 'east');
  assert.deepEqual(ids(ctx, 2309, 40), []);
  assert.deepEqual(ids(ctx, 2309, 215), ['temple2309.shore']);
  assert.deepEqual(ids(ctx, 2309, 300), []);
  assert.match(JSON.stringify(playerView(ctx, text).vitals), /ออกจากกรุงมาอยู่วัดอื่น/);
  const p = prepareEvent(ctx, 'temple2310.ashes', { actor: me.id });
  assert.equal(p.instance.textKey, 'event.temple2310_ashes.out');
});

test('ลาสิกขาก่อนถูกล้อมแล้วได้เลือกต่อทันทีว่าจะอยู่หรือไปกับคนที่เรือน', () => {
  const { ctx, me } = monk(3);
  const go = at(ctx, 2308, 320)[0]!;
  const r = chooseOption(ctx, go, 'home');
  assert.ok(!inRobe(me) && me.householdId);
  assert.equal(prepareFollowUp(ctx, go, r)?.def.id, 'war.decide_leave');
});

test('ไม่มีผู้ใหญ่เหลือ: คนนอกมาทาบทาม และไม่มีชื่อบทบาทหลุดในปุ่ม', () => {
  const { ctx, me } = monk(4);
  const x = spawnLocal(ctx, me, { sex: 'f', age: 25, distance: 'town', single: true });
  const p = prepareEvent(ctx, 'family.arranged_match', { actor: me.id, target: x.id });
  assert.equal(p.instance.textKey, 'event.arranged_match.alone');
  assert.doesNotMatch(JSON.stringify(eventView(ctx, p, text).options), /ห่างเหิน|เหินelder/);
  for (const o of ['accept', 'refuse']) assert.doesNotThrow(() => chooseOption(ctx, prepareEvent(ctx, 'family.arranged_match', { actor: me.id, target: x.id }), o));
});

test('พระหาคู่ไม่ได้ · ไม่มีคนสืบที่โตพอก็บอกเหตุที่ฝากเรือนไม่ได้', () => {
  const { ctx, me } = monk(5);
  assert.deepEqual(matchProblem(ctx, me), { problem: 'บวชอยู่' });
  for (const c of Object.values(ctx.state.characters)) if (c.id !== me.id && c.dynastyId === me.dynastyId) c.birthDay = ctx.state.meta.day - 10 * 366;
  const act = interactionsFor(ctx, me, me).filter((a) => a.id === 'pass_house');
  assert.equal(act.length, 1);
  assert.ok(act[0]!.problem);
});

test('อายุครบบวชแล้วบอกครั้งเดียว · ถูกกวาดต้อนไม่ใช่สิ้นชีวิต', () => {
  const ctx = makeCtx(emptyState(6), content);
  bootstrapScenario(ctx);
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId]!;
  delete me.noviceUntilYear;
  assert.match(playerView(ctx, text).next ?? '', /อายุ 12/);
  me.birthDay = ctx.state.meta.day - 20 * 366;
  assert.match(vassaToday(ctx).lines.join(), /ขอบวชได้/);
  assert.deepEqual(vassaToday(ctx).lines, []);
  markDead(ctx, me, CAPTIVE_TAG);
  assert.equal(deathNotice(ctx, me, undefined, false).taken, true);
  assert.equal(playerView(ctx, text).taken, true);
});

test('เดินทุกบทและทุกทางเลือกของพระในศึก: ไม่มีช่องว่าง และทุกบทกับทุกคำตอบขึ้นจริง', () => {
  const heard = new Set<string>();
  const list = Object.keys(content.events).filter((id) => /^temple23(08|09|10)\./.test(id));
  for (const id of list) for (let seed = 1; seed <= 16; seed++) {
    const { ctx, me } = monk(seed);
    ctx.state.meta.day = yearStart(ctx, Number(id.slice(6, 10))) + 200;
    if (id === 'temple2309.shore' || (id === 'temple2310.ashes' && seed % 2)) leaveCity(ctx, me, 'east', 'alone');
    const mentor = seed % 2 ? me.cloister!.mentorId : undefined;
    const open = (c: Ctx) => prepareEvent(c, id, { actor: me.id, ...(mentor && content.events[id]!.roles['mentor'] ? { mentor } : {}) });
    for (const o of open(ctx).options) {
      const c = makeCtx(structuredClone(ctx.state), content);
      const p = open(c);
      heard.add(p.instance.textKey ?? p.def.textKey);
      const v = eventView(c, p, text);
      for (const s of [v.text, v.title, ...v.options.flatMap((x) => [x.text, x.hint ?? '', x.note ?? ''])]) assert.doesNotMatch(s, /[{}]|undefined|event\./, `${id}: ${s}`);
      const said = JSON.stringify(chooseOption(c, p, o.id));
      assert.doesNotMatch(said, /undefined|NaN|\[object/);
      for (const r of everyReply(content.events[id]!)) if (said.includes(`"${r.key}"`)) heard.add(r.key);
    }
  }
  const every = list.flatMap((id) => { const e = content.events[id]!; return [...e.texts!.map((t) => t.key), ...everyReply(e).map((r) => r.key)]; });
  assert.deepEqual(every.filter((k) => !heard.has(k)), []);
});

test('ออกจากกรุงไปแล้ว: สึกกลับเรือนไม่ได้จนศึกจบ วัดไม่กลับเป็นปกติก่อนเห็นวัดหลังไฟดับ และป้ายศึกไม่ตามไปหาคนสืบ', () => {
  const { ctx, me } = monk(7);
  chooseOption(ctx, at(ctx, 2308, 320)[0]!, 'east');
  const leave = () => interactionsFor(ctx, me, me).find((a) => a.id === 'disrobe')!;
  assert.match(leave().problem ?? '', /หลังศึกจบ/);
  const scene = (day: number) => { ctx.state.meta.day = yearStart(ctx, 2310) + day; me.cloister!.next = ctx.state.meta.day; return cloisterToday(ctx).event; };
  for (const d of [3, 20, 40]) assert.equal(scene(d), null, `วันที่ ${d}`);
  ctx.state.meta.day = yearStart(ctx, 2310) + 41;
  assert.equal(leave().problem, undefined);
  let later = false;
  for (let d = 42; d < 200 && !later; d += 10) later = !!scene(d);
  assert.ok(later, 'หลังจากนั้นเรื่องของวัดกลับมา');
  assert.ok(warBadges(ctx).length);
  ctx.state.meta.war!.party = ['chr_other' as Character['id']];
  assert.deepEqual(warBadges(ctx), []);
});

test('ยอมแพ้ที่ค่ายพม่าแล้ว หน้าตัวเราไม่บอกว่าอยู่วัดอื่น · หนีศึกอยู่ยังไม่ถามเรื่องเมียเดิม', () => {
  const { ctx, me } = monk(8);
  ctx.state.meta.day = yearStart(ctx, 2309) + 310;
  leaveCity(ctx, me, 'camp', 'alone');
  const v = JSON.stringify(playerView(ctx, text).vitals);
  assert.ok(v.includes('ค่ายพม่า') && !v.includes('วัดอื่น'));
  const wife = spawnLocal(ctx, me, { sex: 'f', age: 28, distance: 'near', single: true });
  leaveMonkhood(ctx, me);
  me.homecoming = { wifeId: wife.id };
  assert.equal(cloisterToday(ctx).event, null);
  assert.ok(me.homecoming, 'เก็บไว้ถามหลังศึก');
});
