import assert from 'node:assert/strict';
import { test } from 'node:test';
import { goodTimeToSuggest } from './pwa';

const quiet = { suggested: false, windowOpen: false, playing: false, ended: false, endingSeen: false };

test('เกมจบแล้วไม่เสนอให้ติดตั้งแอปจนกว่าหน้าสรุปจะขึ้น', () => {
  assert.equal(goodTimeToSuggest({ ...quiet, ended: true }), false);
  assert.equal(goodTimeToSuggest({ ...quiet, ended: true, endingSeen: true }), true, 'อ่านหน้าสรุปแล้วเสนอได้ ไม่เสียคำแนะนำของรอบนั้น');
});

test('เสนอเมื่อว่างเท่านั้น และครั้งเดียวต่อการเปิดหน้า', () => {
  assert.equal(goodTimeToSuggest(quiet), true);
  for (const busy of [{ suggested: true }, { windowOpen: true }, { playing: true }]) assert.equal(goodTimeToSuggest({ ...quiet, ...busy }), false, JSON.stringify(busy));
});
