import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FACES, faceBox } from './faces';

const manifest = JSON.parse(readFileSync('public/art/manifest.json', 'utf8')) as { images: { id: string; style: string; width: number; height: number }[] };
const portraits = manifest.images.filter((i) => i.style === 'portrait');

test('ภาพคนทุกภาพมีตำแหน่งหน้า และไม่มีตำแหน่งของภาพที่ไม่มีแล้ว', () => {
  assert.deepEqual(Object.keys(FACES).sort(), portraits.map((p) => p.id).sort());
});

test('ช่องตัดหน้าไม่ล้นขอบภาพ', () => {
  for (const p of portraits) {
    const b = faceBox(p.id, p.width, p.height);
    assert.ok(b.left >= 0 && b.top >= 0 && b.left + b.side <= p.width && b.top + b.side <= p.height, p.id);
  }
});
