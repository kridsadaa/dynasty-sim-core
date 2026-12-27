import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LogKind } from '../engine/protocol';
import { GROUPS, headText, inGroup, KINDS, type Entry } from './log';

test('ทุกเรื่องอยู่ในตัวกรองหนึ่งปุ่มพอดี นอกจาก "ทั้งหมด"', () => {
  const groups = GROUPS.map((g) => g.id).filter((g) => g !== 'all');
  assert.equal(GROUPS.length, 7);
  for (const kind of Object.keys(KINDS) as LogKind[]) {
    const e: Entry = { type: 'line', kind, text: 'ก' };
    assert.ok(inGroup(e, 'all'));
    assert.equal(groups.filter((g) => inGroup(e, g)).length, 1, kind);
  }
  for (const g of groups) assert.ok(Object.values(KINDS).some((k) => k.group === g), g);
});

test('งานประจำปีอยู่ใน "ที่เราเลือก" และข้อความระบบเห็นเฉพาะ "ทั้งหมด"', () => {
  const routine: Entry = { type: 'routine', text: 'ก', more: [] };
  assert.deepEqual(GROUPS.map((g) => g.id).filter((g) => inGroup(routine, g)), ['all', 'choice']);
  assert.deepEqual(GROUPS.map((g) => g.id).filter((g) => inGroup({ type: 'line', kind: 'system', text: 'ก' }, g)), ['all']);
});

test('เลือกผู้สืบตระกูลอยู่ทั้งใน "ครอบครัว" และ "ที่เราเลือก"', () => {
  const heir: Entry = { type: 'story', kind: 'inherit', story: { title: 'ผู้สืบตระกูล', did: 'ก', lines: [] } };
  assert.deepEqual(GROUPS.map((g) => g.id).filter((g) => inGroup(heir, g)), ['all', 'family', 'choice']);
});

test('หัวปีบอกอายุ และบอกคนเกิดคนตายเฉพาะปีที่มี', () => {
  assert.equal(headText({ year: 2312, age: 24, born: 0, died: 0 }), 'อายุ 24 ปี');
  assert.equal(headText({ year: 2312, age: 24, born: 1, died: 2 }), 'อายุ 24 ปี · เกิด 1 คน · ตาย 2 คน');
  assert.equal(headText(undefined), '');
});
