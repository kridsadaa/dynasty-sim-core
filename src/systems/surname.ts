import { yearOf, type Ctx } from '../core/ctx';
import type { Character, Dynasty } from '../core/types';

// ============================================================================
// นามสกุลตาม พ.ร.บ. ขนานนามสกุล 2456 (docs/design-2484.md, lore naming.surname_act_2456)
//  ตระกูลของผู้เล่นมีนามสกุลเดียว ผู้เล่นเลือกที่มา: ชื่อต้นตระกูล / ที่ตั้งบ้าน / บัญชีของอำเภอ
//  กฎหมายห้ามเกินสิบอักษร — คำที่ประกอบขึ้นทั้งหมดเป็นของเกม
// ============================================================================

export type SurnameStyle = 'ancestor' | 'place' | 'district';
const MAX_LEN = 10;
/** ขึ้นปีนี้แล้วยังไม่ได้เลือก → อำเภอตั้งให้ (กฎหมายใช้บังคับ 1 เม.ย. 2458 ให้เวลา 6 เดือน) */
const DEADLINE_YEAR = 2459;
const TAIL = ['วงศ์', 'สกุล', 'เจริญ', 'รักษ์', 'สุข', 'ดี'];
const PLACE = [['สวน', 'คลอง', 'บาง', 'ทุ่ง', 'ท่า'], ['ทอง', 'งาม', 'เจริญ', 'ใหญ่', 'สุข']] as const;
const DISTRICT = ['เจริญสุข', 'มีทรัพย์', 'รักษาดี', 'บุญรอด', 'พูนผล', 'แสงทอง', 'อยู่เย็น', 'ใจซื่อ'];

function makeSurname(ctx: Ctx, dyn: Dynasty, style: SurnameStyle): string {
  if (style === 'place') return ctx.rng.pick(PLACE[0])! + ctx.rng.pick(PLACE[1])!;
  if (style === 'ancestor') {
    // บรรดาศักดิ์ใช้เป็นนามสกุลไม่ได้ (มาตรา ๑๒) จึงใช้ชื่อตัว
    const name = (ctx.state.familyNodes[dyn.founderNodeId]?.name ?? '').replace(/^(หมื่น|ขุน|หลวง|พระยา|พระ|นาย)\s*/, '');
    const fits = TAIL.map((t) => name + t).filter((s) => name && s.length <= MAX_LEN);
    const made = ctx.rng.pick(fits);
    if (made) return made;
  }
  return ctx.rng.pick(DISTRICT)!;
}

/** op 'surname': จดนามสกุลของตระกูล role — มีแล้วไม่เปลี่ยน */
export function takeSurname(ctx: Ctx, ch: Character, style: SurnameStyle): string | null {
  const dyn = ch.dynastyId ? ctx.state.dynasties[ch.dynastyId] : undefined;
  if (!dyn || dyn.surname) return null;
  dyn.surname = makeSurname(ctx, dyn, style);
  return `ตระกูล${dyn.name}ใช้นามสกุล "${dyn.surname}"`;
}

/** ปีละครั้ง: ถึงกำหนดแล้วยังไม่มี → นายอำเภอเลือกจากบัญชีให้ */
export function surnameYearTick(ctx: Ctx): string[] {
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId];
  if (!me || yearOf(ctx, ctx.state.meta.day) < DEADLINE_YEAR) return [];
  const line = takeSurname(ctx, me, 'district');
  return line ? [`นายอำเภอเลือกชื่อจากบัญชีให้ ${line}`] : [];
}
