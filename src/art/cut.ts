// npm run art:cut -- <แผ่น> <id 12 ตัว ซ้ายไปขวา บนลงล่าง>
//  ตัดแผ่นเหรียญ 4×3 เป็น art/generated/<id>.png วงกลม 256 px พื้นโปร่ง
//  หาวงจากขอบสีแดงในแต่ละช่อง ถ้าหาไม่เจอ ไม่กลม หรือขนาดต่างจากช่องอื่นเกิน 5% จะหยุดโดยไม่เขียนไฟล์
import sharp from 'sharp';

const COLS = 4;
const ROWS = 3;
const SIZE = 256;

const [sheet, ...ids] = process.argv.slice(2);
if (!sheet || ids.length !== COLS * ROWS) throw new Error('ใช้: npm run art:cut -- <แผ่น> <id 12 ตัว>');
const { data, info } = await sharp(sheet).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const w = Math.floor(info.width / COLS);
const h = Math.floor(info.height / ROWS);
/** สีแดงรักของขอบเหรียญ */
const rim = (x: number, y: number) => {
  const i = (y * info.width + x) * 3;
  const r = data[i]!;
  const g = data[i + 1]!;
  return r > 90 && r < 190 && r - g > 55 && Math.abs(g - data[i + 2]!) < 40;
};

/** แถว/คอลัมน์แรกและสุดท้ายที่มีสีขอบมากพอ — จุดสีแดงประปรายในรูปไม่นับ */
function span(length: number, count: (at: number) => number): [number, number] | null {
  const hits = Array.from({ length }, (_, i) => i).filter((i) => count(i) >= 12);
  return hits.length ? [hits[0]!, hits.at(-1)!] : null;
}

const found = ids.map((id, n) => {
  const x0 = (n % COLS) * w;
  const y0 = Math.floor(n / COLS) * h;
  const xs = span(w, (x) => { let c = 0; for (let y = 0; y < h; y++) if (rim(x0 + x, y0 + y)) c++; return c; });
  const ys = span(h, (y) => { let c = 0; for (let x = 0; x < w; x++) if (rim(x0 + x, y0 + y)) c++; return c; });
  if (!xs || !ys) throw new Error(`${id}: หาขอบเหรียญไม่เจอ`);
  const dx = xs[1] - xs[0] + 1;
  const dy = ys[1] - ys[0] + 1;
  if (Math.abs(dx - dy) / dx > 0.03) throw new Error(`${id}: ไม่กลม (${dx}×${dy})`);
  return { id, d: Math.max(dx, dy), cx: x0 + (xs[0] + xs[1] + 1) / 2, cy: y0 + (ys[0] + ys[1] + 1) / 2 };
});
const mid = found.map((f) => f.d).sort((a, b) => a - b)[Math.floor(found.length / 2)]!;
for (const f of found) if (Math.abs(f.d - mid) / mid > 0.05) throw new Error(`${f.id}: กว้าง ${f.d} ต่างจากช่องอื่น (${mid})`);

// ตัดเข้าในขอบ 1 px กันสีพื้นติดมา
const circle = Buffer.from(`<svg width="${SIZE}" height="${SIZE}"><circle cx="${SIZE / 2}" cy="${SIZE / 2}" r="${SIZE / 2 - 1}"/></svg>`);
for (const f of found) {
  const box = { left: Math.round(f.cx - f.d / 2), top: Math.round(f.cy - f.d / 2), width: f.d, height: f.d };
  const face = await sharp(sheet).extract(box).resize(SIZE, SIZE).ensureAlpha().png().toBuffer();
  await sharp(face).composite([{ input: circle, blend: 'dest-in' }]).png().toFile(`art/generated/${f.id}.png`);
}
console.log(`${ids.length} เหรียญ เส้นผ่านศูนย์กลางในแผ่น ${mid} px`);
