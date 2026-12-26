import { ageOf, isAlive, yearOf, type Ctx } from '../core/ctx';
import { clamp01 } from '../core/rng';
import type { Character, TagId } from '../core/types';
import { prepareEvent, type PreparedEvent } from './events';
import { spawnLocal } from './acquaintance';
import { livingChildren, livingParents } from './factory';
import { livingSiblings } from './handover';
import { placeOf, spokenPlace } from './places';
import { bond } from './will';
import { livingWives } from './wives';

// ============================================================================
// event วัยผู้ใหญ่และวัยชรา — ปีละครั้ง เฉพาะผู้เล่น (ตัวเลขทั้งหมดเป็นของเกม)
//
//  โกนจุกลูก อายุ 11 หรือ 13 ทั้งลูกชายลูกสาว (lore: ritual.topknot_cutting)
//  พ่อแม่ป่วยหนัก — ลูกที่ไม่รักษาไข้เสียสิทธิ์มรดก (lore: social.nursing_cremation_condition)
//  ผู้ใหญ่ถือศีลวันพระ ไปจำศีลที่วัด (lore: ritual.holy_days_1680s)
// ============================================================================

/** ลูกของผู้เล่นที่อายุ 11 หรือ 13 และยังไม่ได้โกนจุก */
export function topknotEvent(ctx: Ctx): PreparedEvent | null {
  const B = ctx.content.balance.life;
  const player = ctx.state.characters[ctx.state.meta.playerCharacterId];
  if (!isAlive(player)) return null;
  const kid = livingChildren(ctx, player).find((k) => k.topknotCutYear === undefined && B.topknotAges.includes(ageOf(ctx, k)));
  return kid ? prepareEvent(ctx, 'ritual.topknot', { actor: player.id, child: kid.id }) : null;
}

/** effect topknot: โกนจุกแล้ว (หรือปล่อยผ่านจนพ้นวัย) — ไม่ถามอีก */
export function markTopknot(ctx: Ctx, kid: Character): string {
  kid.topknotCutYear = yearOf(ctx, ctx.state.meta.day);
  return `${kid.name}โกนจุกแล้ว`;
}

/** effect disrobe: เณรขอลาสึกกลับเรือนก่อนครบกำหนด (world.ts lifeMilestones ตั้ง noviceUntilYear) */
export function disrobeNovice(ch: Character): string {
  if (ch.noviceUntilYear === undefined) return '';
  delete ch.noviceUntilYear;
  return `${ch.name}ลาสึกจากเณร กลับมาอยู่เรือน`;
}

/** พ่อหรือแม่ของผู้เล่นที่แก่แล้วป่วยหนัก */
export function parentIllnessEvent(ctx: Ctx): PreparedEvent | null {
  const B = ctx.content.balance.life;
  const player = ctx.state.characters[ctx.state.meta.playerCharacterId];
  if (!isAlive(player) || ageOf(ctx, player) < B.adultAge) return null;
  const year = yearOf(ctx, ctx.state.meta.day);
  const parent = livingParents(ctx, player).find((p) => ageOf(ctx, p) >= B.illnessAge && p.illYear !== year);
  if (!parent || !ctx.rng.chance(B.illnessChance)) return null;
  parent.illYear = year;
  // พ่อแม่อยู่คนละเมือง (ลูกแต่งไปอยู่บ้านเมียต่างเมือง) → ต้องเลือกทางไป
  const at = placeOf(ctx, parent);
  if (at !== placeOf(ctx, player)) return prepareEvent(ctx, 'family.parent_illness_away', { actor: player.id, elder: parent.id }, { place: spokenPlace(ctx, at) as TagId });
  return prepareEvent(ctx, 'family.parent_illness', { actor: player.id, elder: parent.id });
}

/** ลูกหรือพี่น้องที่ไปอยู่ต่างเมืองล้มป่วย — เลือกทางไปเยี่ยม (systems/travel.ts) ไม่เกี่ยวกับมรดกแบบไข้ของพ่อแม่ */
export function kinIllnessAwayEvent(ctx: Ctx): PreparedEvent | null {
  const player = ctx.state.characters[ctx.state.meta.playerCharacterId];
  if (!isAlive(player) || ageOf(ctx, player) < ctx.content.balance.life.adultAge) return null;
  const year = yearOf(ctx, ctx.state.meta.day);
  const here = placeOf(ctx, player);
  const away = (c: Character) => c.illYear !== year && placeOf(ctx, c) !== here && ageOf(ctx, c) >= ctx.content.balance.life.adultAge;
  const kids = livingChildren(ctx, player).filter(away);
  const kin = kids[0] ?? livingSiblings(ctx, player).find(away);
  if (!kin || !ctx.rng.chance(ctx.content.balance.travel.kinIllnessChance)) return null;
  kin.illYear = year;
  return prepareEvent(ctx, 'family.kin_illness_away', { actor: player.id, elder: kin.id }, {
    place: spokenPlace(ctx, placeOf(ctx, kin)) as TagId, kin: (kids.length ? 'ลูก' : 'พี่น้อง') as TagId,
  });
}

/**
 * ผู้เล่นเดินผ่านท่าน้ำแล้วมีเด็กในละแวกตกน้ำ — ปีละครั้งตามโอกาส (balance.life.drownChance)
 * เด็กเป็นคนในละแวก (คนนอกตระกูล) ไม่มีใครตาย: ช่วยไม่ทันก็แค่ผู้เล่นเสียแรงและเสียใจ — เป็นฉากเล็กๆ ไม่ใช่โศกนาฏกรรม
 * ฉากตกน้ำเป็นของแต่งเพื่อเกม (WRITING.md ข้อ 6)
 */
export function drowningEvent(ctx: Ctx): PreparedEvent | null {
  const B = ctx.content.balance.life;
  const player = ctx.state.characters[ctx.state.meta.playerCharacterId];
  if (!isAlive(player) || ageOf(ctx, player) < B.drownAge || !ctx.rng.chance(B.drownChance)) return null;
  const child = spawnLocal(ctx, player, { sex: ctx.rng.chance(0.5) ? 'm' : 'f', age: 4 + Math.floor(ctx.rng.range(0, 9)), distance: 'near', single: true });
  return prepareEvent(ctx, 'life.drowning', { actor: player.id, victim: child.id });
}

/**
 * effect nurse: neglected = ไม่ได้รักษาไข้ → ไม่ได้ส่วนมรดกจากพ่อแม่คนนี้ (estateHeirs; ลักษณมรดก ม.๒๙ ญาติแขวงเดียวกัน)
 * ติดราชการ (มีตำแหน่ง) ได้รับยกเว้น — ตัวบท ม.๒๗–๒๘, ๓๐ แยกในวัง/หัวเมือง/เมืองไกล เกมรวบเป็นได้เต็มส่วน
 */
export function markNursing(ctx: Ctx, child: Character, parent: Character, neglected: boolean): string[] {
  if (!neglected) return [];
  if (child.office) return [`${child.name}ติดราชการ ไม่ได้ไปรักษาไข้${parent.name} — ตามกฎหมายยังมีสิทธิ์ในมรดกเต็มส่วน`];
  parent.neglectedBy = [...new Set([...(parent.neglectedBy ?? []), child.id])];
  return [`${child.name}ไม่ได้รักษาไข้${parent.name} — ถ้า${parent.name}ตาย จะไม่ได้ส่วนมรดก`];
}

/** ผู้เล่นวัยชราถือศีลวันพระ */
export function elderPreceptsEvent(ctx: Ctx): PreparedEvent | null {
  const B = ctx.content.balance.life;
  const player = ctx.state.characters[ctx.state.meta.playerCharacterId];
  if (!isAlive(player) || ageOf(ctx, player) < B.elderAge || !ctx.rng.chance(B.preceptsChance)) return null;
  return prepareEvent(ctx, 'ritual.elder_precepts', { actor: player.id });
}

/**
 * ผู้เล่นรู้สึกถึงเรื่องที่ทำให้หนักใจเอง (งานศพยังเป็น event ให้เลือกวิธีรับมือ แต่ใจหนักตั้งแต่ก่อนเลือก):
 *  - ญาติใกล้ชิด (คู่ครอง พ่อแม่ ลูก) ตายในปีที่ผ่านมา: griefStress × playerGriefFactor × (ความรักต่อผู้ตาย ÷ ค่ากลาง) × (0.5 + neuroticism)
 *  - เมียที่ความรักต่อผู้เล่นต่ำกว่า visitColdAt: coldWifeStress ต่อคน (สูงสุด 2 คน) — แก้ได้ด้วยการไปค้างเรือนนางหรือดูแลเอาใจ
 * ตัวเลขทั้งหมดเป็นค่าของเกม (balance.life)
 */
function playerStress(ctx: Ctx, player: Character, recentDead: Character[]): void {
  const L = ctx.content.balance.life;
  const node = ctx.state.familyNodes[player.familyNodeId];
  const close = new Set([...(node?.spouseIds ?? []), ...(node?.childIds ?? []), node?.fatherId, node?.motherId]);
  const mid = ctx.content.balance.bond.affection;
  const grief = recentDead.filter((d) => close.has(d.familyNodeId)).reduce((sum, d) => sum + bond(ctx, player, d, 'affection') / mid, 0);
  let up = grief * L.griefStress * L.playerGriefFactor * (0.5 + player.personality.neuroticism);
  if (player.sex === 'm') {
    const cold = livingWives(ctx, player).filter((w) => bond(ctx, w, player, 'affection') < ctx.content.balance.interactions.visitColdAt).length;
    up += Math.min(2, cold) * L.coldWifeStress;
  }
  player.stress = clamp01(player.stress + up);
}

/**
 * รายปี: ใจและบุญของคนในฉากขยับตามวัยและนิสัย (ตัวเลขเป็นค่าของเกม — balance.life)
 *  - บุญ: ญาติที่ไม่ใช่ผู้เล่นทำบุญตามแรงศรัทธา ผู้สูงวัยทำมากขึ้น (ผู้เล่นได้บุญจากสิ่งที่เลือกเอง)
 *  - หนักใจ: คลายลงทุกปีเข้าหาระดับประจำตัว (คนขี้กังวลไม่หายสนิท) แล้วเพิ่มเมื่อคนใกล้ชิดตายในปีที่ผ่านมา
 *    ผู้เล่นไม่โดนข้อหลัง — งานศพของผู้เล่นเป็น event ให้เลือกเอง
 */
export function kinYearTick(ctx: Ctx): void {
  const S = ctx.state;
  const L = ctx.content.balance.life;
  const day = S.meta.day;
  const playerId = S.meta.playerCharacterId;
  const recentDead = Object.values(S.characters).filter((c) => c.deathDay !== null && day - c.deathDay < 366);
  for (const ch of Object.values(S.characters)) {
    if (!isAlive(ch) || !ch.householdId) continue;
    const age = ageOf(ctx, ch);
    if (ch.id !== playerId && age >= 15) ch.merit += ch.personality.piety * L.meritPerYear * (age >= L.elderAge ? L.elderMeritFactor : 1);
    const rest = ch.personality.neuroticism * L.stressRest;
    ch.stress = clamp01(ch.stress + (rest - ch.stress) * L.stressRecovery);
    if (ch.id === playerId) {
      playerStress(ctx, ch, recentDead);
      continue;
    }
    const node = S.familyNodes[ch.familyNodeId];
    const close = new Set([...(node?.spouseIds ?? []), ...(node?.childIds ?? []), node?.fatherId, node?.motherId]);
    const grief = recentDead.filter((d) => close.has(d.familyNodeId)).length;
    if (grief) ch.stress = clamp01(ch.stress + grief * L.griefStress * (0.5 + ch.personality.neuroticism));
  }
}
