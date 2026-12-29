import { ageOf, isAlive, yearOf, type Ctx } from '../core/ctx';
import type { Character, TagId } from '../core/types';
import { prepareEvent, type PreparedEvent } from './events';
import { spawnLocal } from './acquaintance';
import { livingChildren, livingParents } from './factory';
import { livingSiblings } from './handover';
import { placeOf, spokenPlace } from './places';
import { adjustBond, bond } from './will';
import { whereabouts } from './whereabouts';
import { addStress, bandEffects, bandOf, isHeavy, restYear } from './stress';
import { houseShort, runsHouse, sickKin, troubleNow, worstWorry } from './worries';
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
  const kid = livingChildren(ctx, player).find((k) => k.topknotCutYear === undefined && whereabouts(ctx, k) === 'home' && B.topknotAges.includes(ageOf(ctx, k)));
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
  addStress(ctx, player, grief * L.griefStress * L.playerGriefFactor * (0.5 + player.personality.neuroticism), 'grief');
  if (player.sex === 'm') {
    const cold = livingWives(ctx, player).filter((w) => bond(ctx, w, player, 'affection') < ctx.content.balance.interactions.visitColdAt).length;
    addStress(ctx, player, Math.min(2, cold) * L.coldWifeStress, 'spouse');
  }
}

/**
 * รายปี: ใจและบุญของคนในฉากขยับตามวัยและนิสัย (ตัวเลขเป็นค่าของเกม — balance.life)
 *  - บุญ: ญาติที่ไม่ใช่ผู้เล่นทำบุญตามแรงศรัทธา ผู้สูงวัยทำมากขึ้น (ผู้เล่นได้บุญจากสิ่งที่เลือกเอง)
 *  - หนักใจ: คลายลงทุกปีเข้าหาระดับประจำตัว (restYear) แล้วเพิ่มตามต้นเหตุที่ยังอยู่ (yearWorries) และเมื่อคนใกล้ชิดตายในปีที่ผ่านมา
 *    ผู้เล่นไม่โดนข้อหลัง — งานศพของผู้เล่นเป็น event ให้เลือกเอง
 */
export function kinYearTick(ctx: Ctx): string[] {
  const S = ctx.state;
  const L = ctx.content.balance.life;
  const day = S.meta.day;
  const playerId = S.meta.playerCharacterId;
  const recentDead = Object.values(S.characters).filter((c) => c.deathDay !== null && day - c.deathDay < 366);
  for (const ch of Object.values(S.characters)) {
    if (!isAlive(ch) || !ch.householdId) continue;
    const age = ageOf(ctx, ch);
    if (ch.id !== playerId && age >= 15) ch.merit += ch.personality.piety * L.meritPerYear * (age >= L.elderAge ? L.elderMeritFactor : 1);
    restYear(ctx, ch);
    yearWorries(ctx, ch);
    if (ch.id === playerId) {
      playerStress(ctx, ch, recentDead);
      continue;
    }
    const node = S.familyNodes[ch.familyNodeId];
    const close = new Set([...(node?.spouseIds ?? []), ...(node?.childIds ?? []), node?.fatherId, node?.motherId]);
    const grief = recentDead.filter((d) => close.has(d.familyNodeId)).length;
    if (grief) addStress(ctx, ch, grief * L.griefStress * (0.5 + ch.personality.neuroticism), 'grief');
  }
  return heavyHearts(ctx);
}

/**
 * ต้นเหตุประจำปีที่มาจากสถานะจริงของคนนั้น — ใช้กับทุกคน แก้ที่ต้นเหตุแล้วไม่กลับมา (balance.stress)
 *  เงินหมดเรือน (หัวเรือนกับคู่) · หมางใจกับคู่ (เมียของผู้เล่น — ฝั่งผู้เล่นอยู่ใน playerStress) · ป่วยหรือคนใกล้ตัวในเรือนป่วยปีที่ผ่านมา · แผลหนัก
 */
function yearWorries(ctx: Ctx, ch: Character): void {
  const S = ctx.state;
  const B = ctx.content.balance.stress;
  if (ageOf(ctx, ch) < 15 || ch.social.estate === 'monk') return;
  const year = yearOf(ctx, S.meta.day) - 1;
  const hh = S.households[ch.householdId!];
  // เรือนที่ลูกเป็นหัวและมีเงิน ไม่ใช่เรือนที่เงินขาด แม้กระเป๋าของพ่อแม่จะว่าง (houseShort ดูทั้งเรือน)
  if (hh && runsHouse(ctx, ch) && houseShort(ctx, hh)) addStress(ctx, ch, B.poor, 'money');
  if (ch.id !== S.meta.playerCharacterId && troubleNow(ctx, ch, 'spouse')) addStress(ctx, ch, B.coldSpouse, 'spouse');
  if (ch.illYear === year) addStress(ctx, ch, B.ill, 'ill');
  if (troubleNow(ctx, ch, 'wound')) addStress(ctx, ch, B.wound, 'wound');
  const sick = sickKin(ctx, ch, year);
  if (sick) addStress(ctx, ch, Math.min(2, sick) * B.kinIll, 'kin_ill');
}

/**
 * ผลประจำปีของคนใจหนักในเรือนผู้เล่น: บางคนล้มป่วย และหงุดหงิดใส่คนใกล้ตัวจนผูกพันกันน้อยลง
 * ผู้เล่นใจหนัก → คู่กับลูกห่างจากผู้เล่น · คนอื่นใจหนัก → คนนั้นห่างจากผู้เล่น (เมียห่างมากพอจะขอหย่าตามทางเดิม)
 */
function heavyHearts(ctx: Ctx): string[] {
  const S = ctx.state;
  const player = S.characters[S.meta.playerCharacterId];
  const hh = player?.householdId ? S.households[player.householdId] : undefined;
  if (!isAlive(player) || !hh) return [];
  const out: string[] = [];
  const home = hh.memberIds.map((id) => S.characters[id]).filter(isAlive).filter((c) => whereabouts(ctx, c) === 'home');
  for (const ch of home) {
    if (ageOf(ctx, ch) < 15 || !isHeavy(ch)) continue;
    const E = bandEffects(ctx, ch);
    const why = worstWorry(ctx, ch);
    if (ctx.rng.chance(E.sick)) {
      ch.illYear = yearOf(ctx, S.meta.day);
      out.push(`${ch.name}กินไม่ได้นอนไม่หลับมาหลายเดือน ปีนี้ล้มป่วยหนัก`);
    }
    const node = S.familyNodes[ch.familyNodeId];
    const near = ch === player ? home.filter((c) => c !== ch && ageOf(ctx, c) >= 7 && (node?.spouseIds.includes(c.familyNodeId) || node?.childIds.includes(c.familyNodeId))) : [ch];
    for (const c of near) adjustBond(ctx, c, player, 'affection', -E.quarrel);
    if (near.length && bandOf(ch) === 'breaking') out.push(ch === player ? `${ch.name}หนักใจ${why}จนพูดกับใครก็เสียงแข็ง คนในเรือนพากันหลบหน้า` : `${ch.name}หนักใจ${why}จนพูดกับใครก็เสียงแข็ง แล้วห่างไปจาก${player.name}`);
  }
  return out;
}
