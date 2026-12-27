import { ageOf, isAlive, yearOf, type Ctx } from '../core/ctx';
import type { Character } from '../core/types';
import { prepareEvent, type PreparedEvent } from './events';
import { livingSpouse, namesInUse, pickName, spawnCharacter } from './factory';
import { heirCandidates } from './handover';
import { giveLook } from './looks';

// ============================================================================
// บุตรบุญธรรม — ผู้เล่นวัยกลางคนขึ้นไปที่ไม่เหลือผู้สืบเลย มีคนพาเด็กกำพร้ามาฝาก (event family.adopt_child)
//  เป็นทายาทได้เฉพาะเด็กไม่เกิน 7 ขวบ (lore: social.inheritance_by_mother_status — ลักษณมรดก)
//  อายุที่เริ่มถาม โอกาส และระยะห่างเป็นของเกม; รับหรือไม่รับเป็นการตัดสินใจของผู้เล่น
// ============================================================================

const ASK_FROM = 38;
const ASK_CHANCE = 0.5;
const ASK_GAP_DAYS = 3 * 365;
export const ADOPT_AGE = [1, 6] as const; // ขวบ — ไม่เกิน 7 ตามตัวบท
const ASKED = 'adopt:asked';

export function adoptionEvent(ctx: Ctx, me: Character): PreparedEvent | null {
  if (!isAlive(me) || ageOf(ctx, me) < ASK_FROM || me.social.estate === 'monk' || me.pregnancy || livingSpouse(ctx, me)?.pregnancy) return null;
  const last = me.marks?.[ASKED];
  if (last !== undefined && ctx.state.meta.day - last < ASK_GAP_DAYS) return null;
  if (heirCandidates(ctx, me).length || !ctx.rng.chance(ASK_CHANCE)) return null;
  me.marks = { ...me.marks, [ASKED]: ctx.state.meta.day };
  return prepareEvent(ctx, 'family.adopt_child', { actor: me.id });
}

/** รับเด็กเข้าเรือนเป็นลูก — ร่างกายสุ่มจากประชากร ไม่ได้มาจากพ่อแม่บุญธรรม */
export function adoptChild(ctx: Ctx, me: Character): string {
  const S = ctx.state;
  const year = yearOf(ctx, S.meta.day);
  const age = Math.round(ctx.rng.range(ADOPT_AGE[0], ADOPT_AGE[1]));
  const sex = ctx.rng.chance(0.5) ? 'm' as const : 'f' as const;
  const spouse = livingSpouse(ctx, me);
  const avoid = new Set([me.name, ...(spouse ? [spouse.name] : [])]);
  const kid = spawnCharacter(ctx, {
    name: pickName(ctx, sex, me.social.estate, avoid, namesInUse(ctx, me.dynastyId, year)),
    sex, birthYear: year - age, estate: me.social.estate, parentage: 'adopted', dynastyId: me.dynastyId, householdId: me.householdId,
  });
  const node = S.familyNodes[kid.familyNodeId]!;
  for (const p of spouse ? [me, spouse] : [me]) {
    const pn = S.familyNodes[p.familyNodeId]!;
    if (p.sex === 'm') node.fatherId = pn.id;
    else node.motherId = pn.id;
    pn.childIds.push(node.id);
    node.generation = Math.max(node.generation, pn.generation + 1);
    kid.caregiverIds.push(p.id);
  }
  giveLook(ctx, node);
  return `${me.name}รับ${kid.name} อายุ ${ageOf(ctx, kid)} ขวบ เป็นลูกบุญธรรม`;
}
