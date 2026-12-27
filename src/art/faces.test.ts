import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FACES, faceBox, faceKey } from './faces';

const manifest = JSON.parse(readFileSync('public/art/manifest.json', 'utf8')) as { images: { id: string; style: string; file: string; width: number; height: number }[] };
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

test('ไฟล์หน้าที่ตัดแล้วครบและตรงกับภาพล่าสุด (ไม่ตรงให้รัน npm run art:faces)', () => {
  const lock = JSON.parse(readFileSync('art/faces.lock.json', 'utf8')) as Record<string, string>;
  for (const p of portraits) {
    assert.ok(existsSync(`public/art/faces/${p.id}.webp`), p.id);
    assert.equal(lock[p.id], faceKey(p.id, readFileSync(`public/${p.file}`)), p.id);
  }
});
