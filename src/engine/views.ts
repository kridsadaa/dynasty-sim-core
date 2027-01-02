import { inBaht } from './money';
import { DAYS_PER_YEAR, formatLunar, formatSolar } from '../core/calendar';
import { ageOf, dayOfYear, inRobe, isAlive, isNovice, lunarOf, must, solarOf, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { CapabilityId, Character, FamilyNode, HouseCare, Household, Item, Parentage, Personality, SkillTrackId, Trait, Trouble, Wound, WoundStage, Dynasty, PrestigeEntry, PrestigeSource } from '../core/types';
import { DISTANCE_TH, familiarity, isSingle, knownLocals, localOrigin, relationStrength, tradeOf } from '../systems/acquaintance';
import { capability, seriousWound } from '../systems/body';
import { meritEffectiveness, replyTo, type EventReport, type PreparedEvent } from '../systems/events';
import { kinHomeOf, kinName as kinWord, uncleWord } from '../systems/kinfolk';
import { displayName, livingChildren, livingParents, livingSpouse, singleLabel } from '../systems/factory';
import { activeIntent, intentStatus, planIntent, targetProblem, type OddsFactor } from '../systems/intent';
import { canServe, careerHint, FRIEND_HELP_HINT, nobleFriend, nobleHouse, offenceMultiple, officeMood, officeName, officeRank, officeStatus, officeTier, postName } from '../systems/career';
import { kinName, kinNear, kinRows } from '../systems/prestige';
import { awayFromSiege, CAPTIVE_TAG, warBadges, warWhere } from '../systems/war';
import { buildSqueeze, CARE_HOUSE_TH, careCost, careDue, growProblem, homeNotes, homePlan, homeProblem, houseDesc, houseName, isHut, lookOf as houseLook, stateOf, STYLE_LABEL, tierName, waysBack } from '../systems/house';
import { eyeLines, eyesOn, houseReason, styledHome, stylePlan, styleProblem, stylesFor, styleTraits } from '../systems/houseStyle';
import { raiseActHints, raiseNow } from '../systems/raiseMenu';
import { noteText, SKILL_TH } from '../systems/raising';
import { whereabouts } from '../systems/whereabouts';
import { draftReleaseYear, isDrafted } from '../systems/draft';
import { institutionActive } from '../systems/eras';
import { periodOf } from '../systems/facts';
import { standingLine, wifeStanding } from '../systems/standing';
import { planLeaving } from '../systems/raisedWife';
import { placeName, refugeOf, placeOf } from '../systems/places';
import { activeFiction, isFictionYear } from '../systems/fiction';
import { livingWives } from '../systems/wives';
import { goalOdds, goalOffers, goalTitle, occupationOf, occupationProblem, ricePrice, workTrades, yearlyIncome, type WorkTrade } from '../systems/livelihood';
import { husbandInOffice } from '../systems/homelife';
import { ACHIEVEMENTS, lifeEpithet } from '../systems/achievements';
import { yearHead } from './lines';
import { prestigeDecay, estateHeirs, heirCandidates, PARENTAGE_TH, RELATION_TH } from '../systems/handover';
import { choreSkills } from '../systems/chores';
import { funds, marriageHint, marriageStatus, npcSinsot, purse } from '../systems/marriage';
import { renderLegend } from '../systems/legend';
import { eventArtTags, portraitArtTags } from '../art/select';
import { describeTrait } from '../systems/traits';
import { riskChance } from '../systems/will';
import { opinion, opinionLabel, opinionParts, opinionWord } from '../systems/opinion';
import {
  canManage, CARE_TH, expandHouseCost, HOUSE_TIERS, houseCapacity, householdMonth, houseMembersCount, houseSpirit,
  houseTierOf, landCap, landCost, landHands, landOf, loyaltyText, nextPlotYield, servantsText, slaveCapacity, SLAVE_TASK_TH,
} from '../systems/servants';
import { openPerks, perkById, perkState } from '../systems/perks';
import { canProgress, pointPrice, practiceGain, skillPoints, totalXp, trackOfSkill, trainGain } from '../systems/skillxp';
import { FOCUS_AGE, focusCost, LEGACY_TRACKS, legacyCost, legacyLevel, SKILL_TRACKS } from '../systems/skills';
import { isMonk } from '../systems/monk';
import { daysText } from '../systems/vassa';
import { cloisterWord, PLACE_TH } from '../systems/cloister';
import { studyText } from '../systems/study';
import { interactionsFor, robeActs, SELF, slaveConcubineProblem } from '../systems/interactions';
import { bandEffects, bandOf, isHeavy, meritWeight, type StressBand } from '../systems/stress';
import { troubleText } from '../systems/worries';
import {
  branchHouses, buildCost, buildGain, buildProblem, careRequests, crowding, leftAlone, type Unit, helpAmount, helpProblem, keeperOf, keeperProblem, leaveHomeUnit, leavePerYear, moveProblem, readyToLeave, sendProblem,
  spareLand, staysWhy, stayProblem, unitName, unitOf, unitsOf, visitProblem,
} from '../systems/branching';
import { lookOf } from '../systems/looks';
import { guideOf, perkUses } from '../systems/learned';
import type { KinHome, Manner, Visits } from '../core/types';
import type {
  FameLine, FameView,
  AchievementView, ChronicleCard, LivelihoodView,
  InteractionView,
  BranchHouseView, FamilyUnitView, HouseholdView,
  MatchView,
  ChoiceResult,
  EventCast,
  EventEffect,
  CharacterView, DeathNotice, DynastyView, EndingView, EndReason, EventView, InspectView, IntentPlanView, IntentStatusView, KnownPersonView,
  EraPin, EraSegment, OddsFactorView, SkillsView, StatusBadge, TreeView, VitalRow,
} from './protocol';

// แปลง state → view model (plain data) ก่อนส่งข้ามเธรด

export type TextTable = Record<string, string>;

const fill = (tpl: string, vars: Record<string, string>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? `{${k}}`);

const CAPS: CapabilityId[] = ['manipulation.fine', 'manipulation.gross', 'mobility', 'sight'];

/** ข้อความจากตาราง text.th — ไม่มีคีย์ให้คืนค่าดิบ (เห็นชัดว่าลืมใส่คำแปล) */
const t = (text: TextTable, prefix: string, id: string) => text[`${prefix}.${id}`] ?? id;

const estateLabel = (ctx: Ctx, estate: string) => {
  // เลิกสังกัดมูลนายแล้ว (institutions.corvee หมด) คำว่าไพร่หลวง/ไพร่สมไม่มีความหมายในปีนั้น
  if (estate.startsWith('phrai') && !institutionActive(ctx, 'corvee')) return 'ราษฎร';
  const tag = `estate:${estate}` as const;
  return ctx.tags.def(tag) ? ctx.tags.label(tag) : estate;
};

const partLabelOf = (ctx: Ctx, anatomyId: string) => (partDefId: string) =>
  ctx.content.anatomies[anatomyId]?.parts[partDefId]?.label.th ?? partDefId;

/** แผลชนิดเดียวกันที่อวัยวะเดียวกันรวมเป็นบรรทัดเดียว "×N" */
function scarLines(ctx: Ctx, ch: Character, text: TextTable): string[] {
  const partLabel = partLabelOf(ctx, ch.anatomyId);
  return ch.bodyPartIds.flatMap((pid) => {
    const p = ctx.state.bodyParts[pid];
    if (!p) return [];
    const label = partLabel(p.partDefId);
    const counts = new Map<string, number>();
    for (const s of p.scars) counts.set(s.kind, (counts.get(s.kind) ?? 0) + 1);
    const lines = [...counts].map(([kind, n]) => `แผลเป็น(${t(text, 'scar.kind', kind)})ที่${label}${n > 1 ? ` ×${n}` : ''}`);
    return p.status === 'missing' ? [...lines, `สูญเสีย${label}`] : lines;
  });
}

function woundLines(ctx: Ctx, ch: Character, text: TextTable): string[] {
  const partLabel = partLabelOf(ctx, ch.anatomyId);
  return ch.woundIds.map((id) => ctx.state.wounds[id]).filter((w) => !!w).map((w) => `${partLabel(w!.partDefId)}: ${t(text, 'wound.stage', w!.stage)}`);
}

/** ป้ายสถานะของตัวละครที่ยังมีชีวิต — แสดงทั้งในแผงตัวละคร รายชื่อคนรู้จัก และหน้าดูรายละเอียด */
function statusBadges(ctx: Ctx, ch: Character, text: TextTable): StatusBadge[] {
  if (!isAlive(ch)) return [];
  const S = ctx.state;
  const out: StatusBadge[] = [];
  const partLabel = partLabelOf(ctx, ch.anatomyId);
  const year = yearOf(ctx, S.meta.day);

  if (ch.illYear === year) out.push({ label: 'ป่วยหนัก', tone: 'bad', row: 'body' });
  if ((ch.closeCalls ?? 0) > 0) out.push({ label: `รอดตายมาแล้ว ${ch.closeCalls} ครั้ง`, tone: 'info' });
  for (const wid of ch.woundIds) {
    const w = S.wounds[wid];
    if (!w) continue;
    const part = partLabel(w.partDefId);
    const stage = t(text, 'wound.stage', w.stage);
    if (w.stage === 'infected' || w.stage === 'festering') {
      out.push({ label: `${stage}ที่${part}`, tone: 'bad', row: 'body' });
    } else if (w.severity >= 0.45) {
      out.push({ label: `แผลลึกที่${part} (${stage})`, tone: 'bad', row: 'body' });
    } else {
      out.push({ label: `แผลที่${part} (${stage})`, tone: 'warn', row: 'body' });
    }
  }
  for (const pid of ch.bodyPartIds) {
    const p = S.bodyParts[pid];
    if (p?.status === 'missing') out.push({ label: `สูญเสีย${partLabel(p.partDefId)}`, tone: 'warn' });
  }
  if (ch.pregnancy) {
    const months = Math.max(1, Math.round((ch.pregnancy.dueDay - S.meta.day) / 30));
    out.push({ label: `ตั้งครรภ์ (${months} เดือนคลอด)`, tone: 'good', row: 'body' });
  }
  if (isHeavy(ch)) out.push({ label: MIND_WORD[bandOf(ch)][0], tone: bandOf(ch) === 'breaking' ? 'bad' : 'warn', row: 'mind' });
  if (ageOf(ctx, ch) < 12 && ch.hardToRaise) out.push({ label: 'เด็กเลี้ยงยาก', tone: 'warn' });
  else if ((ch.constitution ?? 0) <= -0.8) out.push({ label: 'ขี้โรค', tone: 'warn' });
  if (ch.office) out.push({ label: ch.social.title ? `ราชการ (${ch.social.title})` : 'รับราชการ', tone: 'info', row: 'office' });
  if (ch.disgrace) out.push({ label: ch.disgrace.kin ? 'ติดโทษของคนรุ่นก่อน เข้ารับราชการไม่ได้' : 'ต้องโทษ เข้ารับราชการไม่ได้', tone: 'bad' });
  if (ch.service) out.push({ label: 'ช่วยงานบ้านพ่อตา', tone: 'info' });
  if (ch.focus) {
    const tr = SKILL_TRACKS.find((t) => t.id === ch.focus);
    if (tr) out.push({ label: `ฝึก${tr.name}`, tone: 'info' });
  }
  const player = S.characters[S.meta.playerCharacterId];
  const footing = player && ch !== player ? wifeStanding(ctx, ch, player) : undefined;
  if (footing) out.push({ label: footing, tone: 'info' });
  if (ch.favoredUntil !== undefined && S.meta.day <= ch.favoredUntil) out.push({ label: 'เป็นที่รักใคร่', tone: 'good' });
  return out;
}

function skillsView(ctx: Ctx, ch: Character): SkillsView {
  const age = ageOf(ctx, ch);
  const canFocus = age >= FOCUS_AGE && !inRobe(ch);
  const trainable = SKILL_TRACKS.filter((tr) => canProgress(ch, tr.id));
  const monthlyCost = focusCost(ch);
  const idle = !canFocus || !trainable.length || purse(ctx, ch) < monthlyCost ? null
    : !ch.focus ? 'none' : trainable.some((tr) => tr.id === ch.focus) ? null : 'done';
  const trackOf = (id: string) => SKILL_TRACKS.find((t) => t.perks.some((p) => p.id === id))!;
  return {
    canFocus,
    monthlyCost,
    idle,
    currentFocus: ch.focus ?? null,
    tracks: SKILL_TRACKS.map((tr) => {
      const canTrain = trainable.includes(tr);
      const guide = canTrain ? guideOf(ctx, ch, tr.id) : undefined;
      return {
        id: tr.id,
        name: tr.name,
        focusLabel: tr.focusLabel,
        focusDesc: tr.focusDesc,
        focused: ch.focus === tr.id,
        ...(guide ? { guide: `${kinWord(ctx, guide)}ช่วยแนะ ฝึกสายนี้เร็วขึ้น ${Math.round(100 * ctx.content.balance.kinfolk.guide)} ใน 100 ส่วน` } : {}),
        xp: Math.floor(ch.skillXp?.[tr.id] ?? 0),
        price: pointPrice(ctx, ch, tr.id),
        points: skillPoints(ch, tr.id),
        canUnlock: skillPoints(ch, tr.id) > 0 && openPerks(ch, tr).length > 0,
        canTrain,
        perks: tr.perks.map((p) => ({
          id: p.id,
          tier: p.tier,
          col: p.col,
          name: p.name,
          desc: p.desc,
          state: perkState(ch, p),
          needs: p.needs ?? [],
          ...(p.also ? { also: { name: perkById(p.also)!.name, track: trackOf(p.also).name, owned: !!ch.perks?.includes(p.also) } } : {}),
          ...(p.excludes ? { excludes: p.excludes } : {}),
        })),
      };
    }),
  };
}

function characterRoles(ctx: Ctx, ch: Character, node?: FamilyNode): string[] {
  const roles: string[] = [];
  if (inRobe(ch) && !isNovice(ctx, ch)) roles.push('monk');
  if (isNovice(ctx, ch)) roles.push('novice'); // ภาพเณร (หัวโกน ห่มจีวร) — โกนจุกแล้วจึงนับเป็น age:youth ภาพเณรจึงติดทั้งสองวัย
  const rank = officeRank(ctx, ch);
  if (rank === 0) roles.push('page');
  else if (rank !== undefined && rank > 0) {
    roles.push('official');
    const dept = ch.office?.deptId;
    if (dept === 'royal_chamber_right' || dept === 'royal_treasury') roles.push('official_palace');
    else if (dept === 'royal_scholars' || dept === 'royal_physicians') roles.push('official_scholar');
    else roles.push('official_patrol');
  } else if (ch.social.title && !ch.formerOffice) {
    // มีบรรดาศักดิ์แต่ไม่มีตำแหน่งในระบบราชการของเกม (พ่อในฉากเริ่ม) — บรรดาศักดิ์ผูกกับตำแหน่ง จึงแต่งกายแบบขุนนาง
    roles.push('official');
  }
  const hh = ch.householdId ? ctx.state.households[ch.householdId] : undefined;
  const dyn = ch.dynastyId ? ctx.state.dynasties[ch.dynastyId] : undefined;
  if (ch.sex === 'f') {
    if (ch.pregnantUntilDay !== undefined && ctx.state.meta.day <= ch.pregnantUntilDay) roles.push('pregnant');
    if (ch.wifeRank === 'minor') roles.push('minor_wife');
    else {
      if (hh?.headId === ch.id || dyn?.headNodeId === ch.familyNodeId) roles.push('household_head');
      if (ch.marriedDay !== undefined || (node?.spouseIds.length ?? 0) > 0) roles.push('principal_wife');
    }
  }
  return roles;
}

/** เหตุการณ์ประวัติศาสตร์ที่ยังมีผลอยู่ในปีนี้ → ป้ายค้างบน UI (ปีที่เกิด ถึง year + lasts) */
export function eraConditions(ctx: Ctx): StatusBadge[] {
  const now = yearOf(ctx, ctx.state.meta.day);
  const doy = dayOfYear(ctx, ctx.state.meta.day);
  const seen = new Set<string>();
  const out: StatusBadge[] = [];
  for (const ev of [...ctx.content.history, ...activeFiction(ctx, now)]) {
    // เหตุการณ์กลางปี (ผลัดแผ่นดิน 2325, ไข้ป่วง 2363) ขึ้นป้ายเมื่อถึงวัน ไม่บอกล่วงหน้าตั้งแต่ต้นปี
    if (now < ev.year || (now === ev.year && doy < (ev.day ?? 0)) || now >= ev.year + (ev.lasts ?? 1) || seen.has(ev.tag)) continue;
    seen.add(ev.tag);
    out.push({ label: ctx.tags.label(ev.tag), tone: ev.kind === 'succession' ? 'warn' : ev.kind === 'boon' ? 'good' : 'bad' });
  }
  if (isFictionYear(ctx, now)) out.push({ label: 'ยุคสมมติ — ไม่อิงประวัติศาสตร์จริง', tone: 'info' });
  return out;
}

export function eraBar(ctx: Ctx): EraSegment[] {
  const now = yearOf(ctx, ctx.state.meta.day);
  return ctx.content.eras.map((e) => {
    const state = now >= e.to ? 'past' : now >= e.from ? 'now' : 'future';
    return { name: state === 'future' ? null : e.name, from: e.from, to: e.to, state };
  });
}

/**
 * หมุดบนหลอดยุคจาก rules.json › history — ปีเดียวกันชื่อเดียวกัน (ข้าวยาก 2311–2312) เป็นหมุดเดียว
 * ผ่านแล้ว = ถึงปีและถึงวันที่ shock ลงแล้ว · ปีนี้ที่ยังมีผลอยู่ (lasts) = now · ยังไม่ถึง = ไม่บอกชื่อ/ชนิด
 */
export function eraPins(ctx: Ctx): { pins: EraPin[]; note: string | null } {
  const eras = ctx.content.eras;
  const start = eras[0]!.from, end = eras[eras.length - 1]!.to;
  const now = yearOf(ctx, ctx.state.meta.day);
  const doy = dayOfYear(ctx, ctx.state.meta.day);
  const seen = new Set<string>();
  const pins: Array<EraPin & { name: string }> = [];
  for (const h of [...ctx.content.history].sort((a, b) => a.year - b.year || (a.day ?? 0) - (b.day ?? 0))) {
    if (h.year < start || h.year > end || seen.has(h.tag)) continue;
    seen.add(h.tag);
    const happened = now > h.year || (now === h.year && doy >= (h.day ?? 0));
    const ongoing = happened && now < h.year + (h.lasts ?? 1);
    const name = ctx.tags.label(h.tag);
    pins.push({
      year: h.year, name,
      pos: Math.round(((h.year - start) / (end - start)) * 1000) / 10,
      label: happened ? `${name} พ.ศ. ${h.year}` : null,
      tone: happened ? (h.kind === 'succession' ? 'warn' : 'bad') : null,
      state: ongoing ? 'now' : happened ? 'past' : 'future',
    });
  }
  const done = pins.filter((p) => p.state !== 'future');
  const ahead = pins.length - done.length;
  const last = done[done.length - 1];
  const era = eras.find((e) => now >= e.from && now < e.to);
  const parts = [
    era ? `ยุคนี้: ${era.name}` : null, // เลื่อนหลอดไปดูช่วงอื่นอยู่ก็ยังรู้ว่าตอนนี้ยุคอะไร
    last ? `เหตุการณ์ใหญ่ล่าสุด: ${last.name} (พ.ศ. ${last.year})` : null,
    ahead > 0 && now < end ? `ยังมีเหตุการณ์ใหญ่อีก ${ahead} ครั้งก่อน พ.ศ. ${end}` : null,
  ].filter(Boolean);
  return { pins: pins.map(({ name: _n, ...p }) => p), note: parts.length ? parts.join(' · ') : null };
}

/** UI ไม่ควรเห็นคีย์ภายใน ("noble", "finger.index.l", "manipulation.fine") — แปลงเป็นคำไทยที่นี่ */
function nextStage(ctx: Ctx, age: number, sex: Character['sex']): string | null {
  const stages: Array<[number, string]> = [
    [ctx.content.intents['befriend']?.minAge ?? 0, 'ผูกมิตรกับคนนอกบ้านได้'],
    [FOCUS_AGE, 'เลือกสายฝึกวิชาได้'],
    [ctx.content.balance.livelihood.minAge, 'เลือกอาชีพและตั้งเป้าหมายชีวิตได้'],
    ...(sex === 'm' ? [[ctx.content.balance.ordination.age[0], 'ขอบวชได้'] as [number, string]] : []),
  ];
  const next = stages.find(([at]) => age < at);
  return next ? `อายุ ${next[0]} จะ${next[1]}` : null;
}

export function playerView(ctx: Ctx, text: TextTable = {}): CharacterView {
  const ch = must(ctx.state.characters[ctx.state.meta.playerCharacterId], 'player');
  const age = ageOf(ctx, ch);
  const node = ctx.state.familyNodes[ch.familyNodeId];
  const life = lifestyleView(ctx, ch, text);
  const household = householdView(ctx, ch);
  const livelihood = livelihoodView(ctx, ch);
  return {
    name: ch.name,
    nodeId: ch.familyNodeId,
    age,
    year: yearOf(ctx, ctx.state.meta.day),
    head: yearHead(ctx, yearOf(ctx, ctx.state.meta.day)),
    next: nextStage(ctx, age, ch.sex),
    solar: formatSolar(solarOf(ctx)),
    lunar: formatLunar(lunarOf(ctx)),
    estate: estateLabel(ctx, ch.social.estate),
    ...(ch.deathCause === CAPTIVE_TAG ? { taken: true as const } : {}),
    title: ch.social.title,
    wealth: Math.round(ch.social.wealth),
    purse: Math.round(purse(ctx, ch)),
    vitals: vitalRows(ctx, ch, text, { life, household, livelihood }),
    statuses: statusBadges(ctx, ch, text),
    conditions: [...eraConditions(ctx), ...warBadges(ctx)],
    eraBar: eraBar(ctx),
    ...(({ pins, note }) => ({ eraPins: pins, eraNote: note }))(eraPins(ctx)),
    traits: ch.traitIds.map((id) => ctx.state.traits[id]).filter((t) => !!t && !t.latent).map((t) => describeTrait(ctx, t!)),
    scars: scarLines(ctx, ch, text),
    wounds: woundLines(ctx, ch, text),
    // คีย์เป็นคำไทยเพราะ UI แสดงคีย์ตรงๆ
    capabilities: Object.fromEntries(CAPS.map((c) => [t(text, 'capability', c), Math.round(capability(ctx, ch, c) * 100) / 100])),
    ...life,
    marriage: marriageStatus(ctx, ch),
    office: officeStatus(ctx, ch) ?? husbandOffice(ctx, ch),
    household,
    livelihood,
    skills: skillsView(ctx, ch),
    craftSkills: choreSkills(ctx, ch),
    portraitTags: personTags(ctx, ch),
  };
}

// ---------------- หกแถวสภาพ (docs/design-ui-overhaul.md ข้อ 3.1) ----------------

/** แผลหนักสุดก่อน — ตัวเลขใช้เรียงและเทียบดีขึ้น/แย่ลงเท่านั้น */
const WOUND_RANK: Record<WoundStage, number> = { festering: 1, infected: 2, bleeding: 3, open: 4, healing: 5 };
const BODY_WELL = 6;

const woundsOf = (ctx: Ctx, ch: Character) =>
  ch.woundIds.flatMap((id) => ctx.state.wounds[id] ?? []).sort((a, b) => WOUND_RANK[a.stage] - WOUND_RANK[b.stage] || b.severity - a.severity);
const illNow = (ctx: Ctx, ch: Character) => ch.illYear === yearOf(ctx, ctx.state.meta.day);

function bodyRow(ctx: Ctx, ch: Character, text: TextTable): VitalRow {
  const wounds = woundsOf(ctx, ch);
  const worst = wounds[0];
  const ill = illNow(ctx, ch);
  // ใช้ป้ายที่ผู้เล่นเห็นอยู่แล้ว (แผลที่ไหน ตั้งครรภ์กี่เดือน) เป็นรายละเอียด
  const notes = statusBadges(ctx, ch, text).filter((s) => s.row === 'body' && s.label !== 'ป่วยหนัก').map((s) => s.label);
  const base = { id: 'body', label: 'กาย' } as const;
  if (ill) return { ...base, word: 'ป่วยหนัก', detail: notes.join(' · ') || 'ปีนี้ล้มป่วย', tone: 'bad', rank: 0, pips: [1, 3] };
  if (worst) {
    return {
      ...base, word: `มีแผล (${t(text, 'wound.stage', worst.stage)})`, detail: notes.join(' · '),
      tone: wounds.some(seriousWound) ? 'bad' : 'warn', rank: WOUND_RANK[worst.stage], pips: [2, 3],
    };
  }
  return { ...base, word: 'แข็งแรงดี', detail: notes.join(' · ') || 'ไม่มีแผล ไม่ป่วย', tone: 'good', rank: BODY_WELL, pips: [3, 3] };
}

/** ปุ่มหาทางคลายใจ: เฉพาะผู้เล่นที่โตพอ (มีรายการให้เลือก แม้บางข้อยังทำไม่ได้) */
const selfCareOpen = (ctx: Ctx, ch: Character) => ch.id === ctx.state.meta.playerCharacterId && interactionsFor(ctx, ch, ch).length > 0;

/** ระดับใจเป็นคำ — ผลของแต่ละระดับอยู่ใน systems/stress.ts */
const MIND_WORD: Record<StressBand, readonly [word: string, rank: number, tone: 'bad' | 'warn' | 'info' | 'good']> = {
  breaking: ['ใจหนักมาก', 1, 'bad'], heavy: ['ใจหนัก', 2, 'warn'], troubled: ['มีเรื่องในใจ', 3, 'info'], calm: ['สบายใจ', 4, 'good'],
};

/** สาเหตุหนึ่งข้อเป็นคำ — เรื่องจากเหตุการณ์บอกชื่อเหตุการณ์นั้น */
function troubleLabel(ctx: Ctx, ch: Character, t: Trouble, text: TextTable): string {
  const title = t.ref && text[`${ctx.content.events[t.ref]?.textKey}.title`];
  return title && !title.includes('{') ? `${t.cause === 'strain' ? 'ฝืนใจทำใน' : ''}เรื่อง “${title}”` : troubleText(ctx, ch, t).label;
}

/** "หนักใจเรื่องเงินในเรือน และเรื่องคู่ครอง" — สบายใจหรือไม่รู้สาเหตุ (เซฟเก่า) คืน null */
function worryText(ctx: Ctx, ch: Character, text: TextTable): string | null {
  if (bandOf(ch) === 'calm' || !ch.troubles?.length) return null;
  return `หนักใจ${ch.troubles.slice(0, 2).map((x) => troubleLabel(ctx, ch, x, text)).join(' และ')}`;
}

/** ผลของใจระดับนี้ที่ผู้เล่นควรรู้ */
function mindEffect(ctx: Ctx, ch: Character): string | null {
  const E = bandEffects(ctx, ch);
  return bandOf(ch) === 'calm' ? null : [`ทำงานและฝึกวิชาได้ราว ${Math.round(E.work * 100)}%`, E.risk ? 'พลาดและล้มป่วยง่ายขึ้น' : null].filter(Boolean).join(' ');
}

function mindRow(ctx: Ctx, ch: Character, text: TextTable): VitalRow {
  const [word, rank, tone] = MIND_WORD[bandOf(ch)];
  const knots = ch.traitIds.flatMap((id) => ctx.state.traits[id] ?? []).filter((x) => !x.latent).sort((a, b) => b.intensity - a.intensity)
    .map((x) => describeTrait(ctx, x).replace(/ \(.*\)$/, ''));
  return {
    id: 'mind', label: 'ใจ', word, tone, rank, pips: [rank, 4],
    ...(rank < 4 && selfCareOpen(ctx, ch) ? { ease: true } : {}),
    detail: rank < 4 ? [worryText(ctx, ch, text) ?? 'มีเรื่องกวนใจสะสมมานาน', mindEffect(ctx, ch)].filter(Boolean).join(' · ') : knots.length ? `${knots.slice(0, 2).join(' · ')}${knots.length > 2 ? ` และอีก ${knots.length - 2} เรื่อง` : ''}` : 'ยังไม่มีเรื่องฝังใจ',
  };
}

function moneyRow(ctx: Ctx, ch: Character, child: boolean, household: HouseholdView | undefined): VitalRow {
  const own = Math.round(ch.social.wealth);
  const all = Math.round(purse(ctx, ch));
  const headId = ch.householdId ? ctx.state.households[ch.householdId]?.headId : undefined;
  const kept = child && headId !== undefined && headId !== ch.id;
  return {
    id: 'money', label: child ? 'เงินของเรือน' : 'เงินใช้ได้', word: `${all} ตำลึง`, tone: all < 0 ? 'bad' : 'info',
    detail: [kept ? 'ผู้ใหญ่เป็นคนดูแล' : all > own ? `ของตัวเอง ${own} ตำลึง` : null, household ? `${household.net} (ไม่รวมราชการและอาชีพ)` : null].filter(Boolean).join(' · ') || 'ไม่ได้สังกัดเรือน',
  };
}

function officeRow(ctx: Ctx, ch: Character, child: boolean, ties: Map<Character, string>): VitalRow {
  if (ch.robe) {
    const work = occupationOf(ctx, ch)?.label.th;
    return { id: 'office', label: 'ฐานะ', word: 'บวชอยู่', tone: 'info', detail: ch.office ? `ลาราชการมาบวช ตำแหน่ง${officeName(ctx, ch) ?? ''}ยังรออยู่` : work ? `งาน${work}พักไว้ ระหว่างนี้ไม่มีรายได้จากงาน` : 'อยู่วัด ระหว่างนี้ไม่ได้ทำอาชีพ' };
  }
  if (ch.office) {
    const mood = officeMood(ch.office.favor);
    const years = Math.floor((ctx.state.meta.day - ch.office.sinceDay) / DAYS_PER_YEAR);
    return {
      id: 'office', label: 'ราชการ', word: mood.word, rank: mood.rank, pips: [mood.rank, 3],
      tone: mood.rank === 3 ? 'good' : mood.rank === 1 ? 'bad' : 'info',
      detail: `${officeName(ctx, ch) ?? 'รับราชการ'} · ${years > 0 ? `อยู่ในตำแหน่ง ${years} ปี` : 'เพิ่งได้ตำแหน่ง'}`,
    };
  }
  if (ch.temple?.stay && isNovice(ctx, ch)) return { id: 'office', label: 'ฐานะ', word: 'เณร', tone: 'info', detail: [ch.temple.place === 'city' ? 'วัดใหญ่ในเมือง' : 'วัดใกล้เรือน', studyText(ctx, ch)].filter(Boolean).join(' · ') };
  if (ch.social.estate === 'monk') {
    const c = ch.cloister;
    if (!c) return { id: 'office', label: 'ฐานะ', word: 'บวชอยู่', detail: 'อยู่วัด ไม่ได้ทำอาชีพ', tone: 'info' };
    return { id: 'office', label: 'ฐานะ', word: c.rains ? `พระ ${c.rains} พรรษา` : 'พระ ยังไม่ครบพรรษา', tone: 'info', detail: [PLACE_TH[c.place], ...(['discipline', 'learning', 'following'] as const).map((v) => cloisterWord(c, v)), studyText(ctx, ch)].filter(Boolean).join(' · ') };
  }
  if (child) {
    const near = [...ties].filter(([c]) => c.householdId && c.householdId === ch.householdId && ageOf(ctx, c) >= ctx.content.balance.life.adultAge);
    const parents = near.filter(([c]) => livingParents(ctx, ch).includes(c));
    const carers = parents.length ? parents : near.slice(0, 2);
    const headId = ch.householdId ? ctx.state.households[ch.householdId]?.headId : undefined;
    const head = headId ? ctx.state.characters[headId] : undefined;
    return {
      id: 'office', label: 'ผู้ใหญ่ที่ดูแล', word: carers.map(([, tie]) => tie).join(' ') || 'ไม่มีผู้ใหญ่ในเรือน', tone: carers.length ? 'info' : 'warn',
      detail: [carers.length === 1 && carers[0]![0] === head ? null : carers.map(([c]) => c.name).join(' '), head && isAlive(head) ? `${head.id === ch.id ? 'เราเป็นหัวเรือนเอง' : `${head.name}เป็นหัวเรือน`}` : null].filter(Boolean).join(' · '),
    };
  }
  const work = occupationOf(ctx, ch);
  const income = work ? `ปีนี้ได้ราว ${money(yearlyIncome(ctx, ch, work))} ตำลึง` : null;
  if (ch.retired) {
    return {
      id: 'office', label: 'ราชการ', word: 'ออกจากราชการแล้ว', tone: 'info',
      detail: [ch.social.title, ch.retired.pension ? `เบี้ยบำนาญปีละ ${ch.retired.pension} ตำลึง` : null, work ? `ทำงานเป็น${work.label.th}` : null].filter(Boolean).join(' · ') || 'พักอยู่กับเรือน',
    };
  }
  return { id: 'office', label: 'อาชีพ', word: work?.label.th ?? 'ยังไม่มีอาชีพ', detail: income ?? 'เลือกได้ในหน้าเรือน', tone: 'info' };
}

/** คนรอบข้างมองบุญที่ทำไว้อย่างไร (ค่าของเกม) */
const meritWord = (m: number) => (m <= -10 ? 'คนรังเกียจ' : m < 10 ? '' : m < 40 ? 'คนเห็นว่าใจดี' : m < 100 ? 'คนนับถือว่าใจบุญ' : 'คนเลื่องลือทั้งย่าน');

/** บุญให้อะไรตอนนี้ — ทุกข้อคิดจาก meritWeight ซึ่งมีเพดาน */
function meritLines(ctx: Ctx, ch: Character): string[] {
  const w = meritWeight(ch.merit);
  if (Math.abs(w) < 0.1) return [];
  const B = ctx.content.balance;
  const ease = Math.round(B.stress.meritEase * Math.abs(w) * 100);
  const dyn = ch.dynastyId ? ctx.state.dynasties[ch.dynastyId] : undefined;
  return [
    w > 0 ? `นึกถึงสิ่งที่ทำไว้แล้วใจคลายเร็วขึ้นราว ${ease}% (มากสุด ${Math.round(B.stress.meritEase * 100)}%)` : `เรื่องที่ทำไว้กวนใจ ใจคลายช้าลงราว ${ease}%`,
    ...(ch.id === ctx.state.meta.playerCharacterId ? [`บารมีที่ตระกูลได้จากสิ่งที่ทำ ${w > 0 ? 'มากขึ้น' : 'น้อยลง'}ราว ${Math.round(Math.abs(meritEffectiveness(ch) - 1) * 100)}% (มากสุด 50%)`] : []),
    ...(ch.id === ctx.state.meta.playerCharacterId && ch.merit >= B.stress.helpMerit ? ['ถ้าเรือนขัดสน คนที่เคยเกื้อกูลกันอาจเอาข้าวมาให้'] : []),
    ...(w > 0 && dyn?.headNodeId === ch.familyNodeId ? [`วันที่จากไป คนจะมาส่งกันมาก ตระกูลได้บารมีราว ${(B.life.meritFuneralPrestige * w).toFixed(1)}`] : []),
  ];
}

/** เรื่องที่ต้องดูแลและมีวันจบ — ขี้โรคกับเด็กเลี้ยงยากติดตัวไปนาน จึงไม่นับ */
function careNeed(ctx: Ctx, c: Character): KnownPersonView['care'] {
  if (illNow(ctx, c)) return { why: 'ป่วยหนัก', bad: true };
  const w = woundsOf(ctx, c).find(seriousWound);
  if (w) return { why: w.stage === 'festering' ? 'แผลเน่า' : w.stage === 'infected' ? 'แผลกำเริบ' : 'แผลลึก', bad: true };
  if (bandOf(c) === 'breaking') return { why: 'ใจหนักมาก', bad: true, mind: true };
  if (c.pregnancy) return { why: 'ตั้งครรภ์', bad: false };
  return isHeavy(c) ? { why: 'ใจหนัก', bad: false, mind: true } : null;
}

function familyRow(ctx: Ctx, ch: Character, ties: Map<Character, string>): VitalRow {
  const needs = [...ties].flatMap(([c, tie]) => {
    const need = careNeed(ctx, c);
    return need ? [{ ...need, tie, home: !!c.householdId && c.householdId === ch.householdId }] : [];
  });
  const home = needs.filter((n) => n.home);
  const away = needs.filter((n) => !n.home);
  const say = (list: typeof needs) => `${list.slice(0, 3).map((n) => `${n.tie}${n.why}`).join(' · ')}${list.length > 3 ? ` และอีก ${list.length - 3} คน` : ''}`;
  const hh = ch.householdId ? ctx.state.households[ch.householdId] : undefined;
  const inHouse = hh ? houseMembersCount(ctx, hh) : 0;
  const bad = home.filter((n) => n.bad).length;
  const here = [...ties.keys()].filter((c) => c.householdId && c.householdId === ch.householdId).map((c) => c.id);
  const kinHome = here.length > 0;
  return {
    id: 'family', label: 'ครอบครัว',
    word: home.length ? `ต้องดูแล ${home.length} คน` : kinHome ? 'สบายดีทุกคน' : 'ไม่มีญาติในเรือน',
    tone: bad ? 'bad' : home.length ? 'warn' : kinHome ? 'good' : 'info',
    // ตั้งครรภ์ไม่ใช่เรื่องแย่ลง จึงนับเฉพาะคนเจ็บป่วย
    rank: -bad,
    here,
    detail: [home.length ? say(home) : null, away.length ? `ต่างเรือน: ${say(away)}` : null, inHouse ? `ในเรือน ${inHouse} คน` : null].filter(Boolean).join(' · ') || (ties.size ? 'ญาติอยู่คนละเรือน' : 'ไม่มีญาติเหลืออยู่'),
  };
}

/** บวชอยู่หรือนัดไว้แล้ว ขึ้นแทนความตั้งใจ · คนอื่นที่ขอบวชได้มีปุ่มเปิดเมนู */
function robeAim(ctx: Ctx, ch: Character, busy: VitalRow | undefined): VitalRow | undefined {
  const base = { id: 'aim', label: 'กำลังตั้งใจ', tone: 'info' } as const;
  const left = (day: number) => daysText(Math.max(0, day - ctx.state.meta.day));
  const enter = ch.robeWish && (ch.robeWish.eve === ctx.state.meta.day ? 'พรุ่งนี้' : left(ch.robeWish.day));
  if (ch.robe) {
    const mentor = ctx.state.characters[ch.robe.mentorId];
    return { ...base, word: 'บวชอยู่หนึ่งพรรษา', detail: `ออกพรรษา${ch.robe.ended !== undefined ? 'แล้ว' : left(ch.robe.until)} · อยู่กับพระอาจารย์${mentor?.name ?? ''} · เรื่องที่เรือนเดินต่อไปโดยไม่มีเรา`, robe: 'ลาสิกขา' };
  }
  if (ch.temple?.stay && isNovice(ctx, ch)) {
    const [master, friend] = [ch.temple.masterId, ch.temple.friendId].map((id) => (id ? ctx.state.characters[id]?.name : undefined));
    return { ...base, word: 'เป็นเณรอยู่วัด', detail: [master && `อยู่กับพระอาจารย์${master}`, friend && `เพื่อนเณร${friend}`, 'อายุ 20 แล้วจึงบวชพระได้'].filter(Boolean).join(' · '), robe: 'ลาสึก' };
  }
  if (ch.cloister && isMonk(ch)) {
    const name = (id: Character['id'] | undefined) => (id ? ctx.state.characters[id]?.name : undefined);
    if (awayFromSiege(ctx, ch)) return { ...base, ...(warWhere(ctx, ch.id) === 'camp' ? { word: 'อยู่ในค่ายพม่า', detail: 'นั่งรวมกับคนที่ออกมาด้วยกัน' } : { word: 'อยู่วัด ไม่กำหนดวันสึก', detail: 'ออกจากกรุงมาอยู่วัดอื่นก่อน จนกว่าศึกจะจบ' }), robe: 'เรื่องบวช' };
    const [mentor, peer, pupil] = [name(ch.cloister.mentorId), name(ch.cloister.peerId), name(ch.cloister.pupilId)];
    return { ...base, word: 'อยู่วัด ไม่กำหนดวันสึก', detail: [mentor && `อยู่กับพระอาจารย์${mentor}`, peer && `เพื่อนพระ${peer}`, pupil && `ศิษย์${pupil}`].filter(Boolean).join(' · ') || 'เรื่องที่เรือนเดินต่อไปโดยไม่มีเรา', robe: 'เรื่องบวช' };
  }
  // มีเรื่องที่ทำค้างอยู่ด้วย (เกี้ยว ผูกมิตร) แถบความคืบหน้าเป็นของเรื่องนั้น จึงขึ้นเรื่องนั้นเป็นหลัก
  if (ch.robeWish && busy) return { ...busy, detail: `${busy.detail} · รอวันบวช เข้าวัด${enter}`, robe: 'เรื่องบวช' };
  if (ch.robeWish) return { ...base, word: 'รอวันบวช', detail: `เข้าวัด${enter} ก่อนเข้าพรรษา ${ch.robeWish.life ? 'ไม่กำหนดวันสึก' : 'อยู่จนออกพรรษา'}`, robe: 'เรื่องบวช' };
  return undefined;
}

function aimRow(life: { lifestyle: string; intent: IntentStatusView | null }, goal: LivelihoodView['goal'] | undefined): VitalRow {
  const base = { id: 'aim', label: 'กำลังตั้งใจ', tone: 'info' } as const;
  const long = goal ? `${goal.title} (รู้ผล${goal.yearsLeft} · โอกาสสำเร็จราว ${goal.odds}%)` : null;
  if (life.intent) {
    const i = life.intent;
    return { ...base, word: i.title, detail: [`${i.approach} · อีกราว ${i.monthsLeft} เดือน · โอกาสสำเร็จ ${i.odds}%`, long && `เป้าหมายชีวิต: ${long}`].filter(Boolean).join(' · ') };
  }
  if (goal) return { ...base, word: goal.title, detail: `รู้ผล${goal.yearsLeft} · โอกาสสำเร็จราว ${goal.odds}%` };
  return { ...base, word: 'ยังไม่มี', detail: `ตอนนี้${life.lifestyle}` };
}

function vitalRows(ctx: Ctx, ch: Character, text: TextTable, v: { life: ReturnType<typeof lifestyleView>; household: HouseholdView | undefined; livelihood: LivelihoodView | undefined }): VitalRow[] {
  if (!isAlive(ch)) return [];
  const child = ageOf(ctx, ch) < ctx.content.balance.livelihood.minAge;
  const ties = kinTies(ctx, ch);
  return [
    bodyRow(ctx, ch, text), mindRow(ctx, ch, text), moneyRow(ctx, ch, child, v.household),
    officeRow(ctx, ch, child, ties), familyRow(ctx, ch, ties), robeAim(ctx, ch, v.life.intent ? aimRow(v.life, v.livelihood?.goal) : undefined) ?? { ...aimRow(v.life, v.livelihood?.goal), ...(ch.id === ctx.state.meta.playerCharacterId && robeActs(ctx, ch).length ? { robe: 'เรื่องบวช' } : {}) },
  ];
}

// ---------------- คนที่รู้จัก / ความตั้งใจ ----------------

const pct = (x: number) => Math.round(x * 100);
const money = (x: number) => (Math.round(x * 10) / 10).toString();

function factorViews(text: TextTable, factors: OddsFactor[], target: Character): OddsFactorView[] {
  return factors.map((f) => ({ label: fill(text[`intent.factor.${f.key}`] ?? f.key, { target: target.name }), value: pct(f.value) }));
}

/** ชีวิตประจำวันจะเปลี่ยนอย่างไรถ้าทำแบบนี้ (labor = สัดส่วนแรงงานที่หายจากเรือน) */
function lifestyleText(labor: number, monthlyCost: number, target: Character, learn: string | null): string {
  const parts =
    labor <= 0 ? ['ไม่กระทบงานที่บ้าน']
      : labor < 1 ? [`แบ่งเวลาจากงานที่บ้านราว ${pct(labor)}%`, `จ้างคนแทนเดือนละ ${money(monthlyCost)} ตำลึง`, 'พ่อแม่อาจบ่น']
        : [`ย้ายไปอยู่ใกล้บ้าน${target.name}`, `เรือนขาดแรงงานทั้งคน จ้างคนแทนเดือนละ ${money(monthlyCost)} ตำลึง`, 'ไม่ได้อยู่กับพ่อแม่'];
  if (labor > 0 && learn) parts.push(`ได้ฝึกวิชาบ้าน${learn}`);
  return parts.join(' · ');
}

function lifestyleView(ctx: Ctx, ch: Character, text: TextTable): { lifestyle: string; intent: IntentStatusView | null } {
  const r = lifestyleAtHome(ctx, ch, text);
  // ที่อยู่ตอนนี้ (whereabouts.ts): ไม่อยู่เรือน — งานบ้านและงานบุญกับครอบครัวงดไว้ก่อน ความตั้งใจที่ค้างอยู่หยุดเดินไว้
  const where = whereabouts(ctx, ch);
  if (isDrafted(ctx, ch)) return { ...r, lifestyle: `เป็นทหารประจำการ ครบกำหนดกลับเรือนปี ${draftReleaseYear(ctx, ch)}${r.intent ? ' · เรื่องที่ตั้งใจไว้ต้องรอกลับมาก่อน' : ''}` };
  if (where === 'army') return { ...r, lifestyle: `ไปทัพ ไม่ได้อยู่บ้านจนกว่าทัพจะกลับ${r.intent ? ' · เรื่องที่ตั้งใจไว้ต้องรอกลับมาก่อน' : ''}` };
  if (where === 'temple' && ch.temple?.stay && ch.noviceUntilYear !== undefined) return { ...r, lifestyle: 'เป็นเณรอยู่วัด อายุครบ 20 แล้วจะบวชพระหรือลาสึกก็ได้' };
  if (where === 'temple' && ch.noviceUntilYear !== undefined) return { ...r, lifestyle: `เป็นเณรเรียนหนังสืออยู่ที่วัด จะสึกกลับเรือนปี ${ch.noviceUntilYear}` };
  if (ch.robe) return { ...r, lifestyle: `บวชอยู่ที่วัดใกล้เรือน ออกพรรษา${daysText(Math.max(0, ch.robe.until - ctx.state.meta.day))}${r.intent ? ' · เรื่องที่ตั้งใจไว้ต้องรอสึกก่อน' : ''}` };
  return r;
}

function lifestyleAtHome(ctx: Ctx, ch: Character, text: TextTable): { lifestyle: string; intent: IntentStatusView | null } {
  const st = intentStatus(ctx, ch);
  const host = ch.service && ctx.state.characters[ch.service.hostId];
  // ไปช่วยงานบ้านพ่อตาแม่ยายชดใช้สินสอด/ค่าน้ำนม — กินแรงงานเหมือนความตั้งใจที่ต้องไปช่วยงานบ้านคนอื่น
  const serving = ch.service && host
    ? `แบ่งเวลาไปช่วยงานบ้านพ่อแม่ของ${host.name}ราว ${pct(ch.service.labor)}% · จ้างคนแทนเดือนละ ${money(ch.service.labor * ctx.content.balance.intent.laborValue[ch.social.estate])} ตำลึง`
    : null;
  const onDuty = ch.office
    ? `เข้าเวรรับราชการ${officeRank(ctx, ch) === 0 ? 'ในวัง' : ''} ไม่ได้อยู่ช่วยงานบ้านราว ${pct(ctx.content.balance.career.dutyLabor)}%`
    : null;
  if (!st) {
    const fallback = ch.social.estate === 'monk' ? 'อยู่วัด ยังไม่กำหนดวันสึก' : ageOf(ctx, ch) < 6 ? 'ยังเล็ก อยู่ในความดูแลของผู้ใหญ่' : 'อยู่บ้าน ช่วยงานในเรือนตามปกติ';
    return { lifestyle: [serving, onDuty].filter(Boolean).join(' · ') || fallback, intent: null };
  }
  const learn = st.approach.learnTrade ? tradeOf(ctx, st.target)?.label.th ?? null : null;
  return {
    lifestyle: st.labor > 0 ? lifestyleText(st.labor, st.monthlyCost, st.target, learn) : 'อยู่บ้าน ช่วยงานในเรือนตามปกติ',
    intent: {
      title: `${text[st.def.textKey] ?? st.def.id}${st.target.name}`,
      approach: fill(text[st.approach.textKey] ?? st.approach.id, { target: st.target.name }),
      progress: pct(st.intent.progress),
      monthsLeft: st.monthsLeft,
      odds: pct(st.odds),
      factors: factorViews(text, st.factors, st.target),
    },
  };
}

/** ขั้นยศเชิงภาพของคนที่เหลือแต่บรรดาศักดิ์ ไม่มีตำแหน่ง (พ่อในฉากเริ่ม) — ไม่ระบุแล้วจะได้ภาพขุนนางรวมซึ่งมีหน้าเดียว */
const titleTier = (title: string | null | undefined) => (!title ? undefined : title.startsWith('หมื่น') ? 'low' : title.startsWith('ขุน') ? 'mid' : 'high');

/** tag ภาพของคนที่ยังอยู่ในสถานะเกม ใช้ที่เดียวกันทั้งการ์ด หน้าต่างเหตุการณ์ และหน้าประวัติ — คนเดิมต้องได้ภาพเดิม */
function personTags(ctx: Ctx, c: Character): string[] {
  const node = ctx.state.familyNodes[c.familyNodeId];
  const day = c.deathDay ?? ctx.state.meta.day;
  return portraitArtTags({
    sex: c.sex, age: ageOf(ctx, c, day), topknotCut: c.topknotCutYear !== undefined,
    // ครองผ้าอยู่ใช้ภาพพระเสมอ ยศและชนชั้นเดิมไม่นับ (คนบวชหนึ่งพรรษายังเก็บชนชั้นเดิมไว้)
    ...(inRobe(c) && !isNovice(ctx, c) ? { estate: 'monk' as const, roles: ['monk'] } : { estate: c.social.estate, roles: node ? characterRoles(ctx, c, node) : [], rank: officeTier(ctx, c) ?? titleTier(c.social.title) }), year: yearOf(ctx, day),
    ...(node ? { look: lookOf(node) } : {}),
  });
}

/** ส่วนของการ์ดคนที่ญาติกับคนนอกใช้เหมือนกัน */
const cardOf = (ctx: Ctx, me: Character, c: Character) => ({
  portraitTags: personTags(ctx, c),
  feeling: ageOf(ctx, c) < 3 ? null : opinionWord(opinion(ctx, c.id, me.id)),
  care: careNeed(ctx, c),
});

/** ญาติเรียกกันว่าอะไร (มองจากผู้เล่น) — ไล่ตามผัง คนกลางที่ตายไปแล้วไม่ทำให้คนที่ยังอยู่หลุดหาย */
function kinTies(ctx: Ctx, me: Character): Map<Character, string> {
  const N = ctx.state.familyNodes;
  const out = new Map<Character, string>();
  const living = (n: FamilyNode | undefined) => { const c = n?.characterId ? ctx.state.characters[n.characterId] : undefined; return isAlive(c) ? c : undefined; };
  const nodes = (ids: ReadonlyArray<FamilyNode['id'] | null | undefined>) => ids.map((id) => (id ? N[id] : undefined)).filter((n): n is FamilyNode => !!n);
  const older = (c: Character) => c.birthDay < me.birthDay;
  const mine = N[me.familyNodeId];
  const grand = new Map<Character, string>();
  const uncles = new Map<Character, string>();
  for (const p of nodes([mine?.fatherId, mine?.motherId])) {
    const parent = living(p);
    if (parent) out.set(parent, p.sex === 'm' ? 'พ่อ' : 'แม่');
    for (const s of nodes(p.childIds)) {
      const sib = living(s);
      if (sib === me || s === mine || (sib && out.has(sib))) continue;
      if (sib) out.set(sib, `${older(sib) ? 'พี่' : 'น้อง'}${sib.sex === 'm' ? 'ชาย' : 'สาว'}`);
      // ลูกของพี่น้อง — สำคัญเมื่อพี่น้องขึ้นสืบต่อแทนพี่/น้องที่ตาย ลูกของผู้ตายกลายเป็นหลาน
      for (const k of nodes(s.childIds)) { const n = living(k); if (n) out.set(n, n.sex === 'm' ? 'หลานชาย' : 'หลานสาว'); }
    }
    // ฝ่ายพ่อ: ปู่ ย่า · ฝ่ายแม่: ตา ยาย
    for (const g of nodes([p.fatherId, p.motherId])) { const c = living(g); if (c) grand.set(c, p.sex === 'm' ? (g.sex === 'm' ? 'ปู่' : 'ย่า') : g.sex === 'm' ? 'ตา' : 'ยาย'); }
    // พี่น้องของพ่อแม่ — คู่ครองของเขาไม่ได้อยู่ในผัง
    for (const g of nodes([p.fatherId, p.motherId])) for (const u of nodes(g.childIds)) {
      const c = living(u);
      const word = c && c !== parent && uncleWord(ctx, me, c);
      if (word && c) uncles.set(c, word);
    }
  }
  for (const [g, tie] of grand) out.set(g, tie);
  for (const [u, word] of uncles) if (!out.has(u)) out.set(u, word);
  const spouse = livingSpouse(ctx, me);
  if (spouse) out.set(spouse, me.sex === 'm' ? 'เมีย' : 'ผัว');
  if (me.sex === 'm') for (const w of livingWives(ctx, me)) if (w.wifeRank === 'minor') out.set(w, w.social.estate === 'that' ? 'เมียบ่าว (เมียน้อย)' : 'เมียน้อย');
  const down = (from: FamilyNode | undefined, words: readonly string[]) => {
    for (const n of nodes(from?.childIds ?? [])) {
      const c = living(n);
      if (c) {
        out.set(c, `${words[0]}${c.sex === 'm' ? 'ชาย' : 'สาว'}`);
        const inLaw = words[0] === 'ลูก' ? livingSpouse(ctx, c) : undefined;
        if (inLaw) out.set(inLaw, c.sex === 'm' ? `ลูกสะใภ้ (เมีย${c.name})` : `ลูกเขย (ผัว${c.name})`);
      }
      if (words.length > 1) down(n, words.slice(1));
    }
  };
  down(mine, ['ลูก', 'หลาน', 'เหลน']);
  return out;
}

/** คำบนปุ่มและหัวหน้าต่างของสิ่งที่ทำกับคนนี้ได้ — ดูจากว่าเป็นอะไรกับผู้เล่นตอนนี้ */
export function interactionTitle(ctx: Ctx, me: Character, target: Character, tie = kinTies(ctx, me).get(target)): string {
  // ญาติที่มีเรือนของตัวเอง: ต้องไปหา หรืออยู่คนละเมืองก็ได้แต่ฝากของ
  if (kinHomeOf(ctx, target)) return placeOf(ctx, target) === placeOf(ctx, me) ? `ไปหา${target.name}` : `ฝากของถึง${target.name}`;
  if (tie) {
    if (/^(พ่อ|แม่|ปู่|ย่า|ตา|ยาย)$/.test(tie)) return `ปรนนิบัติ${target.name}`;
    if (/^(ลูกชาย|ลูกสาว|หลาน|เหลน|เมีย|ผัว)/.test(tie)) return `ดูแล${target.name}`;
  }
  return tie || (target.householdId && target.householdId === me.householdId) ? `คุยกับ${target.name}` : `ไปหา${target.name}`;
}

/** นิสัยที่เด่นของคนนี้เป็นคำ ไม่เกินสองข้อ */
function natureWords(ch: Character): string[] {
  const W: Array<[keyof Personality, string, string]> = [['boldness', 'ใจกล้า', 'ขี้กลัว'], ['agreeableness', 'ว่าง่าย', 'ดื้อ'], ['resilience', 'หนักแน่น', 'ใจอ่อนไหว'], ['pride', 'ทะนงตัว', 'ถ่อมตัว']];
  return W.map(([k, hi, lo]) => ({ d: Math.abs(ch.personality[k] - 0.5), w: ch.personality[k] > 0.5 ? hi : lo }))
    .filter((x) => x.d >= 0.12).sort((a, b) => b.d - a.d).slice(0, 2).map((x) => x.w);
}
const AT_TH = { army: 'ไปทัพ', temple: 'อยู่วัด', palace: 'อยู่ในวัง' } as const;
/** ตอนนี้อยู่ที่ไหน มองจากผู้เล่น */
const RAISED_TH: Record<Manner, string> = {
  kind: 'โตมาในเรือนที่พ่อแม่ใจดี', strict: 'โตมาในเรือนที่พ่อแม่เข้มงวด', distant: 'โตมาในเรือนที่พ่อแม่ลูกไม่ค่อยได้พูดกัน', easy: 'โตมาในเรือนที่พ่อแม่ปล่อยตามใจ',
};
const VISIT_TH: Record<Visits, string> = { often: 'ไปมาหาสู่กันบ่อย', feast: 'เจอกันตอนมีงาน', seldom: 'นานๆ จึงได้เจอกัน' };
/** เรือนของญาติรุ่นแรก: อยู่เมืองไหน ใกล้แค่ไหน เจอกันบ่อยไหม */
function kinHomeWord(ctx: Ctx, me: Character, home: KinHome): string {
  const near = placeOf(ctx, me) !== home.placeId ? `เรือนอยู่ที่${placeName(ctx, home.placeId)}` : home.distance === 'near' ? 'เรือนอยู่ละแวกเดียวกัน' : 'เรือนอยู่คนละตำบล';
  return `${near} ${VISIT_TH[home.visits]}`;
}
const placeWord = (ctx: Ctx, me: Character, c: Character): string => {
  const at = whereabouts(ctx, c);
  if (at !== 'home') return AT_TH[at];
  const home = kinHomeOf(ctx, c);
  if (home) return kinHomeWord(ctx, me, home);
  return c.householdId && c.householdId === me.householdId ? 'อยู่เรือนเดียวกัน' : 'อยู่คนละเรือน';
};
/** วิชาที่เก่งที่สุด — ไม่มีวิชาที่ถึง 5 คืน undefined */
function bestSkill(ch: Character, text: TextTable): string | undefined {
  const [k, v] = Object.entries(ch.skills).sort((a, b) => b[1] - a[1])[0] ?? [];
  return k && v! >= 5 ? `${SKILL_TH[k] ?? t(text, 'skill', k)} ${Math.round(v!)}` : undefined;
}

function closeness(f: number): string {
  return f < 0.25 ? 'รู้จักแค่หน้า' : f < 0.55 ? 'คุ้นเคย' : 'สนิทสนม';
}

/**
 * คำชาวบ้านเรื่องบ้านของคนที่อาจเป็นคู่: ลูกมาก/น้อย เลี้ยงยาก อายุยืน — เดาได้จากค่าที่ตกทอด แต่ไม่บอกตัวเลข
 * (คนสมัยนั้นไม่รู้จักพันธุกรรม บอกได้แค่สิ่งที่เห็นกับบ้านนั้น — PLAN 4d; ถ้อยคำเป็นของเกม ไม่ใช่คำจากเอกสาร)
 */
export function familyTalk(ctx: Ctx, c: Character): string {
  const at = ctx.content.balance.constitution.talkAt;
  const body = c.constitution ?? 0;
  const kids = c.fecundity ?? 0;
  const said = [
    kids >= at ? 'พี่น้องมาก' : kids <= -at ? 'มีลูกยาก' : '',
    body >= at ? 'คนแก่อยู่ยืน' : body <= -at ? 'เด็กเจ็บป่วยบ่อย' : '',
  ].filter(Boolean);
  return said.length ? `ว่ากันว่าบ้านนี้${said.join(' ')}` : '';
}

export function knownView(ctx: Ctx, text: TextTable): KnownPersonView[] {
  const me = must(ctx.state.characters[ctx.state.meta.playerCharacterId], 'player');
  const current = activeIntent(ctx, me.id);
  const kin: KnownPersonView[] = [...kinTies(ctx, me)].map(([c, tie]) => {
    const inHousehold = Boolean(c.householdId && c.householdId === me.householdId);
    return {
      id: c.id, nodeId: c.familyNodeId, name: c.name, age: ageOf(ctx, c), tie, kin: true, inHousehold,
      statuses: statusBadges(ctx, c, text), actLabel: interactionTitle(ctx, me, c, tie),
      detail: [placeWord(ctx, me, c), ...raiseNow(ctx, c).slice(0, c.office ? 0 : 1)].join(' · '),
      actions: [], focus: false, worry: worryText(ctx, c, text), ...cardOf(ctx, me, c),
    };
  });
  const helper = canServe(me) ? nobleFriend(ctx, me) : undefined;
  const locals: KnownPersonView[] = knownLocals(ctx, me)
    .sort((a, b) => familiarity(ctx, me.id, b.id) - familiarity(ctx, me.id, a.id))
    .map((c) => {
      const age = ageOf(ctx, c);
      const status = c.local!.wed ? 'ออกเรือนแล้ว' : isSingle(ctx, c) ? singleLabel(ctx, c.sex, age) : null;
      return {
        id: c.id, nodeId: c.familyNodeId, name: c.name, age,
        tie: me.betrothal?.toId === c.id ? 'คู่หมั้น' : me.eloped?.withId === c.id ? 'อยู่ด้วยกัน (ยังไม่ได้แต่ง)'
          : c.promise && ctx.state.characters[c.promise.toId] ? `คู่หมั้นของ${ctx.state.characters[c.promise.toId]!.name}`
            : relationStrength(ctx, me.id, c.id, 'friend') >= 0.5 ? 'เพื่อนสนิท' : 'คนรู้จัก',
        kin: false, inHousehold: false, actLabel: interactionTitle(ctx, me, c),
        statuses: [...(current?.targetId === c.id ? [{ label: `กำลัง${text[ctx.content.intents[current.kind]?.textKey ?? ''] ?? 'ผูกมิตร'}`, tone: 'good' as const }] : []), ...statusBadges(ctx, c, text)],
        detail: [localOrigin(ctx, c), DISTANCE_TH[c.local!.distance], status, closeness(familiarity(ctx, me.id, c.id)),
          c.sex !== me.sex && isSingle(ctx, c) && familiarity(ctx, me.id, c.id) >= 0.25 ? familyTalk(ctx, c) : null,
          c.id === helper?.id ? 'ช่วยพูดให้ในราชการ' : null].filter(Boolean).join(' · '),
        actions: Object.values(ctx.content.intents)
          // สิ่งที่กำลังทำกับคนนี้อยู่แล้วไม่ต้องมีปุ่มซ้ำ (เลิก/ดูความคืบหน้าที่แผงตัวละคร)
          .filter((def) => !targetProblem(ctx, def, me, c) && !(current?.targetId === c.id && current.kind === def.id))
          .map((def) => ({ kind: def.id, label: text[def.textKey] ?? def.id })),
        canBefriend: !current && !targetProblem(ctx, must(ctx.content.intents['befriend'], 'befriend'), me, c) && planIntent(ctx, 'befriend', me, c).some((a) => !a.unavailable),
        focus: c.id === current?.targetId || c.id === me.betrothal?.toId || c.id === me.eloped?.withId,
        ...cardOf(ctx, me, c),
      };
    });
  return [...kin, ...locals];
}

export function intentPlanView(ctx: Ctx, text: TextTable, targetId: string, kind: string): IntentPlanView {
  const me = must(ctx.state.characters[ctx.state.meta.playerCharacterId], 'player');
  const target = must(ctx.state.characters[targetId as Character['id']], 'คนนี้');
  const def = must(ctx.content.intents[kind], kind);
  const problem = targetProblem(ctx, def, me, target);
  if (problem) throw new Error(`ตอนนี้${text[def.textKey] ?? def.id}${target.name}ไม่ได้`);
  const cur = intentStatus(ctx, me);
  const trade = tradeOf(ctx, target)?.label.th ?? null;
  return {
    kind, targetId,
    title: `${text[def.textKey] ?? def.id}${target.name}`,
    text: [fill(text[`${def.textKey}.desc`] ?? '', { target: target.name }),
      def.target === 'befriend' && canServe(me) && nobleHouse(ctx, me, target) ? FRIEND_HELP_HINT : ''].filter(Boolean).join(' '),
    replaces: cur ? `จะเลิก${text[cur.def.textKey] ?? cur.def.id}${cur.target.name}ที่ทำอยู่ (คืบหน้า ${pct(cur.intent.progress)}%)` : undefined,
    approaches: planIntent(ctx, kind, me, target).map((p) => ({
      id: p.def.id,
      label: fill(text[p.def.textKey] ?? p.def.id, { target: target.name }),
      odds: pct(p.odds),
      months: p.months,
      factors: factorViews(text, p.factors, target),
      lifestyle: [lifestyleText(p.labor, p.monthlyCost, target, p.def.learnTrade ? trade : null), p.def.cost ? `ใช้เงิน ${p.def.cost} ตำลึง` : '']
        .filter(Boolean).join(' · '),
      unavailable: p.unavailable ? text[`intent.unavailable.${p.unavailable}`] ?? p.unavailable : undefined,
    })),
  };
}

const FAME_SOURCE: Record<PrestigeSource, string> = {
  post: 'ตำแหน่งของเรา', kin: 'ญาติ', funeral: 'งานศพ', deed: 'เรื่องที่เกิดและที่เลือกทำ', home: 'คนในเรือน', house: 'เรือน',
  skill: 'วิชาและมรดกตระกูล', purge: 'ถูกริบราชบาตร', legacy: 'ใช้จารึกมรดก', decay: 'เปลี่ยนรุ่น',
};
/** แต้มเล็กบอกสองตำแหน่ง ("+0.06") แต้มใหญ่บอกหนึ่งตำแหน่ง */
const fameAmount = (n: number): string => `${n < 0 ? '−' : '+'}${+Math.abs(n).toFixed(Math.abs(n) < 0.95 ? 2 : 1)}`;
const fameLine = (text: string, n: number): FameLine => ({ text, amount: fameAmount(n), tone: n < 0 ? 'bad' : 'good' });

function fameView(ctx: Ctx, dyn: Dynasty, me: Character | undefined, text: TextTable): FameView {
  const B = ctx.content.balance.kinPrestige;
  const year = yearOf(ctx, ctx.state.meta.day);
  const log = dyn.prestigeLog;
  const shown = (log?.recent ?? []).filter((r) => Math.abs(r.amount) >= 0.005);
  const said = (r: PrestigeEntry) => r.what ?? text[`${ctx.content.events[r.event!]?.textKey}.title`] ?? FAME_SOURCE[r.source];
  return {
    year: log?.year?.at === year && Math.abs(log.year.sum) >= 0.005 ? fameAmount(log.year.sum) : null,
    thisYear: shown.filter((r) => r.year === year).map((r) => fameLine(said(r), r.amount)),
    kin: isAlive(me) ? kinRows(ctx, me).map((r) => ({
      text: `${kinName(ctx, me, r.ch)} ${r.post}`, ...(r.perYear ? { amount: `ปีละ ${fameAmount(r.perYear)}`, tone: 'good' as const } : { amount: officeRank(ctx, r.ch) ? 'ไม่ได้นับ' : 'ยังไม่มีบารมีให้', tone: 'info' as const }),
    })) : [],
    kinNote: `นับ ${B.top} คนที่ตำแหน่งสูงและเป็นญาติใกล้ที่สุด รวมไม่เกินปีละ ${B.cap}${dyn.prestige > B.halfAbove ? ` · บารมีเกิน ${B.halfAbove} แล้ว ได้ครึ่งเดียว` : ''} · ใครทำผิดในราชการ ตระกูลเสียหน้าด้วย`,
    since: log?.since ?? null,
    sums: Object.entries(log?.sum ?? {}).filter(([, n]) => Math.abs(n) >= 0.005).sort((a, b) => b[1] - a[1]).map(([k, n]) => fameLine(FAME_SOURCE[k as PrestigeSource], n)),
    past: shown.filter((r) => r.year < year).map((r) => fameLine(`พ.ศ. ${r.year} ${said(r)}`, r.amount)),
    decay: `จะลด ${Math.round(prestigeDecay(ctx, dyn) * 100)}% เมื่อเปลี่ยนรุ่น`,
  };
}

export function dynastyView(ctx: Ctx, text: TextTable = {}): DynastyView {
  const dyn = must(ctx.state.dynasties[ctx.state.meta.playerDynastyId], 'dynasty');
  const player = ctx.state.characters[ctx.state.meta.playerCharacterId];
  const isHead = Boolean(player && dyn.headNodeId === player.familyNodeId);
  const cost = legacyCost(dyn);
  return {
    name: dyn.name,
    ...(dyn.surname ? { surname: dyn.surname } : {}),
    prestige: Math.round(dyn.prestige * 10) / 10,
    fame: fameView(ctx, dyn, player, text),
    taboos: dyn.taboos.map((t) => `${t.kind === 'ban' ? 'ห้าม' : 'พิธีเกี่ยวกับ'}${ctx.tags.label(t.target)} (${Math.round(t.strength * 100)}%)`),
    legends: dyn.legendIds.map((id) => ctx.state.legends[id]).filter((l) => !!l).map((l) => ({
      text: renderLegend(ctx, l!, 'current'),
      // ภาพตำนานวาดตามฉบับที่เล่ากัน (สนามรบ ไม่ใช่โรงครัว) — art/README.md ข้อ 2
      artTags: ['legend:any', ...ctx.tags.expand(Object.values(l!.current.slots)), ...l!.current.supernatural],
    })),
    livingMembers: Object.values(ctx.state.characters).filter((c) => c.dynastyId === dyn.id && isAlive(c)).length,
    familyNodes: Object.keys(ctx.state.familyNodes).length,
    isHead,
    nextLegacyCost: cost,
    legacies: LEGACY_TRACKS.map((tr) => {
      const level = legacyLevel(ctx, player, tr.id);
      return {
        id: tr.id,
        name: tr.name,
        desc: tr.desc,
        level,
        canUnlock: isHead && level < tr.steps.length && dyn.prestige >= cost,
        steps: tr.steps.map((s, idx) => ({
          tier: idx + 1,
          name: s.name,
          desc: s.desc,
          unlocked: idx < level,
        })),
      };
    }),
  };
}

/** ช่องพิมพ์ชื่อของ event ตั้งชื่อ — เด็กอยู่ใน role 'child' */
function nameInput(ctx: Ctx, p: PreparedEvent): { default: string; label: string } | undefined {
  const kid = p.instance.bindings.child ? ctx.state.characters[p.instance.bindings.child] : undefined;
  if (!kid) return undefined;
  return { default: kid.name, label: `ชื่อ${kid.sex === 'm' ? 'เด็กชาย' : 'เด็กหญิง'}` };
}

type Effects = PreparedEvent['options'][number]['effects'];
const signed = (n: number): string => `${n > 0 ? '+' : '−'}${+Math.abs(n).toFixed(1)}`;
const trackName = (id: SkillTrackId): string => SKILL_TRACKS.find((t) => t.id === id)!.name;

const fx = (icon: EventEffect['icon'], text: string, tone: EventEffect['tone'] = 'info', chance?: number): EventEffect =>
  ({ icon, text, tone, ...(chance === undefined ? {} : { chance: Math.round(chance * 100) }) });
/** ผลที่ตกกับตัวผู้เล่นเอง → ชี้ไปที่แถวสภาพที่เกี่ยว */
const onSelf = (row: VitalRow['id'], e: EventEffect): EventEffect => ({ ...e, row });
const goodIf = (up: boolean) => (up ? 'good' : 'bad');

/** ข้อความเดียวกับชิ้นผล ใช้ตรวจในเทสต์และเป็นคำใบ้บรรทัดเดียว */
export const effectText = (e: EventEffect): string =>
  `${e.text}${e.chance === undefined ? '' : ` (ราว ${e.chance}%)`}${e.fail?.length ? ` — ถ้าพลาด: ${e.fail.map(effectText).join(' · ')}` : ''}`;
const once = (list: EventEffect[]) => list.filter((e, i) => list.findIndex((x) => effectText(x) === effectText(e)) === i);

/** คำใบ้ที่เขียนไว้เป็นประโยค (งานแต่ง ราชการ การเดินทาง) → แยกเป็นชิ้นตาม " · " */
function written(icon: EventEffect['icon'], hint: string): EventEffect[] {
  return hint.split(' · ').filter(Boolean).map((part) => {
    const risky = /^(.*) \(ราว (\d+)%\)$/.exec(part);
    if (risky) return fx('risk', risky[1]!, 'warn', Number(risky[2]) / 100);
    if (/^(เสีย|จ่าย|ริบทรัพย์|คืนขันหมาก|ขันหมาก|สินสอด|ค่าปรับ|เบี้ยบำนาญ)/.test(part)) return onSelf('money', fx('money', part));
    const bad = /^(ถูกถอด|ลดเป็น|ความผิดครั้ง|กลับเข้ารับราชการไม่ได้|ไม่มีรายได้|บารมีตระกูล −|พ่อแม่ทั้งสองฝ่ายโกรธ)/.test(part);
    const f = fx(/^บารมีตระกูล/.test(part) ? 'legacy' : icon, part, bad ? 'bad' : /^(บารมีตระกูล \+|เป็น)/.test(part) ? 'good' : 'info');
    return f.icon === 'office' ? onSelf('office', f) : f;
  });
}

/** ผลต่อความตั้งใจจะเกิดจริงไหม — เงื่อนไขเดียวกับตอนใช้ผล (events.ts `case 'intent'`) ไม่มีความตั้งใจกับคนนี้ก็ไม่บอกว่ามีหวัง */
function hasIntent(ctx: Ctx, p: PreparedEvent, e: Extract<Effects[number], { op: 'intent' }>): boolean {
  const i = Object.values(ctx.state.intents).find((x) => x.actorId === p.instance.bindings[e.role]);
  return !!i && (!e.with || i.targetId === p.instance.bindings[e.with]);
}

/**
 * ผลคร่าวๆ ที่ตัวละครเดาได้ก่อนเลือก
 *  ราชการ: เงิน ความโปรดปราน บุญบาป — ไม่บอกตัวเลขความโปรดปราน (เดาใจนายได้แค่คร่าวๆ)
 *  เรื่องในบ้าน: ใจต่อผู้ใหญ่ ความหนักใจ บุญบาป หน้าตาของตระกูล — priced: ข้อความตัวเลือกบอกราคาแล้ว จึงไม่บอกเงินซ้ำ
 */
function effectList(ctx: Ctx, p: PreparedEvent, effects: Effects, vars: Record<string, string>, text: TextTable, priced: boolean, tellsGain: boolean): EventEffect[] {
  const skills = skillEffects(ctx, p.actor, effects, vars, text);
  if (!p.def.id.startsWith('career.') && !p.def.id.startsWith('husband.')) {
    // ของกำนัลตามศักดินา → เป็นจำนวนเงินจริง
    effects = effects.map((e) => (e.op === 'wealth' && e.role === 'actor' && e.perSakdina
      ? { ...e, delta: Math.round((e.delta ?? 0) + e.perSakdina * p.actor.social.sakdina), perSakdina: undefined } : e));
    effects = effects.filter((e) => e.op !== 'intent' || hasIntent(ctx, p, e));
    const duty = ['festival.', 'intent.', 'war.', 'war2336.march', 'riot2391.'].some((prefix) => p.def.id.startsWith(prefix));
    // ทางมืดและงานหาเงินยามสงคราม: ราคาอยู่ในข้อความแล้ว แต่ 'ได้เท่าไร' ยังไม่ได้บอก
    const dark = /^(dark\.|scheme\.|cloth2486|flood2485)/.test(p.def.id) ? darkEffects(effects, vars) : [];
    const gain = effects.flatMap((e) => (e.op === 'wealth' && e.role === 'actor' && (e.delta ?? 0) > 0 && !tellsGain
      ? [onSelf('money', fx('money', `${priced ? 'ได้กำไร' : 'ได้เงิน'} ${+e.delta!.toFixed(1)} ตำลึง`, 'good'))] : []));
    // พระไม่มีคนในเรือนให้พาไป ป้าย "คนเดียว" จึงขัดกับบทที่ไปกับพระรูปอื่น
    const seen = everydayEffects(effects, vars, duty || !priced, !!p.actor.office, duty, !!p.def.nodes).filter((x) => !(x.text === 'คนเดียว' && inRobe(p.actor)));
    return [...skills, ...gain, ...dark, ...seen]; // วิชาก่อน — เป็นผลหลักของตัวเลือกฝึก
  }
  const out: EventEffect[] = [];
  for (const e of effects) {
    if (e.op === 'followUp') {
      out.push(fx('secret', 'อาจมีคนรู้', 'warn'));
      continue;
    }
    const ch = ctx.state.characters[p.instance.bindings[e.role] ?? ('' as Character['id'])];
    if (e.op === 'wealth' && ch) {
      const d = Math.round((e.delta ?? 0) + (e.perSakdina ?? 0) * ch.social.sakdina * (e.perOffence ? offenceMultiple(ch) : 1));
      if (e.perOffence && ch.offences) out.push(fx('chain', `ความผิดครั้งที่ ${ch.offences}`, 'bad'));
      if (d && !(priced && d < 0 && ch === p.actor)) {
        const f = fx('money', `${ch === p.actor ? '' : ch.name}${d > 0 ? 'ได้' : 'เสีย'} ${Math.abs(d)} ตำลึง`, goodIf(d > 0));
        out.push(ch === p.actor ? onSelf('money', f) : f);
      }
    }
    if (e.op === 'favor' && Math.abs(e.delta) >= 0.05) {
      const f = fx('office', e.delta > 0 ? 'เป็นที่พอใจ' : 'ถูกมองไม่ดี', goodIf(e.delta > 0));
      out.push(ch === p.actor ? onSelf('office', f) : f);
    }
    if (e.op === 'merit' && e.delta) out.push(fx('merit', e.delta > 0 ? 'ได้บุญ' : 'เป็นบาป', goodIf(e.delta > 0)));
    if (e.op === 'career' && ch && ch !== p.actor && (e.action === 'demote' || e.action === 'remove') && kinNear(ctx, p.actor, ch)) out.push(fx('legacy', 'ตระกูลเสียหน้า', 'bad'));
    out.push(...bigEffects(e));
  }
  return [...out, ...skills, ...feelings(effects, vars)];
}

/** เรื่องใหญ่ที่บอกเหมือนกันทั้งในราชการและในบ้าน */
function bigEffects(e: Effects[number]): EventEffect[] {
  if (e.op === 'freeSlaves') return [fx('chain', 'ทาสทั้งเรือนเป็นไทวันนี้')];
  if (e.op === 'campaign' && e.action === 'forfeit') return [fx('chain', 'ถูกริบเงินครึ่งหนึ่งกับบ่าว ลูกชายเข้ารับราชการไม่ได้', 'bad')];
  if (e.op === 'draft') return [fx('war', 'เป็นทหารประจำการ 2 ปี ไม่ได้อยู่เรือน', 'warn')];
  if (e.op === 'surname') return [fx('letter', 'ใช้ทั้งตระกูล เปลี่ยนภายหลังไม่ได้')];
  return [];
}

/** ใจ ความสัมพันธ์ และแผลของตัวเลือกที่คำใบ้หลักพูดแต่เรื่องงานหรือราคา (ราชการ งานแต่ง ฯลฯ) — ไม่อย่างนั้นผู้เล่นจะไม่รู้ว่ามี */
function feelings(effects: Effects, vars: Record<string, string>): EventEffect[] {
  return everydayEffects(effects.filter((e) => ['stress', 'relation', 'bond', 'prestige', 'wound', 'ill'].includes(e.op)), vars);
}

/** ใจของคนอื่น: หนักใจ และผูกพันกับผู้เล่นมากขึ้นหรือน้อยลง — บอกเฉพาะคนที่เรื่องหรือตัวเลือกเอ่ยชื่อแล้ว (said = ข้อความก่อนเติมชื่อ) */
function othersFeel(effects: Effects, vars: Record<string, string>, said: string): EventEffect[] {
  return effects.flatMap((e) => (e.op === 'stress' && !['actor', 'target'].includes(e.role) && Math.abs(e.delta ?? 0) >= 0.05 && said.includes(`{${e.role}}`)
    ? [fx('mind', `${vars[e.role] ?? e.role}${e.delta! > 0 ? 'หนักใจ' : 'สบายใจขึ้น'}`, goodIf(e.delta! < 0))]
    : e.op === 'bond' && e.role !== 'actor' && e.toward === 'actor' && e.affection && said.includes(`{${e.role}}`)
    ? [fx('talk', `${vars[e.role] ?? e.role}${e.affection > 0 ? 'ผูกพันกับเรามากขึ้น' : 'น้อยใจเรา'}`, goodIf(e.affection > 0))] : []));
}

/**
 * ได้ฝึกวิชา: "ได้ฝึกเพลงมวยและเพลงอาวุธ" / "{child}ได้ฝึกงานบุญ" — ไม่บอกตัวเลขของทักษะ (ตัวละครรู้แค่ว่าได้ฝึก)
 * ความชำนาญของสายวิชาบอกเป็นตัวเลขที่จะได้จริง เพราะผู้เล่นเห็นหลอดเป็นตัวเลขอยู่แล้ว
 * วิชาที่ไม่มีชื่อให้ผู้เล่นอ่าน (เช่น stoicism) ไม่บอก
 */
function skillEffects(ctx: Ctx, me: Character, effects: Effects, vars: Record<string, string>, text: TextTable): EventEffect[] {
  const out: EventEffect[] = [];
  for (const e of effects) {
    if (e.op === 'train') {
      const d = trainGain(ctx, me, e.track, e.delta);
      if (d) out.push(fx('skill', `ความชำนาญสาย${trackName(e.track)} ${signed(d)}`, goodIf(d > 0)));
      continue;
    }
    if ((e.op !== 'skill' || e.delta <= 0) && e.op !== 'teach') continue;
    const label = ctx.content.chores.skillLabels[e.skill] ?? text[`skill.${e.skill}`];
    const teaches = e.op === 'teach' && e.role !== 'actor' && !e.manual && (e.teacher ?? 'actor') === 'actor';
    const xp = e.op === 'skill' && e.role === 'actor' ? practiceGain(ctx, me, trackOfSkill(e.skill), e.delta)
      : teaches ? practiceGain(ctx, me, trackOfSkill(e.skill), ctx.content.balance.skills.practiceAct) : 0;
    if (label) out.push(fx('skill', `${e.role === 'actor' ? '' : (vars[e.role] ?? e.role)}ได้ฝึก${label}${xp ? ` (${teaches ? 'ความชำนาญของเรา' : 'ความชำนาญ'} ${signed(xp)})` : ''}`, 'good'));
  }
  return once(out);
}

/** สิ่งที่ผู้เล่นควรรู้ก่อนเลือกทางมืด: เงินที่ได้ คนที่อาจตาย และความลับที่ติดตัว */
function darkEffects(effects: Effects, vars: Record<string, string>): EventEffect[] {
  const out: EventEffect[] = [];
  for (const e of effects) {
    if (e.op === 'kill' && e.role !== 'actor') out.push(fx('death', `${vars[e.role] ?? e.role}${e.chance === undefined ? 'ตาย' : 'อาจตาย'}`, 'bad', e.chance));
    if (e.op === 'mark' && e.key === 'dark:secret') out.push(fx('secret', 'มีความลับติดตัว วันหลังอาจถูกขู่', 'warn'));
    if (e.op === 'feud') out.push(fx('risk', 'อาจมีคนตามล้างแค้น', 'warn'));
  }
  return out;
}

/** peer: บทสนทนาของคนรุ่นเดียวกัน — ไม่ใช่ผู้ใหญ่เอ็นดูเด็ก · showCost: บอกเงินที่เสียด้วย (ข้อความตัวเลือกไม่ได้บอกราคา) · duty: เสียความโปรดปรานเพราะทิ้งราชการไปทำเรื่องนี้ */
const CLOISTER_FX = { discipline: ['วัตรเคร่งขึ้น', 'วัตรหย่อนลง'], learning: ['รู้มากขึ้น', 'ห่างการเรียน'], following: ['คนนับถือขึ้น', 'คนห่างไป'] } as const;
function everydayEffects(effects: Effects, vars: Record<string, string>, showCost = false, hasOffice = true, duty = false, peer = false): EventEffect[] {
  const out: EventEffect[] = [];
  const say = (icon: EventEffect['icon'], text: string, tone?: EventEffect['tone'], chance?: number) => out.push(fx(icon, text, tone, chance));
  const self = (row: VitalRow['id'], icon: EventEffect['icon'], text: string, tone?: EventEffect['tone'], chance?: number) => out.push(onSelf(row, fx(icon, text, tone, chance)));
  // คนที่ไม่มีในเรื่องรอบนี้ (เช่น ไม่มีผู้ใหญ่เหลือ) ไม่มีผลอะไรให้บอก
  const absent = (role: unknown) => typeof role === 'string' && role !== 'actor' && vars[role] === undefined;
  for (const e of effects) {
    if ((e.op === 'bond' || e.op === 'relation') && (absent(e.role) || absent(e.toward))) continue;
    if (showCost && e.op === 'wealth' && e.role === 'actor' && (e.delta ?? 0) < 0) self('money', 'money', `เสียเงิน ${+Math.abs(e.delta!).toFixed(1)} ตำลึง`, 'bad');
    if (e.op === 'bond' && e.role === 'actor') {
      const to = vars[e.toward] ?? e.toward;
      if (e.affection) say('talk', e.affection > 0 ? `สนิทกับ${to}ขึ้น` : `ห่างเหิน${to}`, goodIf(e.affection > 0));
      if (e.awe && e.awe > 0) say('talk', `เกรง${to}ขึ้น`);
    }
    if (e.op === 'wound' && e.role === 'actor') self('body', 'wound', e.severity[1] >= 0.3 ? 'เจ็บหนัก' : 'เจ็บตัว', 'bad');
    if (e.op === 'ill' && e.role === 'actor') self('body', 'ill', 'ล้มป่วย', 'bad');
    if (e.op === 'kill' && e.role === 'actor' && e.cause === 'situation:execution') self('body', 'death', 'ถูกประหาร', 'bad', e.chance);
    if (e.op === 'stress' && e.role === 'target' && (e.delta ?? 0) > 0) say('mind', `${vars[e.role] ?? e.role}หนักใจ`, 'bad');
    if (e.op === 'intent') {
      if (e.end) self('aim', 'aim', 'เลิกเรื่องที่ตั้งใจไว้', 'info');
      if (e.progress) self('aim', 'aim', e.progress > 0 ? 'เรื่องที่ตั้งใจคืบหน้า' : 'เรื่องที่ตั้งใจถอยหลัง', goodIf(e.progress > 0));
      if (e.odds) self('aim', 'aim', e.odds > 0 ? 'มีหวังสำเร็จมากขึ้น' : 'มีหวังสำเร็จน้อยลง', goodIf(e.odds > 0));
    }
    if (e.op === 'cloister' && Math.abs(e.delta) >= 0.04) say('aim', CLOISTER_FX[e.value][e.delta > 0 ? 0 : 1], goodIf(e.delta > 0));
    if (e.op === 'goal') self('aim', 'aim', e.action === 'push' ? 'มีหวังมากขึ้น' : e.action === 'drop' ? 'เลิกเป้าหมายนี้' : 'รู้ผลอีกครั้งปีหน้า', e.action === 'push' ? 'good' : 'info');
    // คนอื่นรู้สึกต่อเรา: "{rival}ไม่พอใจ" / "{patron}เอ็นดู"
    if (e.op === 'relation' && e.role !== 'actor' && e.toward === 'actor' && e.delta) {
      const who = vars[e.role] ?? e.role;
      if (e.kind === 'grudge' || e.kind === 'rival') say('talk', e.delta > 0 ? `${who}ไม่พอใจ` : `${who}หายเคือง`, goodIf(e.delta < 0));
      else if (peer && (e.kind === 'friend' || e.kind === 'gratitude')) say('talk', e.kind === 'gratitude' ? `${who}เห็นน้ำใจ` : `${who}สนิทใจขึ้น`, goodIf(e.delta > 0));
      else if (e.kind === 'friend' || e.kind === 'gratitude' || e.kind === 'affection') say('talk', e.delta > 0 ? `${who}เอ็นดู` : `${who}ห่างเหิน`, goodIf(e.delta > 0));
    }
    if (e.op === 'relation' && e.role === 'actor' && (e.kind === 'grudge' || e.kind === 'rival')) {
      if ((e.delta ?? 0) < 0) say('talk', `หายเคือง${vars[e.toward] ?? e.toward}`, 'good');
      else say('talk', `ไม่ชอบหน้า${vars[e.toward] ?? e.toward}`, 'bad');
      continue;
    }
    if (e.op === 'relation' && e.role === 'actor' && e.kind === 'patron') {
      // ความผูกพันกับผู้ใหญ่ลดลง (เช่น ทูลขออภัยโทษแล้วไม่โปรด) — ไม่ใช่ได้เป็นคนของท่าน
      const down = (e.delta ?? 0) < 0;
      say('talk', down ? `${vars[e.toward] ?? e.toward}ไม่ค่อยอยากช่วยเหมือนก่อน` : `เป็นคนของ${vars[e.toward] ?? e.toward}`, goodIf(!down));
      continue;
    }
    if (e.op === 'relation' && e.role === 'actor') {
      const to = vars[e.toward] ?? e.toward;
      const up = Math.max(e.atLeast ?? 0, e.delta ?? 0);
      if ((e.delta ?? 0) < 0) say('talk', `ห่างเหิน${to}`, 'bad');
      else if (up >= 0.3 || (e.delta ?? 0) >= 0.1) say('talk', `สนิทกับ${to}ขึ้น`, 'good');
      else if (up > 0) say('talk', `รู้จัก${to}`, 'good');
    }
    if (e.op === 'stress' && e.role === 'actor' && e.delta) self('mind', 'mind', e.delta > 0 ? 'หนักใจขึ้น' : 'สบายใจขึ้น', goodIf(e.delta < 0));
    if (e.op === 'merit' && e.delta) say('merit', e.delta > 0 ? 'ได้บุญ' : 'เป็นบาป', goodIf(e.delta > 0));
    if (e.op === 'career' && e.action === 'absolve' && e.role === 'kinsman') say('people', `${vars[e.role] ?? 'เขา'}พ้นโทษ`, 'good');
    if (e.op === 'adopt') say('baby', 'มีลูกบุญธรรมเป็นผู้สืบตระกูล', 'good');
    if (e.op === 'career' && e.action === 'dismiss') self('office', 'office', 'พ้นจากราชการ', 'bad');
    out.push(...bigEffects(e));
    if (e.op === 'war' && e.action === 'prep' && e.delta > 0) say('war', 'รับมือศึกได้ดีขึ้น', 'good');
    if (e.op === 'war' && e.action === 'bury') say('money', 'ฝังเงินทองไว้ (ใช้ไม่ได้จนกว่าศึกจะผ่าน)');
    if (e.op === 'war' && e.action === 'stay') say('city', 'อยู่ในกรุง');
    if (e.op === 'war' && e.action === 'taksin') say('boat', 'ออกจากกรุงไปกับพระยาตาก');
    if (e.op === 'war' && e.action === 'leave') {
      say('boat', e.dir === 'east' ? 'ไปทางตะวันออก' : e.dir === 'camp' ? 'ยอมแพ้ที่ค่ายพม่า (รอดชีวิตง่ายแต่มักถูกกวาดต้อน)' : 'เข้าป่าทางตะวันตก');
      say('people', e.party === 'all' ? 'ทั้งเรือน' : e.party === 'nuclear' ? 'คนใกล้ชิด' : 'คนเดียว');
    }
    // ความโปรดปราน (เฉพาะคนมีตำแหน่ง ไม่บอกตัวเลข — แบบเดียวกับ event ราชการ): งานบุญ/ศึกที่เสียความโปรดปรานคือทิ้งราชการ
    if (hasOffice && e.op === 'favor' && Math.abs(e.delta) >= 0.05) self('office', 'office', e.delta > 0 ? 'เป็นที่พอใจ' : duty ? 'ถูกมองว่าทิ้งราชการ' : 'ถูกมองไม่ดี', goodIf(e.delta > 0));
    if (e.op === 'prestige' && e.delta) say('legacy', e.delta > 0 ? 'ตระกูลได้หน้า' : 'ตระกูลเสียหน้า', goodIf(e.delta > 0));
  }
  return once(out);
}

/**
 * ข้อความของ event ที่ผู้ใหญ่ (ADULT_AGE ขึ้นไป) อ่านแล้วไม่ขัด — งานบุญเขียนจากสายตาเด็กที่ตามผู้ใหญ่ไป
 * ใส่ `<key>.adult` ไว้ข้างกันใน text.th.json แล้วระบบเลือกให้ (ไม่มี = ใช้ข้อความเดิม)
 */
const ADULT_AGE = 20;
function ageKey(ctx: Ctx, p: PreparedEvent, key: string, text: TextTable): string {
  return ageOf(ctx, p.actor) >= ADULT_AGE && text[`${key}.adult`] ? `${key}.adult` : key;
}

/** ตัวเลือกเสี่ยง: "อาจถูกจับได้ (ราว 40%)" แล้วตามด้วยผลถ้าพลาด */
function riskEffects(ctx: Ctx, p: PreparedEvent, o: PreparedEvent['options'][number], text: TextTable, vars: Record<string, string>, said: string): EventEffect[] {
  if (!o.risk) return [];
  const who = (role: string) => ctx.state.characters[p.instance.bindings[role] ?? ('' as Character['id'])];
  const chance = Math.round(riskChance(ctx, p.actor, o.risk, who) * 20) / 20; // ปัดทีละ 5% — เดาได้แค่คร่าวๆ
  const fail = o.params?.harm ? [fx('risk', o.params.harm, 'bad')] : [...raisedWifeEffects(ctx, p, o.risk.fail.effects), ...everydayEffects(o.risk.fail.effects.filter((e) => (e.op !== 'war' || e.action !== 'leave') && (e.op !== 'intent' || hasIntent(ctx, p, e))), vars, true, true, false, !!p.def.nodes), ...othersFeel(o.risk.fail.effects, vars, said), ...skillEffects(ctx, p.actor, o.risk.fail.effects, vars, text)];
  const tired = isHeavy(p.actor) ? ' (ใจหนักอยู่ จึงพลาดง่ายขึ้น)' : '';
  return [{ ...fx('risk', `${fill(text[ageKey(ctx, p, o.risk.hintKey, text)] ?? o.risk.hintKey, { ...vars, ...o.params })}${tired}`, 'warn', chance), ...(fail.length ? { fail } : {}) }];
}

/** ชื่อคนในแต่ละ role (พ่อแม่ของ actor เรียกแบบลูก) และตัวแปรของ event — ใช้เติมข้อความ event และบรรทัดผลของตัวเลือก */
/** ขั้นปีของช่องคำ: `era.light@2425` ทับคำของช่วงตั้งแต่ปีนั้น — ของใช้ไม่ได้เปลี่ยนตรงวันเปลี่ยนช่วง */
const stepsOf = new WeakMap<TextTable, Map<string, Array<[number, string]>>>();
export function eraWord(text: TextTable, key: string, year: number): string {
  let all = stepsOf.get(text);
  if (!all) {
    stepsOf.set(text, all = new Map());
    for (const k in text) {
      const m = /^(.+)@(\d{4})$/.exec(k);
      if (m) all.set(m[1]!, [...(all.get(m[1]!) ?? []), [Number(m[2]), text[k]!] as [number, string]].sort((a, b) => a[0] - b[0]));
    }
  }
  const base = text[`${key}.${periodOf(year)}`] ?? '';
  return all.get(key)?.reduce((word, [from, w]) => (year >= from ? w : word), base) ?? base;
}

export function eventVars(ctx: Ctx, p: PreparedEvent, text: TextTable): Record<string, string> {
  const vars: Record<string, string> = {};
  // ช่องคำตามยุค (def.slots) — ยุคของวันที่เรื่องเกิด
  for (const [slot, key] of Object.entries(p.def.slots ?? {})) vars[slot] = eraWord(text, key, yearOf(ctx, p.instance.day));
  const actorNode = ctx.state.familyNodes[p.actor.familyNodeId];
  // ญาติที่ตาย หรือญาติในราชการ: คำเรียกมากับ event (tie) — "เมีย(บัว)"
  const tie = p.instance.vars['tie'] ? ctx.tags.label(p.instance.vars['tie']) : '';
  for (const [role, id] of Object.entries(p.instance.bindings)) {
    const ch = ctx.state.characters[id];
    // เรียกพ่อแม่ตามที่ลูกเรียก ชื่ออยู่ในวงเล็บ: "แม่(แย้ม)" ไม่ใช่ "แย้ม"
    const kin = ch && (ch.familyNodeId === actorNode?.motherId ? 'แม่' : ch.familyNodeId === actorNode?.fatherId ? 'พ่อ' : role === 'deceased' || role === 'kinsman' ? tie : '');
    vars[role] = !ch ? role : kin ? `${kin}(${ch.name})` : ch.name;
  }
  // ตัวแปรส่วนใหญ่เป็น tag → ชื่อไทย; บาง event ส่งข้อความมาตรงๆ (ตำนานที่เล่ากับเรื่องจริง)
  for (const [k, v] of Object.entries(p.instance.vars)) vars[k] = ctx.tags.def(v) ? ctx.tags.label(v) : v;
  return vars;
}

/** หัวเรื่อง — ฉบับของ texts มีหัวของตัวเองได้ (<key>.title) */
/** บทที่เปิดเรื่อง — ในบทสนทนา textKey เปลี่ยนไปตามคำตอบ */
const openingKey = (p: PreparedEvent): string | undefined => p.instance.said?.[0]?.told ?? p.instance.textKey;
const titleOf = (p: PreparedEvent, text: TextTable): string =>
  (openingKey(p) && text[`${openingKey(p)}.title`]) || (text[`${p.def.textKey}.title`] ?? p.def.id);

/**
 * event ที่มาซ้ำทุกปี (งานบุญ) มีข้อความหลายแบบ: key, key.v2, key.v3… — เลือกตาม id ของ event แล้วใช้ฉบับผู้ใหญ่ของแบบนั้นถ้ามี (key.v2.adult)
 * ครั้งเดียวกันได้ข้อความเดิมเสมอ (โหลดเซฟแล้วไม่เปลี่ยน)
 */
function variantKey(ctx: Ctx, p: PreparedEvent, text: TextTable): string {
  if (p.instance.node !== undefined) return p.instance.textKey ?? p.def.textKey; // บทสนทนา: คำตอบล่าสุด
  // ระบบที่สร้างเรื่องเลือกแบบข้อความตามสถานะจริงมาแล้ว (vars.tell)
  const told = `${p.def.textKey}.${p.instance.vars['tell'] ?? ''}`;
  if (text[told]) return told;
  // เรื่องที่มี texts: ฉบับถูกเลือกไว้ตอนเตรียมแล้ว (events.ts tellingOf) · เซฟเก่าที่ค้างอยู่ไม่มี = บทกลาง
  if (p.def.texts) return ageKey(ctx, p, p.instance.textKey ?? p.def.textKey, text);
  const keys = [p.def.textKey];
  for (let i = 2; text[`${p.def.textKey}.v${i}`]; i++) keys.push(`${p.def.textKey}.v${i}`);
  let h = 0;
  for (const c of p.instance.id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return ageKey(ctx, p, keys[h % keys.length]!, text);
}

/** งานบุญที่ทำตามนิสัย: "วันพระ — ตามผู้ใหญ่ไปวัด… (ตามเคย)" ตามด้วยผลของตัวเลือกเสี่ยงและบรรทัดจาก effect */
export function habitLines(ctx: Ctx, p: PreparedEvent, report: EventReport, text: TextTable, usual = true): string[] {
  const vars = eventVars(ctx, p, text);
  const opt = p.options.find((o) => o.id === report.optionId);
  const did = opt ? fill(text[ageKey(ctx, p, opt.textKey, text)] ?? opt.textKey, { ...vars, ...opt.params }) : report.optionId;
  const lines = [`${titleOf(p, text)} — ${did}${usual ? ' (ตามเคย)' : ''}`];
  if (report.outcome?.textKey) lines.push(outcomeLine(ctx, p, report.outcome.textKey, text));
  return [...lines, ...report.notes];
}

/** บรรทัดในบันทึกที่บอกว่าตัวเลือกเสี่ยงสำเร็จหรือพลาด */
export function outcomeLine(ctx: Ctx, p: PreparedEvent, textKey: string, text: TextTable): string {
  return fill(text[ageKey(ctx, p, textKey, text)] ?? textKey, { ...eventVars(ctx, p, text), ...p.options.find((o) => o.id === p.instance.optionId)?.params });
}

/** ตัวเลือกที่เป็นขั้นตอนแต่งงาน → บอกราคาและโอกาสไว้ก่อนเลือก */
function stepEffects(ctx: Ctx, p: PreparedEvent, effects: Effects): EventEffect[] | undefined {
  for (const e of effects) {
    if (e.op === 'career' && e.action !== 'restore' && e.action !== 'decline') {
      const ch = ctx.state.characters[p.instance.bindings[e.role] ?? ('' as Character['id'])];
      const hint = ch && careerHint(ctx, ch, e.action, e.dept);
      if (ch) return hint ? written('office', hint) : undefined;
    }
    if (e.op !== 'marriage') continue;
    const actor = ctx.state.characters[p.instance.bindings[e.role] ?? ('' as Character['id'])];
    const other = ctx.state.characters[p.instance.bindings[e.with] ?? ('' as Character['id'])];
    if (actor && other) return written('marry', marriageHint(ctx, e.step, actor, other) ?? '');
  }
  return undefined;
}

/** ข้อความตัวเลือกบอกราคาไว้แล้วหรือยัง: มีจำนวนเงินที่ตัวแปลงหน่วยรู้จัก */
const hasPrice = (template: string) => {
  const s = template.replace(/\{\w+\}/g, '1');
  return inBaht(s) !== s;
};

/** op 'house': ราคาและผลมาจากฟังก์ชันเดียวกับที่ทำจริง (branching.ts) */
function houseEffects(ctx: Ctx, p: PreparedEvent, effects: Effects): EventEffect[] {
  const hh = p.actor.householdId ? ctx.state.households[p.actor.householdId] : undefined;
  return effects.flatMap((e) => {
    if (e.op !== 'house' || !hh) return [];
    const root = ctx.state.characters[p.instance.bindings[e.role] ?? ('' as Character['id'])];
    const pay = (n: number) => onSelf('money', fx('money', `จ่าย ${n} ตำลึง`, 'bad'));
    const u = root && unitOf(ctx, hh, root.id);
    const leaves = u ? [fx('people', `ย้ายออก ${u.members.length} คน เรือนเหลือ ${houseMembersCount(ctx, hh) - u.members.length}/${houseCapacity(ctx, hh)} คน`)] : [];
    if (e.action === 'expand') {
      const next = HOUSE_TIERS.find((t) => t.tier === houseTierOf(hh).tier + 1);
      return next ? [pay(expandHouseCost(ctx, hh)!), fx('people', `เรือนจุได้ ${houseCapacity(ctx, hh) + next.capacity - houseTierOf(hh).capacity} คน`, 'good')] : [];
    }
    if (!u) return [];
    if (e.action === 'build') return [pay(buildCost(ctx, p.actor, 1)), ...leaves, fx('talk', `${root.name}ผูกพันกับเรามากขึ้น`, 'good'), fx('legacy', 'ตระกูลได้หน้า', 'good')];
    if (e.action === 'go') return [...leaves, ...(staysWhy(ctx, hh, u) ? [fx('talk', `${root.name}น้อยใจเรา`, 'bad')] : [])];
    return [fx('people', `อยู่ต่ออีก ${ctx.content.balance.household.waitYears} ปี`), fx('talk', `${root.name}น้อยใจเรา`, 'bad')];
  });
}

/** op 'home' และ 'sew': ราคาและผลมาจากฟังก์ชันเดียวกับที่ทำจริง (house.ts, goods.ts) */
function homeEffects(ctx: Ctx, p: PreparedEvent, effects: Effects, vars: Record<string, string>): EventEffect[] {
  return effects.flatMap((e) => {
    if (e.op === 'wear') return [fx('city', e.delta < 0 ? 'เรือนดีขึ้น' : 'เรือนทรุดลง', goodIf(e.delta < 0))];
    if (e.op === 'sew') return [fx('money', `เรือนได้ปีละราว ${ctx.content.balance.house.sewing.yearly} ตำลึง`, 'good'), fx('mind', `${vars[e.role] ?? e.role}เหนื่อยขึ้นทุกปี`, 'bad')];
    if (e.op !== 'home') return [];
    const { cost, notes, payer } = homePlan(ctx, p.actor, e.action);
    return [...(!cost ? [] : payer ? [fx('money', `${payer}จ่าย ${cost} ตำลึง`)] : [onSelf('money', fx('money', `จ่าย ${cost} ตำลึง`, 'bad'))]), ...notes.map((n) => fx('city', n.text, n.good ? 'good' : 'info'))];
  });
}

/** op 'raise': ผลมาจากกติกาเดียวกับที่ทำจริง (raiseMenu.ts) */
function raiseEffects(ctx: Ctx, p: PreparedEvent, effects: Effects): EventEffect[] {
  return effects.flatMap((e) => {
    const child = e.op === 'raise' && ctx.state.characters[p.instance.bindings[e.role] ?? ('' as Character['id'])];
    return e.op === 'raise' && child ? raiseActHints(ctx, p.actor, child, e.action, e.dept).map((h) => fx(h.icon, h.text, h.tone)) : [];
  });
}

/** op 'raisedWife': ผลมาจาก planLeaving ตัวเดียวกับที่ทำจริง (raisedWife.ts) */
function raisedWifeEffects(ctx: Ctx, p: PreparedEvent, effects: Effects): EventEffect[] {
  return effects.flatMap((e) => {
    const wife = e.op === 'raisedWife' ? ctx.state.characters[p.instance.bindings[e.with] ?? ('' as Character['id'])] : undefined;
    if (e.op !== 'raisedWife' || !wife) return [];
    const l = planLeaving(ctx, p.actor, wife, e.action);
    const names = (cs: Character[]) => cs.map((c) => c.name).join(', ');
    return [
      l.leaves ? fx('people', `${wife.name}ออกจากเรือน`) : fx('people', `${wife.name}กลับมาอยู่เรือน`),
      ...(l.freed ? [fx('chain', `${wife.name}พ้นค่าตัวเป็นไท`, 'good')] : []),
      ...(l.money ? [onSelf('money', fx('money', `ได้ค่าตัวคืน ${l.money} ตำลึง`, 'good'))] : []),
      ...(l.withMother.length ? [fx('baby', `${names(l.withMother)}ไปกับแม่`)] : []),
      ...(l.withFather.length ? [fx('baby', `${names(l.withFather)}อยู่กับพ่อ`)] : []),
      ...(l.hurt.length ? [fx('talk', `${names(l.hurt)}น้อยใจเรา`, 'bad')] : []),
      ...(l.prestige < 0 ? [fx('legacy', 'ตระกูลเสียหน้า', 'bad')] : []),
    ];
  });
}

/** ทุกอย่างที่บอกได้ก่อนเลือก เรียงตามที่แสดง ความเสี่ยงอยู่ท้าย */
function optionEffects(ctx: Ctx, p: PreparedEvent, o: PreparedEvent['options'][number], text: TextTable, vars: Record<string, string>, story: string): EventEffect[] {
  // บทสนทนา: ท่าทีที่พอเดาได้ขึ้นก่อน แล้วรวมผลของคำตอบที่จะได้จริง
  const reply = replyTo(ctx, p, o);
  if (reply) {
    const { replies: _r, talk: _t, ...rest } = o;
    const sign = reply.sign ? [fx('people', fill(text[reply.sign] ?? reply.sign, vars))] : [];
    return [...sign, ...optionEffects(ctx, p, { ...rest, effects: [...o.effects, ...(reply.effects ?? [])] }, text, vars, story)];
  }
  const own = text[ageKey(ctx, p, o.textKey, text)] ?? o.textKey;
  const said = `${story} ${own}`;
  const told = o.hintKey ? written(o.hintKey.startsWith('travel.') ? 'boat' : 'choice', fill(text[o.hintKey] ?? o.hintKey, { ...vars, ...o.params })) : stepEffects(ctx, p, o.effects);
  const priced = hasPrice(own);
  // คำใบ้หลักพูดเรื่องงาน งานแต่ง หรือเป้าหมายไปแล้ว → ที่เหลือที่เกิดแน่ (แผล เงิน บุญ วิชา ใจ) ต้องบอกต่อท้ายให้ครบ
  const moneyTold = !!told?.some((e) => /เงิน|ทุน|ค่าค้ำ/.test(e.text));
  const left = told?.length ? o.effects.filter((e) => !['career', 'marriage', 'goal', 'followUp'].includes(e.op) && !(e.op === 'wealth' && (priced || moneyTold))) : o.effects;
  const match = o.effects.find((e) => e.op === 'marry');
  const [child, partner] = match?.op === 'marry' ? [match.role, match.with].map((r) => ctx.state.characters[p.instance.bindings[r] ?? ('' as Character['id'])]) : [];
  const sinsot = child && partner ? npcSinsot(ctx, child, partner) : 0;
  const sure = once([...(told ?? []), ...houseEffects(ctx, p, o.effects), ...homeEffects(ctx, p, o.effects, vars), ...raiseEffects(ctx, p, o.effects), ...raisedWifeEffects(ctx, p, o.effects), ...(sinsot ? [onSelf('money', fx('money', `${child!.sex === 'm' ? 'จ่าย' : 'ได้'}สินสอดราว ${sinsot} ตำลึง`, goodIf(child!.sex !== 'm')))] : []), ...effectList(ctx, p, left, vars, text, priced, /ได้[^ ]* ?(\d|\{)/.test(own)),
    ...(o.hintKey ? [] : othersFeel(o.effects, vars, said))]);
  // จ่ายเท่ากันทั้งสำเร็จและพลาด → บอกครั้งเดียว ไม่ให้อ่านเหมือนจ่ายสองรอบ
  const paid = new Set(sure.filter((e) => e.icon === 'money').map((e) => e.text));
  const risk = riskEffects(ctx, p, o, text, vars, said).map((e) => ({ ...e, ...(e.fail ? { fail: e.fail.filter((f) => !paid.has(f.text)) } : {}) }));
  return [...sure, ...risk];
}

/** ความเกี่ยวข้องกับผู้เล่น: ญาติเรียกตามญาติ คนนอกเรียกตามที่ผู้เล่นรู้อยู่แล้ว */
function tieWord(ctx: Ctx, me: Character, c: Character, tie: string | undefined): string {
  const mine = (kind: Parameters<typeof relationStrength>[3]) => relationStrength(ctx, me.id, c.id, kind);
  const engaged = c.local && c.promise && ctx.state.characters[c.promise.toId];
  const stay = me.cloister ?? me.robe ?? me.rains;
  const temple = c.id === stay?.mentorId ? 'พระอาจารย์' : me.cloister && c.id === me.cloister.peerId ? 'พระวัดเดียวกัน' : c.id === me.cloister?.pupilId ? 'ศิษย์' : c.id === stay?.peerId ? 'บวชพร้อมกัน' : undefined;
  return tie ?? temple ?? (me.betrothal?.toId === c.id ? 'คู่หมั้น' : mine('patron') >= 0.3 ? 'ผู้ใหญ่ที่นับถือ'
    : engaged ? `คู่หมั้นของ${engaged.name}` : mine('grudge') >= 0.3 || mine('rival') >= 0.3 ? 'ไม่ถูกกัน' : mine('friend') >= 0.5 ? 'เพื่อนสนิท' : c.local ? 'คนรู้จัก' : estateLabel(ctx, c.social.estate));
}

/** คนที่ข้อความเอ่ยชื่อแล้วเท่านั้น — คนที่ข้อความไม่บอกชื่อ (เช่นคนร้าย) ห้ามโผล่ */
function castOf(ctx: Ctx, p: PreparedEvent, template: string): EventCast[] {
  const me = p.actor;
  const kin = kinTies(ctx, me);
  const late = p.instance.vars['tie'];
  const mine = ctx.state.familyNodes[me.familyNodeId];
  const seen = new Set<string>();
  return Object.entries(p.instance.bindings).flatMap(([role, id]) => {
    const c = ctx.state.characters[id];
    if (!c || c === me || seen.has(c.id) || !template.includes(`{${role}}`)) return [];
    seen.add(c.id);
    return [{
      nodeId: c.familyNodeId, name: c.name, tie: tieWord(ctx, me, c, kin.get(c) ?? (c.familyNodeId === mine?.fatherId ? 'พ่อ' : c.familyNodeId === mine?.motherId ? 'แม่' : undefined) ?? (role === 'deceased' && late ? ctx.tags.label(late) : undefined)),
      portraitTags: personTags(ctx, c),
    }];
  }).slice(0, 3);
}

/** ฐานะของคนในเรื่องต่อเรา คิดจากข้อเท็จจริงวันนี้ (def.footing, systems/standing.ts) */
function footingLine(ctx: Ctx, p: PreparedEvent): string | undefined {
  const c = p.def.footing ? ctx.state.characters[p.instance.bindings[p.def.footing] ?? ('' as Character['id'])] : undefined;
  const line = c && standingLine(ctx, c, p.actor);
  return line ? `${c.name}: ${line}` : undefined;
}

export function eventView(ctx: Ctx, p: PreparedEvent, text: TextTable): EventView {
  const vars = eventVars(ctx, p, text);
  // เรื่องที่ทำให้บาดเจ็บ (body.wound_infected) ส่งมาเป็น key หัวเรื่อง — หัวเรื่องที่มีช่องเติมหรือไม่มีข้อความไม่ต้องแสดง
  if ('cause' in vars) vars['cause'] = text[vars['cause']!] && !text[vars['cause']!]!.includes('{') ? `${text[vars['cause']!]} `
    // ญาติตาย (mourning.ts) ส่งมาเป็น tag ของสาเหตุ
    : ctx.tags.def(p.instance.vars['cause']!) ? vars['cause']! : '';
  const willNote = (id: string) => {
    const r = p.resist.get(id);
    if (!r) return undefined;
    const reason = fill(text[`will.reason.${r.reasonKey}`] ?? r.reasonKey, { who: r.role ? vars[r.role] ?? r.role : '' });
    return fill(text[p.locked.get(id) === 'will' ? 'will.lock' : 'will.strain'] ?? '{reason}', { reason });
  };
  const textKey = variantKey(ctx, p, text);
  const template = text[textKey] ?? p.def.textKey;
  const line = (k: string) => text[ageKey(ctx, p, k, text)] ?? k;
  const past = (p.instance.said ?? []).map((s) => ({ told: fill(line(s.told), vars), did: fill(line(s.chose), vars) }));
  // คนที่เอ่ยชื่อไว้ตั้งแต่ต้นบทสนทนายังอยู่ในฉาก
  const scene = [...(p.instance.said ?? []).map((s) => line(s.told)), template].join(' ');
  const manner = p.instance.node === undefined ? undefined : p.def.nodes?.[p.instance.node]?.replies.find((r) => r.key === textKey)?.why;
  const effects = new Map(p.options.map((o) => [o, optionEffects(ctx, p, o, text, vars, scene)]));
  return {
    instanceId: p.instance.id,
    title: titleOf(p, text),
    text: fill(template, vars),
    cast: castOf(ctx, p, scene),
    ...(past.length ? { past } : {}),
    ...(manner ? { manner: fill(text[manner] ?? manner, vars) } : {}),
    footing: footingLine(ctx, p),
    options: p.options.map((o) => ({
      id: o.id,
      text: fill(text[ageKey(ctx, p, o.textKey, text)] ?? o.textKey, { ...vars, ...o.params }),
      locked: p.locked.has(o.id),
      injected: !!o.injectedBy,
      note: p.locked.get(o.id)?.startsWith('closed:') ? fill(line(p.locked.get(o.id)!.slice(7)), vars) : willNote(o.id),
      nameInput: o.input === 'name' ? nameInput(ctx, p) : undefined,
      hint: effects.get(o)!.map(effectText).join(' · ') || undefined,
      effects: effects.get(o)!,
    })),
    triggered: [...new Set(p.hits.map((h) => describeTrait(ctx, h.trait)))],
    artTags: eventArtTags(p.def.id, [...ctx.tags.expand(p.instance.resolvedTags), `period:${periodOf(yearOf(ctx, ctx.state.meta.day))}`, ...(p.instance.node === undefined ? [] : [`now:${textKey}`])], p.instance.node === undefined ? textKey : openingKey(p), ctx.state.characters[p.instance.bindings['actor']!]?.sex),
  };
}

// ---------------------------------------------------------------------------
// ผังตระกูล + หน้าดูตัวละคร — ใช้เล่นทดสอบ/debug ระบบ จึงโชว์ข้อมูลภายในมากกว่าหน้าตัวละครปกติ (เช่น ปมแฝง นิสัยเป็นตัวเลข)
// ---------------------------------------------------------------------------

/**
 * เงินของคนนี้ — เกมนับเงินเป็นรายคน แต่ลูกที่ยังอยู่ในเรือนพ่อแม่และเมียที่ผัวถือเงินอยู่ไม่มีเงินของตัวเอง
 * ไม่แสดง "0 ตำลึง" ให้ดูเหมือนยากจน แต่บอกว่าทรัพย์อยู่กับใคร
 */
function wealthText(ctx: Ctx, ch: Character): string {
  const debt = ch.social.debt ? ` · หนี้ ${Math.round(ch.social.debt)}` : '';
  if (Math.round(ch.social.wealth) > 0 || !isAlive(ch)) return `${Math.round(ch.social.wealth)} ตำลึง${debt}`;
  const spouse = livingSpouse(ctx, ch);
  const hh = ch.householdId ? ctx.state.households[ch.householdId] : undefined;
  const head = hh && hh.headId !== ch.id ? ctx.state.characters[hh.headId] : undefined;
  const holder = spouse && spouse.social.wealth > 0 ? spouse : head;
  return holder ? `ไม่มีเงินของตัวเอง ทรัพย์อยู่กับ${holder.name}${debt}` : `ไม่มีเงิน${debt}`;
}

/** สถานะแม่ในผัง — ภรรยาหลวง/ไม่ทราบ เป็นค่าปกติ ไม่ต้องแสดง */
const parentageLabel = (p: Parentage): string | null =>
  p === 'principal_wife' || p === 'unknown' ? null : PARENTAGE_TH[p];

const PERSONALITY_TH: Record<keyof Personality, string> = {
  neuroticism: 'หวั่นไหว',
  imagination: 'ช่างคิด',
  boldness: 'ใจกล้า',
  agreeableness: 'ว่านอนสอนง่าย',
  piety: 'ศรัทธา/ถือโชคลาง',
  pride: 'ทะนงตัว',
  resilience: 'ใจฟื้นเร็ว',
};

const ITEM_KIND_TH: Record<Item['kind'], string> = {
  land: 'ที่ดิน',
  house: 'เรือน',
  gold: 'ทอง',
  heirloom: 'ของตกทอด',
  manual: 'ตำรา',
};

const AWARENESS_TH: Record<Trait['awareness'], string> = {
  knows_cause: 'รู้ต้นเหตุ',
  misremembers: 'จำต้นเหตุผิด',
  unknown: 'ไม่รู้ต้นเหตุ',
};

export function treeView(ctx: Ctx): TreeView {
  const S = ctx.state;
  const dyn = must(S.dynasties[S.meta.playerDynastyId], 'dynasty');
  const founders = new Set<string>(Object.values(S.dynasties).map((d) => d.founderNodeId));
  // คนในตระกูลและคู่ครอง — คนนอกที่ผู้เล่นรู้จัก (เพื่อนบ้าน คนที่เกี้ยว) ก็มี node แต่ไม่อยู่ในผัง
  const member = (n: FamilyNode | undefined) => n?.dynastyId === dyn.id;
  const included = Object.values(S.familyNodes).filter((n) => member(n) || n.spouseIds.some((s) => member(S.familyNodes[s])));
  const ids = new Set<string>(included.map((n) => n.id));
  const inTree = (id: FamilyNode['id'] | null) => !!id && ids.has(id);
  const player = S.characters[S.meta.playerCharacterId];
  const ownHouse = player ? new Map(branchHouses(ctx, player).filter((h) => h.branchOf).map((h) => [h.headId as string, yearOf(ctx, h.foundedDay ?? S.meta.day)])) : new Map<string, number>();
  return {
    dynastyName: dyn.name,
    founderNodeId: dyn.founderNodeId,
    headNodeId: dyn.headNodeId,
    playerNodeId: player?.familyNodeId ?? null,
    nodes: included.map((n) => {
      const ch = n.characterId ? S.characters[n.characterId] : undefined;
      return {
        id: n.id,
        name: n.name,
        sex: n.sex,
        birthYear: n.birthYear,
        deathYear: n.deathYear ?? (ch?.deathDay != null ? yearOf(ctx, ch.deathDay) : null),
        alive: isAlive(ch),
        ...(ch && ownHouse.has(ch.id) ? { ownHouse: ownHouse.get(ch.id) } : {}),
        pruned: !ch,
        drifted: n.driftedYear !== undefined,
        // คู่ครองคนนอก = ไม่มีพ่อแม่ในผัง และไม่ใช่ต้นตระกูล
        marriedIn: !founders.has(n.id) && !inTree(n.fatherId) && !inTree(n.motherId),
        parentage: parentageLabel(n.parentage),
        fatherId: n.fatherId,
        motherId: n.motherId,
        spouseIds: n.spouseIds.filter(inTree),
        childIds: n.childIds.filter(inTree),
      };
    }),
    branches: dyn.branchSummaries.map((b) => ({ ...b })),
  };
}

export function inspectView(ctx: Ctx, nodeId: string, text: TextTable): InspectView {
  const S = ctx.state;
  const node = must(S.familyNodes[nodeId as FamilyNode['id']], `ไม่พบ ${nodeId} ในผังตระกูล`);
  const ch = node.characterId ? S.characters[node.characterId] : undefined;
  const nodeName = (id: FamilyNode['id'] | null) => {
    const n = id ? S.familyNodes[id] : undefined;
    return n ? displayName(ctx, n) : undefined;
  };
  const charName = (id: Character['id'] | null) => {
    const c = id ? S.characters[id] : undefined;
    return c ? displayName(ctx, c) : '?';
  };
  const deathYear = node.deathYear ?? (ch?.deathDay != null ? yearOf(ctx, ch.deathDay) : null);
  const cause = ch?.deathCause ?? node.summary?.causeOfDeath ?? null;
  const percent = (x: number) => `${pct(x)}%`;

  const facts: InspectView['facts'] = [];
  const sections: InspectView['sections'] = [];
  const links: NonNullable<InspectView['links']> = {};
  const section = (title: string, items: string[]) => {
    if (items.length) sections.push({ title, items });
  };
  // ญาติในผัง — UI ทำชื่อเป็นปุ่มเปิดดูคนนั้นต่อได้
  // คนที่ตายแล้วบอกไว้ — "คู่ครอง: อยู่" ทั้งที่ผัวตายไปแล้วชวนให้เข้าใจผิด
  const gone = (id: FamilyNode['id']) => {
    const n = S.familyNodes[id]!;
    const c = n.characterId ? S.characters[n.characterId] : undefined;
    return n.deathYear != null || (!!c && !isAlive(c));
  };
  const linked = (label: string, ids: Array<FamilyNode['id'] | null>, sep: string) => {
    const list = ids.filter((id): id is FamilyNode['id'] => !!id && !!S.familyNodes[id])
      .map((id) => ({ name: `${nodeName(id)!}${gone(id) ? ' (ล่วงลับ)' : ''}`, nodeId: id }));
    if (!list.length) return;
    facts.push([label, list.map((x) => x.name).join(sep)]);
    links[label] = list;
  };

  // ข้อมูลในผัง — มีทุกคน รวมคนที่ถูก prune
  const dyn = node.dynastyId ? S.dynasties[node.dynastyId] : undefined;
  if (dyn?.founderNodeId === node.id) facts.push(['ต้นตระกูล', dyn.name]);
  if (dyn?.headNodeId === node.id) facts.push(['ตำแหน่ง', `ผู้นำตระกูล${dyn.name}`]);
  linked('บิดามารดา', [node.fatherId, node.motherId], ' · ');
  const parentage = parentageLabel(node.parentage);
  if (parentage) facts.push(['ฐานะในบ้าน', parentage]);
  facts.push(['รุ่นที่', String(node.generation + 1)]); // generation นับจาก 0 ที่รุ่นต้นตระกูล
  linked('คู่ครอง', node.spouseIds, ', ');
  linked('บุตร', node.childIds, ', ');
  section('ตำนานที่เล่าถึงคนนี้', node.legendIds.map((id) => S.legends[id]).filter((l) => !!l).map((l) => renderLegend(ctx, l!, 'current')));

  if (!ch) {
    // ถูก prune แล้ว — เหลือแค่ snapshot ตอนตาย
    const sm = node.summary;
    if (sm) {
      facts.push(['ชนชั้น', estateLabel(ctx, sm.estate)]);
      if (sm.title) facts.push(['บรรดาศักดิ์', sm.title]);
      if (sm.merit) facts.push(['บุญ', sm.merit.toFixed(1)]);
      section('ปมที่คนยังจำได้', sm.notableTraits.map((x) =>
        `${ctx.content.traitKinds[x.kind]?.label.th ?? x.kind}${x.target ? ctx.tags.label(x.target) : ''}`));
      const partLabel = partLabelOf(ctx, 'human');
      const scars = new Map<string, number>();
      for (const x of sm.scars) {
        const line = `แผลเป็น(${t(text, 'scar.kind', x.kind)})ที่${partLabel(x.partDefId)}`;
        scars.set(line, (scars.get(line) ?? 0) + 1);
      }
      section('ร่องรอยบนร่างกาย', [...scars].map(([l, n]) => (n > 1 ? `${l} ×${n}` : l)));
    }
    const prunedAge = Math.max(0, (deathYear ?? node.birthYear + 50) - node.birthYear);
    const prunedRoles: string[] = [];
    if (sm?.estate === 'monk') prunedRoles.push('monk');
    else if (sm?.title && node.sex === 'm') prunedRoles.push('official');
    else if (node.sex === 'f') {
      if (dyn?.headNodeId === node.id) prunedRoles.push('household_head');
      if (node.spouseIds.length > 0) prunedRoles.push('principal_wife');
    }
    return {
      nodeId: node.id, name: node.name, sex: node.sex,
      lifespan: `${node.birthYear}–${deathYear ?? '?'}`,
      status: node.driftedYear !== undefined
        ? `แยกไปอยู่ที่อื่นตั้งแต่ พ.ศ. ${node.driftedYear} — ขาดการติดต่อกับตระกูล`
        : `เหลือแต่ชื่อในผังตระกูล${cause ? ` · ${ctx.tags.label(cause)}` : ''}`,
      statuses: [],
      facts, sections, links,
      portraitTags: portraitArtTags({
        sex: node.sex, age: prunedAge, topknotCut: prunedAge >= 13,
        estate: sm?.estate ?? 'noble', roles: prunedRoles, look: lookOf(node), rank: titleTier(sm?.title), ...(deathYear ? { year: deathYear } : {}),
      }),
    };
  }

  const charAge = ageOf(ctx, ch, ch.deathDay ?? S.meta.day);
  facts.unshift(['อายุ', `${charAge} ปี`], ['ชนชั้น', estateLabel(ctx, ch.social.estate)]);
  if (ch.social.title) facts.push(['บรรดาศักดิ์', ch.social.title]);
  if (ch.ordainedYear !== undefined) facts.push(['บวชเรียน', `พ.ศ. ${ch.ordainedYear}`]);
  if (ch.topknotCutYear !== undefined) facts.push(['โกนจุก', `พ.ศ. ${ch.topknotCutYear}`]);
  const office = officeStatus(ctx, ch);
  if (office) facts.push(['ราชการ', office]);
  if (!kinHomeOf(ctx, ch)) facts.push(['เงินทอง', wealthText(ctx, ch)]); // เงินของเรือนญาติไม่ได้จำลอง
  // ศักดินาในเกมมาจากตำแหน่งราชการเท่านั้น — คนไม่มีตำแหน่งยังไม่มีตัวเลขที่ lore ยืนยัน จึงไม่แสดง 0
  facts.push(['ศักดินา', ch.social.sakdina ? String(ch.social.sakdina) : 'ไม่มีตำแหน่ง']);
  if (ch.social.patronId) facts.push(['มูลนาย', charName(ch.social.patronId)]);
  if (ch.pregnancy && isAlive(ch)) facts.push(['ครรภ์', `ตั้งครรภ์อยู่ อีกราว ${Math.max(1, Math.round((ch.pregnancy.dueDay - S.meta.day) / 30))} เดือนจะคลอด`]);
  facts.push(['ความหนักใจ', `${percent(ch.stress)} ${MIND_WORD[bandOf(ch)][0]}`], ['บุญ', `${ch.merit.toFixed(1)} ${meritWord(ch.merit)}`.trim()], ['ถนัดมือ', ch.handedness === 'l' ? 'ซ้าย' : 'ขวา']);
  const me0 = S.characters[S.meta.playerCharacterId];
  const hh = ch.householdId ? S.households[ch.householdId] : undefined;
  if (hh) {
    const help = servantsText(ctx, hh.id);
    facts.push(['เรือน', `${hh.headId === ch.id ? 'เป็นหัวเรือน' : `อยู่เรือนของ${charName(hh.headId)}`} · ${hh.memberIds.length} คน${help ? ` · ${help}` : ''}`]);
  }

  const kinHome = kinHomeOf(ctx, ch);
  if (kinHome && me0) facts.push(['เรือน', kinHomeWord(ctx, me0, kinHome)]);

  // ความรู้สึกระหว่างคนนี้กับผู้เล่น −100..100 (systems/opinion.ts)
  const me = S.characters[S.meta.playerCharacterId];
  if (me && me.id !== ch.id && isAlive(ch)) {
    facts.unshift(
      [`รู้สึกต่อ${me.name}`, opinionLabel(opinion(ctx, ch.id, me.id))],
      [`${me.name}รู้สึกต่อคนนี้`, opinionLabel(opinion(ctx, me.id, ch.id))],
    );
    const why = opinionParts(ctx, ch.id, me.id);
    section(`ทำไม${ch.name}รู้สึกต่อ${me.name}อย่างนี้`, why.length ? why.map((p) => `${p.why} ${signed(p.v)}`) : ['ยังไม่เคยมีเรื่องอะไรด้วยกัน']);
  }
  if (isAlive(ch) && bandOf(ch) !== 'calm') {
    section('เรื่องที่หนักใจอยู่', [
      ...(ch.troubles ?? []).map((x) => `${troubleLabel(ctx, ch, x, text)} (${x.amount >= 0.2 ? 'หนัก' : x.amount >= 0.08 ? 'พอควร' : 'เล็กน้อย'}) — ${troubleText(ctx, ch, x).fix}`),
      ...(ch.troubles?.length ? [] : ['เรื่องที่สะสมมานาน']),
      `ผลตอนนี้: ${mindEffect(ctx, ch)}`,
    ]);
  }
  if (me && me.id !== ch.id) section('ที่คุยกันไว้', Object.entries(me.talks?.[ch.id] ?? {}).reverse()
    .flatMap(([topic, year]) => (text[`talk.topic.${topic}`] ? [`${fill(text[`talk.topic.${topic}`]!, { who: ch.name, me: me.name })} (พ.ศ. ${year})`] : [])));
  section('บุญที่ทำไว้', isAlive(ch) ? meritLines(ctx, ch) : []);
  section('ชีวิตคู่', marriageStatus(ctx, ch));
  section('ปมในใจ (รวมปมแฝง)', ch.traitIds.map((id) => S.traits[id]).filter((x): x is Trait => !!x).map((tr) => {
    const o = tr.origin;
    const from = o.type === 'experience' ? 'จากประสบการณ์'
      : o.type === 'social' ? `ซึมซับจาก${nodeName(o.fromNodeId) ?? 'ญาติ'}`
      : o.type === 'taboo' ? 'จากข้อห้ามตระกูล'
      : o.source === 'horoscope' ? 'ตามดวงชะตา' : 'นิสัยติดตัว';
    return `${describeTrait(ctx, tr)}${tr.latent ? ' (แฝง)' : ''} — ${from}, ${AWARENESS_TH[tr.awareness]}, กำเริบ ${tr.triggerCount} ครั้ง`;
  }));
  section('ร่างกาย', [
    ...scarLines(ctx, ch, text),
    ...woundLines(ctx, ch, text).map((w) => `แผลสด ${w}`),
    ...CAPS.map((c) => [c, capability(ctx, ch, c)] as const).filter(([, x]) => x < 1).map(([c, x]) => `${t(text, 'capability', c)} ${percent(x)}`),
  ]);
  section('นิสัย', (Object.keys(PERSONALITY_TH) as Array<keyof Personality>).map((k) => `${PERSONALITY_TH[k]} ${percent(ch.personality[k])}`));
  section('ทักษะ', Object.entries(ch.skills).filter(([, v]) => v > 0)
    .map(([k, v]) => `${ctx.content.chores.skillLabels[k] ?? t(text, 'skill', k)} ${Math.round(v)}`));
  if (me) section(ch === me ? 'วิชาที่ได้' : 'วิชาที่ได้และใช้ทำอะไรได้ตอนนี้', (ch.perks ?? []).flatMap((id) => { const p = perkById(id); return p ? [ch === me ? p.name : `${p.name} · ${perkUses(ctx, me, ch, p).join(' · ')}`] : []; }));
  section('ผู้ใหญ่เลี้ยงมาอย่างไร', [...(ch.raisedIn ? [RAISED_TH[ch.raisedIn.manner]] : []), ...raiseNow(ctx, ch), ...(ch.raised ?? []).map(noteText).reverse()]);
  section('ความสัมพันธ์', Object.values(S.relations).filter((r) => r.from === ch.id)
    .sort((a, b) => Math.abs(b.strength) - Math.abs(a.strength))
    .map((r) => `${RELATION_TH[r.kind]}กับ${charName(r.to)} (${percent(r.strength)})`));
  section('ทรัพย์สิน', Object.values(S.items).filter((i) => i.ownerCharacterId === ch.id)
    .map((i) => `${ctx.tags.label(i.tag)} (${ITEM_KIND_TH[i.kind]}) ${Math.round(i.value)} ตำลึง${i.hidden ? ' · ซ่อนไว้' : ''}`));
  section('ความทรงจำที่ฝังใจ', ch.memoryIds.map((id) => S.memories[id]).filter((m) => !!m && (m.formative || m.intensity >= 0.5)).map((m) => {
    const def = ctx.content.events[m!.eventDefId];
    const title = (def && text[`${def.textKey}.title`]) || m!.eventDefId;
    return `อายุ ${m!.ageAtTime}: ${title} (แรง ${percent(m!.intensity)}${m!.formative ? ', ฝังลึก' : ''})`;
  }));
  if (hh?.headId === ch.id) {
    section('กฎในเรือน', hh.rules.map((r) => `${r.kind === 'ban' ? 'ห้าม' : 'พิธีเกี่ยวกับ'}${ctx.tags.label(r.target)} — ตั้งโดย${charName(r.imposedBy)}`));
  }

  return {
    nodeId: node.id, name: node.name, sex: node.sex,
    lifespan: `${node.birthYear}–${deathYear ?? ''}`,
    status: isAlive(ch) ? 'ยังมีชีวิต' : `ถึงแก่กรรม${cause ? ` (${ctx.tags.label(cause)})` : ''}`,
    statuses: statusBadges(ctx, ch, text),
    facts, sections, links,
    ...(isAlive(ch) && ch.id !== S.meta.playerCharacterId ? { characterId: ch.id, actLabel: interactionTitle(ctx, must(S.characters[S.meta.playerCharacterId], 'player'), ch) } : {}),
    portraitTags: personTags(ctx, ch),
  };
}

// ---------------------------------------------------------------------------
// เลือกผู้สืบตระกูล (แสดงแบบ event) + หน้าสรุปตอนจบ
// ---------------------------------------------------------------------------

/** instanceId ของ "event" เลือกทายาท — worker แยกออกจาก event จริงด้วยค่านี้ */
export const HEIR_CHOICE_ID = 'heir-choice';
const MAX_HEIR_OPTIONS = 8;

/** ผู้สืบเกี่ยวเป็นอะไรกับผู้ตาย (ตามกลุ่มใน heirCandidates) */
function tieTo(ctx: Ctx, dead: Character, ch: Character): string {
  const N = ctx.state.familyNodes;
  const me = N[dead.familyNodeId];
  const n = N[ch.familyNodeId];
  const parents = (x: typeof n) => [x?.fatherId, x?.motherId].filter((id): id is FamilyNode['id'] => !!id);
  const sex = ch.sex === 'm' ? 'ชาย' : 'สาว';
  if (!me || !n) return 'ญาติ';
  if (parents(n).includes(me.id)) return `ลูก${sex}`;
  if (parents(n).some((p) => parents(N[p]).includes(me.id))) return `หลาน${sex}`;
  if (parents(n).some((p) => parents(me).includes(p))) return `${ch.birthDay < dead.birthDay ? 'พี่' : 'น้อง'}${sex}`;
  return `หลาน${sex} (ลูกของพี่น้อง)`;
}

/** ของที่อยู่กับเรือนของผู้ตาย ไม่ตามผู้สืบที่อยู่เรือนอื่นไป */
function leftBehind(ctx: Ctx, dead: Character): string {
  const hh = dead.householdId ? ctx.state.households[dead.householdId] : undefined;
  if (!hh) return '';
  const land = landOf(ctx, hh);
  const r = hh.retainers;
  return ` ${[houseName(hh), land ? `ที่นา ${land} แปลง` : '', r?.that ? `ทาส ${r.that} คน` : '', r?.phrai ? `ไพร่ ${r.phrai} คน` : ''].filter(Boolean).join(' ')}ของเรือนนี้ไม่ตามไป`;
}

/** ผู้เล่นตายและมีผู้สืบได้มากกว่าหนึ่งคน → ให้เลือก (ตัวเลือกแรก = ตามธรรมเนียม) */
export function heirChoiceView(ctx: Ctx, text: TextTable): EventView | null {
  const dead = ctx.state.characters[ctx.state.meta.playerCharacterId];
  if (!dead || isAlive(dead)) return null;
  const cands = heirCandidates(ctx, dead).slice(0, MAX_HEIR_OPTIONS);
  if (cands.length < 2) return null;
  const heirs = estateHeirs(ctx, dead);
  const totalW = heirs.reduce((a, h) => a + h.weight, 0);
  return {
    instanceId: HEIR_CHOICE_ID,
    title: 'ผู้สืบตระกูล',
    text: `${dead.name}ถึงแก่กรรมเมื่ออายุ ${ageOf(ctx, dead)} ปี — ใครจะเป็นผู้นำตระกูลและเป็นตัวละครที่เล่นต่อ ` +
      'มรดกแบ่งตามกฎหมายเหมือนเดิม ผู้สืบได้ตำแหน่ง ไม่ได้ทรัพย์ทั้งหมด',
    options: cands.map(({ ch }, i) => {
      const age = ageOf(ctx, ch);
      const share = heirs.find((h) => h.ch.id === ch.id);
      return {
        id: ch.id,
        text: `${ch.name} — ${tieTo(ctx, dead, ch)} อายุ ${age} ปี${age < 15 ? ' (ยังเด็ก)' : ''}`,
        locked: false,
        injected: false,
        effects: [
          ...(i === 0 ? [fx('key', 'ตามธรรมเนียม')] : []),
          ch.householdId && ch.householdId === dead.householdId ? fx('people', 'อยู่เรือนเดียวกัน เล่นต่อที่เรือนนี้') : fx('people', `อยู่คนละเรือน จะไปเล่นต่อที่เรือนนั้น${leftBehind(ctx, dead)}`, 'warn'),
          ...[bestSkill(ch, text)].filter((x): x is string => !!x).map((x) => fx('skill', `เก่งที่สุดคือ${x}`)),
          ...(ch.office ? [fx('office', `รับราชการเป็น${postName(ctx, ch)}`)] : []),
          ...(ch.raised?.length ? [fx('people', noteText(ch.raised.at(-1)!))] : []),
          fx('money', share && totalW ? `ได้มรดกราว ${pct(share.weight / totalW)}%` : 'ไม่ได้ส่วนมรดก'),
        ],
      };
    }),
    triggered: [],
  };
}

function livelihoodView(ctx: Ctx, ch: Character): LivelihoodView | undefined {
  if (ageOf(ctx, ch) < ctx.content.balance.livelihood.minAge) return undefined;
  const now = occupationOf(ctx, ch);
  const price = ricePrice(ctx, placeOf(ctx, ch));
  const skill = (t: WorkTrade) => Math.round(ch.skills[t.skill] ?? 0);
  const yearly = (t: WorkTrade) => money(yearlyIncome(ctx, ch, t));
  const g = ch.goal;
  return {
    current: now ? `${now.label.th} — ปีนี้ได้ราว ${yearly(now)} ตำลึง (ฝีมือ ${skill(now)})` : ch.office ? 'รับราชการ' : null,
    rice: price >= 1.6 ? 'ข้าวแพงมาก คนที่ซื้อข้าวกินลำบาก' : price >= 1.12 ? 'ข้าวแพงกว่าปกติ' : price <= 0.88 ? 'ข้าวถูก' : 'ข้าวราคาปกติ',
    occupations: ch.office ? [] : workTrades(ctx).map((t) => {
      const problem = occupationProblem(ctx, ch, t);
      return {
        id: t.id, label: t.label.th, on: now?.id === t.id,
        hint: `ปีนี้ได้ราว ${yearly(t)} ตำลึง · ${t.work.rice === 'grows' ? 'ปีข้าวยากยังมีข้าวของตัวเอง' : t.work.rice === 'trades' ? 'ได้มากเมื่อราคาข้าวแต่ละเมืองต่างกัน' : 'ข้าวแพงแล้วคนจ้างน้อยลง'}`,
        ...(problem ? { problem: t.work.minSkill > skill(t) && problem.startsWith('ฝีมือ') ? `ฝีมือ ${skill(t)} ต้องถึง ${t.work.minSkill}` : problem } : {}),
      };
    }),
    goal: g ? {
      title: goalTitle(ctx, g),
      progress: Math.round(Math.min(1, (ctx.state.meta.day - g.startDay) / Math.max(1, g.dueDay - g.startDay)) * 100),
      yearsLeft: g.dueDay - ctx.state.meta.day > 365 ? `อีกราว ${Math.round((g.dueDay - ctx.state.meta.day) / 365)} ปี` : 'ภายในปีนี้หรือปีหน้า',
      odds: pct(goalOdds(ctx, ch, g)),
    } : null,
    goals: g ? [] : goalOffers(ctx, ch),
  };
}

/** ราชการของผัว — ผู้เล่นหญิงเห็นในแผงตัวละคร เพราะรายได้และเรื่องในกรมมาถึงเรือน */
function husbandOffice(ctx: Ctx, me: Character): string | null {
  const him = husbandInOffice(ctx, me);
  const s = him && officeStatus(ctx, him);
  return s ? `${him.name} (สามี): ${s}` : null;
}

const CARD_FOOTER = 'เกมจำลองตระกูลสมัยอยุธยา–ต้นรัตนโกสินทร์ (เรื่องแต่ง)';

/** การ์ดของชีวิตหนึ่งคน */
function lifeCard(ctx: Ctx, ch: Character): ChronicleCard {
  const S = ctx.state;
  const dyn = S.dynasties[S.meta.playerDynastyId];
  const end = ch.deathDay ?? S.meta.day;
  const born = yearOf(ctx, ch.birthDay);
  const kids = S.familyNodes[ch.familyNodeId]?.childIds.length ?? 0;
  const seen = ctx.content.history
    .filter((h) => h.year >= born + 5 && (h.year < yearOf(ctx, end) || (h.year === yearOf(ctx, end) && !!ch.deathDay)) && (h.kind === 'war' || h.kind === 'plague' || h.kind === 'famine'))
    .map((h) => `ผ่าน${ctx.tags.label(h.tag)} พ.ศ. ${h.year}`);
  const facts: ChronicleCard['facts'] = [
    ['อายุ', `${ageOf(ctx, ch, end)} ปี`],
    ['ลูก', kids ? `${kids} คน` : 'ไม่มี'],
    ['เงินที่ทิ้งไว้', `${Math.round(ch.social.wealth)} ตำลึง`],
    ['บุญ', String(Math.round(ch.merit))],
  ];
  if (ch.social.title) facts.unshift(['ยศ', ch.social.title]);
  return {
    kicker: dyn ? `ตระกูล${dyn.name}` : '',
    title: ch.name,
    epithet: lifeEpithet(ctx, ch),
    years: `พ.ศ. ${born}–${yearOf(ctx, end)}`,
    facts,
    highlights: [...new Set(seen)].slice(0, 5),
    footer: CARD_FOOTER,
  };
}

export function achievementsView(ctx: Ctx | null): AchievementView[] {
  const got = ctx?.state.meta.achieved ?? {};
  return ACHIEVEMENTS.map((a) => ({ id: a.id, name: a.name, desc: a.desc, secret: !!a.secret, ...(got[a.id] !== undefined ? { year: got[a.id]! } : {}) }));
}

export function deathNotice(ctx: Ctx, dead: Character, heir: Character | undefined, extinct: boolean): DeathNotice {
  return {
    name: dead.name,
    age: ageOf(ctx, dead, dead.deathDay ?? ctx.state.meta.day),
    year: yearOf(ctx, dead.deathDay ?? ctx.state.meta.day),
    cause: ctx.tags.label(dead.deathCause ?? 'situation:old_age'),
    ...(dead.deathCause === CAPTIVE_TAG ? { taken: true as const } : {}),
    ...(heir ? { heir: heir.name } : {}),
    extinct,
    epithet: lifeEpithet(ctx, dead),
    card: lifeCard(ctx, dead),
  };
}

export function endingView(ctx: Ctx, reason: EndReason, startYear: number): EndingView {
  const S = ctx.state;
  const dyn = must(S.dynasties[S.meta.playerDynastyId], 'dynasty');
  // จบตามเรื่อง = 1 ม.ค. ของ endYear จึงนับปีสุดท้ายที่เล่นครบ
  const year = yearOf(ctx, S.meta.day) - (reason === 'era' ? 1 : 0);
  const nodes = Object.values(S.familyNodes).filter((n) => n.dynastyId === dyn.id);
  const gens = nodes.map((n) => n.generation);
  const folded = dyn.branchSummaries.reduce((a, b) => a + b.memberCount, 0);
  const living = Object.values(S.characters).filter((c) => c.dynastyId === dyn.id && isAlive(c)).length;
  const facts: EndingView['facts'] = [
    ...(dyn.surname ? [['นามสกุล', dyn.surname] as [string, string]] : []),
    ['ช่วงเวลา', `พ.ศ. ${startYear}–${year} (${year - startYear} ปี)`],
    ['จำนวนรุ่น', String(gens.length ? Math.max(...gens) - Math.min(...gens) + 1 : 1)],
    ['คนในตระกูลตลอดเรื่อง', `${nodes.length + folded} คน${folded ? ` (รวมสายที่ยุบแล้ว ${folded} คน)` : ''}`],
    ['ยังมีชีวิต', `${living} คน`],
    ['บารมีตระกูล', String(Math.round(dyn.prestige * 10) / 10)],
  ];
  const sections: EndingView['sections'] = [];
  const heads = dyn.headHistory ?? [];
  const lives = dyn.lives ?? [];
  if (lives.length) sections.push({ title: 'ชีวิตที่ผ่านมา', items: lives.map((l) => `${l.name} พ.ศ. ${l.fromYear}–${l.toYear} — ${l.epithet}`) });
  if (heads.length) sections.push({ title: 'ผู้นำตระกูลแต่ละช่วง', items: heads.map((h) => `พ.ศ. ${h.fromYear} ${h.name}`) });
  const legends = dyn.legendIds.map((id) => S.legends[id]).filter((l) => !!l);
  if (legends.length) {
    sections.push({
      title: 'ตำนานที่ลูกหลานเล่าต่อ — กับเรื่องจริง',
      items: legends.flatMap((l) => [
        `เล่ากันว่า: ${renderLegend(ctx, l!, 'current')}`,
        `เรื่องจริง: ${renderLegend(ctx, l!, 'truth')} (คลาดไป ${pct(l!.divergence)}%${l!.writtenRecord ? ', จดลงสมุดข่อยแล้ว' : ''})`,
      ]),
    });
  }
  if (dyn.taboos.length) {
    sections.push({
      title: 'ข้อห้ามที่ยังถือกันอยู่',
      items: dyn.taboos.map((t) => `${t.kind === 'ban' ? 'ห้าม' : 'พิธีเกี่ยวกับ'}${ctx.tags.label(t.target)} — ${t.originKnown ? 'ยังรู้ต้นเหตุ' : 'ไม่มีใครจำต้นเหตุได้แล้ว'}`),
    });
  }
  return {
    reason,
    title: reason === 'era' ? `จบเรื่อง พ.ศ. ${year}` : `ตระกูล${dyn.name}สิ้นสาย พ.ศ. ${year}`,
    text: reason === 'era'
      ? `เรื่องของตระกูล${dyn.name}ดำเนินมาถึงปลายช่วงที่เกมครอบคลุม`
      : 'ไม่เหลือลูก หลาน หรือพี่น้องที่จะสืบตระกูลต่อ',
    facts,
    sections,
    card: {
      kicker: reason === 'era' ? 'ตระกูลที่อยู่มาจนจบเรื่อง' : 'ตระกูลที่สิ้นสาย',
      title: `ตระกูล${dyn.name}`,
      epithet: `${year - startYear} ปี ${facts.find((f) => f[0] === 'จำนวนรุ่น')![1]} รุ่น`,
      years: `พ.ศ. ${startYear}–${year}`,
      facts: facts.filter((f) => f[0] !== 'ช่วงเวลา' && f[0] !== 'จำนวนรุ่น'),
      highlights: lives.slice(-6).map((l) => `${l.name} — ${l.epithet}`),
      footer: CARD_FOOTER,
    },
  };
}

// ---------------------------------------------------------------------------
// ผลของตัวเลือก: เก็บค่าก่อนเลือก แล้วเทียบหลังเลือก → "บุญ +0.5 · ความหนักใจ −8" และความรู้สึกของคนใน event
// ---------------------------------------------------------------------------

/** ความรู้สึกเปลี่ยนอย่างน้อยเท่านี้จึงเด้งหน้าผล (ไม่มีตัวเลือกเสี่ยง) */
const RESULT_MIN_SHIFT = 5;

interface ChoiceSnapshot {
  stats: Record<string, number>;
  /** วัตร การเรียน คนนับถือ ของพระที่ไม่กำหนดวันสึก — บอกในหน้าผล แต่ไม่นับเป็นเหตุให้หยุดเวลา · เซฟที่ค้างกลางบทสนทนาจากรุ่นก่อนไม่มี */
  temple?: Record<string, number>;
  /** "<role>|in" = คนนั้นรู้สึกต่อผู้เล่น, "<role>|out" = ผู้เล่นรู้สึกต่อคนนั้น */
  opinions: Record<string, number>;
  /** คนที่เงินนับรวมเป็นของผู้เล่นตอนก่อนเลือก — หลังเลือกนับคนชุดเดิม (แต่งงานแยกเรือนแล้วเงินพ่อไม่ได้หายไปไหน) */
  payers: Array<Character['id']>;
  /** คนที่อยู่เรือนเดียวกันตอนก่อนเลือก — ญาติห่างก็มีความรู้สึกตั้งต้นเท่าคนใกล้ตัว ย้ายออกแล้วเทียบกับฐานเดิม */
  housemates: Array<Character['id']>;
}

const STAT_LABEL: Record<string, [label: string, scale: number, digits: number, higherIsGood: boolean]> = {
  merit: ['บุญ', 1, 1, true],
  stress: ['ความหนักใจ', 100, 0, false],
  wealth: ['เงินทอง', 1, 0, true],
  favor: ['ความโปรดปรานของเจ้ากรม', 100, 0, true],
  prestige: ['บารมีตระกูล', 1, 1, true],
  'cl:discipline': ['วัตร', 100, 0, true],
  'cl:learning': ['การเรียน', 100, 0, true],
  'cl:following': ['คนรอบวัด', 100, 0, true],
};

export function choiceSnapshot(ctx: Ctx, p: PreparedEvent, before?: Pick<ChoiceSnapshot, 'payers' | 'housemates'>): ChoiceSnapshot {
  const a = p.actor;
  const dyn = a.dynastyId ? ctx.state.dynasties[a.dynastyId] : undefined;
  const housemates = before?.housemates ?? (a.householdId ? Object.values(p.instance.bindings).filter((id) => ctx.state.characters[id]?.householdId === a.householdId) : []);
  const who = before?.payers ?? funds(ctx, a).map((c) => c.id);
  const wealth = who.reduce((sum, id) => sum + Math.max(0, ctx.state.characters[id]?.social.wealth ?? 0), 0);
  const stats: Record<string, number> = { merit: a.merit, stress: a.stress, wealth, prestige: dyn?.prestige ?? 0 };
  if (a.office) stats['favor'] = a.office.favor;
  const temple: Record<string, number> = {};
  if (a.cloister) for (const v of ['discipline', 'learning', 'following'] as const) temple[`cl:${v}`] = a.cloister[v];
  for (const [k, v] of Object.entries(a.skills)) stats[`skill:${k}`] = v;
  for (const t of SKILL_TRACKS) stats[`xp:${t.id}`] = totalXp(ctx, a, t.id);
  const opinions: Record<string, number> = {};
  for (const [role, id] of Object.entries(p.instance.bindings)) {
    if (role === 'actor' || id === a.id) continue;
    const near = housemates.includes(id) || undefined;
    opinions[`${role}|in`] = opinion(ctx, id, a.id, near);
    opinions[`${role}|out`] = opinion(ctx, a.id, id, near);
  }
  return { stats, temple, opinions, payers: who, housemates };
}

const HOW_MUCH = (v: number, some: number, much: number) => (v < some ? 'เล็กน้อย' : v >= much ? 'มาก' : '');
/** สิ่งที่เปลี่ยนเป็นคำ — ตัวเลขมีเฉพาะเงิน ซึ่งผู้เล่นเห็นอยู่แล้ว */
function changeWord(key: string, label: string, shown: number): string {
  const up = shown > 0;
  const n = Math.abs(shown);
  switch (key) {
    case 'merit': return up ? 'ได้บุญ' : 'เป็นบาป';
    case 'stress': return `${up ? 'หนักใจขึ้น' : 'สบายใจขึ้น'}${HOW_MUCH(n, 5, 15)}`;
    case 'wealth': return `${up ? 'ได้' : 'เสีย'}เงิน ${+n.toFixed(1)} ตำลึง`;
    case 'favor': return `เจ้ากรม${up ? 'พอใจขึ้น' : 'พอใจน้อยลง'}${HOW_MUCH(n, 5, 15)}`;
    case 'prestige': return up ? 'ตระกูลได้หน้า' : 'ตระกูลเสียหน้า';
    case 'cl:discipline': case 'cl:learning': case 'cl:following': return CLOISTER_FX[key.slice(3) as keyof typeof CLOISTER_FX][up ? 0 : 1];
    default: return up ? `ได้ฝึก${label}` : `${label}ถดถอย`;
  }
}
const feelingWord = (before: number, after: number) => {
  const [a, b] = [opinionWord(before), opinionWord(after)];
  return a !== b ? `${a} → ${b}` : `${after > before ? 'ดีขึ้น' : 'แย่ลง'} (ยัง${b})`;
};

/** ผลของทุกตัวเลือก · stop = เข้าเกณฑ์ขึ้นหน้าผลและหยุดเวลารอ ถ้าไม่เข้าเกณฑ์ หน้าจอสรุปที่มุมแล้วเดินต่อ */
export function choiceResult(
  ctx: Ctx, p: PreparedEvent, before: ChoiceSnapshot, report: EventReport, text: TextTable,
): ChoiceResult {
  const vars = eventVars(ctx, p, text);
  const after = choiceSnapshot(ctx, p, before);
  const changes: ChoiceResult['changes'] = [];
  // เพิ่งบวช ยังไม่มีค่าเดิมให้เทียบ จึงไม่บอก
  const temple = Object.entries(after.temple ?? {}).filter(([k]) => k in (before.temple ?? {}));
  for (const [k, v] of [...Object.entries(after.stats), ...temple]) {
    const d = v - (before.stats[k] ?? before.temple?.[k] ?? 0);
    const [label, scale, digits, up] = STAT_LABEL[k] ?? (k.startsWith('xp:') ? [`ความชำนาญสาย${trackName(k.slice(3) as SkillTrackId)}`, 1, 1, true] as const : undefined)
      ?? [ctx.content.chores.skillLabels[k.slice(6)] ?? t(text, 'skill', k.slice(6)), 1, 0, true];
    const shown = d * scale;
    if (Math.abs(shown) < (digits ? 0.05 : 0.5)) continue;
    const amount = `${shown > 0 ? '+' : '−'}${Math.abs(shown).toFixed(digits)}`;
    changes.push({ key: k, label, word: k.startsWith('xp:') ? `${label} ${signed(shown)}` : changeWord(k, label, shown), delta: k === 'wealth' ? `${amount} ตำลึง` : amount, good: (shown > 0) === up });
  }
  const relations: Array<ChoiceResult['relations'][number] & { role: string }> = [];
  for (const [key, v] of Object.entries(after.opinions)) {
    const prev = before.opinions[key] ?? 0;
    if (v === prev) continue;
    const [role, dir] = key.split('|');
    const name = vars[role!] ?? role!;
    relations.push({ role: role!, word: feelingWord(prev, v), who: dir === 'in' ? `${name}รู้สึกต่อ${p.actor.name}` : `${p.actor.name}รู้สึกต่อ${name}`, before: prev, after: v });
  }
  const opt = p.options.find((o) => o.id === report.optionId);
  const talk = !!p.def.nodes && !!opt?.replies;
  const outcome = report.outcome?.textKey
    ? { text: fill(text[ageKey(ctx, p, report.outcome.textKey, text)] ?? report.outcome.textKey, vars), failed: report.outcome.failed, ...(talk ? { talk: true as const } : {}) }
    : undefined;
  // เปลี่ยนนิดเดียว (ช่วยงานบ้านทุกวัน) ไม่ต้องเด้งหน้าผล — บันทึกยังมีบรรทัดตามปกติ
  // ตัวเลือกเสี่ยงที่สำเร็จแต่เปลี่ยนแค่ความหนักใจ/บุญเล็กน้อย (ขอไปเล่นแล้วแม่ยอม) ไม่ต้องเด้ง — พลาดเด้งเสมอ
  const shifted = relations.some((r) => Math.abs(r.after - r.before) >= RESULT_MIN_SHIFT);
  const weighty = changes.some((c) => c.label !== STAT_LABEL.stress![0] && c.label !== STAT_LABEL.merit![0] && !c.key.startsWith('cl:'));
  // คำตอบสุดท้ายของบทสนทนาต้องได้อ่านเสมอ
  const stop = shifted || !!(outcome && (outcome.failed || weighty || p.def.nodes));
  // ครั้งที่ไม่ขึ้นหน้าผลเมื่อก่อนไม่บอกอะไรเลย → บอกความรู้สึกเฉพาะคนที่ข้อความเอ่ยชื่อแล้ว ไม่เฉลยคนที่เรื่องยังปิดไว้
  const told = [...(p.instance.said ?? []).map((s) => text[s.told]), text[variantKey(ctx, p, text)], opt && text[ageKey(ctx, p, opt.textKey, text)], report.outcome?.textKey && text[ageKey(ctx, p, report.outcome.textKey, text)]].join(' ');
  return {
    title: titleOf(p, text),
    did: [...(p.instance.said ?? []).map((s) => fill(text[ageKey(ctx, p, s.chose, text)] ?? s.chose, vars)),
      opt ? fill(text[ageKey(ctx, p, opt.textKey, text)] ?? opt.textKey, { ...vars, ...opt.params }) : report.optionId].join(' → '),
    outcome, changes, stop,
    relations: relations.filter((r) => stop || told.includes(`{${r.role}}`)).map(({ role: _role, ...r }) => r),
  };
}

/** รายชื่อจากปุ่มหาคู่หรือรายชื่อบ่าวในเรือน — ใครบ้านไหน อยู่ไกลแค่ไหน นิสัยที่คนพูดถึง */
export function matchView(ctx: Ctx, mode: MatchView['mode'], people: Character[]): MatchView {
  return {
    mode,
    people: people.map((c) => {
      const p = c.personality;
      const said = mode === 'slave_wife'
        ? (p.agreeableness >= 0.65 ? 'ว่านอนสอนง่าย' : p.agreeableness <= 0.35 ? 'ปากจัด'
          : p.piety >= 0.7 ? 'ใฝ่บุญ' : p.boldness >= 0.65 ? 'ใจกล้า' : p.pride >= 0.7 ? 'ถือตัว'
          : p.resilience >= 0.65 ? 'สู้งาน' : p.imagination >= 0.65 ? 'ช่างคิด' : p.neuroticism >= 0.65 ? 'ขี้ตกใจ' : 'เรียบร้อย')
        : (p.agreeableness >= 0.65 ? 'ว่ากันว่าใจดี' : p.agreeableness <= 0.35 ? 'ว่ากันว่าปากจัด'
          : p.piety >= 0.7 ? 'ว่ากันว่าเข้าวัดเป็นนิจ' : p.boldness >= 0.65 ? 'ว่ากันว่าใจกล้า' : p.pride >= 0.7 ? 'ว่ากันว่าถือตัว' : '');
      const detail = mode === 'slave_wife'
        ? ['ทาสในเรือน', said].filter(Boolean).join(' · ')
        : [localOrigin(ctx, c), estateLabel(ctx, c.social.estate), DISTANCE_TH[c.local!.distance], said, familyTalk(ctx, c)].filter(Boolean).join(' · ');
      return {
        id: c.id, nodeId: c.familyNodeId, name: c.name, age: ageOf(ctx, c),
        detail,
        portraitTags: personTags(ctx, c),
      };
    }),
  };
}

/** คนสูงวัยคนนี้เป็นอะไรกับเรา */
function elderTie(ctx: Ctx, me: Character, c: Character): string {
  const N = ctx.state.familyNodes;
  const n = N[me.familyNodeId];
  const m = c.sex === 'm';
  const id = c.familyNodeId;
  const up = (x: FamilyNode | undefined) => [x?.fatherId, x?.motherId].filter((p): p is FamilyNode['id'] => !!p);
  if (up(n).includes(id)) return m ? 'พ่อของเรา' : 'แม่ของเรา';
  if (n?.fatherId && up(N[n.fatherId]).includes(id)) return m ? 'ปู่ของเรา' : 'ย่าของเรา';
  if (n?.motherId && up(N[n.motherId]).includes(id)) return m ? 'ตาของเรา' : 'ยายของเรา';
  for (const s of n?.spouseIds ?? []) if (up(N[s]).includes(id)) return `${m ? 'พ่อ' : 'แม่'}ของ${N[s]!.name}`;
  if (up(N[id]).some((p) => up(n).includes(p))) return `${c.birthDay < me.birthDay ? 'พี่' : 'น้อง'}${m ? 'ชาย' : 'สาว'}ของเรา`;
  if (up(N[id]).includes(me.familyNodeId)) return `ลูก${m ? 'ชาย' : 'สาว'}ของเรา`;
  return 'ญาติของเรา';
}

/** คนอยู่ดูแลได้อะไรจริงตอนหัวเรือนสิ้น (handover.ts: คู่ของหัวเรือนก่อน แล้วลูกที่อยู่ดูแล) */
function keeperGets(ctx: Ctx, me: Character, hh: Household, u: Unit): string {
  const head = ctx.state.characters[hh.headId]!;
  const who = head.id === me.id ? 'เรา' : head.name;
  if (!livingChildren(ctx, head).includes(u.root)) return `ไม่ใช่ลูกของ${who} จึงไม่ได้สืบเรือนนี้`;
  const mate = livingSpouse(ctx, head);
  return `เรือน ที่นา และบ่าวทาสของเรือนนี้เป็นของ${u.root.name}ต่อเมื่อ${who}สิ้น${mate && mate.householdId === hh.id ? ` (ถ้า${mate.id === me.id ? 'เรา' : mate.name}ยังอยู่ เป็นหัวเรือนก่อน)` : ''}`;
}

/** ครอบครัวในเรือนและเรือนที่แยกออกไป — ปุ่มถาม ...Problem ตัวเดียวกับที่ทำจริง */
function familiesView(ctx: Ctx, me: Character, hh: Household): Pick<HouseholdView, 'families' | 'branches' | 'lostBranches' | 'crowd' | 'leave' | 'elders'> {
  const S = ctx.state;
  const B = ctx.content.balance.household;
  const keeper = keeperOf(ctx, hh);
  const manage = canManage(ctx, me)?.id === hh.id;
  const nextYear = yearStart(ctx, yearOf(ctx, S.meta.day) + 1);
  const firstNewYear = (day: number) => yearOf(ctx, day) + (dayOfYear(ctx, day) === 0 ? 0 : 1); // แยกกันวันขึ้นปี
  const queue = readyToLeave(ctx, hh, nextYear).map((u) => u.root.id); // ใครถึงคราวตอนขึ้นปีหน้า
  const perYear = leavePerYear(ctx, hh);
  const land = spareLand(ctx, hh);
  const upset = (c: Character) => c.troubles?.some((t) => t.cause === 'crowded') && crowding(ctx, hh) > 0;
  // คนที่ไปก่อนอยู่บนสุด แล้วคนที่ยังไม่ถึงคราวตามวัน คนที่ไม่แยกอยู่ท้าย
  const order = (u: Unit) => { const at = queue.indexOf(u.root.id); const why = staysWhy(ctx, hh, u, keeper, nextYear); return at >= 0 ? at : why === 'keeper' || why === 'heir' || why === 'player' ? 1e9 : 1e4 + Math.max(0, (u.root.moveOutDay ?? 0) - S.meta.day); };
  const families = unitsOf(ctx, hh).sort((a, b) => order(a) - order(b)).map((u): FamilyUnitView => {
    const why = staysWhy(ctx, hh, u, keeper);
    const own = u.members.some((m) => m.id === me.id);
    const place = queue.indexOf(u.root.id);
    const wait = moveProblem(ctx, hh, u);
    const soon = place >= 0 && place < perYear;
    const note = own && why === 'player' ? 'ครอบครัวของเรา' : why === 'keeper' ? 'อยู่ดูแลเรือนนี้ ไม่แยกไป' : why === 'heir' ? 'ผู้นำตระกูลอยู่ในครอบครัวนี้ ไม่แยกไป'
      : wait ? `จะแยกเรือนเมื่อพร้อม (${wait})` : soon ? 'จะแยกเรือนต้นปีหน้า' : place >= 0 ? `รอแยกเรือน มีอีก ${place} ครอบครัวไปก่อน`
        : u.couple ? `${why === 'asked' ? 'รับปากอยู่ต่อ จะ' : 'จะ'}แยกเรือนต้นปี ${firstNewYear(u.root.moveOutDay ?? S.meta.day)}` : 'อยู่ด้วยกันไปก่อน';
    const worried = u.members.filter(upset).map((c) => c.name);
    const act = (id: 'stay' | 'send' | 'keep', label: string, hint: string, problem: string | undefined) => ({ id, label, hint, ...(problem ? { problem } : {}) });
    return {
      id: u.root.id, nodeId: u.root.familyNodeId, name: unitName(ctx, hh, u), count: u.members.length, note,
      people: u.members.map((m) => `${m.name} ${ageOf(ctx, m)} ปี`).join(' · '), leavingSoon: soon && !own && !wait,
      ...(worried.length ? { worried: `${worried.length === 2 ? worried.join('กับ') : worried.slice(0, 3).join(' ')}${worried.length > 3 ? ` และอีก ${worried.length - 3} คน ` : worried.length === 3 ? ' ' : ''}หนักใจเรื่องเรือนแน่น` } : {}),
      actions: !manage || own ? [] : [
        ...(why === 'keeper' || why === 'heir' ? [] : [act('stay', 'ขอให้อยู่ต่อ', `อยู่ด้วยกันต่ออีก ${B.stayYears} ปี${u.root.askedStay ? ' · ขอซ้ำ เริ่มไม่พอใจ' : ''}`, stayProblem(ctx, me, hh, u))]),
        act('send', 'ให้ไปตั้งเรือนเอง', why ? 'ไม่เสียเงิน · ยังไม่ถึงคราว จะน้อยใจ' : 'ไม่เสียเงิน', sendProblem(ctx, me, hh, u)),
        ...(why === 'keeper' && keeper?.id === u.root.id ? [] : [act('keep', 'ให้อยู่ดูแลเรือนนี้', `ไม่แยกไป · ${keeperGets(ctx, me, hh, u)} · คนที่อยู่ดูแลเดิมแยกได้เมื่อถึงคราว`, keeperProblem(ctx, me, hh, u))]),
      ],
      ...(!manage || own ? {} : { build: {
        landMax: land, landNote: land ? `แบ่งแล้วเป็นของเขา เรือนเราเหลืออย่างน้อย ${B.keepLand} แปลง` : `เรือนเราต้องเหลือที่นาอย่างน้อย ${B.keepLand} แปลง จึงยังแบ่งไม่ได้`,
        sizes: HOUSE_TIERS.slice(0, B.buildTierMax).map((t) => {
          const problem = buildProblem(ctx, me, hh, u, t.tier);
          return { tier: t.tier, name: t.name, cost: buildCost(ctx, me, t.tier), hint: `จุ ${t.capacity} คน · ${u.root.name}ผูกพันกับเรามากขึ้น · บารมีตระกูล +${buildGain(ctx, t.tier, 0).prestige}`, ...(problem ? { problem } : {}) };
        }),
      } }),
    };
  });
  const x = houseMembersCount(ctx, hh) - houseCapacity(ctx, hh);
  const names = hh.memberIds.map((id) => S.characters[id]).filter(isAlive).filter(upset).map((c) => c.name);
  const biggest = houseTierOf(hh).tier >= HOUSE_TIERS.length;
  const out = leaveHomeUnit(ctx, me);
  const alive = branchHouses(ctx, me);
  const lone = out ? leftAlone(ctx, hh, out.u).map((c) => c.name) : [];
  /** ส่งคนกลุ่มนี้ไปแล้ว ใครในเรือนเราจะไม่มีคนดูแลเสียเอง */
  const careWarn = (who: Character[]) => {
    const left = leftAlone(ctx, hh, { members: who }).map((c) => (c.id === me.id ? 'เรา' : c.name));
    return left.length ? { warn: `${left.join('กับ')}จะไม่เหลือคนวัยทำงานอยู่ดูแล` } : {};
  };
  const mineAt = (h: Household) => h.branchOf || h.id === hh.branchOf ? undefined : h.memberIds.map((id) => S.characters[id]).find((c) => isAlive(c) && c.id !== h.headId && livingChildren(ctx, me).includes(c))?.name;
  return {
    families,
    ...(x > 0 ? { crowd: `คนเกินที่จุได้ ${x} คน ${names.length ? `${names.slice(0, 4).join(' ')}${names.length > 4 ? ` และอีก ${names.length - 4} คน` : ''}กำลังหนักใจเรื่องนี้ ` : ''}ยิ่งแน่นยิ่งหนักใจและป่วยง่าย ${
      !manage ? 'เจ้าเรือนเป็นคนตัดสินใจเรื่องนี้' : biggest ? 'เรือนใหญ่ที่สุดแล้ว ปลูกเรือนแยกให้ลูกหลานได้' : 'ขยายเรือนหรือปลูกเรือนแยกให้ลูกหลานได้'}` } : {}),
    ...(out && hh.headId !== me.id && !manage ? { leave: { hint: `ไม่เสียเงิน · ไปกัน ${out.u.members.length} คน · ที่นาและเรือนนี้ยังเป็นของเจ้าเรือน`, ...(lone.length ? { warn: `${lone.join('กับ')}จะไม่เหลือคนวัยทำงานอยู่ดูแล` } : {}), ...(out.problem ? { problem: out.problem } : {}) } } : {}),
    branches: alive.map((h): BranchHouseView => {
      const head = S.characters[h.headId]!;
      const visit = visitProblem(ctx, me, h);
      const help = helpProblem(ctx, me, h);
      return {
        id: h.id, nodeId: head.familyNodeId, name: `เรือนของ${head.name}`,
        note: `${houseMembersCount(ctx, h)} คน อยู่ที่${placeName(ctx, h.placeId)}${h.id === hh.branchOf ? ' · เรือนเดิมที่เราแยกมา' : h.foundedDay !== undefined ? ` · แยกไปปี ${yearOf(ctx, h.foundedDay)}` : ''}${mineAt(h) ? ` · ${mineAt(h)}อยู่เรือนนี้` : ''}`,
        visit: { hint: `${B.visitCost} ตำลึง · คนในเรือนนั้นสนิทกับเราขึ้น`, ...(visit ? { problem: visit } : {}) },
        help: { hint: `ได้ราว ${helpAmount(ctx, h)} ตำลึง`, ...(help ? { problem: help } : {}) },
      };
    }),
    elders: careRequests(ctx, me).slice(0, 3).map((r) => ({
      id: r.hh.id, name: r.elder.name,
      text: `${r.elder.name} ${elderTie(ctx, me, r.elder)} อายุ ${ageOf(ctx, r.elder)} ปี ${houseMembersCount(ctx, r.hh) > 1 ? 'ไม่มีคนวัยทำงานอยู่ด้วย' : 'อยู่เรือนคนเดียว'} ถ้าไม่ส่งใครไป ก็อยู่กันอย่างเดิม อาจมีญาติเรือนอื่นมาดูแลภายหลัง`,
      options: r.options.slice(0, 3).map((o) => ({ who: o.who[0]!.id, label: `ให้${o.name}ไปอยู่ดูแล`, hint: `ย้ายไปอยู่เรือนนั้นเลย ${o.who.length} คน (${o.who.map((c) => `${c.name} ${ageOf(ctx, c)} ปี`).join(' · ')}) เรือนเราเหลือ ${houseMembersCount(ctx, hh) - o.who.length} คน · ${r.elder.name}ผูกพันกับเรามากขึ้น`, ...careWarn(o.who) })),
    })),
    lostBranches: (S.meta.branches ?? []).filter((b) => b.id !== hh.id && !alive.some((h) => h.id === b.id)).map((b) => `เรือนที่${b.name}แยกไปปี ${b.year}`),
  };
}

const yearlyCost = (n: number) => (n < 0.05 ? 'แทบไม่ต้องจ่าย' : `ปีละราว ${n < 10 ? n.toFixed(1) : Math.round(n)} ตำลึง`);
/** สภาพเรือน การดูแล และงานใหญ่ — คนที่ไม่ได้จัดการเรือนเห็นแต่สภาพ */
function homeState(ctx: Ctx, me: Character, hh: Household): HouseholdView['state'] {
  const look = houseLook(ctx, hh);
  const notes = homeNotes(ctx, hh);
  if (canManage(ctx, me) !== hh) return { ...look, notes, acts: [] };
  const worn = stateOf(ctx, hh).wear > 0.1;
  // ยังไม่ได้ขยายที่ใหม่: ที่เดิมในกรุงเก่ายังกลับไปได้ หรือให้ญาติไปแทนเมื่อติดราชการ
  const back = waysBack(ctx, me, hh);
  const label = { hire: 'จ้างช่างซ่อมทั้งหลัง', hands: 'ลงแรงซ่อมกันเอง', board: 'ปลูกเรือนไม้หลังแรกที่นี่', return: 'กลับไปปลูกบนที่เดิม', send: 'ให้ญาติกลับไปปลูกบนที่เดิม' };
  const hut = isHut(hh);
  const brick = stateOf(ctx, hh).style === 'brick';
  const ids: Array<keyof typeof label> = hh.building ? [] : hut ? [...back, 'board'] : [...back, ...(worn ? ['hire' as const, 'hands' as const] : [])];
  // บอกเฉพาะผลที่ได้จริงตอนนี้: เรือนไม้ไผ่ไม่มีข้อดีของการดูแล เรือนที่ทรุดไปแล้วต้องซ่อมกลับมาก่อน (wellKept) และตึกหลังคาไม่เปิด (rainsTick)
  const kept = stateOf(ctx, hh).wear > ctx.content.balance.house.keptTo ? `${brick ? 'ซ่อมที่ร้าว' : 'เปลี่ยนไม้ที่ผุ'}ไปทีละปี เรือนกลับมาดีแล้วคนในเรือนจึงหายเหนื่อยเร็ว` : `${brick ? 'ฉาบปูนก่อนร้าว' : 'เปลี่ยนไม้ก่อนผุ'} คนในเรือนหายเหนื่อยเร็ว ไปสู่ขอใครก็มีหน้า`;
  const tail = hut ? { mend: 'เปลี่ยนตอกกับจากที่ขาด หน้าฝนยังลำบากอยู่', keep: 'เปลี่ยนตอกกับจากก่อนขาด หน้าฝนยังลำบากอยู่' } : { mend: `ซ่อมที่รั่วที่${brick ? 'ร้าว' : 'ผุ'} นานปีเข้าก็ยังต้องซ่อมใหญ่`, keep: kept };
  const note = (id: HouseCare) => (id === 'leave' ? hut ? 'ไม่ต้องจ่าย แต่เรือนไม้ไผ่ทรุดเร็ว' : `ไม่ต้องจ่าย แต่เรือนทรุดลงทุกปี ${brick ? 'นานเข้าห้องริมจะนอนไม่ได้' : 'พอเก่าแล้วหลังคาอาจเปิดกลางฝน ของเสีย คนเจ็บ'}`
    : `${careDue(ctx, hh, id) ? '' : 'ตอนนี้ยังไม่ต้องซ่อม ต่อไป'}${yearlyCost(careCost(ctx, hh, id))} ${tail[id]}`);
  return {
    ...look, notes,
    care: { current: stateOf(ctx, hh).care ?? 'mend', options: (['leave', 'mend', 'keep'] as const).map((id) => ({ id, label: CARE_HOUSE_TH[id], note: note(id) })) },
    acts: ids.map((id) => {
      const problem = homeProblem(ctx, me, id);
      const { cost, notes: got } = homePlan(ctx, me, id);
      return { id, label: `${label[id]} (${cost} ตำลึง)`, hint: got.map((n) => n.text).join(' · '), ...(problem ? { problem } : {}) };
    }),
  };
}

/** ภาพของเรือน: แบบอื่นมีภาพของแบบนั้น · เรือนไทยทรุดมากใช้ภาพเรือนทรุด นอกนั้นตามขนาด */
function houseArt(ctx: Ctx, hh: Household): string {
  const s = stateOf(ctx, hh);
  return s.style === 'bamboo' ? 'house:hut' : s.style !== 'thai' ? `house-style:${s.style}` : s.wear > ctx.content.balance.house.bands[1] ? 'house-worn:thai' : `house:${houseTierOf(hh).tier}`;
}

/** แบบเรือนที่ปลูกแทนได้ พร้อมข้อดีข้อเสียและคนในเรือนที่คงไม่ชอบ — บอกครบก่อนกด */
function stylesView(ctx: Ctx, me: Character, hh: Household): HouseholdView['styles'] {
  if (canManage(ctx, me) !== hh || hh.building) return [];
  return stylesFor(ctx, hh).map((id) => {
    const p = stylePlan(ctx, me, hh, id);
    const { good, bad } = styleTraits(ctx, hh, id);
    const problem = styleProblem(ctx, me, id);
    const care = careCost(ctx, styledHome(ctx, hh, id), 'mend');
    return {
      id, name: id === 'thai' ? `${STYLE_LABEL[id]} · ${p.name}` : p.name, cost: p.cost,
      hint: `จุ ${p.capacity} คน · รอช่าง ${p.months} เดือน${p.sale ? ` · เรือนเก่าขายได้ราว ${p.sale} ตำลึงเมื่อย้าย` : ''} · ซ่อมตามควร${yearlyCost(care)}`,
      notes: [
        ...(p.members > p.capacity ? [{ text: `เล็กไป ตอนนี้อยู่กัน ${p.members} คน`, tone: 'bad' as const }] : []),
        ...(p.prestige ? [{ text: `บารมีตระกูล +${p.prestige} หลังแรกของตระกูลเท่านั้น`, tone: 'good' as const }] : []),
        ...good.map((text) => ({ text, tone: 'good' as const })), ...bad.map((text) => ({ text, tone: 'bad' as const })),
        ...eyeLines(eyesOn(ctx, hh, id, me), true).map((e) => ({ text: e.text, tone: e.good ? 'good' as const : 'bad' as const })),
      ],
      ...(problem ? { problem } : {}),
    };
  });
}

/** แผงเรือนของผู้เล่น — เงินเข้าออกต่อเดือน ขยายเรือน ซื้อที่นา และสั่งงานทาสในเรือน */
function householdView(ctx: Ctx, ch: Character): HouseholdView | undefined {
  const hh = ch.householdId ? ctx.state.households[ch.householdId] : undefined;
  if (!hh) return undefined;
  const S = ctx.state;
  const head = S.characters[hh.headId];
  const r = hh.retainers;
  const m = householdMonth(ctx, hh);
  // เก็บและจ่ายทุกเดือน แต่ยอดต่อเดือนเล็กจนอ่านยาก — แสดงเป็นยอดต่อปี
  const money = (perMonth: number) => { const y = perMonth * 12; return (y >= 10 ? Math.round(y) : Math.round(y * 10) / 10).toString(); };
  const members = houseMembersCount(ctx, hh);
  const cap = houseCapacity(ctx, hh);
  const tierDef = houseTierOf(hh);
  const crowded = members > cap;
  const landPlots = landOf(ctx, hh);
  const lines = [
    `ตั้งอยู่ที่${placeName(ctx, hh.placeId)}${refugeOf(ctx, hh) ? ` (ตอนนี้หนีไข้ป่วงไปอยู่${placeName(ctx, refugeOf(ctx, hh)!)})` : ''}`,
    `คนในเรือน ${members}/${cap} คน${crowded ? ' (เรือนคับแคบ คนในเรือนอึดอัดใจ)' : ''} — ค่ากินอยู่ปีละ ${money(m.upkeep)} ตำลึง`,
  ];
  if (landPlots > 0) {
    const l = landHands(ctx, hh);
    const who = [`คนในเรือนทำเอง ${l.own}`, l.bySlaves ? `ทาสทำ ${l.bySlaves}` : null, l.oldDeal ? `คนนอกทำตามข้อตกลงเดิม ${l.oldDeal}` : null, l.shared ? `แบ่งข้าวกับคนทำ ${l.shared}` : null].filter(Boolean).join(' · ');
    const spirit = houseSpirit(ctx, hh);
    lines.push(`ที่นาและสวน ${landPlots} แปลง${landPlots > l.own ? ` (${who})` : ''} — ผลผลิตปีละ ${money(m.landYield)} ตำลึง${spirit < 0.95 ? ` · คนในเรือนมีเรื่องหนักใจ ทำนาได้ราว ${Math.round(spirit * 100)}%` : ''}`);
  }
  if (r?.that) {
    const taskName = SLAVE_TASK_TH[hh.slaveTask ?? 'farm'].label;
    lines.push(`ทาส ${r.that} คน (${loyaltyText(r.loyalty)} · หน้าที่: ${taskName}) — ค่าเลี้ยงดูปีละ ${money(m.slaveCost)} ตำลึง · ทำเงินได้ปีละ ${money(m.slaveYield)} ตำลึง`);
  }
  if (r?.phrai) lines.push(`ไพร่ในสังกัด ${r.phrai} คน — ของกำนัลปีละ ${money(m.phraiGifts)} ตำลึง`);
  const net = m.slaveYield + m.phraiGifts + m.landYield - m.upkeep - m.slaveCost;
  const netText = `เรือนนี้${net >= 0 ? 'ได้' : 'เสีย'}ปีละ ${money(Math.abs(net))} ตำลึง`;
  lines.push(`รวม${netText} หักและรับทุกเดือน (ไม่นับรายได้จากราชการ)`);
  const C = ctx.content.balance.servants.care;
  const note = (id: keyof typeof C) => id === 'stingy' ? 'ประหยัด แต่ทาสทำงานไม่เต็มมือ ป่วยตายและหนีง่าย ชาวบ้านติฉิน'
    : id === 'generous' ? 'จ่ายมาก ทาสรักนาย ทำงานดี อยู่ยาว ได้บุญ' : 'เลี้ยงดูพอสมควร';

  const manage = Boolean(canManage(ctx, ch));
  const totalPurse = purse(ctx, ch);
  const expCost = expandHouseCost(ctx, hh);
  const growNo = growProblem(ctx, hh);
  const nextTier = HOUSE_TIERS.find((t) => t.tier === tierDef.tier + 1);
  // แบบนี้ใหญ่ได้เท่านี้: ไม่มีปุ่มขยายให้กด บอกเหตุผลอย่างเดียว
  const full = !!nextTier && nextTier.tier > ctx.content.balance.house.styles[isHut(hh) ? 'thai' : stateOf(ctx, hh).style].tiers[1];
  const lCost = landCost(ctx, hh);
  const slaveBuyCost = 8;

  return {
    title: head && head.id !== ch.id ? `เรือนของ${head.name}` : 'เรือนของเรา',
    tier: tierDef.tier,
    hut: isHut(hh),
    art: houseArt(ctx, hh),
    styles: stylesView(ctx, ch, hh),
    eyes: eyeLines(eyesOn(ctx, hh), false).map((e) => e.text),
    tierName: houseName(hh),
    tierDesc: houseDesc(hh),
    state: homeState(ctx, ch, hh),
    members,
    capacity: cap,
    crowded,
    ...familiesView(ctx, ch, hh),
    net: netText,
    landPlots,
    lines,
    canManage: manage,
    ...(full ? { full: growNo } : {}),
    buildSqueeze: buildSqueeze(ctx, hh) > 0,
    expand: nextTier && expCost !== null && !full ? {
      nextName: tierName(nextTier.tier, isHut(hh) ? 'thai' : stateOf(ctx, hh).style),
      nextCapacity: nextTier.capacity - (ctx.content.balance.house.styles[stateOf(ctx, hh).style].room ?? 0),
      cost: expCost,
      canAfford: manage && !growNo && totalPurse >= expCost,
      ...(growNo ? { problem: growNo } : {}),
    } : undefined,
    buyLand: landPlots < landCap(hh) ? {
      cost: lCost,
      canAfford: manage && totalPurse >= lCost,
      yearly: nextPlotYield(ctx, hh),
      ...(landHands(ctx, hh, landPlots + 1).shared > landHands(ctx, hh).shared ? {
        shared: `ตอนนี้ไม่มีคนทำแปลงถัดไป ต้องให้คนอื่นทำแล้วแบ่งข้าวกัน เรือนได้ราว ${Math.round(ctx.content.balance.servants.shareRate * 10)} ใน 10 ส่วน${institutionActive(ctx, 'slavery') ? ` · ทาสที่ทำนาทุก ${ctx.content.balance.servants.slavesPerPlot} คนทำเองได้อีกแปลง` : ''}`,
      } : {}),
    } : undefined,
    slaveActions: manage && (r?.that || institutionActive(ctx, 'slavery')) ? {
      canBuy: institutionActive(ctx, 'slavery') && totalPurse >= slaveBuyCost && (r?.that ?? 0) < slaveCapacity(ctx, hh),
      buyCost: slaveBuyCost,
      canFree: (r?.that ?? 0) > 0 && (hh.lastFreedDay === undefined || S.meta.day - hh.lastFreedDay >= 360),
    } : undefined,
    slaveConcubine: !slaveConcubineProblem(ctx, ch),
    care: r?.that && manage ? {
      current: hh.care ?? 'normal',
      options: (['stingy', 'normal', 'generous'] as const).map((id) => ({ id, label: CARE_TH[id], note: `ค่าเลี้ยงดูทาสคนละ ${C[id].cost} ตำลึงต่อปี · ${note(id)}` })),
    } : undefined,
    slaveTask: r?.that && manage ? {
      current: hh.slaveTask ?? 'farm',
      options: (['farm', 'house', 'guard'] as const).map((id) => ({ id, label: SLAVE_TASK_TH[id].label, note: SLAVE_TASK_TH[id].note })),
    } : undefined,
  };
}

const GROUPS: InteractionView['groups'] = [
  { id: 'current', title: 'กำลังทำ' }, { id: 'heart', title: 'ใจ' }, { id: 'robe', title: 'เรื่องบวช' }, { id: 'know', title: 'ผูกสัมพันธ์' }, { id: 'teach', title: 'สอนที่เรือน' }, { id: 'future', title: 'อนาคต' }, { id: 'secret', title: 'เรื่องลับ' },
];
const PAGES = [{ id: 'skill', title: 'สอนวิชาให้' }, { id: 'habit', title: 'ฝึกนิสัยให้' }, { id: 'office', title: 'ฝากราชการให้' }, { id: 'promise', title: 'หมั้นไว้ให้' }];

export function interactionView(ctx: Ctx, targetId: string, text: TextTable): InteractionView {
  const me = must(ctx.state.characters[ctx.state.meta.playerCharacterId], 'player');
  const target = targetId === SELF ? me : must(ctx.state.characters[targetId as Character['id']], 'คนนี้');
  const actions = interactionsFor(ctx, me, target);
  const tie = target === me ? undefined : kinTies(ctx, me).get(target);
  const best = bestSkill(target, text);
  return {
    name: target.name,
    title: target === me ? (actions.some((a) => a.group === 'robe') ? 'เรื่องของตัวเอง' : 'หาทางคลายใจ (ปีละครั้ง)') : interactionTitle(ctx, me, target, tie),
    ...(tie ? { about: [`${tie} อายุ ${ageOf(ctx, target)} ปี`, placeWord(ctx, me, target), best && `เก่งที่สุดคือ${best}`, ...natureWords(target)].filter(Boolean).join(' · ') } : {}),
    current: target === me ? [] : raiseNow(ctx, target), past: target === me ? [] : (target.raised ?? []).map(noteText),
    groups: GROUPS, pages: PAGES.map((p) => ({ id: p.id, title: `${p.title}${target.name}` })), actions,
  };
}
