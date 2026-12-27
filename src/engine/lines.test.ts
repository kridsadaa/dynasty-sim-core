import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Ctx } from '../core/ctx';
import { makeCtx, yearStart } from '../core/ctx';
import { bootstrapScenario } from '../systems/scenario';
import { emptyState } from '../systems/factory';
import { buildContentDB } from '../content';
import { readFileSync } from 'node:fs';
import { tallyYear } from '../systems/tally';
import { pushLines, yearHead } from './lines';
import type { LogLine, Push } from './protocol';

const load = (f: string) => JSON.parse(readFileSync(`public/content/${f}`, 'utf8'));
const content = buildContentDB({
  names: load('names.json'), tags: load('tags.json'), anatomy: load('anatomy.json'), traitKinds: load('traitKinds.json'),
  events: load('events.json'), rules: load('rules.json'), intents: load('intents.json'), offices: load('offices.json'),
  chores: load('chores.json'), balance: load('balance.json'), places: load('places.json'),
});

test('บรรทัดที่คร่อมปีใหม่ได้หัวของทั้งสองปี อายุตามปีของตัวเอง และยอดคนเกิดกับตาย', () => {
  const c: Ctx = makeCtx(emptyState(11), content);
  bootstrapScenario(c);
  c.state.meta.day = yearStart(c, 2299) + 3;
  tallyYear(c, 'born');
  c.state.meta.day = yearStart(c, 2300) + 3;
  tallyYear(c, 'died');
  const lines: LogLine[] = [{ kind: 'family', text: 'ก', year: 2299 }, { kind: 'family', text: 'ข', year: 2300 }];
  const out: Push[] = [];
  pushLines(c, lines, (p) => out.push(p));
  assert.equal(lines.length, 0);
  const p = out[0]!;
  assert.ok(p.type === 'log');
  assert.deepEqual(p.heads.map((h) => [h.year, h.born, h.died]), [[2299, 1, 0], [2300, 0, 1]]);
  assert.ok(p.heads[1]!.age - p.heads[0]!.age <= 1);
  assert.equal(yearHead(c, 2300).age, p.heads[1]!.age);
  pushLines(c, [], () => assert.fail('ไม่มีบรรทัดไม่ต้องส่ง'));
});
