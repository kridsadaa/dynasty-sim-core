import { ageOf, isAlive, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { Character } from '../core/types';
import { yearsToDays } from '../core/calendar';
import { institutionActive } from './eras';
import { prepareEvent, type PreparedEvent } from './events';

// ============================================================================
// เกณฑ์ทหารตาม พ.ร.บ. ร.ศ. 124 (docs/design-2453.md, lore social.conscription_2448)
//  ปีละครั้ง: ผู้เล่นชายที่ถึงวัย ไม่มีตำแหน่งราชการ ไม่ได้บวช และยังไม่เคยถูกเรียก → event draft.call ครั้งเดียวในชีวิต
//  ถูกเลือก → ประจำการ 2 ปี (Character.draftUntilDay) ระหว่างนั้น whereabouts = army ไม่มีเรื่องในเรือน
//  ไม่ถูกเลือก → กองเกินอัตรา เสียเงินค่าราชการแทน · อายุ 17 กับกำหนด 2 ปีมาจากตัวบท โอกาสถูกเลือก เงิน และผลต่อตัวละครเป็นของเกม
// ============================================================================

export const DRAFT_MARK = 'draft_called';
const DRAFT_AGES: [number, number] = [17, 22];
const SERVICE_YEARS = 2;

/** ยังอยู่ในกองประจำการไหม */
export const isDrafted = (ctx: Ctx, ch: Character): boolean => ch.draftUntilDay !== undefined && ctx.state.meta.day < ch.draftUntilDay;

/** หมายเรียกประจำปี (YEARLY_HOME_EVENTS — ผู้เล่นอยู่เรือนเท่านั้น จึงไม่โดนพระและเณร) */
export function draftCallEvent(ctx: Ctx): PreparedEvent | null {
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId];
  if (!isAlive(me) || me.sex !== 'm' || me.office || me.marks?.[DRAFT_MARK] !== undefined) return null;
  if (!institutionActive(ctx, 'conscription')) return null;
  const age = ageOf(ctx, me);
  return age >= DRAFT_AGES[0] && age <= DRAFT_AGES[1] ? prepareEvent(ctx, 'draft.call', { actor: me.id }) : null;
}

/** op 'draft': เข้ากองประจำการวันนี้ */
export function enlist(ctx: Ctx, ch: Character): string {
  ch.draftUntilDay = ctx.state.meta.day + yearsToDays(SERVICE_YEARS);
  return `${ch.name}เข้ากองประจำการ ครบกำหนดกลับเรือนใน ${SERVICE_YEARS} ปี`;
}

/** ทุกวัน: ครบกำหนดวันนี้ → กลับเรือน */
export function draftToday(ctx: Ctx): string[] {
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId];
  if (!isAlive(me) || me.draftUntilDay === undefined || ctx.state.meta.day < me.draftUntilDay) return [];
  delete me.draftUntilDay;
  me.skills.combat = Math.min(100, (me.skills.combat ?? 0) + 4);
  return [`${me.name}ครบกำหนดประจำการ ปลดเป็นกองหนุน สะพายห่อผ้ากลับถึงเรือนแล้ว`];
}

/** ปีที่จะปลด — ใช้ในแผงตัวละคร */
export const draftReleaseYear = (ctx: Ctx, ch: Character): number => {
  const y = yearOf(ctx, ch.draftUntilDay!);
  return ch.draftUntilDay! === yearStart(ctx, y) ? y - 1 : y;
};
