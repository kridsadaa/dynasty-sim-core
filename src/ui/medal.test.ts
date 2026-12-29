import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { ArtManifest } from '../art/select';
import { MEDALS, eraMedal, eventMedal } from './medal';

const events = Object.keys(JSON.parse(readFileSync('public/content/events.json', 'utf8')) as Record<string, unknown>);

test('เหรียญครบ 67 มีไฟล์ และไม่มีไฟล์เกิน', () => {
  const icons = (JSON.parse(readFileSync('public/art/manifest.json', 'utf8')) as ArtManifest).images.filter((i) => i.style === 'icon');
  assert.deepEqual(icons.map((i) => i.id).sort(), Object.keys(MEDALS).map((m) => `icon.${m}`).sort());
  assert.equal(icons.length, 67);
  for (const i of icons) {
    assert.ok(existsSync(`public/${i.file}`), i.id);
    assert.equal(`${i.width}×${i.height}`, '256×256', i.id);
  }
});

test('ทุกยุคมีเหรียญ', () => {
  const { eras } = JSON.parse(readFileSync('public/content/rules.json', 'utf8')) as { eras: unknown[] };
  assert.ok(eras.every((_, i) => eraMedal(i)));
  assert.equal(eraMedal(eras.length), null);
});

test('เหรียญเหตุการณ์ทุกอันมีเรื่องที่ใช้ และเรื่องร้ายไม่ได้พวงมาลัยงานแต่ง', () => {
  const used = new Set(events.map((e) => eventMedal([`event:${e}`], 2300)));
  for (const id of Object.keys(MEDALS)) if (/^(event|state)\./.test(id)) assert.ok(used.has(id as keyof typeof MEDALS), id);
  for (const id of ['marriage.divorce', 'marriage.refused', 'marriage.wife_jealousy']) assert.notEqual(eventMedal([`event:${id}`], 2300), 'state.wedding', id);
  assert.equal(eventMedal(['event:marriage.wedding'], 2300), 'state.wedding');
  assert.equal(eventMedal(undefined, 2300), null);
  // เรื่องแต่งงานทุกเรื่อง: ตัวเลือกที่ตอบไม่แต่งไม่ขึ้นพวงมาลัย ตัวเลือกใหม่ต้องจัดเข้าฝั่งใดฝั่งหนึ่ง
  const content = JSON.parse(readFileSync('public/content/events.json', 'utf8')) as Record<string, { options: { id: string }[] }>;
  const options = Object.fromEntries(events.filter((e) => eventMedal([`event:${e}`], 2300) === 'state.wedding').map((e) => [e, content[e]!.options.map((o) => `${o.id}${eventMedal([`event:${e}`], 2300, o.id) ? '' : ' ไม่แต่ง'}`)]));
  assert.deepEqual(options, {
    'marriage.wedding': ['wed', 'serve', 'break ไม่แต่ง'],
    'marriage.wedding_f': ['wed', 'break ไม่แต่ง'],
    'family.child_wedding': ['bless', 'feast', 'refuse ไม่แต่ง'],
    'marriage2478.register': ['go', 'fine ไม่แต่ง'],
  });
  // ตะเกียงงานศพเฉพาะเรื่องที่มีคนตายแล้ว — คนตกน้ำช่วยขึ้นมาได้
  assert.deepEqual(events.filter((e) => eventMedal([`event:${e}`], 2300) === 'state.funeral').sort(), ['family.death', 'family.death_bad']);
  assert.equal(eventMedal(['event:career.promotion'], 2300), 'event.career');
  assert.equal(eventMedal(['event:career.promotion'], 2460), 'event.court', 'หลัง 2454 ไม่ใช้ลอมพอก');
});
