import { ageOf, isAlive, yearOf, type Ctx } from '../core/ctx';
import { inCapital } from './facts';

// ============================================================================
// ของใหม่เข้าเรือน (docs/design-era-life.md ข4) — บรรทัดเดียวในบันทึก ปีละไม่เกินหนึ่งอย่าง อย่างละครั้งต่อเกม
//  ไม่ถาม ไม่คิดเงิน ไม่ใช้ rng · ปีที่ของเริ่มมีมาจาก lore ส่วนปีที่ถึงหัวเมืองและเงินขั้นต่ำเป็นของเกม
//  เซฟที่เริ่มหลังปีนั้นไปนานแล้วไม่ย้อนเล่า (LATE_BY)
// ============================================================================

interface Good { id: string; from: number; away?: number; wealth: number; line: string }

const LATE_BY = 25;
const GOODS: readonly Good[] = [
  // material.foreign_ships_silver_dollars_2399
  { id: 'dollar', from: 2400, wealth: 10, line: 'มีคนเอาเหรียญเงินเมืองนอกมาจ่ายค่าของ คนในเรือนผลัดกันถือดูหน้าคนบนเหรียญอยู่จนค่ำ แล้วเก็บไว้ก้นหีบ ไม่ยอมใช้' },
  // material.kerosene_lamps_1880s
  { id: 'kerosene', from: 2425, away: 2431, wealth: 5, line: 'ค่ำนี้จุดตะเกียงน้ำมันก๊าดในเรือนเป็นครั้งแรก นั่งมองแสงนิ่ง ๆ กันอยู่นาน กว่าจะมีคนพูดว่ากลิ่นมันแรง' },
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
export const isGoodsLine = (line: string): boolean => GOODS.some((g) => g.line === line);

/** รอบปี: ของอย่างหนึ่งที่ถึงเวลาแล้วและเรือนมีเงินพอ */
export function goodsYearTick(ctx: Ctx): string[] {
  const meta = ctx.state.meta;
  const me = ctx.state.characters[meta.playerCharacterId];
  if (!isAlive(me) || !me.householdId || ageOf(ctx, me) < 7) return [];
  const year = yearOf(ctx, meta.day);
  const city = inCapital(ctx, me);
  const purse = (ctx.state.households[me.householdId]?.memberIds ?? []).reduce((sum, id) => sum + (ctx.state.characters[id]?.social.wealth ?? 0), 0);
  const good = GOODS.find((g) => {
    const from = city ? g.from : g.away ?? g.from;
    return !meta.goods?.[g.id] && year >= from && year < from + LATE_BY && purse >= g.wealth;
  });
  if (!good) return [];
  (meta.goods ??= {})[good.id] = year;
  return [good.line];
}
