// ตัววัดความซ้ำ (docs/design-era-life.md ข้อ ก) และบทวันพระของผู้ใหญ่ที่เคยเป็นบทเดียวตลอดชีวิต
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { makeCtx, yearStart } from './core/ctx';
import { eventView } from './engine/views';
import { loadContent } from './simcompetent';
import { measure, type Seen } from './simrepeat';
import { prepareEvent } from './systems/events';
import { emptyState } from './systems/factory';
import { bootstrapScenario } from './systems/scenario';

const ask = (game: number, life: string, year: number, text: string, extra: Partial<Seen> = {}): Seen => ({ game, life, year, era: year < 2310 ? 'a' : 'b', kind: 'ask', event: text.split('.')[0]!, text, ...extra });

test('นับความซ้ำแยกเกม ชีวิต ระยะปี และภาพ', () => {
  const r = measure({
    games: 2, years: { a: 10, b: 10 },
    seen: [
      ask(1, 'x', 2300, 'p', { pic: 's1' }), ask(1, 'x', 2303, 'p', { pic: 's1' }), // ซ้ำในชีวิต ภายใน 3 ปี
      ask(1, 'y', 2311, 'p', { pic: 's2' }), // ซ้ำในเกม คนละชีวิต ห่าง 8 ปี
      ask(2, 'x', 2311, 'p'), // เกมใหม่ ไม่ซ้ำ ไม่มีภาพ
      ask(2, 'x', 2316, 'q'),
      { ...ask(2, 'x', 2316, 'p'), kind: 'auto' }, { ...ask(2, 'x', 2316, 'ตั้งครรภ์'), kind: 'log' },
    ],
  });
  assert.equal(r.askPerYear, 5 / 20);
  assert.equal(r.autoPerYear, 1 / 20);
  assert.equal(r.textInGame, 2 / 5);
  assert.equal(r.textInLife, 1 / 5);
  assert.deepEqual(r.within, { 3: 1 / 5, 5: 1 / 5, 10: 2 / 5 });
  assert.equal(r.picInGame, 1 / 3);
  assert.equal(r.pregnancyPerYear, 1 / 20);
  assert.deepEqual(r.eras, [{ era: 'a', years: 10, textInGame: 1 / 2, onlyHere: 0, askPerYear: 2 / 10 }, { era: 'b', years: 10, textInGame: 1 / 3, onlyHere: 1 / 3, askPerYear: 3 / 10 }]);
  assert.equal(r.lives, 3);
  assert.deepEqual(r.topEvents[0], ['p', 2]);
});

test('ส่วนแบ่งของ 14 เรื่องแรก และปีที่มีของเฉพาะช่วง', () => {
  const many = Array.from({ length: 16 }, (_, i) => ask(1, 'x', 2412 + i, `e${i}`));
  const r = measure({ games: 1, years: { b: 40 }, lateYears: 20, seen: [...many, ask(1, 'x', 2430, 'e0'), ask(1, 'x', 2300, 'old', { only: true }), ask(1, 'x', 2412, 'p', { only: true }), ask(1, 'x', 2412, 'q', { only: true }), { ...ask(1, 'x', 2420, 'r', { only: true }), kind: 'auto' }] });
  assert.equal(r.topShare, 15 / 20);
  assert.equal(r.onlyYears, 3 / 40);
  assert.equal(r.onlyYearsLate, 2 / 20, 'สองเรื่องในปีเดียวกันนับปีเดียว');
});

const text = JSON.parse(readFileSync('public/content/text.th.json', 'utf8')) as Record<string, string>;
/** บทวันพระที่คนอายุเท่านี้ได้อ่านใน 40 ครั้ง */
function holyDays(age: number): Set<string> {
  const ctx = makeCtx(emptyState(3), loadContent());
  const me = bootstrapScenario(ctx);
  ctx.state.meta.day = yearStart(ctx, 2300) + 50;
  me.birthDay = yearStart(ctx, 2300 - age);
  const out = new Set<string>();
  for (let i = 0; i < 40; i++) {
    const p = prepareEvent(ctx, 'festival.holy_day', { actor: me.id });
    const before = JSON.stringify([ctx.state, ctx.rng.state]);
    const v = eventView(ctx, p, text);
    assert.deepEqual(eventView(ctx, p, text), v, 'เรื่องเดิมได้บทเดิม');
    assert.equal(JSON.stringify([ctx.state, ctx.rng.state]), before, 'การเลือกบทไม่แตะสภาพเกมหรือตัวสุ่ม');
    out.add(v.artTags!.find((t) => t.startsWith('text:'))!.slice(5));
  }
  return out;
}

test('วันพระปี 2300: ครบทุกฉบับที่จริงกับคนนั้น ฉบับคนอายุมากเฉพาะคนอายุมาก และไม่มีฉบับของช่วงอื่น', () => {
  const all = ['event.holy_day', 'event.holy_day.cat', 'event.holy_day.net', 'event.holy_day.shaven'];
  assert.deepEqual([...holyDays(40)].sort(), all);
  assert.deepEqual([...holyDays(9)].sort(), all);
  assert.deepEqual([...holyDays(60)].sort(), [...all, 'event.holy_day.grey'].sort());
});
