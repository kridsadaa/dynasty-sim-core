import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pagesShown, realmIcon, realmShort, sizeOf } from './menu';
import { shortWord } from './vitals';

test('ขนาดจอเปลี่ยนที่ 820 1600 และ 2300', () => {
  assert.deepEqual([375, 819, 820, 1599, 1600, 2299, 2300].map(sizeOf), ['phone', 'phone', 'mid', 'mid', 'wide', 'wide', 'duo']);
});

test('จอกว้างมากเห็นบันทึกคู่กับหน้าที่เลือก และหน้าตัวเราไม่ว่างบนจอกว้าง', () => {
  assert.deepEqual(pagesShown('log', 'duo'), ['log', 'known']);
  assert.deepEqual(pagesShown('house', 'duo'), ['log', 'house']);
  assert.deepEqual(pagesShown('player', 'wide'), ['log']);
  assert.deepEqual(pagesShown('player', 'mid'), ['player']);
});

test('คำสั้นบนแถบสภาพ', () => {
  assert.equal(shortWord({ id: 'money', word: '1,200 ตำลึง' }), '1,200');
  assert.equal(shortWord({ id: 'family', word: 'ต้องดูแล 2 คน' }), 'ดูแล 2');
  assert.equal(shortWord({ id: 'body', word: 'แข็งแรงดี' }), 'แข็งแรง');
  assert.equal(shortWord({ id: 'office', word: 'พ่อ แม่' }), 'พ่อ แม่');
  assert.equal(shortWord({ id: 'office', word: 'พี่ชาย พี่สาว' }), 'พี่ชาย +1');
  assert.equal(shortWord({ id: 'office', word: 'หลานสาว หลานชาย' }), '2 คน');
});

test('ไอคอนบ้านเมืองตามป้าย', () => {
  assert.equal(realmIcon('ข้าวยากหมากแพง'), 'famine');
  assert.equal(realmIcon(undefined), 'city');
});

test('ชื่อสั้นบนปุ่มบ้านเมืองไม่ยาวเกินช่องของมือถือ', async () => {
  const { readFileSync } = await import('node:fs');
  const tags = JSON.parse(readFileSync('public/content/tags.json', 'utf8')) as { tags?: { id: string; label: { th: string } }[] };
  const list = (Array.isArray(tags) ? tags : tags.tags) as { id: string; label: { th: string } }[];
  const labels = list.filter((x) => x.id.startsWith('history:')).map((x) => x.label.th);
  assert.ok(labels.length > 20);
  // ตัวที่กินที่จริง: ไม่นับสระบนล่างและวรรณยุกต์
  const wide = (s: string) => s.replace(/[ัิ-ฺ็-๎]/g, '').length;
  assert.deepEqual(labels.map((x) => realmShort(x)).filter((s) => wide(s) > 16), []);
  assert.equal(realmShort('ยุคสมมติ — ไม่อิงประวัติศาสตร์จริง'), 'ยุคสมมติ');
  assert.equal(realmShort('อหิวาตกโรคปีระกา 2416'), 'อหิวาตกโรค');
});

test('เปิดปิดหน้าประวัติคนผ่าน setSheet ที่เดียว (ไม่งั้นปุ่มที่ถูกบังค้างกดไม่ได้)', async () => {
  const { readFileSync } = await import('node:fs');
  const main = readFileSync('src/main.ts', 'utf8');
  assert.equal(main.match(/\$\('sheet'\)\.hidden = /g)?.length, 1);
});
