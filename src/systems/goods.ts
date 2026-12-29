import { ageOf, isAlive, yearOf, type Ctx } from '../core/ctx';
import type { Character, Household } from '../core/types';
import { isFit, prepareEvent, type PreparedEvent } from './events';
import { canPay } from './marriage';
import { officeRank } from './career';
import { canManage } from './servants';
import { addStress } from './stress';
import { whereabouts } from './whereabouts';
import { housemates, inCapital } from './facts';

// ============================================================================
// ของใหม่เข้าเรือน (docs/design-era-life.md ข4) — บรรทัดเดียวในบันทึก ปีละไม่เกินหนึ่งอย่าง อย่างละครั้งต่อเกม
//  ของที่ต้องตัดสินใจมีอย่างเดียวคือจักรเย็บผ้า (sewingEvent) · ที่เหลือไม่ถาม ไม่คิดเงิน ไม่ใช้ rng · ปีที่ของเริ่มมีมาจาก lore ส่วนปีที่ถึงหัวเมืองและเงินขั้นต่ำเป็นของเกม
//  เซฟที่เริ่มหลังปีนั้นไปนานแล้วไม่ย้อนเล่า (LATE_BY)
// ============================================================================

/** rank = เรือนของขุนนางขั้นนี้ขึ้นไปเท่านั้น · few = บทเมื่อมีคนอื่นในเรือนไม่ถึงสองคน */
interface Good { id: string; from: number; away?: number; wealth: number; rank?: number; line: string; few?: string }

const LATE_BY = 25;
const GOODS: readonly Good[] = [
  // material.noble_furnishing_1822 · material.noble_mirrors_1855
  { id: 'glass', from: 2365, away: Infinity, wealth: 60, rank: 3, line: 'กระจกเงาบานใหญ่กับโคมแก้วมาถึงเรือน ต้องเสริมเสาก่อนแขวน แขกที่มาคืนนั้นมองกระจกมากกว่ามองหน้าเจ้าของเรือน' },
  // material.foreign_ships_silver_dollars_2399
  { id: 'dollar', from: 2400, wealth: 10, line: 'มีคนเอาเหรียญเงินเมืองนอกมาจ่ายค่าของ คนในเรือนผลัดกันถือดูหน้าคนบนเหรียญอยู่จนค่ำ แล้วเก็บไว้ก้นหีบ ไม่ยอมใช้' },
  // material.kerosene_lamps_1880s
  { id: 'kerosene', from: 2425, away: 2431, wealth: 5, line: 'ค่ำนี้จุดตะเกียงน้ำมันก๊าดในเรือนเป็นครั้งแรก นั่งมองแสงนิ่ง ๆ กันอยู่นาน กว่าจะมีคนพูดว่ากลิ่นมันแรง' },
  // material.bangkok_tram_2431
  { id: 'tram', from: 2432, away: Infinity, wealth: 5, line: 'คนในเรือนไปนั่งรถรางกันมา เล่าเรื่องเดียวกันสามรอบ รอบหลังเถียงกันว่าใครกลัวตกมากกว่ากัน', few: 'ไปนั่งรถรางมาเป็นครั้งแรก ลงมาแล้วยังยืนมองมันแล่นต่อไปจนลับโค้ง' },
  // material.bangkok_shop_goods_1898
  { id: 'mirror', from: 2434, away: 2440, wealth: 15, line: 'กระจกเงาบานเล็กจากห้างฝรั่งแขวนไว้ข้างเสากลางเรือน สามวันแรกไม่มีใครเดินผ่านเฉย ๆ ได้' },
  // social.visiting_manners_1898
  { id: 'chairs', from: 2441, wealth: 40, line: 'เก้าอี้สองตัวมาตั้งอยู่ที่ชานรับแขก แขกคนแรกเดินอ้อมไปนั่งเสื่อ' },
  // material.paper_money_2445
  { id: 'banknote', from: 2446, away: 2450, wealth: 5, line: 'ได้ธนบัตรมาเป็นใบแรก คลี่ดูแล้วพับ พับแล้วคลี่ดูอีก พอตลาดเปิดก็เอาไปแลกเป็นเงินเหรียญกลับมา' },
  // material.bangkok_tram_2431 (Young เห็นจักรยานในกรุง)
  { id: 'bicycle', from: 2456, away: 2465, wealth: 40, line: 'จักรยานคันแรกของเรือนมาถึงแล้ว วันแรกขี่ได้แค่จากบันไดถึงประตูรั้ว แล้วต้องยกมันขึ้นจากท้องร่อง' },
  // material.electricity_bangkok — หัวเมืองไม่ขึ้น เพราะไม่รู้ว่าเมืองไหนได้ปีไหน
  { id: 'electricity', from: 2460, away: Infinity, wealth: 40, line: 'สายไฟฟ้าลากมาถึงเรือนแล้ว คืนแรกเปิดทิ้งไว้จนสว่าง เพราะไม่แน่ใจว่าถ้าปิดแล้วจะติดอีก' },
];

/** บรรทัดที่บอกของใหม่ของปี (simrepeat.ts นับเป็นของเฉพาะช่วง) */
export const isGoodsLine = (line: string): boolean => GOODS.some((g) => g.line === line || g.few === line);

/** รอบปี: ของอย่างหนึ่งที่ถึงเวลาแล้วและเรือนมีเงินพอ */
export function goodsYearTick(ctx: Ctx): string[] {
  const meta = ctx.state.meta;
  const me = ctx.state.characters[meta.playerCharacterId];
  if (!isAlive(me) || !me.householdId || ageOf(ctx, me) < 7) return [];
  const idle = sewingYear(ctx, me);
  if (idle) return [idle];
  const year = yearOf(ctx, meta.day);
  const city = inCapital(ctx, me);
  const purse = (ctx.state.households[me.householdId]?.memberIds ?? []).reduce((sum, id) => sum + (ctx.state.characters[id]?.social.wealth ?? 0), 0);
  const good = GOODS.find((g) => {
    const from = city ? g.from : g.away ?? g.from;
    return !meta.goods?.[g.id] && year >= from && year < from + LATE_BY && purse >= g.wealth && (officeRank(ctx, me) ?? 0) >= (g.rank ?? 0);
  });
  if (!good) return [];
  (meta.goods ??= {})[good.id] = year;
  return [good.few && housemates(ctx, me).length < 2 ? good.few : good.line];
}

// ---- จักรเย็บผ้า (material.sewing_machine_1886) — ของอย่างเดียวที่ถาม เพราะจ่ายก้อนใหญ่ และคนเย็บต้องเหนื่อยทุกปี ----

const homeOf = (ctx: Ctx, me: Character) => (me.householdId ? ctx.state.households[me.householdId] : undefined);

/** คนเย็บ: หญิงในเรือนวัย 15–50 ที่ไม่ใช่ผู้เล่น — คนที่มีคู่แล้วก่อน เพราะลูกสาวที่ยังโสดมักแต่งออกไป แล้วจึงดูว่าใครอายุน้อย */
function whoSews(ctx: Ctx, hh: Household | undefined, me: Character): Character | undefined {
  const wed = (c: Character) => Number((ctx.state.familyNodes[c.familyNodeId]?.spouseIds.length ?? 0) > 0);
  return hh?.memberIds.map((id) => ctx.state.characters[id])
    .filter((c): c is Character => isAlive(c) && c.householdId === hh.id && c.id !== me.id && c.sex === 'f' && ageOf(ctx, c) >= 15 && ageOf(ctx, c) <= 50 && whereabouts(ctx, c) === 'home' && isFit(ctx, c))
    .sort((a, b) => wed(b) - wed(a) || b.birthDay - a.birthDay)[0];
}

/** ถามครั้งเดียวต่อเกมว่าจะซื้อจักรไหม */
export function sewingEvent(ctx: Ctx): PreparedEvent | null {
  const meta = ctx.state.meta;
  const me = ctx.state.characters[meta.playerCharacterId];
  const Q = ctx.content.balance.house.sewing;
  const year = yearOf(ctx, meta.day);
  if (!isAlive(me) || meta.goods?.sewing || ageOf(ctx, me) < 18 || whereabouts(ctx, me) !== 'home') return null;
  const from = inCapital(ctx, me) ? Q.from : Q.away;
  if (year < from || year >= from + LATE_BY || !canPay(ctx, me, Q.purse)) return null;
  const sewer = whoSews(ctx, canManage(ctx, me), me);
  if (!sewer) return null;
  (meta.goods ??= {}).sewing = year;
  return prepareEvent(ctx, 'goods.sewing', { actor: me.id, kin: sewer.id });
}

export function startSewing(ctx: Ctx, sewer: Character): string {
  const hh = homeOf(ctx, sewer);
  if (hh) hh.sewerId = sewer.id;
  return `${sewer.name}รับเย็บผ้าอยู่ที่เรือน`;
}

/** ปีละครั้ง: รายได้เข้าหัวเรือน คนเย็บเหนื่อย · คนเย็บไม่อยู่หรือแก่เกินแล้ว หญิงอีกคนในเรือนรับต่อ ไม่มีใครจักรก็หยุด */
function sewingYear(ctx: Ctx, me: Character): string | undefined {
  const hh = homeOf(ctx, me);
  const sewer = hh?.sewerId && ctx.state.characters[hh.sewerId];
  const head = hh && ctx.state.characters[hh.headId];
  if (!hh?.sewerId || !head) return undefined;
  const Q = ctx.content.balance.house.sewing;
  if (sewer && isAlive(sewer) && sewer.householdId === hh.id && ageOf(ctx, sewer) <= 60) {
    if (!isFit(ctx, sewer)) return undefined;
    head.social.wealth += Q.yearly;
    addStress(ctx, sewer, Q.stress, 'labor');
    return undefined;
  }
  const next = whoSews(ctx, hh, me);
  if (next) {
    hh.sewerId = next.id;
    return `${next.name}รับจักรเย็บผ้าต่อ${sewer ? `จาก${sewer.name}` : ''}`;
  }
  delete hh.sewerId;
  return 'จักรเย็บผ้าคลุมผ้าไว้ที่มุมเรือน ไม่มีใครรับงานต่อ';
}
