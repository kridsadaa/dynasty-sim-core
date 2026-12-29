import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { clipFor, type NarrationManifest } from './narration';

const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));

test('เสียงเล่าเรื่องทุกไฟล์มีจริง และตรงกับข้อความปัจจุบันของ event', () => {
  const m = read('public/audio/manifest.json') as NarrationManifest;
  const events = read('public/content/events.json') as Record<string, { textKey: string; texts?: Array<{ key: string }> }>;
  const text = read('public/content/text.th.json') as Record<string, string>;
  assert.ok(Object.keys(m.clips).length > 0);
  for (const [id, clip] of Object.entries(m.clips)) {
    assert.ok(existsSync(`public/audio/${clip.file}`), `${id}: ไม่มีไฟล์ ${clip.file}`);
    // เสียงเล่นเฉพาะตอนที่บทบนจอตรงกับที่อัดไว้ (clipFor) — ต้องมีอย่างน้อยหนึ่งฉบับที่ตรง
    const told = [events[id]!.textKey, ...(events[id]!.texts ?? []).map((t) => t.key)].map((k) => text[k]);
    assert.ok(told.includes(clip.text), `${id}: ข้อความเปลี่ยนแล้ว ต้องอัดเสียงใหม่`);
    assert.ok(!clip.text.includes('{'), `${id}: ข้อความมีชื่อตัวละคร อัดเสียงตายตัวไม่ได้`);
  }
});

test('ไม่เล่นเสียงที่ไม่ตรงกับข้อความบนจอ', () => {
  const m: NarrationManifest = { voice: 'x', clips: { 'a.b': { file: 'a.b.m4a', text: 'ก' } } };
  assert.equal(clipFor(m, ['event:a.b'], 'ก'), 'a.b.m4a');
  assert.equal(clipFor(m, ['event:a.b'], 'ข'), null);
  assert.equal(clipFor(m, ['event:a.c'], 'ก'), null);
  assert.equal(clipFor(null, ['event:a.b'], 'ก'), null);
});
