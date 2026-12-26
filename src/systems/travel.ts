import { livingParents } from './factory';
import { routeDays, placeName, placeOf, spokenPlace } from './places';
import type { Ctx } from '../core/ctx';
import type { Character, CharacterId, Effect, EventOption, PlaceId, RouteDef } from '../core/types';

// ============================================================================
// เลือกเส้นทาง (docs/design-travel.md หัวข้อ 3.2 และ 11, PLAN 4b ขั้น 3)
//  event ที่มี `travel` ใน events.json ได้ตัวเลือกเพิ่มจากแผนที่ตอนเตรียม event: หนีโรค (flee) = จะไปเมืองไหน, เยี่ยมไข้ (visit) = จะไปทางไหน แบบไหน
//  คิดผลทันทีตอนเลือก — ไม่มีสถานะ "อยู่ระหว่างทาง" · ไม่ใช้ rng ตอนหาเส้นทาง (ทอยครั้งเดียวผ่าน risk ของตัวเลือก)
//  วันเดินทางมาจาก places.json; ความเสี่ยงและจังหวะเดินทาง (balance.travel) เป็นตัวเลขของเกม
//  ที่พักคนเดินทางคือศาลาวัดริมน้ำ — lore place.western_canal_route
// ============================================================================

export type TravelKind = 'flee' | 'visit';
type Hazard = 'robbery' | 'drowning' | 'disease';

export interface Trip {
  /** เมืองตามลำดับ รวมต้นทางและปลายทาง */
  path: PlaceId[];
  days: number;
  risk: Record<Hazard, number>;
  /** เมืองที่ผ่าน (รวมปลายทาง) ซึ่งมีโรคระบาดอยู่ */
  sick: PlaceId[];
}

/** เมืองนี้มีโรคระบาดอยู่ตอนนี้ไหม (ตามที่ข่าวบอก) */
export function isSick(ctx: Ctx, id: PlaceId): boolean {
  const p = ctx.state.meta.epidemic?.places[id];
  return p?.arrivedDay !== undefined && !p.over;
}

/** ทางที่ต้นทุนรวมต่ำสุด — cost คืน Infinity = ห้ามผ่าน */
function cheapest(ctx: Ctx, from: PlaceId, to: PlaceId, cost: (r: RouteDef, into: PlaceId) => number): RouteDef[] | undefined {
  const best: Record<PlaceId, { cost: number; via: RouteDef[] }> = { [from]: { cost: 0, via: [] } };
  const open = new Set([from]);
  while (open.size) {
    const at = [...open].reduce((a, b) => (best[b]!.cost < best[a]!.cost ? b : a));
    if (at === to) return best[at]!.via;
    open.delete(at);
    for (const r of ctx.content.routes) {
      if (r.a !== at && r.b !== at) continue;
      const into = r.a === at ? r.b : r.a;
      const c = best[at]!.cost + cost(r, into);
      if (!(c < (best[into]?.cost ?? Infinity))) continue;
      best[into] = { cost: c, via: [...best[at]!.via, r] };
      open.add(into);
    }
  }
  return undefined;
}

function trip(ctx: Ctx, from: PlaceId, via: RouteDef[]): Trip {
  const path = [from];
  for (const r of via) path.push(r.a === path[path.length - 1] ? r.b : r.a);
  const any = (ps: number[]) => 1 - ps.reduce((n, p) => n * (1 - p), 1);
  const sick = path.slice(1).filter((id) => isSick(ctx, id));
  return {
    path, sick,
    days: via.reduce((n, r) => n + routeDays(ctx, r), 0),
    risk: { robbery: any(via.map((r) => r.risk.robbery)), drowning: any(via.map((r) => r.risk.drowning)), disease: any(sick.map(() => ctx.content.balance.travel.contagion)) },
  };
}

/**
 * เส้นทางที่ต่างกันจริง (ใช้ช่วงร่วมกับทางที่มีแล้วไม่เกิน overlapMax ของระยะ เว้นแต่ช่วยเลี่ยงโรค): เร็วสุดก่อน แล้วทางที่เสี่ยงน้อยสุด ทางเลี่ยงโรค และทางอ้อมที่ไม่ใช้ช่วงใดช่วงหนึ่งของทางเร็วสุด
 * ทางอ้อมที่นานเกิน detourMax เท่าไม่เสนอ เว้นแต่ช่วยเลี่ยงโรค
 */
export function findTrips(ctx: Ctx, from: PlaceId, to: PlaceId): Trip[] {
  if (from === to) return [];
  const T = ctx.content.balance.travel;
  const days = (r: RouteDef) => routeDays(ctx, r);
  const fastest = cheapest(ctx, from, to, days);
  if (!fastest) return [];
  const found = [
    fastest,
    cheapest(ctx, from, to, (r, into) => days(r) + T.riskWeight * (r.risk.robbery + r.risk.drowning + (isSick(ctx, into) ? T.contagion : 0))),
    cheapest(ctx, from, to, (r, into) => (into !== to && isSick(ctx, into) ? Infinity : days(r))),
    ...fastest.map((cut) => cheapest(ctx, from, to, (r) => (r === cut ? Infinity : days(r)))),
  ].filter((v): v is RouteDef[] => !!v).map((v) => ({ v, t: trip(ctx, from, v) }));
  const first = found[0]!.t;
  const out: typeof found = [];
  for (const f of found) {
    if (out.some((o) => o.t.path.join() === f.t.path.join())) continue;
    const healthier = out.every((o) => f.t.sick.length < o.t.sick.length);
    const shared = Math.max(0, ...out.map((o) => f.v.filter((r) => o.v.includes(r)).reduce((n, r) => n + days(r), 0) / f.t.days));
    if (out.length && !healthier && (shared > T.overlapMax || f.t.days > first.days * T.detourMax)) continue;
    out.push(f);
  }
  return out.map((f) => f.t);
}

/** "ครึ่งวัน" / "ราว 2 วันครึ่ง" */
export function daysText(days: number): string {
  const half = Math.max(1, Math.round(days * 2));
  const whole = Math.floor(half / 2);
  return half === 1 ? 'ราวครึ่งวัน' : `ราว ${whole} วัน${half % 2 ? 'ครึ่ง' : ''}`;
}

const names = (ctx: Ctx, ids: PlaceId[]) => ids.map((id) => placeName(ctx, id)).join(' ');

type Pace = 'night' | 'plain' | 'rest';

/** ความเสี่ยงของเที่ยวนี้ → risk ของตัวเลือก พลาดแล้วเจอภัยที่เสี่ยงสุดของทางนั้น (ไปถึงอยู่ดี จึงได้ผลของตัวเลือกด้วย) */
function tripRisk(ctx: Ctx, t: Trip, pace: Pace, arrive: Effect[]): { risk: NonNullable<EventOption['risk']>; harm: string } {
  const T = ctx.content.balance.travel;
  const k = T.pace[pace].risk;
  const p: Record<Hazard, number> = { robbery: t.risk.robbery * k, drowning: t.risk.drowning * k, disease: t.risk.disease };
  const worst = (Object.keys(p) as Hazard[]).reduce((a, b) => (p[b] > p[a] ? b : a));
  const actor = 'actor';
  const harm: Record<Hazard, Effect[]> = {
    robbery: [{ op: 'wealth', role: actor, delta: -T.robbed }, { op: 'stress', role: actor, delta: 0.06 }],
    drowning: [{ op: 'wealth', role: actor, delta: -T.robbed / 2 }, { op: 'stress', role: actor, delta: 0.06 }, { op: 'kill', role: actor, cause: 'situation:drowning', allowKin: true, chance: T.drownDeath }],
    disease: [{ op: 'ill', role: actor }, { op: 'stress', role: actor, delta: 0.06 }, { op: 'kill', role: actor, cause: ctx.state.meta.epidemic?.tag ?? 'situation:illness', allowKin: true, chance: T.diseaseDeath }],
  };
  const harmText = { robbery: `เสียของอีกราว ${T.robbed} ตำลึง`, drowning: `เสียของราว ${T.robbed / 2} ตำลึง และอาจจมน้ำ`, disease: 'ล้มป่วยหนัก' }[worst];
  return { harm: harmText, risk: {
    base: 1 - (1 - p.robbery) * (1 - p.drowning) * (1 - p.disease),
    hintKey: `risk.travel_${worst}`,
    fail: { textKey: `outcome.travel.${worst}`, effects: [...arrive, ...harm[worst]] },
  } };
}

/** ผ่านเมืองไหน และเมืองไหนมีข่าวโรค — ใช้ในคำใบ้ */
function hintParams(ctx: Ctx, t: Trip, days: number): Record<string, string> {
  const between = t.path.slice(1, -1);
  return {
    days: daysText(days),
    via: between.length ? ` · ผ่าน${names(ctx, between)}` : '',
    sick: t.sick.length ? ` · มีข่าวไข้ป่วงที่${names(ctx, t.sick)}` : '',
  };
}

/** หนีโรค: เมืองที่ไปหลบได้ (refuge ใน places.json) ซึ่งโรคยังไม่ถึงและมีทางไปโดยไม่ผ่านเมืองที่มีโรค */
function fleeOptions(ctx: Ctx, actor: Character): EventOption[] {
  const T = ctx.content.balance.travel;
  const from = placeOf(ctx, actor);
  const sources = Object.keys(ctx.content.places).filter((id) => isSick(ctx, id));
  return Object.values(ctx.content.places)
    .filter((p) => p.refuge && p.id !== from && !isSick(ctx, p.id))
    .flatMap((p) => findTrips(ctx, from, p.id).filter((t) => !t.sick.length).slice(0, 1))
    .sort((a, b) => a.days - b.days)
    .map((t): EventOption => {
      const to = t.path[t.path.length - 1]!;
      const near = Math.min(...sources.map((s) => cheapest(ctx, s, to, (r) => routeDays(ctx, r))!.reduce((n, r) => n + routeDays(ctx, r), 0)));
      const effects: Effect[] = [
        { op: 'wealth', role: 'actor', delta: -Math.round(T.fleeCost[0] + T.fleeCost[1] * t.days) },
        { op: 'stress', role: 'actor', delta: 0.05 },
        { op: 'favor', role: 'actor', delta: -0.1 },
        { op: 'plague', role: 'actor', kind: 'flee', placeId: to },
      ];
      const r = tripRisk(ctx, t, 'plain', effects);
      return {
        id: `go:${to}`, textKey: 'travel.flee_to', hintKey: 'travel.flee_hint', effects,
        risk: { ...r.risk, successKey: 'outcome.travel.flee_ok' },
        params: {
          ...hintParams(ctx, t, t.days), harm: r.harm, place: spokenPlace(ctx, to), cost: String(-(effects[0] as { delta: number }).delta),
          duty: actor.office ? ' · ถูกมองว่าทิ้งราชการ' : '',
          gap: Number.isFinite(near) ? ` · เมืองที่มีไข้ป่วงอยู่ห่างไป${daysText(near)}` : '',
        },
      };
    });
}

/** ไปเฝ้าไข้พ่อแม่ต่างเมือง: ทางเร็วสุดแบบแจวทั้งคืน, ทางที่เสี่ยงน้อยสุดแบบแวะนอนศาลาวัด และทางอื่นถ้ามี — ถึงเร็วได้อยู่ดูแลนานกว่า */
function visitOptions(ctx: Ctx, actor: Character, elder: Character): EventOption[] {
  const T = ctx.content.balance.travel;
  const trips = findTrips(ctx, placeOf(ctx, actor), placeOf(ctx, elder));
  if (!trips.length) return [];
  const isParent = livingParents(ctx, actor).includes(elder);
  const danger = (t: Trip) => t.risk.robbery + t.risk.drowning + t.risk.disease;
  const safest = trips.reduce((a, b) => (danger(b) < danger(a) ? b : a));
  const picks: Array<[Trip, Pace]> = [[trips[0]!, 'night'], [safest, 'rest']];
  const other = trips.find((t) => t !== trips[0] && t !== safest) ?? (safest === trips[0] ? undefined : trips[0]);
  if (other) picks.push([other, 'plain']);
  return picks.map(([t, pace], i): EventOption => {
    const days = t.days * T.pace[pace].days;
    const effects: Effect[] = [
      ...(isParent ? [{ op: 'nurse', role: 'actor', toward: 'elder', neglected: false } as Effect] : []), // สิทธิ์มรดกเกี่ยวเฉพาะไข้ของพ่อแม่
      { op: 'wealth', role: 'actor', delta: -Math.max(1, Math.round(days * T.visitCostPerDay)) },
      { op: 'stress', role: 'actor', delta: 0.05 },
      { op: 'merit', role: 'actor', delta: 2 },
      { op: 'bond', role: 'elder', toward: 'actor', affection: Math.max(0.04, 0.14 - 0.03 * days) },
      ...(actor.office ? [{ op: 'favor', role: 'actor', delta: -Math.round(2 * days * 2) / 100 } as Effect] : []),
    ];
    const between = t.path.slice(1, -1);
    const r = tripRisk(ctx, t, pace, effects);
    return {
      id: `route:${i}`, textKey: `travel.visit_${pace}${between.length ? '' : '_direct'}`, hintKey: 'travel.hint', effects,
      risk: { ...r.risk, successKey: days <= T.soonDays ? 'outcome.travel.visit_soon' : 'outcome.travel.visit_ok' },
      params: { ...hintParams(ctx, t, days), harm: r.harm, via: '', way: names(ctx, between) },
    };
  });
}

/** ตัวเลือกจากแผนที่ของ event ที่มี `travel` */
export function travelOptions(ctx: Ctx, kind: TravelKind, actor: Character, bindings: Record<string, CharacterId>): EventOption[] {
  if (kind === 'flee') return fleeOptions(ctx, actor);
  const elder = bindings.elder ? ctx.state.characters[bindings.elder] : undefined;
  return elder ? visitOptions(ctx, actor, elder) : [];
}
