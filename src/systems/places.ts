// เมืองและที่ตั้งเรือน (docs/design-travel.md, PLAN 4b) — ข้อมูลอยู่ใน public/content/places.json
//  ขั้น 1: ทุกเรือนอยู่ที่เมืองหลวง และย้ายตามเมื่อเมืองหลวงเปลี่ยน (2310, 2325) ทั้งหมดไม่ใช้ rng จึงไม่กระทบสมดุล
//  การที่ทุกเรือนย้ายตามราชธานีเป็นการตัดสินใจของเกม ไม่ใช่ข้อมูลประวัติศาสตร์
import { yearOf, yearStart, type Ctx } from '../core/ctx';
import type { Day, PlaceId } from '../core/types';

/** เมืองหลวง ณ วันนั้น — วันย้ายผูกกับวันของเหตุการณ์ใน rules.json › history */
export function capitalAt(ctx: Ctx, day: Day = ctx.state.meta.day): PlaceId {
  let current = ctx.content.capitals[0]!.place;
  for (const c of ctx.content.capitals) {
    const ev = c.since && ctx.content.history.find((h) => h.tag === c.since);
    if (ev && day >= yearStart(ctx, ev.year) + (ev.day ?? 0)) current = c.place;
  }
  return current;
}

/** ชื่อที่คนในปีนี้เรียก (กรุงศรีอยุธยา → กรุงเก่า, บางกอก → กรุงเทพฯ) */
export function placeName(ctx: Ctx, id: PlaceId, year = yearOf(ctx, ctx.state.meta.day)): string {
  const p = ctx.content.places[id];
  if (!p) return id;
  return [...(p.laterNames ?? [])].reverse().find((n) => year >= n.from)?.name ?? p.name;
}

/** วันที่เมืองหลวงเปลี่ยน: เรือนที่อยู่เมืองหลวงเดิมย้ายตาม เรือนที่อยู่เมืองอื่นอยู่ที่เดิม — คืนบรรทัดบันทึกของเรือนผู้เล่น */
export function followCapital(ctx: Ctx): string[] {
  const S = ctx.state;
  const from = capitalAt(ctx, S.meta.day - 1);
  const to = capitalAt(ctx);
  if (from === to) return [];
  const mine = S.characters[S.meta.playerCharacterId]?.householdId;
  const lines: string[] = [];
  for (const hh of Object.values(S.households)) {
    if (hh.placeId !== from) continue;
    hh.placeId = to;
    if (hh.id === mine) lines.push(`เมืองหลวงย้ายแล้ว เรือนของเราย้ายจาก${placeName(ctx, from, yearOf(ctx, S.meta.day - 1))}ไปตั้งที่${placeName(ctx, to)}`);
  }
  return lines;
}
