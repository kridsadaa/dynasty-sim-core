import { yearOf, type Ctx } from '../core/ctx';

/** จดยอดเกิดและตายของปีนี้ไว้ขึ้นหัวปีในบันทึก — นับจากผังตระกูลทีหลังไม่ได้ เพราะคนที่ตายบางคนถูกตัดออกจากเซฟทันที */
export function tallyYear(ctx: Ctx, what: 'born' | 'died'): void {
  const year = yearOf(ctx, ctx.state.meta.day);
  const kept = (ctx.state.meta.tally ?? []).filter((t) => t.year >= year - 1); // ปีก่อนยังต้องใช้ตอนปิดปี
  let t = kept.find((x) => x.year === year);
  if (!t) kept.push((t = { year, born: 0, died: 0 }));
  t[what]++;
  ctx.state.meta.tally = kept;
}
