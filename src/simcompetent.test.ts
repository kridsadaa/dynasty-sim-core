// npm test — สมดุลของคนเล่นดี (PLAN ข้อ 18b) ช่วงตั้งจาก 350 เกมที่วัด 2026-12-28: ถึง 100 6.0% ถึง 110 0.14% สูงสุด 111 อายุตายมัธยฐาน 73
// ก่อนมีพื้นความเสี่ยงวัยเกินร้อย: ถึง 110 2.7% สูงสุด 189
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runCompetent, summarize } from './simcompetent';

const GAMES = 96; // 48 เกมแกว่งราว 0.7–0.8 จุด ทอยลูกเต๋าเพิ่มครั้งเดียวก็ข้ามเส้นความหนักใจได้ (docs/PLAN.md ผลวัดของ 0.24.0)

test('คนเล่นเป็นอยู่ได้ถึงร้อยแต่ไม่เกินร้อยไปไกล', async (t) => {
  const s = summarize(await runCompetent(GAMES));
  for (const line of s.lines) t.diagnostic(line);
  assert.ok(s.adults >= GAMES * 3, `ผู้ใหญ่ ${s.adults} ชีวิต น้อยเกินกว่าจะวัดได้`);
  assert.ok(s.maxAge >= 95 && s.maxAge <= 115, `อายุสูงสุด ${s.maxAge} (95–115)`);
  assert.ok(s.reach(100) >= 0.01 && s.reach(100) <= 0.13, `ถึง 100 ${(100 * s.reach(100)).toFixed(2)}% (1–13)`);
  assert.ok(s.reach(110) <= 0.015, `ถึง 110 ${(100 * s.reach(110)).toFixed(2)}% (ไม่เกิน 1.5)`);
  assert.ok(s.medianDeath >= 62 && s.medianDeath <= 82, `อายุตายมัธยฐาน ${s.medianDeath} (62–82)`);
  // จำนวนวิชา (ขั้น 2 ราคาแต้ม 100, 150, 200, …) วัด 350 เกม: อายุ 20/60/80 มัธยฐาน 3/6/12 มากที่สุด 23 จาก 40 · ก่อนราคาไต่ 4/10/18 มากที่สุด 40 · ขั้นละ +25 ได้ 4/9/15 มากที่สุด 31
  const perks = (age: number, lo: number, hi: number) => assert.ok(s.perksAt(age) >= lo && s.perksAt(age) <= hi, `วิชาตอนอายุ ${age} มัธยฐาน ${s.perksAt(age)} (${lo}–${hi})`);
  perks(20, 2, 5);
  perks(60, 4, 8);
  perks(80, 10, 16);
  // เงินและความหนักใจ (ขั้น 3 ที่นาต้องมีคนทำ) วัด 350 เกม: เงินตอน 60/80 มัธยฐาน 215/668 · ก่อนแก้ 276/1,457 · ผู้เล่นมีเรื่องในใจ (0.2 ขึ้นไป) 15.5% ของคน-ปี ก่อนแก้ 8.6%
  const money = (age: number, lo: number, hi: number) => assert.ok(s.moneyAt(age) >= lo && s.moneyAt(age) <= hi, `เงินตอนอายุ ${age} มัธยฐาน ${Math.round(s.moneyAt(age))} (${lo}–${hi})`);
  money(60, 100, 400);
  money(80, 300, 1100);
  assert.ok(s.mindShare('me', 0.2) >= 0.11 && s.mindShare('me', 0.2) <= 0.3, `ผู้เล่นมีเรื่องในใจ ${(100 * s.mindShare('me', 0.2)).toFixed(1)}% ของคน-ปี (11–30)`);
  assert.ok(s.mindShare('me', 0.7) <= 0.03, `ผู้เล่นใจหนักมาก ${(100 * s.mindShare('me', 0.7)).toFixed(1)}% (ไม่เกิน 3)`);
  assert.ok(s.maxPerks >= 18 && s.maxPerks <= 27, `วิชามากที่สุดในชีวิตเดียว ${s.maxPerks} (18–27 จาก 40)`);
});
