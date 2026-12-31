// เมืองและที่ตั้งเรือน (docs/design-travel.md, PLAN 4b) — ข้อมูลอยู่ใน public/content/places.json
//  ขั้น 1: ทุกเรือนอยู่ที่เมืองหลวง และย้ายตามเมื่อเมืองหลวงเปลี่ยน (2310, 2325) ทั้งหมดไม่ใช้ rng จึงไม่กระทบสมดุล
//  การที่ทุกเรือนย้ายตามราชธานีเป็นการตัดสินใจของเกม ไม่ใช่ข้อมูลประวัติศาสตร์
import { solarOf, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { Character, Day, Household, PlaceId, RouteDef } from '../core/types';
import { moveHouse } from './house';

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

/** ชื่อเมืองกลางประโยค — หลังไปยาลน้อย (กรุงเทพฯ) เว้นวรรค */
export const spokenPlace = (ctx: Ctx, id: PlaceId): string => placeName(ctx, id).replace(/ฯ$/, 'ฯ ');

/** วันเดินทางของเส้นทางตามฤดู — หน้าน้ำ ส.ค.–พ.ย. (lore: place.chao_phraya_flood_season) */
export function routeDays(ctx: Ctx, r: RouteDef, day: Day = ctx.state.meta.day): number {
  const { month } = solarOf(ctx, day);
  return month >= 8 && month <= 11 ? r.days.flood : r.days.dry;
}

/** เมืองที่เรือนนี้หนีโรคไปหลบอยู่ตอนนี้ (meta.plague) — ไม่ได้หนีหรือกลับแล้ว = undefined */
export function refugeOf(ctx: Ctx, hh: Household): PlaceId | undefined {
  const p = ctx.state.meta.plague;
  return p?.householdId === hh.id && p.placeId && ctx.content.places[p.placeId] ? p.placeId : undefined;
}

/** เมืองที่คนนี้อยู่ตอนนี้ — คนรู้จักที่ไม่มีเรือนในเกมถือว่าอยู่เมืองหลวง */
export function placeOf(ctx: Ctx, c: Character): PlaceId {
  // พระไม่มีเรือน — วัดอยู่เมืองเดียวกับเรือนที่จากมา
  const home = c.householdId ?? c.layLife?.householdId;
  const hh = home ? ctx.state.households[home] : undefined;
  const kin = c.kinHome && ctx.state.meta.origin?.homes[c.kinHome.id];
  return hh ? refugeOf(ctx, hh) ?? hh.placeId : kin ? kin.placeId : capitalAt(ctx);
}

/**
 * บ้านของคู่ครองอยู่ต่างเมืองไหน (เรียกตอนแต่งงาน — คนในตระกูลไปอยู่ที่นั่นทันทีหรือตอนแยกเรือน): คนรู้จักที่มาจากต่างเมืองแน่นอน คู่ที่เกมจัดให้ตามโอกาส awayInLawChance
 * ก่อนเสียกรุงไม่มี (ระบบศึก 2308–2310 ถือว่าทุกเรือนอยู่ในกรุง) และคนรับราชการต้องอยู่เมืองหลวง — กติกาของเกมทั้งสองข้อ
 */
export function inLawTown(ctx: Ctx, kin: Character, fromFar: boolean | undefined): PlaceId | undefined {
  const cap = capitalAt(ctx);
  if (kin.office || cap === ctx.content.capitals[0]!.place) return undefined;
  if (!(fromFar ?? ctx.rng.chance(ctx.content.balance.travel.awayInLawChance))) return undefined;
  const towns = Object.values(ctx.content.places).filter((p) => p.inLaws && p.id !== cap);
  return ctx.rng.weighted(towns, (p) => p.population)?.id;
}

/** ผู้เล่นได้ตำแหน่งราชการทั้งที่เรือนอยู่ต่างเมือง → ย้ายเรือนเข้าเมืองหลวง */
export function moveForOffice(ctx: Ctx): string[] {
  const player = ctx.state.characters[ctx.state.meta.playerCharacterId];
  const hh = player?.householdId ? ctx.state.households[player.householdId] : undefined;
  const cap = capitalAt(ctx);
  if (!player?.office || !hh || hh.placeId === cap || refugeOf(ctx, hh)) return [];
  const from = hh.placeId;
  const sold = moveHouse(ctx, hh, cap);
  return [`${player.name}ต้องเข้าเวรรับราชการ เรือนของเราย้ายจาก${spokenPlace(ctx, from)}มาอยู่ที่${placeName(ctx, cap)}${sold}`];
}

/** วันที่เมืองหลวงเปลี่ยน: เรือนที่อยู่เมืองหลวงเดิมย้ายตาม เรือนที่อยู่เมืองอื่นอยู่ที่เดิม — คืนบรรทัดบันทึกของเรือนผู้เล่น */
export function followCapital(ctx: Ctx): string[] {
  const S = ctx.state;
  const from = capitalAt(ctx, S.meta.day - 1);
  const to = capitalAt(ctx);
  if (from === to) return [];
  const mine = S.characters[S.meta.playerCharacterId]?.householdId;
  const lines: string[] = [];
  // เรือนญาติรุ่นแรกย้ายตาม แต่ไม่ได้ปลูกติดกันอย่างเดิม
  for (const h of Object.values(S.meta.origin?.homes ?? {})) if (h.placeId === from) Object.assign(h, { placeId: to, ...(h.distance === 'near' ? { distance: 'town' } : {}) });
  for (const hh of Object.values(S.households)) {
    if (hh.placeId !== from) continue;
    const sold = moveHouse(ctx, hh, to);
    if (hh.id !== mine) continue;
    // กรุงแตก: เรือนเสียไปแล้ว ไม่มีอะไรให้ย้าย
    if (hh.lostHouse) lines.push(`เมืองหลวงไปตั้งที่${placeName(ctx, to)} เรือนเราไปกับเขาด้วย ตัดไม้ไผ่ผูกเป็นเรือน มุงด้วยจาก พอกันแดดกันฝนไปก่อน`);
    else lines.push(`เมืองหลวงย้ายแล้ว เรือนของเราย้ายจาก${placeName(ctx, from, yearOf(ctx, S.meta.day - 1))}ไปตั้งที่${placeName(ctx, to)}${sold}`);
  }
  return lines;
}
