import { DAYS_PER_YEAR } from '../core/calendar';
import { isAlive, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { HistoricalEvent, PlaceId, TagId } from '../core/types';
import { clamp01 } from '../core/rng';
import { historyHeadline, isGraced, markDead, plagueDeathMult, plaguePrepSummary } from './handover';
import { capitalAt, placeOf, refugeOf, routeDays, spokenPlace } from './places';
import { kinName } from './kinfolk';
import { addStress } from './stress';

// ============================================================================
// โรคระบาดที่ลามตามแผนที่ (docs/design-travel.md หัวข้อ 3.3, PLAN 4b ขั้น 2) — ใช้กับเหตุการณ์ที่มี `spread` ใน rules.json › history
//  แต่ละเมืองเก็บสัดส่วนคนป่วย (i) และหายหรือตายแล้ว (r) เดินวันละครั้ง ลามข้ามเมืองตามเส้นทางใน places.json
//  การลามไม่ใช้ rng (เส้นทางและวันที่ถึงแต่ละเมืองเหมือนกันทุกเกม) — ทอยเฉพาะว่าใครตาย
//  โอกาสตายรวมของคนในเมืองที่โรคลงเต็มที่ = shock.deathRisk เดิม แต่กระจายไปตามวันที่โรคแรง
//  lore: event.cholera_2363 (เส้นทาง ยอดตาย); ค่าการติดต่อทุกตัวใน balance.plague.spread เป็นของเกม
// ============================================================================

export interface EpidemicLine { line: string; art?: TagId[] }

/** ขนาดเมือง 1–5 ณ ตอนนี้ — เมืองหลวงใหญ่สุดเสมอ */
const populationOf = (ctx: Ctx, id: PlaceId) => (id === capitalAt(ctx) ? 5 : ctx.content.places[id]!.population);

/** สัดส่วนคนที่ติดโรคเมื่อจบการระบาดในเมืองหนึ่ง: z = 1 − e^(−R0·z) */
function finalSize(r0: number): number {
  let z = 1;
  for (let k = 0; k < 60; k++) z = 1 - Math.exp(-r0 * z);
  return z;
}

const defOf = (ctx: Ctx, tag: TagId): HistoricalEvent | undefined => ctx.content.history.find((h) => h.tag === tag && h.spread);

/** ปีของโรคระบาดที่ข่าวพูดถึง: ที่กำลังลามอยู่ ไม่มีก็ครั้งถัดไป */
export function comingPlagueYear(ctx: Ctx): number {
  const now = ctx.state.meta.day;
  const active = ctx.state.meta.epidemic && defOf(ctx, ctx.state.meta.epidemic.tag);
  if (active) return active.year;
  const next = ctx.content.history.filter((h) => h.kind === 'plague' && yearStart(ctx, h.year) + (h.day ?? 0) > now).map((h) => h.year);
  return next.length ? Math.min(...next) : yearOf(ctx, now) + 1;
}

/** หนึ่งวันของโรคระบาด: เริ่มถ้าถึงวัน ลามต่อ ทอยคนตาย — คืนข่าวและการตายของวันนี้ */
export function epidemicToday(ctx: Ctx): EpidemicLine[] {
  const S = ctx.state;
  const day = S.meta.day;
  const out: EpidemicLine[] = [];
  const P = ctx.content.balance.plague.spread;
  const player = S.characters[S.meta.playerCharacterId];
  const spoken = (id: PlaceId) => spokenPlace(ctx, id);
  const home = player ? placeOf(ctx, player) : capitalAt(ctx);
  /** ที่ตั้งเรือนจริง — ต่างจาก home ตอนหนีไปหลบที่เมืองอื่น */
  const own = (player?.householdId ? S.households[player.householdId]?.placeId : undefined) ?? home;

  if (!S.meta.epidemic) {
    const starting = ctx.content.history.find((h) => h.spread && yearStart(ctx, h.year) + (h.day ?? 0) === day);
    if (!starting || S.meta.pastEpidemic === starting.tag) return out;
    S.meta.epidemic = { tag: starting.tag, places: { [starting.spread!.from]: { i: P.seed, r: 0 } } };
  }
  const ep = S.meta.epidemic;
  const def = defOf(ctx, ep.tag);
  if (!def) {
    delete S.meta.epidemic; // เนื้อหารุ่นใหม่ไม่มีเหตุการณ์นี้แล้ว
    return out;
  }

  // 1) ลามหนึ่งวัน — คิดจากค่าของเมื่อวานทุกเมืองพร้อมกัน
  const recover = 1 - Math.exp(-1 / P.infectiousDays);
  const beta = P.r0 * recover;
  const sick = (id: PlaceId) => ep.places[id]?.i ?? 0;
  const force: Record<PlaceId, number> = {};
  for (const id of Object.keys(ctx.content.places)) force[id] = beta * sick(id);
  for (const r of ctx.content.routes) {
    // คนเดินทาง ∝ ประชากร A × B / ระยะวัน → ต่อหัวของเมืองปลายทางเหลือประชากรต้นทาง / ระยะวัน
    const link = P.coupling / routeDays(ctx, r);
    force[r.b]! += link * populationOf(ctx, r.a) * sick(r.a);
    force[r.a]! += link * populationOf(ctx, r.b) * sick(r.b);
  }
  const size = finalSize(P.r0);
  /** ส่วนของโอกาสตายทั้งหมดที่ตกในวันนี้ และที่ผ่านไปแล้ว รายเมือง */
  const toll: Record<PlaceId, { today: number; before: number }> = {};
  const arrived: PlaceId[] = [];
  const over: PlaceId[] = [];
  for (const [id, f] of Object.entries(force)) {
    if (f <= 0 && !ep.places[id]) continue;
    const p = (ep.places[id] ??= { i: 0, r: 0 });
    const before = p.i + p.r;
    const fresh = (1 - before) * (1 - Math.exp(-f));
    const healed = p.i * recover;
    p.i += fresh - healed;
    p.r += healed;
    // โรคที่ลามเข้ามาจากเมืองอื่นทำให้ติดเกิน finalSize เล็กน้อย — ตัดไว้ให้โอกาสตายรวมไม่เกิน deathRisk
    toll[id] = { today: Math.min(fresh / size, Math.max(0, 1 - before / size)), before: before / size };
    if (p.arrivedDay === undefined && p.i + p.r >= P.arrivalShare) {
      p.arrivedDay = day;
      arrived.push(id);
    } else if (p.arrivedDay !== undefined && !p.over && p.i < P.overShare) {
      p.over = true;
      over.push(id);
    }
  }

  // 2) ข่าว: ก่อนถึงเมืองของผู้เล่นได้ยินว่าโรคลงที่ไหนแล้ว ถึงแล้วไม่มีใครมีแก่ใจฟังข่าวเมืองอื่น
  if (arrived.includes(own)) out.push({ line: historyHeadline(ctx, def), art: [def.tag, `historykind:${def.kind}`] });
  if (arrived.includes(home)) {
    out.push({ line: `ไข้ป่วงถึง${spoken(home)}แล้ว ตลาดปิด ผู้คนพากันหนี` });
  } else if (arrived.length && ep.places[home]?.arrivedDay === undefined) {
    out.push({ line: `มีข่าวว่าไข้ป่วงลงที่${arrived.map(spoken).join(' ').replace(/ +/g, ' ')}แล้ว` });
  }

  // 3) โรคลงเมืองไหน คนในตระกูลที่อยู่เมืองนั้นหนักใจ และคนในเมืองเสี่ยงตายตามความแรงของวันนั้น
  for (const c of Object.values(S.characters)) {
    if (!isAlive(c)) continue;
    const at = placeOf(ctx, c);
    if (c.dynastyId && arrived.includes(at)) {
      addStress(ctx, c, ctx.content.balance.life.historyStress[def.kind] * (0.5 + c.personality.neuroticism), 'history');
    }
    const t = toll[at];
    if (!t || (ep.places[at]!.over && !over.includes(at)) || isGraced(ctx, c) || (!def.shock.everyone && !c.dynastyId)) continue;
    const risk = (def.shock.deathRiskBySex?.[c.sex] ?? def.shock.deathRisk) * plagueDeathMult(ctx, c, def.year);
    // โอกาสของวันนี้เมื่อรอดมาถึงวันนี้ → รวมทุกวันได้ risk พอดี
    if (!ctx.rng.chance(clamp01((risk * t.today) / (1 - risk * Math.min(1, t.before))))) continue;
    markDead(ctx, c, def.tag);
    out.push({ line: `${kinName(ctx, c)}เสียชีวิตด้วย${ctx.tags.label(def.tag)}` });
    if (c.householdId && c.householdId === S.meta.plague?.householdId) ep.houseLost = (ep.houseLost ?? 0) + 1;
  }

  // เรือนที่หนีไป: กรุง (ที่ตั้งเรือน) ผ่านช่วงแรงไปแล้วจึงพากันกลับ — ส่วนที่เหลือของโรคยังเสี่ยงอยู่บ้าง
  const fled = S.meta.plague?.householdId ? S.households[S.meta.plague.householdId] : undefined;
  const back = fled && toll[fled.placeId];
  if (fled && refugeOf(ctx, fled) && back && back.before > 0.5 && back.today < P.calmShare) {
    if (player?.householdId === fled.id) out.push({ line: `มีข่าวว่าไข้ป่วงที่${spoken(fled.placeId)}เบาบางแล้ว คนในเรือนลงเรือจาก${spoken(refugeOf(ctx, fled)!)}กลับบ้าน` });
    S.meta.plague = { ...S.meta.plague!, placeId: undefined, returned: true };
  }

  // 4) ซาลง: สรุปผลการเตรียมตัวของผู้เล่น แล้วเลิกติดตามเมื่อทุกเมืองจบ
  if (over.includes(home)) out.push({ line: `ไข้ป่วงที่${spoken(home)}ซาลงแล้ว` });
  const prepAt = S.meta.plague?.householdId ? S.households[S.meta.plague.householdId]?.placeId ?? home : home;
  if (S.meta.plague?.year === def.year && over.includes(prepAt)) {
    out.push({ line: plaguePrepSummary(S.meta.plague.kind, ep.houseLost ?? 0) });
    delete S.meta.plague;
  }
  const started = yearStart(ctx, def.year) + (def.day ?? 0);
  if (Object.values(ep.places).every((p) => p.over || p.i < P.overShare / 10) && day > started + P.infectiousDays * 5 || day > started + DAYS_PER_YEAR) {
    if (S.meta.plague?.year === def.year) delete S.meta.plague;
    delete S.meta.epidemic;
  }
  return out;
}
