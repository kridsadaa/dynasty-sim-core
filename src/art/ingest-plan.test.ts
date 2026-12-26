import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ingestAction } from './ingest-plan';

const base = { sourceHash: 'a', outHash: 'o', lockHash: undefined, sourceNewer: false };

test('เครื่องที่ไม่มีต้นฉบับไม่ทำภาพหาย', () => {
  assert.equal(ingestAction({ ...base, sourceHash: null }), 'keep');
  assert.equal(ingestAction({ ...base, sourceHash: null, force: true }), 'keep');
  assert.equal(ingestAction({ ...base, sourceHash: null, outHash: null }), 'missing');
});

test('ต้นฉบับไม่เปลี่ยนไม่แปลงซ้ำ เปลี่ยนแล้วแปลงใหม่', () => {
  assert.equal(ingestAction({ ...base, lockHash: 'a', sourceNewer: true }), 'keep');
  assert.equal(ingestAction({ ...base, lockHash: 'b' }), 'encode');
  assert.equal(ingestAction({ ...base, lockHash: 'a', force: true }), 'encode');
  assert.equal(ingestAction({ ...base, outHash: null }), 'encode');
});

test('ต้นฉบับที่เป็น webp ที่ commit แล้วไม่ถูกแปลงซ้ำ', () => {
  assert.equal(ingestAction({ ...base, sourceHash: 'o', force: true }), 'keep');
});

test('ภาพที่ยังไม่มีใน lock ดูจากวันที่ไฟล์', () => {
  assert.equal(ingestAction(base), 'keep');
  assert.equal(ingestAction({ ...base, sourceNewer: true }), 'encode');
});
