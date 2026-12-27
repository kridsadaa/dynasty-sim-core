import { ageOf, must, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { LogLine, Push, YearHead } from './protocol';

/**
 * หัวปีในบันทึก: อายุผู้เล่น (ณ สิ้นปีนั้น หรือวันนี้ถ้ายังไม่สิ้นปี) และคนที่เกิดกับตายในปีนั้น
 * นับทุกคนที่เกมรู้จัก รวมเมีย เขย สะใภ้ และคนบ้านใกล้ เพราะบันทึกเล่าการตายของทุกคนนั้น (systems/tally.ts)
 */
export function yearHead(c: Ctx, year: number): YearHead {
  const S = c.state;
  const me = must(S.characters[S.meta.playerCharacterId], 'player');
  const day = Math.min(me.deathDay ?? S.meta.day, yearStart(c, year + 1) - 1);
  const t = S.meta.tally?.find((x) => x.year === year);
  return { year, age: ageOf(c, me, day), born: t?.born ?? 0, died: t?.died ?? 0 };
}

/** ส่งบรรทัดที่สะสมไว้ พร้อมหัวของทุกปีที่มีบรรทัด — ช่วงเร็วสุดหนึ่งครั้งคร่อมปีใหม่ได้ */
export function pushLines(c: Ctx, lines: LogLine[], push: (p: Push) => void): void {
  if (!lines.length) return;
  const year = yearOf(c, c.state.meta.day);
  const years = [...new Set(lines.map((l) => l.year ?? year))];
  push({ type: 'log', year, lines: lines.splice(0), heads: years.map((y) => yearHead(c, y)) });
}
