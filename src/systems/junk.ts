import { ageOf, dayOfYear, isAlive, yearOf, type Ctx } from '../core/ctx';
import type { Character, Effect, TagId } from '../core/types';
import { purse, spend } from './marriage';
import { whereabouts } from './whereabouts';
import type { PreparedEvent } from './events';
import { prepareEvent } from './events';
import { addStress } from './stress';

// ============================================================================
// ลงหุ้นสำเภา (docs/design-eras.md หัวข้อ 8 ข้อ ง)
//  สำเภาเข้ามาต้นปี ออกกลางปี ปีละเที่ยว (lore social.junk_monsoon_cycle_2365) — ต้นปีมีคนชวนฝากสินค้า/ลงหุ้นไปกับสำเภา
//  เจ้าของสำเภาคือหลวง เจ้านาย ขุนนาง หรือจีนในกรุง · สำเภาเสียหาย ผู้ค้ำประกันผู้คุมสินค้าถูกจำคุก (social.junk_venture_owners_risk)
//  ผลรู้ต้นปีถัดไปเมื่อสำเภากลับ (meta.junk) — ทำแม้ผู้เล่นคนเดิมตายแล้ว เพราะเงินเป็นของเรือน
//  ตัวเลขทุกตัวเป็นของเกม (social.junk_venture_options — invented): หลักฐานไม่มีอัตราเรือแตกหรือกำไร มีแต่ "เรือแตกบ่อย"
// ============================================================================

export interface JunkTick {
  events: PreparedEvent[];
  lines: string[];
  /** บทที่เล่าไปแล้วก่อนเตรียมเรื่องชวนลงหุ้น — ปีที่ไม่ถามคืนกลับ (world.ts ask) */
  told?: Record<string, [number, number]>;
}

/** เรียกทุกวันจาก world.ts — ชวนลงหุ้นวัน offerDay และรู้ผลวัน resolveDay ของปีถัดไป */
export function junkToday(ctx: Ctx): JunkTick {
  const S = ctx.state;
  const J = ctx.content.balance.junk;
  const out: JunkTick = { events: [], lines: [] };
  const year = yearOf(ctx, S.meta.day);
  const doy = dayOfYear(ctx, S.meta.day);
  const player = S.characters[S.meta.playerCharacterId];
  const pending = S.meta.junk;
  if (pending && year > pending.year && doy === J.resolveDay) {
    delete S.meta.junk;
    if (!isAlive(player)) return out;
    // เงินเข้า/ออกแล้วตรงนี้ — หน้าต่างเรื่องบอกข่าว (รอผลมาทั้งปี ไม่ให้เลื่อนผ่านในบันทึก) · ไม่อยู่เรือนได้แค่บรรทัดในบันทึก
    const news = settleJunk(ctx, player, pending);
    if (whereabouts(ctx, player) === 'home') out.events.push(prepareEvent(ctx, 'trade.junk_result', { actor: player.id }, { news: news as TagId }));
    else out.lines.push(news);
    return out;
  }
  if (doy !== J.offerDay || pending || year < J.years[0] || year > J.years[1]) return out;
  if (!isAlive(player) || whereabouts(ctx, player) !== 'home' || ageOf(ctx, player) < J.minAge || !ctx.rng.chance(J.offerChance)) return out;
  if (purse(ctx, player) < J.stake.small) return out; // ไม่มีทุนพอแม้หุ้นเล็ก — ไม่มีใครมาชวน
  if (S.meta.told) out.told = { ...S.meta.told };
  out.events.push(prepareEvent(ctx, 'trade.junk_offer', { actor: player.id }));
  return out;
}

/** effect op 'junk' — จดว่าลงหุ้นแบบไหนไว้ (เงินลงหุ้น/ค่าค้ำจ่ายผ่าน effect wealth ของตัวเลือก) */
export function applyJunk(ctx: Ctx, e: Extract<Effect, { op: 'junk' }>): string[] {
  const J = ctx.content.balance.junk;
  const year = yearOf(ctx, ctx.state.meta.day);
  const by = ctx.state.characters[ctx.state.meta.playerCharacterId]?.name;
  ctx.state.meta.junk = { year, action: e.action, stake: e.action === 'guarantee' ? 0 : J.stake[e.action], ...(by ? { by } : {}) };
  return [];
}

/** สำเภากลับ: กำไร / เท่าทุน / เสียหายหมด — ค้ำประกันไว้แล้วเรือเสียหาย ต้องเสียเงินไถ่ญาติออกจากคุก */
function settleJunk(ctx: Ctx, player: Character, j: NonNullable<Ctx['state']['meta']['junk']>): string {
  const by = j.by ?? player.name;
  const J = ctx.content.balance.junk;
  const r = ctx.rng.next();
  const outcome = r < J.loss ? 'loss' : r < J.loss + J.even ? 'even' : 'profit';
  if (j.action === 'guarantee') {
    if (outcome !== 'loss') return 'สำเภาที่รับค้ำประกันผู้คุมสินค้าไว้กลับเข้าท่าครบลำ ไม่มีใครมาทวงอะไร';
    const paid = Math.round(spend(ctx, player, J.guaranteeFine));
    // เงินไม่พอไถ่ → ญาติติดคุกนานกว่า หนักใจเป็นสองเท่า
    const short = paid < J.guaranteeFine;
    addStress(ctx, player, J.guaranteeStress * (short ? 2 : 1), 'money');
    if (short) return `สำเภาที่รับค้ำประกันไว้ไม่กลับมา เจ้าของเรือให้จับญาติผู้ค้ำเข้าคุก ${paid > 0 ? `${player.name}มีเงินไถ่แค่ ${paid} ตำลึง` : `${player.name}ไม่มีเงินไถ่เลย`} ญาติต้องติดคุกอยู่นานกว่าจะได้ออกมา`;
    return `สำเภาที่รับค้ำประกันไว้ไม่กลับมา เจ้าของเรือให้จับญาติผู้ค้ำเข้าคุก ${player.name}ต้องเสียเงินไถ่ ${paid} ตำลึง`;
  }
  if (outcome === 'loss') return `ข่าวมาว่าสำเภาที่${by}ฝากสินค้าไปเสียหายกลางทะเล ทุน ${j.stake} ตำลึงหายไปทั้งหมด`;
  const back = Math.round(j.stake * (outcome === 'profit' ? J.profitMult : 1));
  player.social.wealth += back;
  return outcome === 'profit'
    ? `สำเภากลับจากเมืองจีน สินค้าที่${by}ฝากไปขายได้ราคา ได้คืน ${back} ตำลึง`
    : `สำเภากลับมาแล้ว แต่ปีนี้ของขายไม่ได้ราคา ได้ทุนคืน ${back} ตำลึงพอเท่าที่ลงไป`;
}
