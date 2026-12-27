// npm run art:sheet -- <แผ่น 2×2> <id บนซ้าย> <id บนขวา> <id ล่างซ้าย> <id ล่างขวา>
//  ตัดแผ่น 2×2 จาก Gemini เป็นภาพคนทีละภาพลง art/generated/<id>.jpg ("-" = ไม่เอาช่องนั้น)
//  ตัดขอบแต่ละช่องออก 2% กันเส้นแบ่งติดมา
import sharp from 'sharp';

const [sheet, ...ids] = process.argv.slice(2);
if (!sheet || ids.length !== 4) throw new Error('ใช้: npm run art:sheet -- <แผ่น> <id> <id> <id> <id>');
const { width = 0, height = 0 } = await sharp(sheet).metadata();
const w = width / 2;
const h = height / 2;
const cut = 0.02;
for (const [i, id] of ids.entries()) {
  if (id === '-') continue;
  await sharp(sheet).extract({
    left: Math.round((i % 2) * w + w * cut), top: Math.round(Math.floor(i / 2) * h + h * cut),
    width: Math.floor(w * (1 - 2 * cut)), height: Math.floor(h * (1 - 2 * cut)),
  }).jpeg({ quality: 92 }).toFile(`art/generated/${id}.jpg`);
  console.log(`art/generated/${id}.jpg`);
}
