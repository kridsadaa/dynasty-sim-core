// npm run art:faces [-- แผ่นรวม.png]
//  ตัดหน้าจากภาพคนทุกภาพเป็น public/art/faces/<id>.webp ขนาด 160 px (รันหลัง art:ingest เมื่อภาพคนหรือจุดตัดเปลี่ยน)
//  ใส่ชื่อไฟล์ต่อท้าย = เขียนแผ่นรวมหน้าวงกลมไว้ดูด้วยตาว่าตัดตรงหน้าไหม
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { faceBox, faceKey } from './faces';

const SIZE = 160;
const COLS = 10;
const DIR = 'public/art/faces';
const LOCK = 'art/faces.lock.json';
const manifest = JSON.parse(readFileSync('public/art/manifest.json', 'utf8')) as { images: { id: string; style: string; file: string; width: number; height: number }[] };
const portraits = manifest.images.filter((i) => i.style === 'portrait').sort((a, b) => (a.id < b.id ? -1 : 1));
mkdirSync(DIR, { recursive: true });
for (const f of readdirSync(DIR)) if (!portraits.some((p) => f === `${p.id}.webp`)) rmSync(`${DIR}/${f}`);

const lock: Record<string, string> = {};
let bytes = 0;
const faces = await Promise.all(portraits.map(async (p) => {
  const b = faceBox(p.id, p.width, p.height);
  const side = Math.floor(b.side);
  const source = readFileSync(`public/${p.file}`);
  lock[p.id] = faceKey(p.id, source);
  const info = await sharp(source).extract({ left: Math.floor(b.left), top: Math.floor(b.top), width: side, height: side }).resize(SIZE, SIZE).webp({ quality: 80 }).toFile(`${DIR}/${p.id}.webp`);
  bytes += info.size;
  return p.id;
}));
writeFileSync(LOCK, JSON.stringify(Object.fromEntries(Object.entries(lock).sort(([a], [b]) => (a < b ? -1 : 1))), null, 2) + '\n');
console.log(`${DIR}: ${faces.length} หน้า (${Math.round(bytes / 1024)} KB)`);

const out = process.argv[2];
if (out) {
  const circle = Buffer.from(`<svg width="${SIZE}" height="${SIZE}"><circle cx="${SIZE / 2}" cy="${SIZE / 2}" r="${SIZE / 2}"/></svg>`);
  const cells = await Promise.all(faces.map(async (id, i) => {
    const face = await sharp(`${DIR}/${id}.webp`).ensureAlpha().composite([{ input: circle, blend: 'dest-in' }]).png().toBuffer();
    const name = Buffer.from(`<svg width="${SIZE}" height="18"><text x="80" y="13" font-size="11" text-anchor="middle" font-family="sans-serif">${id.slice(9)}</text></svg>`);
    const left = (i % COLS) * (SIZE + 10);
    const top = Math.floor(i / COLS) * (SIZE + 24);
    return [{ input: face, left, top }, { input: name, left, top: top + SIZE }];
  }));
  await sharp({ create: { width: COLS * (SIZE + 10), height: Math.ceil(faces.length / COLS) * (SIZE + 24), channels: 4, background: '#fff' } }).composite(cells.flat()).png().toFile(out);
  console.log(`แผ่นรวม → ${out}`);
}
