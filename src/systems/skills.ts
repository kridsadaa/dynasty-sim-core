import { ageOf, inRobe, isAlive, must, type Ctx } from '../core/ctx';
import type { Character, Dynasty, LegacyTrackId, SkillTrackId } from '../core/types';
import { purse, spend } from './marriage';
import { hasPerk, openPerks, perkById, perkState, perkSum, SKILL_TRACKS } from './perks';
import { addSkillXp, FOCUS_AGE, pointLine, skillPoints } from './skillxp';
import { guideBonus } from './learned';
import { bandEffects, easeStress } from './stress';
import { addPrestige } from './prestige';

export { hasPerk, SKILL_TRACKS } from './perks';
export { FOCUS_AGE } from './skillxp';

/** ค่าครูสอนและจ้างคนทำงานแทนระหว่างฝึกวิชา ต่อเดือน (ตำลึง) */
export const FOCUS_MONTHLY_COST = 0.5;
export const focusCost = (ch: Character): number => FOCUS_MONTHLY_COST * (1 - perkSum(ch, 'teacherFee'));

// ============================================================================
// วิชาประจำตัว (4 สายวิชา — ปรับจาก CK3 Lifestyle) และมรดกตระกูล (5 สาย — ปรับจาก CK3 Dynasty Legacies)
//
//  ผู้เล่นอายุ 12 ปีขึ้นไปเลือก "การฝึกฝนยามว่าง" (focus) ได้ครั้งละ 1 สาย:
//   - ทุกเดือนได้ทั้งทักษะพื้นฐาน (combat, speech, stewardship, literacy/medicine) และความชำนาญ (skillXp)
//   - ความชำนาญครบราคาแล้วเป็นแต้มเก็บไว้ (skillPoints) แต้มถัดไปแพงขึ้น — กติกาอยู่ใน skillxp.ts
//   - 1 แต้มเรียนวิชา (perk) ที่เปิดอยู่ในผังของสายนั้นได้ 1 วิชา (ผังอยู่ใน perks.ts)
//  ผู้นำตระกูลใช้บารมีตระกูล (prestige) ปลดล็อก "มรดกตระกูล" (legacies) ซึ่งส่งผลถาวรต่อลูกหลานทุกรุ่น
// ============================================================================

export interface LegacyStepDef {
  tier: number;
  name: string;
  desc: string;
}

export interface LegacyTrackDef {
  id: LegacyTrackId;
  name: string;
  desc: string;
  steps: LegacyStepDef[];
}

export const LEGACY_TRACKS: LegacyTrackDef[] = [
  {
    id: 'court',
    name: 'สายเสวกามาตย์ (ขุนนางในวัง)',
    desc: 'ตระกูลขุนนางเก่าที่ผู้ใหญ่ในวังคุ้นชื่อ เสริมความก้าวหน้าในราชการทุกรุ่น',
    steps: [
      { tier: 1, name: 'คุ้นหน้าในท้องพระโรง', desc: 'ลูกหลานถวายตัวรับราชการแล้วได้ความดีความชอบตั้งต้นทันที' },
      { tier: 2, name: 'รับใช้ใกล้ชิด', desc: 'บารมีตระกูลที่ได้จากการเลื่อนยศเพิ่มขึ้น 25% และความโปรดปรานเพิ่มปีละ 0.03' },
      { tier: 3, name: 'ผู้ใหญ่เกรงใจ', desc: 'ระยะปีขั้นต่ำก่อนเลื่อนยศสั้นลง 1 ปี' },
      { tier: 4, name: 'เสาหลักแผ่นดิน', desc: 'ของกำนัลตามศักดินาเพิ่มขึ้น 25%' },
    ],
  },
  {
    id: 'warrior',
    name: 'สายนักรบพระนคร (เพลงอาวุธ)',
    desc: 'ตระกูลนายกองผู้สืบทอดเพลงมวยและเพลงดาบไว้ป้องกันบ้านเมือง',
    steps: [
      { tier: 1, name: 'ลานมวยประจำตระกูล', desc: 'ลูกหลานฝึกวิชาสายเพลงอาวุธและการศึกได้เร็วขึ้น 30%' },
      { tier: 2, name: 'สายเลือดนักรบ', desc: 'ลูกหลานเมื่อเข้าสู่วัยผู้ใหญ่ได้ทักษะการต่อสู้ติดตัว +15' },
      { tier: 3, name: 'ชื่อเสียงเลื่องลือ', desc: 'ชื่อเสียงนักรบ ผู้นำตระกูลได้บารมีเพิ่มปีละ 0.5 และบารมีจากการเลื่อนยศเพิ่ม 25%' },
      { tier: 4, name: 'หนังเหนียวแคล้วคลาด', desc: 'ผู้ชายในตระกูลอายุ 15 ปีขึ้นไปเจ็บไข้ตายน้อยลง 15% ยิ่งแก่ยิ่งช่วยมาก จนพ้นร้อยปีจึงช่วยได้น้อยลง' },
    ],
  },
  {
    id: 'wealth',
    name: 'สายคหบดีเรือนใหญ่ (ทรัพย์และที่ดิน)',
    desc: 'ตระกูลมั่งคั่งที่มีที่นา สวนผลไม้ และบ่าวไพร่จงรักภักดีสืบต่อกัน',
    steps: [
      { tier: 1, name: 'นาดีสวนงาม', desc: 'ที่นาและสวนของเรือนให้ผลผลิตเพิ่มขึ้น 20%' },
      { tier: 2, name: 'บ่าวไพร่ภักดี', desc: 'ทาสในเรือนมีความภักดีสูงขึ้น โอกาสหนีลดลงครึ่งหนึ่ง' },
      { tier: 3, name: 'ช่างหลวงคุ้นเคย', desc: 'ค่าขยายเรือนและซื้อที่นาถูกลง 20%' },
      { tier: 4, name: 'เรือนใหญ่คับคั่ง', desc: 'เรือนของตระกูลรองรับคนได้เพิ่มขึ้นอีก 4 คนโดยไม่แออัด' },
    ],
  },
  {
    id: 'kin',
    name: 'สายวงศาคณาญาติ (สายเลือดและครอบครัว)',
    desc: 'ตระกูลใหญ่ที่เครือญาติกลมเกลียว ลูกหลานแข็งแรงและเกี่ยวดองกับบ้านมีหน้ามีตา',
    steps: [
      { tier: 1, name: 'ลูกหลานเลี้ยงง่าย', desc: 'ทารกในตระกูลแข็งแรง ลดความเสี่ยงตายวัยทารกและตอนคลอด' },
      { tier: 2, name: 'ตระกูลมีชื่อ', desc: 'คนในตระกูลทุกวัยเจ็บไข้ตายน้อยลง 10% ยิ่งแก่ยิ่งช่วยมาก จนพ้นร้อยปีจึงช่วยได้น้อยลง' },
      { tier: 3, name: 'เรือนร่มเย็น', desc: 'คนในเรือนคลายความหนักใจปีละ 0.03' },
      { tier: 4, name: 'มรดกไม่รั่วไหล', desc: 'เมื่อผลัดรุ่น บารมีตระกูลเสื่อมถอยน้อยลงครึ่งหนึ่ง' },
    ],
  },
  {
    id: 'wisdom',
    name: 'สายปราชญ์และบุญญาธิการ (ตำราและวัดวา)',
    desc: 'ตระกูลผู้รู้หนังสือ มีสมุดข่อยตกทอด และเป็นโยมอุปัฏฐากวัดวาอาราม',
    steps: [
      { tier: 1, name: 'ตู้สมุดข่อยประจำเรือน', desc: 'ลูกหลานฝึกวิชาทุกสายได้เร็วขึ้น 20%' },
      { tier: 2, name: 'เรียนเขียนอ่านแต่เยาว์', desc: 'ลูกหลานได้ทักษะหนังสือขอม-ไทยติดตัว +15 เมื่อเติบโต' },
      { tier: 3, name: 'ศรัทธาตั้งมั่น', desc: 'ผู้นำตระกูลได้บุญประจำปีเพิ่ม +1.5' },
      { tier: 4, name: 'บารมีธรรมคุ้มครอง', desc: 'ทุกปีผู้นำตระกูลได้บุญ +2 และบารมีตระกูล +1' },
    ],
  },
];

export const legacyLevel = (ctx: Ctx, ch: Character | undefined, track: LegacyTrackId): number => {
  const dynId = ch?.dynastyId ?? ctx.state.meta.playerDynastyId;
  return ctx.state.dynasties[dynId]?.legacies?.[track] ?? 0;
};

/** บารมีตระกูลที่ต้องใช้ปลดล็อกมรดกตระกูลขั้นถัดไป (ขั้นที่ 1 ใช้ 8, ขั้นต่อไปเพิ่มขึ้นตามจำนวนที่ปลดไปแล้ว) */
export function legacyCost(dyn: Dynasty): number {
  const total = Object.values(dyn.legacies ?? {}).reduce((a, b) => a + (b ?? 0), 0);
  return 8 + total * 6;
}

/** เลือกสายวิชาที่ฝึกยามว่าง */
export function setSkillFocus(ctx: Ctx, ch: Character, focus: SkillTrackId | null): string {
  if (!isAlive(ch)) throw new Error('ตัวละครไม่มีชีวิตอยู่');
  if (ageOf(ctx, ch) < FOCUS_AGE) throw new Error('ต้องอายุอย่างน้อย 12 ปีจึงจะเลือกฝึกวิชาได้');
  if (!focus) {
    delete ch.focus;
    return `${ch.name}หยุดการฝึกวิชาประจำวัน`;
  }
  const track = must(SKILL_TRACKS.find((t) => t.id === focus), focus);
  ch.focus = focus;
  return `${ch.name}เริ่มตั้งใจ${track.focusLabel}`;
}

/** เรียนวิชาที่เลือกในผัง ใช้แต้มวิชาของสายนั้น 1 แต้ม */
export function unlockPerk(ch: Character, perkId: string): string {
  const track = must(SKILL_TRACKS.find((t) => t.perks.some((p) => p.id === perkId)), perkId);
  const perk = must(perkById(perkId), perkId);
  const state = perkState(ch, perk);
  if (state === 'owned') throw new Error('ได้วิชานี้แล้ว');
  if (state === 'closed') throw new Error(`เลือก "${perkById(perk.excludes!)!.name}" ไปแล้ว จึงเรียนวิชานี้ไม่ได้`);
  if (state === 'locked') throw new Error('ยังขาดวิชาที่ต้องได้ก่อน');
  const points = skillPoints(ch, track.id);
  if (points < 1) throw new Error(`ยังไม่มีแต้มวิชาของสาย${track.name}`);
  ch.skillPoints = { ...ch.skillPoints, [track.id]: points - 1 };
  ch.perks = [...(ch.perks ?? []), perk.id];
  for (const [sk, bonus] of Object.entries(perk.skillBonus)) {
    ch.skills[sk] = Math.min(100, (ch.skills[sk] ?? 0) + bonus);
  }
  return `${ch.name}สำเร็จวิชา "${perk.name}" (${track.name})`;
}

/** เรียนวิชาแรกที่เปิดอยู่ในสาย — ใช้ในตัวจำลอง ผู้เล่นเลือกเองผ่าน unlockPerk */
export function unlockNextPerk(ch: Character, trackId: SkillTrackId): string {
  const next = openPerks(ch, must(SKILL_TRACKS.find((t) => t.id === trackId), trackId))[0];
  if (!next) throw new Error('ไม่มีวิชาที่เรียนต่อได้ในสายนี้');
  return unlockPerk(ch, next.id);
}

/** ผู้นำตระกูลใช้บารมีตระกูลปลดล็อกมรดกตระกูลขั้นถัดไป */
export function unlockDynastyLegacy(ctx: Ctx, ch: Character, trackId: LegacyTrackId): string {
  const dyn = ch.dynastyId ? ctx.state.dynasties[ch.dynastyId] : undefined;
  if (!dyn) throw new Error('ไม่มีตระกูล');
  if (dyn.headNodeId !== ch.familyNodeId) throw new Error('ต้องเป็นผู้นำตระกูลจึงจะกำหนดมรดกตระกูลได้');
  const track = must(LEGACY_TRACKS.find((t) => t.id === trackId), trackId);
  const cur = dyn.legacies?.[trackId] ?? 0;
  if (cur >= track.steps.length) throw new Error('ปลดล็อกสายนี้ครบทุกขั้นแล้ว');
  const cost = legacyCost(dyn);
  if (dyn.prestige < cost) throw new Error(`บารมีตระกูลไม่พอ (ต้องใช้ ${cost} มีอยู่ ${Math.round(dyn.prestige * 10) / 10})`);
  const step = track.steps[cur]!;
  addPrestige(ctx, dyn, Math.round((dyn.prestige - cost) * 10) / 10 - dyn.prestige, 'legacy', `จารึก${step.name}`);
  dyn.legacies = { ...dyn.legacies, [trackId]: cur + 1 };
  // หากปลดล็อกสายที่ให้ทักษะติดตัว ให้คนในตระกูลที่โตแล้วได้รับทันทีด้วย
  if (trackId === 'warrior' && cur + 1 === 2) {
    ch.skills['combat'] = Math.min(100, (ch.skills['combat'] ?? 0) + 15);
  }
  if (trackId === 'wisdom' && cur + 1 === 2) {
    ch.skills['literacy'] = Math.min(100, (ch.skills['literacy'] ?? 0) + 15);
  }
  return `ตระกูล${dyn.name}สืบทอดมรดก "${step.name}" (${track.name} ขั้นที่ ${cur + 1})`;
}

/** ตัวคูณความเสี่ยงตายรายปี (น้อยกว่า 1 = ตายน้อยลง) จากมรดกตระกูลและวิชาของผู้เล่น */
export function mortalityShield(ctx: Ctx, ch: Character, age: number): number {
  const S = ctx.state;
  const player = S.characters[S.meta.playerCharacterId];
  let f = 1;
  if (ch.dynastyId && ch.dynastyId === S.meta.playerDynastyId) {
    const kin = legacyLevel(ctx, ch, 'kin');
    if (kin >= 1 && age < 5) f *= 0.75;
    if (kin >= 2) f *= 0.9;
    if (legacyLevel(ctx, ch, 'warrior') >= 4 && ch.sex === 'm' && age >= 15) f *= 0.85;
  }
  if (player && isAlive(player)) {
    if (ch === player && hasPerk(player, 'martial_4')) f *= 0.85;
    if (ch === player) f *= 1 - perkSum(player, 'illness');
    if (ch.householdId && ch.householdId === player.householdId && hasPerk(player, 'learning_2')) f *= 0.85;
  }
  return f;
}

/** ทุก 1 ม.ค.: ผลประจำปีของวิชาของผู้เล่นและมรดกตระกูล */
export function skillsYearTick(ctx: Ctx): string[] {
  const S = ctx.state;
  const p = S.characters[S.meta.playerCharacterId];
  const dyn = S.dynasties[S.meta.playerDynastyId];
  const log: string[] = [];
  if (!p || !isAlive(p) || !dyn) return log;
  const hh = p.householdId ? S.households[p.householdId] : undefined;
  const members = (hh?.memberIds ?? []).map((id) => S.characters[id]).filter((m) => isAlive(m)) as Character[];
  const calm = (by: number) => { for (const m of members) easeStress(ctx, m, by); };
  let calmBy = perkSum(p, 'calm');
  if (hasPerk(p, 'diplomacy_2')) calmBy += 0.02;
  if (legacyLevel(ctx, p, 'kin') >= 3) calmBy += 0.03;
  if (calmBy) calm(calmBy);
  p.merit += perkSum(p, 'merit');
  addPrestige(ctx, dyn, perkSum(p, 'prestige') + (hasPerk(p, 'learning_3') ? 0.5 : 0), 'skill', 'วิชาของเรา', true);
  if (p.office) p.office.favor = Math.min(1, p.office.favor + perkSum(p, 'favor'));
  if (hasPerk(p, 'learning_4')) { easeStress(ctx, p, 0.05); p.merit += 2; }
  if (hasPerk(p, 'learning_3')) p.merit += 1;
  if (hasPerk(p, 'diplomacy_3') && p.office) p.office.favor = Math.min(1, p.office.favor + 0.03);
  if (dyn.headNodeId === p.familyNodeId) {
    addPrestige(ctx, dyn, (legacyLevel(ctx, p, 'warrior') >= 3 ? 0.5 : 0) + (legacyLevel(ctx, p, 'wisdom') >= 4 ? 1 : 0), 'skill', 'มรดกตระกูล', true);
    if (legacyLevel(ctx, p, 'wisdom') >= 3) p.merit += 1.5;
    if (legacyLevel(ctx, p, 'wisdom') >= 4) p.merit += 2;
  }
  return log;
}

/** ทุก 30 วัน: ตัวละครที่เลือกฝึกวิชาจะได้ทักษะและสะสมแต้มความชำนาญ */
/** ready: บรรทัด "ได้แต้มวิชา" — UI แสดงเด่นในหมวดวิชา (ความเห็นผู้เล่น 2026-11-07: เพลินจนไม่รู้ว่าวิชาขึ้น) */
export function skillsMonthTick(ctx: Ctx): { lines: string[]; ready: string[] } {
  const player = ctx.state.characters[ctx.state.meta.playerCharacterId];
  const log: string[] = [];
  const ready: string[] = [];
  if (!isAlive(player) || ageOf(ctx, player) < FOCUS_AGE) return { lines: log, ready };
  // โบนัสมรดกตระกูลเมื่อเข้าวัยผู้ใหญ่ครั้งแรก
  if (ageOf(ctx, player) >= 14) {
    if (legacyLevel(ctx, player, 'warrior') >= 2 && !(player.seen?.['legacy.warrior_2'] ?? 0)) {
      (player.seen ??= {})['legacy.warrior_2'] = 1;
      player.skills['combat'] = Math.min(100, (player.skills['combat'] ?? 0) + 15);
    }
    if (legacyLevel(ctx, player, 'wisdom') >= 2 && !(player.seen?.['legacy.wisdom_2'] ?? 0)) {
      (player.seen ??= {})['legacy.wisdom_2'] = 1;
      player.skills['literacy'] = Math.min(100, (player.skills['literacy'] ?? 0) + 15);
    }
  }
  if (!player.focus || inRobe(player)) return { lines: log, ready }; // บวชอยู่ ครูกับค่าครูหยุดไว้ก่อน
  const track = SKILL_TRACKS.find((t) => t.id === player.focus);
  if (!track) return { lines: log, ready };

  // ค่าครูและค่าเสียเวลาจ้างคนแทนงานเรือน — เงินไม่พอก็หยุดฝึกเดือนนั้น
  if (purse(ctx, player) < focusCost(player)) {
    log.push(`${player.name}ไม่มีเงินจ่ายค่าครู เดือนนี้จึงหยุดฝึกวิชา`);
    return { lines: log, ready };
  }
  spend(ctx, player, focusCost(player));

  // ใจหนักแล้วฝึกได้น้อยลง (balance.stress.bands.work)
  const focus = bandEffects(ctx, player).work;
  let xpGain = 4 * (1 + perkSum(player, 'xp') + guideBonus(ctx, player, track.id)) * focus;
  if (legacyLevel(ctx, player, 'wisdom') >= 1) xpGain *= 1.2;
  if (track.id === 'martial' && legacyLevel(ctx, player, 'warrior') >= 1) xpGain *= 1.3;

  for (const sk of track.primarySkills) {
    const add = (track.primarySkills.length > 1 ? 0.3 : 0.6) * focus;
    player.skills[sk] = Math.min(100, Math.round(((player.skills[sk] ?? 0) + add) * 10) / 10);
  }

  for (let n = addSkillXp(ctx, player, track.id, xpGain); n > 0; n--) ready.push(pointLine(player, track.id));
  return { lines: log, ready };
}
