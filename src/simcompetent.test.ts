// npm test — สมดุลของคนเล่นดี (PLAN ข้อ 18b) ช่วงตั้งจาก 350 เกมที่วัด 2026-12-28: ถึง 100 6.0% ถึง 110 0.14% สูงสุด 111 อายุตายมัธยฐาน 73
// ก่อนมีพื้นความเสี่ยงวัยเกินร้อย: ถึง 110 2.7% สูงสุด 189
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runCompetent, summarize } from './simcompetent';

const GAMES = 48;

test('คนเล่นเป็นอยู่ได้ถึงร้อยแต่ไม่เกินร้อยไปไกล', async (t) => {
  const s = summarize(await runCompetent(GAMES));
  // เงินเป็นรายงานเฉยๆ — ขั้น 3 ของข้อ 18b จะตั้งช่วง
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
  assert.ok(s.maxPerks >= 18 && s.maxPerks <= 27, `วิชามากที่สุดในชีวิตเดียว ${s.maxPerks} (18–27 จาก 40)`);
});
