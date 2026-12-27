// npm run art:faces [ไฟล์ปลายทาง] — แผ่นรวมหน้าวงกลมของภาพคนทุกภาพ ไว้ดูด้วยตาว่าตัดตรงหน้าไหม
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { faceBox } from './faces';

const out = process.argv[2] ?? 'faces-sheet.png';
const SIZE = 160;
const COLS = 10;
const manifest = JSON.parse(readFileSync('public/art/manifest.json', 'utf8')) as { images: { id: string; style: string; file: string; width: number; height: number }[] };
const portraits = manifest.images.filter((i) => i.style === 'portrait').sort((a, b) => a.id.localeCompare(b.id));
const circle = Buffer.from(`<svg width="${SIZE}" height="${SIZE}"><circle cx="${SIZE / 2}" cy="${SIZE / 2}" r="${SIZE / 2}"/></svg>`);
const cells = await Promise.all(portraits.map(async (p, i) => {
  const b = faceBox(p.id, p.width, p.height);
  const side = Math.floor(b.side);
  const face = await sharp(`public/${p.file}`).extract({ left: Math.floor(b.left), top: Math.floor(b.top), width: side, height: side }).resize(SIZE, SIZE).composite([{ input: circle, blend: 'dest-in' }]).png().toBuffer();
  const name = Buffer.from(`<svg width="${SIZE}" height="18"><text x="80" y="13" font-size="11" text-anchor="middle" font-family="sans-serif">${p.id.slice(9)}</text></svg>`);
  const left = (i % COLS) * (SIZE + 10);
  const top = Math.floor(i / COLS) * (SIZE + 24);
  return [{ input: face, left, top }, { input: name, left, top: top + SIZE }];
}));
await sharp({ create: { width: COLS * (SIZE + 10), height: Math.ceil(portraits.length / COLS) * (SIZE + 24), channels: 4, background: '#fff' } }).composite(cells.flat()).png().toFile(out);
console.log(`${portraits.length} ภาพ → ${out}`);
