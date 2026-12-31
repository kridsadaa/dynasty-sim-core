import { isMonk } from './monk';
import { ageOf, isAlive, yearOf, type Ctx } from '../core/ctx';
import type { Character } from '../core/types';
import { deptOf, officeTier, postOf } from './career';
import { hasSecret, SECRET } from './dark';
import { livingChildren } from './factory';
import { bandOf } from './stress';
import { WAR_JAR_PREFIX } from './war';
import { livingWives } from './wives';

// ============================================================================
// ความสำเร็จ และฉายาชีวิต — อ่านจาก state ล้วน ไม่เปลี่ยนผลของเกม
//  meta.achieved เก็บว่าเกมนี้ปลดอะไรไปแล้วปีไหน · ภาพอยู่ที่ ui/medal.ts (ach.<id>) · หน้ารวมของผู้เล่นเก็บต่อเครื่องใน localStorage (main.ts)
// ============================================================================

export interface AchievementDef {
  id: string;
  name: string;
  desc: string;
  /** ซ่อนคำอธิบายจนกว่าจะปลดได้ (กันสปอยล์เหตุการณ์ในเรื่อง) */
  secret?: true;
  test: (ctx: Ctx, me: Character) => boolean;
}

const dynOf = (ctx: Ctx) => ctx.state.dynasties[ctx.state.meta.playerDynastyId];
const year = (ctx: Ctx) => yearOf(ctx, ctx.state.meta.day);
const generations = (ctx: Ctx) => {
  const g = Object.values(ctx.state.familyNodes).filter((n) => n.dynastyId === ctx.state.meta.playerDynastyId).map((n) => n.generation);
  return g.length ? Math.max(...g) - Math.min(...g) + 1 : 1;
};
const passed = (ctx: Ctx, me: Character, y: number) => isAlive(me) && year(ctx) > y && yearOf(ctx, me.birthDay) <= y;

/** คนนี้เคยตอบเรื่องนี้ (บันทึกเหตุการณ์เก็บไว้ราวสิบปี) — option ไม่ใส่ = ตอบอะไรก็ได้ */
const chose = (ctx: Ctx, me: Character, event: string, option?: string) =>
  Object.values(ctx.state.eventLog).some((e) => e.defId === event && e.bindings['actor'] === me.id && e.optionId !== null && (option === undefined || e.optionId === option));

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  { id: 'fall_2310', name: 'พ้นกรุงแตก', desc: 'ตัวละครที่เล่นมีชีวิตผ่านการเสียกรุง พ.ศ. 2310', secret: true, test: (c, m) => passed(c, m, 2310) },
  { id: 'cholera_2363', name: 'พ้นปีไข้ป่วง', desc: 'ตัวละครที่เล่นมีชีวิตผ่านไข้ป่วงใหญ่ พ.ศ. 2363', secret: true, test: (c, m) => passed(c, m, 2363) },
  { id: 'first_heir', name: 'รับไม้ต่อ', desc: 'ส่งต่อตระกูลให้ผู้สืบคนแรก', test: (_c, m) => m.succeededYear !== undefined },
  { id: 'five_generations', name: 'ห้าชั่วคน', desc: 'ตระกูลมีลูกหลานนับได้ 5 รุ่น', test: (c) => generations(c) >= 5 },
  { id: 'official', name: 'มีชื่อในกรม', desc: 'ได้ตำแหน่งในกรม', test: (c, m) => (postOf(c, m)?.rank ?? 0) >= 1 },
  { id: 'dept_head', name: 'เจ้ากรม', desc: 'ขึ้นเป็นเจ้ากรม', test: (c, m) => officeTier(c, m) === 'head' && !!deptOf(c, m) },
  { id: 'rich', name: 'ไหเงินเต็มใต้ถุน', desc: 'มีเงินในมือเกิน 1,000 ตำลึง', test: (_c, m) => m.social.wealth > 1000 },
  { id: 'big_house', name: 'เรือนใหญ่', desc: 'ขยายเรือนจนถึงขั้นสุดท้าย', test: (c, m) => (m.householdId ? c.state.households[m.householdId]?.tier ?? 1 : 1) >= 4 },
  { id: 'full_wives', name: 'หลายหัวกระได', desc: 'มีทั้งเมียหลวงและเมียน้อยอยู่พร้อมกัน', test: (c, m) => m.sex === 'm' && livingWives(c, m).some((w) => w.wifeRank === 'minor') && livingWives(c, m).some((w) => w.wifeRank !== 'minor') },
  { id: 'close_calls', name: 'หนังเหนียว', desc: 'รอดตายมาได้ 3 ครั้งในชีวิตเดียว', test: (_c, m) => (m.closeCalls ?? 0) >= 3 },
  { id: 'elder_80', name: 'แปดสิบยังเดินไหว', desc: 'มีชีวิตถึงอายุ 80 ปี', test: (c, m) => isAlive(m) && ageOf(c, m) >= 80 },
  { id: 'elder_100', name: 'อายุครบร้อยปี', desc: 'มีชีวิตถึงอายุ 100 ปี', test: (c, m) => isAlive(m) && ageOf(c, m) >= 100 },
  { id: 'merit', name: 'บุญหนัก', desc: 'สะสมบุญได้ 100', test: (_c, m) => m.merit >= 100 },
  { id: 'prestige', name: 'ใครก็รู้จักบ้านนี้', desc: 'บารมีตระกูลถึง 60', test: (c) => (dynOf(c)?.prestige ?? 0) >= 60 },
  { id: 'legacy_top', name: 'มรดกสุดสาย', desc: 'ปลดมรดกตระกูลสายใดสายหนึ่งครบ 4 ขั้น', test: (c) => Object.values(dynOf(c)?.legacies ?? {}).some((l) => (l ?? 0) >= 4) },
  { id: 'era_end', name: 'ผ่าน พ.ศ. 2400', desc: 'พาตระกูลมาถึง พ.ศ. 2400', test: (c, m) => isAlive(m) && year(c) >= 2400 },
  { id: 'free_house', name: 'เรือนที่ไม่มีทาส', desc: 'ปล่อยทาสทั้งเรือนเป็นไทเอง', test: (_c, m) => m.marks?.freed_household !== undefined },
  // ทางสายมืด: ให้รางวัลกับการแบกรับ การยอมรับ และการไม่โกง — ไม่นับเรื่องที่ทำร้ายคน (ฆ่าอริ ปลอมหนังสือใส่ร้าย)
  { id: 'dark_kept', name: 'เรื่องที่ไม่มีใครรู้', desc: 'เก็บความลับของตัวเองไว้ได้ 20 ปี', secret: true, test: (c, m) => isAlive(m) && hasSecret(m) && m.marks?.['dark:did:field'] === undefined && m.marks?.['dark:did:forge'] === undefined && c.state.meta.day - m.marks![SECRET]! >= 20 * 365 },
  { id: 'dark_confessed', name: 'พูดออกไปเอง', desc: 'ยอมรับเรื่องที่ปิดไว้ ก่อนที่คนอื่นจะเล่า', secret: true, test: (_c, m) => m.marks?.['dark:confessed'] !== undefined },
  { id: 'dark_one_ledger', name: 'บัญชีเล่มเดียว', desc: 'จดบัญชีหลวงตามของที่มีจริง ทั้งที่มีทางเก็บส่วนต่าง', secret: true, test: (_c, m) => m.marks?.['dark:honest'] !== undefined },
  // จากเรื่องที่ระบบจดไว้อยู่แล้ว (0.16–0.18 และของเดิม) — ลับทั้งหมด
  { id: 'river_dive', name: 'ลงน้ำก่อนใคร', desc: 'โดดลงน้ำไปช่วยคนที่กำลังจม', secret: true, test: (c, m) => isAlive(m) && chose(c, m, 'life.drowning', 'dive') },
  { id: 'life_monk', name: 'ผ้าเหลืองผืนสุดท้าย', desc: 'บวชโดยตั้งใจว่าจะไม่สึก', secret: true, test: (_c, m) => isMonk(m) },
  { id: 'built_house', name: 'เรือนของเขาเอง', desc: 'ปลูกเรือนให้ครอบครัวในเรือนแยกไปตั้งตัว', secret: true, test: (c, m) => Object.values(c.state.households).some((h) => h.builtBy === m.id) },
  { id: 'buried_jar', name: 'ของใต้ถุน', desc: 'ฝังเงินทองไว้ใต้เรือนก่อนศึกมาถึง', secret: true, test: (c, m) => (chose(c, m, 'war.prepare', 'bury_most') || chose(c, m, 'war.prepare', 'bury_some')) && Object.values(c.state.items).some((i) => i.id.startsWith(WAR_JAR_PREFIX) && i.ownerCharacterId === m.id) },
  { id: 'temple_child', name: 'เสียงระฆังเช้ามืด', desc: 'ส่งลูกไปเรียนหนังสือที่วัดจนครบกำหนด', secret: true, test: (c, m) => livingChildren(c, m).some((k) => k.raised?.some((n) => n.kind === 'temple' && n.result === 'done' && n.byId === m.id)) },
  { id: 'light_again', name: 'วางลงได้', desc: 'เคยใจหนักมาก แล้วกลับมาสบายใจได้', secret: true, test: (c, m) => isAlive(m) && c.state.meta.lowPoint === m.id && bandOf(m) === 'calm' },
  { id: 'raid_2487', name: 'คืนที่พระนครดับไฟ', desc: 'อยู่ในพระนครปีที่ระเบิดลง แล้วมีชีวิตผ่านมาได้', secret: true, test: (c, m) => passed(c, m, 2487) && chose(c, m, 'raid2487.leave') },
  { id: 'era_end_2453', name: 'สิ้นรัชกาลที่ 5', desc: 'พาตระกูลมาถึงสิ้นรัชกาลที่ 5', test: (c, m) => isAlive(m) && year(c) >= 2454 },
  { id: 'era_end_2484', name: 'ถึง พ.ศ. 2484', desc: 'พาตระกูลมาถึงสิ้นปี 2484', test: (c, m) => isAlive(m) && year(c) >= 2485 },
  { id: 'era_end_2489', name: 'จบเรื่อง พ.ศ. 2489', desc: 'พาตระกูลมาถึงปลายเรื่อง', test: (c, m) => isAlive(m) && year(c) >= 2490 },
];

/** ความสำเร็จที่เพิ่งปลดในเกมนี้ — จดลง meta.achieved แล้วคืนเฉพาะอันใหม่ */
export function newAchievements(ctx: Ctx): AchievementDef[] {
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId];
  if (!me) return [];
  const have = ctx.state.meta.achieved ?? {};
  // จดว่าคนนี้เคยถึงขั้นใจหนักมาก — ใช้กับความสำเร็จ light_again เท่านั้น ไม่มีระบบไหนอ่านต่อ
  if (have['light_again'] === undefined && isAlive(me) && bandOf(me) === 'breaking') ctx.state.meta.lowPoint = me.id;
  const fresh = ACHIEVEMENTS.filter((a) => have[a.id] === undefined && a.test(ctx, me));
  if (fresh.length) ctx.state.meta.achieved = { ...have, ...Object.fromEntries(fresh.map((a) => [a.id, year(ctx)])) };
  return fresh;
}

/** พระที่อยู่ยาว: จำนวนพรรษาและสิ่งที่เลือกทำตอนใกล้สิ้นชีวิต (end.last_teaching) */
function monkEpithet(ch: Character): string {
  const c = ch.cloister;
  const long = c && c.rains >= 10 ? `พระ ${c.rains} พรรษา` : 'พระ';
  return !c?.last ? long : c.last === 'pupils' ? `${long}ที่ศิษย์ยังท่องบทเดิมต่อ` : c.last === 'kids' ? `${long}ที่ลูกมานั่งฟังจนค่ำ` : `${long}ที่ไม่ได้สั่งอะไรไว้`;
}

/**
 * ฉายาชีวิต: ชีวิตแบบไหน + จบอย่างไร เช่น "เจ้ากรมผู้เห็นกรุงแตก สิ้นด้วยไข้ทรพิษ"
 * เลือกเรื่องที่เด่นที่สุดของคนนั้นตามลำดับ — ไม่สุ่ม เรียกซ้ำได้ข้อความเดิม
 */
export function lifeEpithet(ctx: Ctx, ch: Character): string {
  const end = ch.deathDay ?? ctx.state.meta.day;
  const born = yearOf(ctx, ch.birthDay);
  const age = ageOf(ctx, ch, end);
  const top = Object.entries(ch.skills).sort((a, b) => b[1] - a[1])[0];
  const by: Record<string, string> = { combat: 'นักมวย', speech: 'คนเจรจาเก่ง', stewardship: ch.sex === 'f' ? 'แม่เรือนมือหนึ่ง' : 'พ่อเรือนมือหนึ่ง', literacy: 'คนรู้หนังสือ', medicine: 'คนรู้ยา', cooking: 'คนครัวฝีมือดี', goldsmith: 'ช่างทอง', trade: 'คนค้าขาย' };
  const who = officeTier(ctx, ch) === 'head' ? 'เจ้ากรม'
    : ch.retired || (ch.office && (postOf(ctx, ch)?.rank ?? 0) > 0) ? 'ขุนนาง'
    : isMonk(ch) ? monkEpithet(ch)
    : age < 15 ? 'เด็กที่ไปก่อนวัย'
    : ch.social.wealth >= 500 ? 'เศรษฐี'
    : ch.merit >= 60 ? 'คนใจบุญ'
    : (top && top[1] >= 45 && by[top[0]]) || (ch.sex === 'f' ? 'แม่เรือน' : ch.social.estate === 'noble' ? 'ลูกหลานขุนนาง' : 'คนธรรมดา');
  const campaigns = Object.values(ctx.state.meta.campaigns ?? {}).some((s) => s.mode === 'self' && s.soldier === ch.id);
  const endYear = yearOf(ctx, end);
  const lived = born <= 2310 && endYear > 2310 && yearOf(ctx, end) - born > 5 ? 'ผู้ผ่านกรุงแตก'
    : campaigns ? 'ผู้เคยไปทัพ'
    : (ch.closeCalls ?? 0) >= 2 ? 'ผู้รอดตายหลายหน'
    : age >= 80 ? 'ผู้อยู่ยืนกว่าใคร'
    : (ctx.state.familyNodes[ch.familyNodeId]?.childIds.length ?? 0) >= 6 ? 'ลูกเต็มเรือน'
    : ch.stress >= 0.6 ? 'ผู้หนักใจจนวันสุดท้าย' : '';
  // ป้ายที่เป็นคำกริยาอยู่แล้ว ("ถูกกวาดต้อนไปพม่า" "จมน้ำ") ไม่ต้องมีคำว่าสิ้นด้วย
  const label = ch.deathCause ? ctx.tags.label(ch.deathCause) : '';
  const cause = label && ch.deathCause !== 'situation:old_age' ? `${/^(ถูก|จม|ตาย)/.test(label) ? '' : /^คลอด/.test(label) ? 'สิ้นตอน' : /^(ศึก|สงคราม|ทัพ|จีน|การต่อสู้)/.test(label) ? 'สิ้นใน' : 'สิ้นด้วย'}${label}` : ch.deathDay !== null ? 'สิ้นเมื่อถึงวัย' : '';
  return [`${who}${lived}`, cause].filter(Boolean).join(' ');
}
