// npm run sim:check — รันโลกจริง (advanceDay) หลาย seed แล้วตรวจ invariant ของ state
// exit code ≠ 0 เมื่อมีข้อใดผิด → ใช้เป็น regression test ได้โดยไม่ต้องมี test framework
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildContentDB, everyOption, everyReply } from './content';
import { epochJd, formatLunar, formatPortuguese, gregorianToJd, lunarFromJd, solarDate, yearsToDays } from './core/calendar';
import { ageOf, commitRng, dayOfYear, isAlive, isNovice, lunarOf, makeCtx, yearOf, yearStart, type Ctx } from './core/ctx';
import { bargeToday, bargeYear } from './systems/barge';
import type { Character, ContentDB, GameEventDef } from './core/types';
import { inflictWound, selectPart, tickWounds } from './systems/body';
import { inoculationEvent, mortalityYearTick, yearlyDeathRisk } from './systems/mortality';
import { feudEvent } from './systems/feud';
import { adoptionEvent } from './systems/adoption';
import { darkYearEvent, hasSecret, PLOT_UNTIL } from './systems/dark';
import { ACHIEVEMENTS, newAchievements } from './systems/achievements';
import { goalOffers, goalYearEvent, livelihoodMonthTick, newsDelay, occupationProblem, ricePrice, setOccupation, startGoal, workTrades, yearlyIncome } from './systems/livelihood';
import { husbandYearTick, kinSkillsYearTick } from './systems/homelife';
import { chooseOption, prepareEvent, prepareFollowUp, requirementsMet, type PreparedEvent } from './systems/events';
import { createHousehold, emptyState, livingChildren, marry, spawnCharacter, wed } from './systems/factory';
import { applyHistoricalShocks, estateHeirs, heirCandidates, markDead, performHandover, settleDeath } from './systems/handover';
import { CAPTIVE_TAG } from './systems/war';
import { applyCampaign, atWar, campaignBindings, CAMPAIGNS, resolveCampaign, SUBSTITUTE_DEATH, SUBSTITUTE_FLOOR, substituteDeathChance } from './systems/campaign';
import { knownLocals, setRelation, spawnLocal } from './systems/acquaintance';
import { applyMarriageStep, purse } from './systems/marriage';
import { activeIntent, planIntent, startIntent, targetProblem } from './systems/intent';
import { bootstrapScenario } from './systems/scenario';
import { kinYearTick, markNursing, parentIllnessEvent } from './systems/lifeEvents';
import { applyCareer, careerSkill, careerYearTick, nobleFriend, officeRank, officeStatus, officeTier } from './systems/career';
import { companions, habitOption, ROUTINE, routineOption } from './systems/festivals';
import { findSlaveConcubines, interactionsFor, performInteraction, takeSlaveConcubine } from './systems/interactions';
import { dropMatches } from './systems/matchmaking';
import { buyHouseholdLand, buyHouseholdSlave, expandHousehold, freeHouseholdSlave, houseCapacity, householdMonth, houseMembersCount, endSlaveEstate, servantsYearTick } from './systems/servants';
import { draftCallEvent, draftToday } from './systems/draft';
import { openPerks, perkById, perkRiskMult, perkState, perkSum } from './systems/perks';
import { focusCost, unlockPerk, hasPerk, legacyLevel, mortalityShield, setSkillFocus, SKILL_TRACKS, skillsMonthTick, skillsYearTick, LEGACY_TRACKS, unlockDynastyLegacy, unlockNextPerk } from './systems/skills';
import { CAUSES } from './systems/raisedWife';
import { jealousyEvent, livingWives, minorWifeProblem, takeMinorWife } from './systems/wives';
import { advanceDay, lifeMilestones } from './systems/world';
import { noviceSendEvent } from './systems/study';
import { allowedAt, whereabouts } from './systems/whereabouts';
import { achievementsView, endingView, eraConditions, eraPins, eventView, familyTalk, playerView } from './engine/views';
import { settlePlayerDeath } from './engine/death';
import type { Push } from './engine/protocol';
import { buryValuables, unearthBuried, warBadges, warDeathMult } from './systems/war';
import { riskChance } from './systems/will';
import { activeFiction, drawFictionEvents, isFictionYear } from './systems/fiction';
import { eraAt, institutionActive } from './systems/eras';
import { historyEventsToday, historyNewsToday } from './systems/historyEvents';
import { surnameYearTick, takeSurname } from './systems/surname';
import { junkToday } from './systems/junk';
import { capitalAt, followCapital, moveForOffice, placeOf } from './systems/places';
import { findTrips } from './systems/travel';
import { inBaht, moneyWords } from './engine/money';
import { epidemicToday } from './systems/epidemic';
import { END_YEAR } from './systems/scenario';

const load = (f: string) => JSON.parse(readFileSync(join(process.cwd(), 'public', 'content', f), 'utf8'));
const content: ContentDB = buildContentDB({
  names: load('names.json'),
  tags: load('tags.json'),
  anatomy: load('anatomy.json'),
  traitKinds: load('traitKinds.json'),
  events: load('events.json'),
  rules: load('rules.json'),
  intents: load('intents.json'),
  offices: load('offices.json'),
  chores: load('chores.json'),
  balance: load('balance.json'),
  places: load('places.json'),
});
const SEEDS = Number(process.argv[2] ?? 5);
const INVEST = process.argv[3] === 'invest';
/** โหมด long (npm run sim:check -- 10 long): เล่นต่อหลัง 2489 ถึง 2600 แบบกดเล่นต่อ — รายงานเงิน/สิ้นสาย/ขนาดเซฟรายศตวรรษ ไม่นับ balanceCheck */
const LONG = process.argv[3] === 'long';
const LONG_END_YEAR = 2600;
const longSamples: Record<number, { wealth: number[]; family: number[]; alive: number }> = { 2490: { wealth: [], family: [], alive: 0 }, 2500: { wealth: [], family: [], alive: 0 }, 2590: { wealth: [], family: [], alive: 0 } };
let failed = 0;

function check(label: string, problems: string[]) {
  if (!problems.length) return;
  failed++;
  console.log(`  ✗ ${label}: ${problems.length} — ${problems.slice(0, 3).join('; ')}`);
}

function invariants(ctx: Ctx, ended: boolean): void {
  const S = ctx.state;
  const alive = (id: string | null | undefined) => !!id && isAlive(S.characters[id as keyof typeof S.characters]);
  // ตระกูลสิ้นสาย = เกมจบตรงนั้น ไม่มี handover/settle ของผู้เล่นคนสุดท้าย (และไม่ถูกเซฟ) → ข้ามข้อที่เกี่ยวกับมรดก
  if (!ended) {
    check('ของที่เจ้าของตายหรือถูกลบไปแล้ว', Object.values(S.items).filter((i) => i.ownerCharacterId && !alive(i.ownerCharacterId)).map((i) => i.id));
    check('เรือนที่หัวเรือนไม่มีชีวิต', Object.values(S.households).filter((h) => !alive(h.headId)).map((h) => h.id));
    check('สมาชิกเรือนที่ตายแล้ว', Object.values(S.households).flatMap((h) => h.memberIds.filter((id) => !alive(id))));
    check('คนตายที่ยังถือเงิน', Object.values(S.characters).filter((c) => !isAlive(c) && c.social.wealth > 0.5).map((c) => c.name));
    // ผู้นำตายโดยมีญาติในตระกูล → ต้องส่งต่อ; ว่างได้เฉพาะตอนสิ้นสาย
    check('ผู้นำตระกูลที่ไม่มีชีวิต', Object.values(S.dynasties).filter((d) => !alive(S.familyNodes[d.headNodeId]?.characterId)).map((d) => d.name));
  }
  check('ความตั้งใจที่ผู้ทำ/เป้าหมายไม่อยู่แล้ว', Object.values(S.intents).filter((i) => !alive(i.actorId) || !S.characters[i.targetId]).map((i) => i.id));
  check('ขั้นตอนแต่งงานค้างอยู่กับคนที่ไม่มีแล้ว', Object.values(S.characters).flatMap((c) =>
    [c.betrothal?.toId, c.eloped?.withId, c.service?.hostId].filter((id) => id && !S.characters[id]).map(() => c.name)));
  check('ขั้นตอนแต่งงานค้างอยู่กับคนที่ไม่ใช่ผู้เล่น', Object.values(S.characters)
    .filter((c) => (c.betrothal || c.eloped || c.service) && c.id !== S.meta.playerCharacterId && isAlive(c)).map((c) => c.name));
  const locals = Object.values(S.characters).filter((c) => c.local && isAlive(c));
  // +5: คนที่เข้ามานอกโควตา เช่น ครูกับเพื่อนในวัด และเพื่อนเณรที่จำกันไปตลอด (study.ts studyTies) อีกหนึ่งคน
  check('คนนอกตระกูลล้น (รู้จักเกินเพดาน)', locals.length > content.balance.locals.maxKnown[1] + 5 ? [`${locals.length} คน`] : []);
  check('คนนอกตระกูลที่มีตระกูล/เรือน', locals.filter((c) => c.dynastyId || c.householdId).map((c) => c.name));
  check('อายุติดลบ', Object.values(S.characters).filter((c) => c.birthDay > S.meta.day).map((c) => c.name));
  check('childIds ชี้ไป node ที่ไม่มี', Object.values(S.familyNodes).flatMap((n) => n.childIds.filter((id) => !S.familyNodes[id])));
  // พี่น้อง/พ่อแม่ลูก หรือคู่ครองของพี่น้องที่ยังมีชีวิต ชื่อซ้ำกัน — อ่านเรื่องไม่รู้เรื่อง (pickName ต้องกันไว้)
  const livingNode = (id: string | null) => {
    const n = id ? S.familyNodes[id as keyof typeof S.familyNodes] : undefined;
    return n && alive(n.characterId) ? n : undefined;
  };
  check('ญาติใกล้ชิดชื่อซ้ำกัน', Object.values(S.familyNodes).flatMap((n) => {
    if (!alive(n.characterId)) return [];
    const kids = n.childIds.map(livingNode).filter((k) => !!k);
    const groups = [kids.map((k) => k!.name), kids.flatMap((k) => k!.spouseIds.map(livingNode).filter((x) => !!x).map((x) => x!.name))];
    const clash = groups.flatMap((g) => g.filter((name, i) => g.indexOf(name) !== i));
    const withParent = kids.filter((k) => k!.name === n.name).map((k) => k!.name);
    return [...clash, ...withParent];
  }));
  check('แผลบนอวัยวะที่ไม่มีแล้ว', Object.values(S.wounds).filter((w) => {
    const ch = S.characters[w.characterId];
    const parts = ch ? content.anatomies[ch.anatomyId]?.parts : undefined;
    for (let p = parts?.[w.partDefId]?.parent ?? null; p && parts; p = parts[p]?.parent ?? null) {
      if (S.bodyParts[`${w.characterId}/${p}` as keyof typeof S.bodyParts]?.status === 'missing') return true;
    }
    return false;
  }).map((w) => w.id));
}

// ---- ตารางชีพของคนในตระกูล (รวมคู่ครองและปู่ย่าตายาย ไม่นับคนนอกซึ่งสุ่มอายุตามวัยผู้เล่น) ----
// รายงานอย่างเดียว ไม่ทำให้ sim:check ล้ม — ใช้วัดว่าระบบเกิด/ตายทำให้กลุ่มอายุสมจริงแค่ไหน
const MAX_AGE = 110;
const exposure = new Array<number>(MAX_AGE + 1).fill(0); // คน-ปี: นับคนที่มีชีวิตตามอายุทุก 1 ม.ค.
const deathsAt = new Array<number>(MAX_AGE + 1).fill(0);
let extinct = 0; // seed ที่ตระกูลสิ้นสายก่อนจบ
// ร่างกายแต่กำเนิดของคนตาย แยกตามอายุที่ตาย [ผลรวม, จำนวน] — คนตายเด็กควรต่ำกว่าคนที่อยู่ถึงแก่
const constitutionAt = { young: [0, 0], old: [0, 0] };
let hardToRaise = 0;
/** event ที่ผู้เล่นเจอใน [1] (นับรวมทุก seed, รวม event ต่อเนื่อง) — ใช้หา event ที่เจอบ่อยสำหรับตัวตรวจตัวเลือกแพ้ขาด [5h3b] */
const seenEvents: Record<string, number> = {};
// ตัวชี้วัดสมดุลฝั่งผู้เล่น (balanceCheck) — เก็บจากการเล่นอัตโนมัติ "เลือกตัวเลือกแรกเสมอ" แบบเดียวกับที่ BACKLOG ใช้วัด
const bal = {
  firstDeathAges: [] as number[], // อายุที่ตัวละครแรกของผู้เล่นตาย (seed ที่ยังไม่ตายจนจบไม่นับ) — ไม่รวมตายตอนกรุงแตก
  firstWarDeaths: 0, // ตัวละครแรกตายหรือถูกกวาดต้อนตอนกรุงแตก 2310 (ผู้เล่นอัตโนมัติไม่เตรียมตัว/หนี จึงเสียหนัก)
  takeoverAges: [] as number[], // อายุของผู้สืบตอนรับช่วงเป็นผู้เล่น
  stress: [0, 0], // [ผลรวม, จำนวน] ความหนักใจของผู้เล่นที่มีชีวิตทุก 1 ม.ค.
  senior: [0, 0], // [ขั้น 2 ขึ้นไป (ขุนขึ้นไป), จำนวน] ผู้เล่นที่มีชีวิต — รายงานเฉยๆ ใช้ดูผลของโหมด invest
  office: [0, 0], // [มีตำแหน่ง, จำนวน] ผู้เล่นที่มีชีวิตทุก 1 ม.ค. ตั้งแต่ OFFICE_FROM_YEAR
  /** คนในเรือนผู้เล่นทุก 1 ม.ค. · เกินความจุ · เรือนของคนอื่นที่ใหญ่สุดต่อปี (branching.ts — ก่อน 0.17.0 เรือนโตถึงหลักร้อยได้) */
  house: [] as number[], houseOver: 0, houseBiggest: 0,
  wealthPerHead: [] as number[], // เงินเฉลี่ยต่อคนของคนในตระกูลที่ยังมีชีวิตตอนจบ (seed ที่ไม่สิ้นสาย)
};
const OFFICE_FROM_YEAR = 2370;

/** คนในตระกูลที่ตายวันนี้ — คนที่ตายแล้วถูก prune ทิ้งในวันเดียวกันก็นับ (เก็บ object ไว้เอง) */
function trackDemography(ctx: Ctx, tracked: Map<string, Character>): void {
  const S = ctx.state;
  for (const [id, ch] of tracked) {
    const now = S.characters[id as keyof typeof S.characters];
    if (now && now.deathDay === null) continue;
    tracked.delete(id);
    // แยกไปอยู่ที่อื่นทั้งที่ยังมีชีวิต (prune: driftKinDistance) — หยุดนับ ไม่ใช่ตาย
    if (!now && ch.deathDay === null) continue;
    // ทอยตาย 1 ม.ค. สำหรับปีที่เพิ่งผ่านไป → นับที่อายุของปีนั้น (ให้ตรงกับคน-ปีที่นับต้นปี)
    const age = Math.max(0, Math.min(MAX_AGE, ageOf(ctx, ch, (ch.deathDay ?? S.meta.day) - 1)));
    deathsAt[age]++;
    const bucket = age < 5 ? constitutionAt.young : age >= 50 ? constitutionAt.old : undefined;
    if (bucket) { bucket[0] += ch.constitution ?? 0; bucket[1]++; }
  }
  for (const c of Object.values(S.characters)) if (isAlive(c) && !c.local) tracked.set(c.id, c);
  if (dayOfYear(ctx, S.meta.day) === 0) for (const c of tracked.values()) exposure[Math.min(MAX_AGE, ageOf(ctx, c))]++;
}

/**
 * เป้าเป็นช่วงกว้างๆ ของตารางชีพแบบจำลองสังคมก่อนยุคอุตสาหกรรม (ชีพคาดแรกเกิดราว 25–40 ปี) — ไม่ใช่ข้อมูลอยุธยา
 * ยังไม่มี lore เรื่องอัตราตายสมัยนั้น
 */
function demographyReport(): void {
  const l = [1];
  for (let a = 0; a <= MAX_AGE; a++) {
    const m = exposure[a]! ? deathsAt[a]! / exposure[a]! : 1;
    l.push(l[a]! * Math.exp(-m));
  }
  const e = (x: number) => l.slice(x, -1).reduce((s, v, i) => s + (v + l[x + i + 1]!) / 2, 0) / l[x]!;
  const people = exposure.reduce((a, b) => a + b, 0);
  const share = (lo: number, hi: number) => exposure.slice(lo, hi + 1).reduce((a, b) => a + b, 0) / people;
  let acc = 0;
  const medianAge = exposure.findIndex((n) => (acc += n) >= people / 2);
  const pct = (x: number, unit = true) => `${+(100 * x).toFixed(1)}${unit ? '%' : ''}`;
  const yrs = (x: number, unit = true) => `${+x.toFixed(1)}${unit ? ' ปี' : ''}`;
  const rows: Array<[string, number, number, number, (x: number, unit?: boolean) => string]> = [
    ['ชีพคาดเฉลี่ยแรกเกิด', e(0), 25, 40, yrs],
    ['ตายก่อน 1 ขวบ', 1 - l[1]!, 0.15, 0.3, pct],
    ['รอดถึงอายุ 15', l[15]!, 0.5, 0.7, pct],
    ['ชีพคาดที่อายุ 50', e(50), 12, 20, yrs],
    ['อายุ 50 แล้วอยู่ถึง 70', l[70]! / l[50]!, 0.25, 0.5, pct],
    ['คนที่มีชีวิต อายุ 0–14', share(0, 14), 0.33, 0.42, pct],
    ['คนที่มีชีวิต อายุ 60 ขึ้นไป', share(60, MAX_AGE), 0.04, 0.09, pct],
    ['อายุมัธยฐานของคนที่มีชีวิต', medianAge, 18, 25, yrs],
  ];
  console.log(`ประชากรในตระกูล (${people} คน-ปี · ตาย ${deathsAt.reduce((a, b) => a + b, 0)} คน · สิ้นสาย ${extinct}/${SEEDS} seed) — รายงาน ไม่นับเป็นข้อผิด:`);
  for (const [label, v, lo, hi, f] of rows) {
    console.log(`  ${v >= lo && v <= hi ? '✓' : '⚠'} ${label} ${f(v)} (เป้า ${f(lo, false)}–${f(hi)})`);
  }
  const mean = ([sum, n]: number[]) => (n ? sum! / n : 0).toFixed(2);
  console.log(`  ร่างกายแต่กำเนิดเฉลี่ย: ตายก่อน 5 ขวบ ${mean(constitutionAt.young)} · ตายอายุ 50 ขึ้นไป ${mean(constitutionAt.old)} · event เด็กเลี้ยงยาก ${hardToRaise} ครั้ง`);
}

// event ที่ส่งถึงผู้เล่นต้องเกิดในที่ที่ actor อยู่ (whereabouts.ts, trigger.at) — ตรวจหลังรันโลก ([5h4h])
const misplaced = new Map<string, number>();
const awayEvents = { army: 0, temple: 0, palace: 0 };
/** งานประจำปี (PLAN ข้อ 16 ก) ที่เด้งถาม เทียบกับทุกเรื่องที่เด้งถาม — สรุปผลใน [5d2] */
const asked = { yearly: 0, all: 0 };
const checkWhereabouts = (ctx: Ctx, signals: ReturnType<typeof advanceDay>) => {
  for (const sig of signals) {
    if (sig.type !== 'event' && sig.type !== 'habit') continue;
    if (sig.type === 'event') {
      asked.all++;
      if (ROUTINE[sig.prepared.def.id]) asked.yearly++;
    }
    const actor = ctx.state.characters[sig.prepared.instance.bindings.actor ?? ''];
    if (!actor || !isAlive(actor)) continue;
    const where = whereabouts(ctx, actor);
    if (where !== 'home') awayEvents[where]++;
    if (!allowedAt(sig.prepared.def, where)) misplaced.set(`${sig.prepared.def.id}@${where}`, (misplaced.get(`${sig.prepared.def.id}@${where}`) ?? 0) + 1);
  }
};

// ที่ตั้งเรือน (places.ts): ขั้น 1 ทุกเรือนอยู่เมืองหลวงของวันนั้น และผู้เล่นเห็นบรรทัดย้ายเรือนสองครั้ง — สรุปผลใน [5h4s]
const strayHomes = new Set<string>();
const awayHomes = new Set<string>();
const homeMoves: Record<string, number> = {};
let hutMoves = 0;
/** ผู้มีตำแหน่งที่แก่เกินเพดานหลังมีกฎหมายเบี้ยบำนาญ (เผื่อปีที่รออยู่นอกเรือน) */
const overAge = new Set<string>();
const checkHomes = (ctx: Ctx, signals: ReturnType<typeof advanceDay>) => {
  if (dayOfYear(ctx, ctx.state.meta.day) === 200 && yearOf(ctx, ctx.state.meta.day) >= 2447) for (const c of Object.values(ctx.state.characters)) if (c.office && isAlive(c) && ageOf(ctx, c) > content.balance.career.retire.maxAge + 1) overAge.add(`seed ${ctx.state.meta.seed} ${c.name} อายุ ${ageOf(ctx, c)}`);
  const cap = capitalAt(ctx);
  for (const h of Object.values(ctx.state.households)) if (h.placeId !== cap) {
    awayHomes.add(`${ctx.state.meta.seed}/${h.id}`);
    // อยู่ต่างเมืองได้เฉพาะเรือนที่ไปอยู่กับครอบครัวเมีย หลังเสียกรุง
    if (cap === 'ayutthaya' || !ctx.content.places[h.placeId]?.inLaws) strayHomes.add(`พ.ศ. ${yearOf(ctx, ctx.state.meta.day)} ${h.id} อยู่ ${h.placeId}`);
  }
  // 2310 เรือนเดิมเสียแล้วจึงบอกว่าผูกเรือนใหม่ (house.ts) · 2325 เรือนใหญ่มีเงินที่ขายได้ต่อท้าย ไม่นับเป็นคนละบรรทัด
  for (const s of signals) if (s.type === 'log' && /^เมืองหลวง(ย้ายแล้ว|ไปตั้งที่)/.test(s.line)) {
    const k = `${yearOf(ctx, ctx.state.meta.day)}/${dayOfYear(ctx, ctx.state.meta.day)} ${s.line.replace(/ (\S+รื้อไปปลูกได้|รื้อ\S+ลงแพข้ามฟาก).*$/, '')}`;
    // 2325 ยังอยู่เรือนไม้ไผ่ตั้งแต่กรุงแตก (ปลูกใหม่ไม่ไหว) → บรรทัดผูกเรือนใหม่เป็นเรื่องจริงของเรือนนั้น นับเป็นการย้ายครั้งเดียวกัน
    const home = ctx.state.households[ctx.state.characters[ctx.state.meta.playerCharacterId]?.householdId ?? ''];
    if (k.startsWith('2325/120 เมืองหลวงไปตั้งที่') && home?.lostHouse?.year === 2310 && home.house?.style === 'bamboo') { hutMoves++; continue; }
    homeMoves[k] = (homeMoves[k] ?? 0) + 1;
  }
};

/** สิ้นสายก่อน พ.ศ. 2400 — เทียบกับรุ่นที่เรื่องจบปีนั้น (ก่อน 0.12) ได้ตรงๆ */
let extinctBy2400 = 0;

// [1] รันโลก
for (let seed = 1; seed <= SEEDS; seed++) {
  const ctx = makeCtx(emptyState(seed), content);
  bootstrapScenario(ctx);
  const S = ctx.state;
  const tracked = new Map<string, Character>();
  trackDemography(ctx, tracked);
  let over = false;
  const heroId = S.meta.playerCharacterId;
  if (LONG) S.meta.endYear = LONG_END_YEAR;
  // เล่นจนถึงปีจบของเรื่อง (meta.endYear) แบบเดียวกับ worker — ถึงวันนั้นยังเดินรอบประจำปีครบ
  const endDay = yearStart(ctx, S.meta.endYear!);
  while (S.meta.day < endDay && !over) {
    // กลางปี: ผู้เล่นที่ว่างอยู่ตั้งใจทำอะไรสักอย่างกับคนที่รู้จัก (สุ่มคน/สิ่งที่ตั้งใจ/วิธี) — ทดสอบระบบ intent
    const player = S.characters[S.meta.playerCharacterId];
    if (dayOfYear(ctx, S.meta.day) === 180 && isAlive(player) && !activeIntent(ctx, player.id) && ctx.rng.chance(0.6)) {
      const options = knownLocals(ctx, player).flatMap((t) => Object.values(content.intents)
        .filter((def) => !targetProblem(ctx, def, player, t))
        .flatMap((def) => planIntent(ctx, def.id, player, t).filter((p) => !p.unavailable).map((p) => ({ def, t, p }))));
      const pick = ctx.rng.pick(options);
      if (pick) startIntent(ctx, pick.def.id, player, pick.t, pick.p.def.id);
    }
    // โหมด invest (npm run sim:check -- 30 invest): ผู้เล่นฝึกวิชาสายของกรมต่อเนื่องและปลดล็อกทุกครั้งที่แต้มครบ — ไว้วัดว่าวิชาทำให้เลื่อนยศเร็วเกินไปไหม
    if (INVEST && isAlive(player) && ageOf(ctx, player) >= 12 && dayOfYear(ctx, S.meta.day) % 30 === 0) {
      const track = careerSkill(ctx, player).track.id;
      if (player.focus !== track) setSkillFocus(ctx, player, track);
      try { unlockNextPerk(player, track); } catch { /* แต้มยังไม่ครบหรือครบทุกขั้นแล้ว */ }
    }
    if (LONG && dayOfYear(ctx, S.meta.day) === 0 && longSamples[yearOf(ctx, S.meta.day)]) {
      const sample = longSamples[yearOf(ctx, S.meta.day)]!;
      const family = Object.values(S.characters).filter((c) => c.dynastyId === S.meta.playerDynastyId && isAlive(c));
      if (family.length) {
        sample.wealth.push(family.reduce((a, c) => a + c.social.wealth, 0) / family.length);
        sample.family.push(family.length);
        sample.alive++;
      }
    }
    const signals = advanceDay(ctx);
    checkWhereabouts(ctx, signals);
    checkHomes(ctx, signals);
    // event ที่ส่งถึงผู้เล่นต้องอ้างถึงตัวละครที่ยังอยู่ในโลก — ไม่งั้นข้อความขึ้นชื่อ role ดิบ (เช่น "แต่งกับspouse")
    for (const sig of signals) {
      if (sig.type !== 'event') continue;
      for (const [role, id] of Object.entries(sig.prepared.instance.bindings)) {
        if (!S.characters[id]) throw new Error(`seed ${seed}: event ${sig.prepared.def.id} อ้าง ${role} (${id}) ที่ถูกลบจากโลกไปแล้ว`);
      }
    }
    for (const sig of signals) {
      if (sig.type === 'event') {
        // เลือกตัวเลือกแรกที่ไม่ล็อก แล้วเล่น event ต่อเนื่อง (followUp) จนจบสาย
        if (sig.prepared.def.id === 'family.hard_to_raise') hardToRaise++;
        for (let p: PreparedEvent | null = sig.prepared; p; ) {
          const opt = p.options.find((o) => !p!.locked.has(o.id));
          if (!opt) throw new Error(`seed ${seed}: event ${p.def.id} ไม่มีตัวเลือกที่เลือกได้`);
          if (!p.instance.node) seenEvents[p.def.id] = (seenEvents[p.def.id] ?? 0) + 1; // จังหวะถัดไปของบทสนทนาเดิม ไม่ใช่เรื่องใหม่
          p = prepareFollowUp(ctx, p, chooseOption(ctx, p, opt.id));
        }
      } else if (sig.type === 'playerDied') {
        const dead = S.characters[S.meta.playerCharacterId]!;
        if (dead.id === heroId) {
          if (dead.deathCause === 'history:fall_of_ayutthaya' || dead.deathCause === 'history:captive_after_fall') bal.firstWarDeaths++;
          else bal.firstDeathAges.push(ageOf(ctx, dead, dead.deathDay ?? S.meta.day));
        }
        if (!heirCandidates(ctx, dead).length) {
          over = true;
          break;
        }
        performHandover(ctx, dead.id);
        bal.takeoverAges.push(ageOf(ctx, S.characters[S.meta.playerCharacterId]!));
      }
    }
    // ผู้เล่นตายจากตัวเลือก event ในวันสุดท้ายของเรื่อง — ไม่มี signal playerDied รอบหน้าเพราะเกมจบ ต้องส่งต่อตรงนี้ ไม่งั้น invariant เห็นผู้นำตายค้าง
    const last = S.characters[S.meta.playerCharacterId];
    if (!over && S.meta.day >= endDay && last && !isAlive(last)) {
      if (!heirCandidates(ctx, last).length) over = true;
      else performHandover(ctx, last.id);
    }
    trackDemography(ctx, tracked);
    const me = S.characters[S.meta.playerCharacterId];
    if (dayOfYear(ctx, S.meta.day) === 0 && isAlive(me)) {
      bal.stress[0]! += me.stress;
      const home = me.householdId ? S.households[me.householdId] : undefined;
      if (home) {
        const n = houseMembersCount(ctx, home);
        bal.house.push(n);
        if (n > houseCapacity(ctx, home)) bal.houseOver++;
      }
      for (const h of Object.values(S.households)) bal.houseBiggest = Math.max(bal.houseBiggest, houseMembersCount(ctx, h));
      bal.stress[1]!++;
      if (yearOf(ctx, S.meta.day) >= OFFICE_FROM_YEAR && !me.retired) { // ปีหลังออกจากราชการเพราะชราไม่นับ
        bal.senior[0]! += (officeRank(ctx, me) ?? 0) >= 2 ? 1 : 0;
        bal.senior[1]!++;
        bal.office[0]! += me.office ? 1 : 0;
        bal.office[1]!++;
      }
    }
  }
  if (over) {
    extinct++;
    if (yearOf(ctx, S.meta.day) < 2400) extinctBy2400++;
  }
  else {
    const family = Object.values(S.characters).filter((c) => c.dynastyId === S.meta.playerDynastyId && isAlive(c));
    if (family.length) bal.wealthPerHead.push(family.reduce((a, c) => a + c.social.wealth, 0) / family.length);
  }
  const before = failed;
  console.log(`seed ${seed}: ถึงปี ${yearOf(ctx, S.meta.day)}${over ? ' (สิ้นสาย)' : ''}`
    + ` · ตัวละคร ${Object.keys(S.characters).length} · node ${Object.keys(S.familyNodes).length}`
    + ` · เซฟ ${(JSON.stringify(S).length / 1024).toFixed(0)} KB`);
  invariants(ctx, over);
  if (!over) check('ไม่ถึงปีจบของเรื่อง', yearOf(ctx, S.meta.day) === S.meta.endYear ? [] : [`หยุดที่ ${yearOf(ctx, S.meta.day)}`]);
  if (failed === before) console.log(over ? '  ✓ invariant ครบ (ข้ามข้อมรดกเพราะเกมจบ)' : '  ✓ invariant ครบ');
}
demographyReport();

/**
 * ตัวเลขสมดุลของผู้เล่น — ช่วงกว้างพอที่ความสุ่มของ 30 seed ไม่ทำให้ล้ม แต่จับการเปลี่ยนที่เกินปกติเมื่อปรับ rules/balance.json
 * (ช่วงตั้งจากค่าที่วัดได้ ณ 2026-11-02 — ปรับช่วงได้เมื่อตั้งใจเปลี่ยนสมดุล แล้วจดเหตุผลใน BACKLOG)
 * ตัวอย่างน้อย (SEEDS < BALANCE_MIN_SEEDS) แสดงเป็นรายงานเฉยๆ ไม่นับเป็นข้อผิด
 */
const BALANCE_MIN_SEEDS = 20;
/** ฉากที่เลื่อนวันเอง: ย้ายทุกเรือนมาอยู่เมืองหลวงของวันนั้น */
function homesInCapital(ctx: Ctx): void {
  for (const h of Object.values(ctx.state.households)) h.placeId = capitalAt(ctx);
}

function balanceCheck(): void {
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? NaN;
  const ratio = ([n, d]: number[]) => (d ? n! / d! : NaN);
  const rows: Array<[string, number, number, number]> = [
    // ไม่รวมตายตอนกรุงแตก (แยกวัดด้านล่าง): ศึก 2308–2310 ตั้งใจให้เสี่ยงหนักสำหรับคนไม่เตรียมตัว (design-war-2308 ข้อ 8.4)
    ['ตัวละครแรกตายก่อนอายุ 30 (ไม่นับกรุงแตก)', bal.firstDeathAges.filter((a) => a < 30).length / SEEDS, 0, 0.35],
    // ผู้เล่นอัตโนมัติเลือกตัวเลือกแรก (ปักหลัก ไม่ฝังทรัพย์) = กรณีเลวร้ายที่สุดของคนในกรุง ~57%; เพดานกันศึกโหดเกินเป้า
    ['ตัวละครแรกตายหรือถูกกวาดต้อนตอนกรุงแตก', bal.firstWarDeaths / SEEDS, 0, 0.7],
    // npm test ใช้ 60 seed (2026-12-25: 30 seed ได้ 10/30 ทั้งที่ 100 seed ได้ 19% เท่ารุ่นก่อน 20%) · 30 seed แกว่ง ±8 จุด รอบค่าจริงราว 25% — เพดาน 0.3 กันล้มเพราะดวง เป้าจริง ≤ 25% อยู่ที่ประตู sim:policy n ≥ 150 (PLAN ข้อ 9, 2026-11-05)
    ['ตระกูลสิ้นสายก่อน พ.ศ. 2400', extinctBy2400 / SEEDS, 0, 0.3],
    // อัตราต่อปีเท่าเกณฑ์บน: 1 − 0.7^(197/112) ≈ 0.46 แต่ตั้งไว้ 0.4 (PLAN 77–79)
    ['ตระกูลสิ้นสายก่อนจบเรื่อง', extinct / SEEDS, 0, 0.4],
    ['อายุมัธยฐานของผู้สืบตอนรับช่วง', median(bal.takeoverAges), 25, 60],
    ['ความหนักใจเฉลี่ยของผู้เล่น', ratio(bal.stress), 0.05, 0.35],
    [`ผู้เล่นมีตำแหน่งราชการ (ตั้งแต่ พ.ศ. ${OFFICE_FROM_YEAR})`, ratio(bal.office), 0.15, 0.6],
    ['เงินเฉลี่ยต่อคนในตระกูลตอนจบ (ตำลึง)', median(bal.wealthPerHead), 10, 150],
    ['คนในเรือนผู้เล่น ค่ากลาง', median(bal.house), 3, 8],
    ['คนในเรือนผู้เล่น 1 ใน 100 ปีที่มากสุด', [...bal.house].sort((a, b) => a - b)[Math.floor(bal.house.length * 0.99)] ?? NaN, 6, 20],
    ['ปีที่เรือนผู้เล่นแน่นเกิน', bal.houseOver / bal.house.length, 0, 0.08],
    ['เรือนที่คนมากสุดของทุกเกม', bal.houseBiggest, 8, 30],
  ];
  const enforce = SEEDS >= BALANCE_MIN_SEEDS && !INVEST && !LONG; // โหมด invest เป็นการทดลอง ไม่นับเป็นข้อผิด
  console.log(`สมดุลของผู้เล่น (${SEEDS} seed${enforce ? '' : INVEST ? ' — โหมด invest เป็นรายงานเฉยๆ' : ` — น้อยกว่า ${BALANCE_MIN_SEEDS} จึงเป็นรายงานเฉยๆ`}):`);
  const bad: string[] = [];
  for (const [label, v, lo, hi] of rows) {
    const ok = v >= lo && v <= hi; // NaN = ไม่มีข้อมูล ถือว่าไม่ผ่าน
    console.log(`  ${ok ? '✓' : enforce ? '✗' : '⚠'} ${label} ${+v.toFixed(3)} (ช่วงที่ยอมรับ ${lo}–${hi})`);
    if (!ok) bad.push(`${label} ${+v.toFixed(3)}`);
  }
  console.log(`  · ผู้เล่นถึงขั้นขุนขึ้นไป (ตั้งแต่ พ.ศ. ${OFFICE_FROM_YEAR}) ${+ratio(bal.senior).toFixed(3)}${INVEST ? ' [โหมด invest]' : ''}`);
  // โทษขุนนาง (docs/design-official-punishment.md) — ดูว่าภาคทัณฑ์/ถูกถอดครั้งที่ห้าเกิดบ่อยแค่ไหนในการเล่นจริง
  console.log(`  · โทษขุนนางใน ${SEEDS} เกม (เลื่อนยศ ${seenEvents['career.promotion'] ?? 0} ครั้ง): ภาคทัณฑ์ ${seenEvents['career.probation'] ?? 0} · ถูกฟ้อง ${seenEvents['career.punished'] ?? 0} · มหาดเล็กต้องพระราชอาญา ${seenEvents['career.punished_page'] ?? 0} · ถูกถอดครั้งที่ห้า ${seenEvents['career.removed'] ?? 0}`);
  if (enforce) check('สมดุลของผู้เล่นหลุดช่วง', bad);
}
balanceCheck();
if (LONG) {
  console.log(`รายงานเล่นยาวถึง ${LONG_END_YEAR} (${SEEDS} seed):`);
  for (const [year, v] of Object.entries(longSamples)) {
    const med = (a: number[]) => (a.length ? +[...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]!.toFixed(1) : NaN);
    console.log(`  พ.ศ. ${year}: ตระกูลยังอยู่ ${v.alive}/${SEEDS} · เงินต่อคน มัธยฐาน ${med(v.wealth)} สูงสุด ${v.wealth.length ? Math.round(Math.max(...v.wealth)) : NaN} · คนในตระกูล มัธยฐาน ${med(v.family)}`);
  }
}

// [2] ผู้เล่นตายก่อนผู้นำตระกูล (บิดา) → ผู้นำ หัวเรือน และกฎในเรือนของบิดาต้องไม่เปลี่ยน
{
  const ctx = makeCtx(emptyState(7), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day += yearsToDays(25);
  const dyn = S.dynasties[S.meta.playerDynastyId]!;
  const headNodeBefore = dyn.headNodeId;
  const head = S.characters[S.familyNodes[headNodeBefore]!.characterId!]!;
  const hh = S.households[head.householdId!]!;
  hh.rules.push({
    id: 'rule_check', kind: 'ban', target: 'food:pumpkin', sinceDay: 0, imposedBy: head.id,
    originTraitId: null, statedReason: 'inauspicious',
  });
  const wife = spawnCharacter(ctx, { name: 'ภรรยา', sex: 'f', birthYear: 2290, estate: 'noble', dynastyId: null, householdId: null });
  marry(ctx, hero, wife);
  spawnCharacter(ctx, { name: 'บุตร', sex: 'm', birthYear: 2310, estate: 'noble', father: hero, mother: wife });
  markDead(ctx, hero, 'situation:old_age');
  performHandover(ctx, hero.id);
  const problems: string[] = [];
  if (dyn.headNodeId !== headNodeBefore) problems.push('ผู้นำตระกูลเปลี่ยนมือ');
  if (S.households[hh.id]?.headId !== head.id) problems.push('หัวเรือนเปลี่ยน');
  if (!S.households[hh.id]?.rules.some((r) => r.id === 'rule_check')) problems.push('กฎในเรือนของผู้นำหาย');
  const before = failed;
  console.log('ผู้เล่นตายก่อนบิดา:');
  check('handover แตะตำแหน่งของคนที่ยังมีชีวิต', problems);
  if (failed === before) console.log('  ✓ ผู้นำ หัวเรือน และกฎในเรือนคงเดิม');
}

// [3] ผู้เล่นไม่มีบุตร → พี่น้องสืบตำแหน่งและได้มรดกในฐานะญาติ (ไม่ตกเป็นของหลวง)
{
  const ctx = makeCtx(emptyState(11), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day += yearsToDays(25);
  const dyn = S.dynasties[S.meta.playerDynastyId]!;
  const heroNode = S.familyNodes[hero.familyNodeId]!;
  const father = S.characters[S.familyNodes[heroNode.fatherId!]!.characterId!]!;
  const sibling = Object.values(S.characters).find((c) => c !== hero && S.familyNodes[c.familyNodeId]?.fatherId === heroNode.fatherId)!;
  markDead(ctx, father, 'situation:old_age');
  performHandover(ctx, father.id, hero.id, { asPlayer: false });
  hero.social.wealth = 100;
  markDead(ctx, hero, 'situation:old_age');
  const problems: string[] = [];
  if (heirCandidates(ctx, hero)[0]?.ch.id !== sibling.id) problems.push(`ผู้สืบคนแรกคือ ${heirCandidates(ctx, hero)[0]?.ch.name ?? 'ไม่มี'} ไม่ใช่พี่น้อง`);
  const heirs = estateHeirs(ctx, hero);
  if (heirs.find((h) => h.ch.id === sibling.id)?.relation !== 'fullSibling') problems.push('พี่น้องไม่อยู่ในผู้รับมรดกฐานะพี่น้องร่วมบิดามารดา');
  // งานศพคิดจากทรัพย์ทั้งหมด อาจกินเงินสดหมด → นับทั้งเงินและของที่ได้
  const worth = (c: Character) => c.social.wealth + Object.values(S.items).filter((i) => i.ownerCharacterId === c.id).reduce((a, i) => a + i.value, 0);
  const before = worth(sibling);
  performHandover(ctx, hero.id);
  if (S.meta.playerCharacterId !== sibling.id) problems.push('ผู้เล่นไม่ได้สลับไปเป็นพี่น้อง');
  if (dyn.headNodeId !== sibling.familyNodeId) problems.push('ผู้นำตระกูลไม่ได้ไปที่พี่น้อง');
  if (worth(sibling) <= before) problems.push('พี่น้องไม่ได้มรดก');
  const b = failed;
  console.log('ผู้เล่นไม่มีบุตร:');
  check('ญาติสืบแทน', problems);
  if (failed === b) console.log(`  ✓ ${sibling.name} สืบตำแหน่งและได้มรดกร่วมกับญาติอีก ${heirs.length - 1} คน`);
}

// [4] บุตรตายก่อน → หลานเป็นผู้สืบก่อนพี่น้อง และได้มรดกในฐานะหลาน
{
  const ctx = makeCtx(emptyState(12), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day += yearsToDays(60);
  const wife = spawnCharacter(ctx, { name: 'ภรรยา', sex: 'f', birthYear: 2288, estate: 'noble', dynastyId: null, householdId: null });
  marry(ctx, hero, wife);
  const son = spawnCharacter(ctx, { name: 'ลูกชาย', sex: 'm', birthYear: 2310, estate: 'noble', father: hero, mother: wife });
  const sonWife = spawnCharacter(ctx, { name: 'สะใภ้', sex: 'f', birthYear: 2312, estate: 'noble', dynastyId: null, householdId: null });
  marry(ctx, son, sonWife);
  const grandson = spawnCharacter(ctx, { name: 'หลานชาย', sex: 'm', birthYear: 2328, estate: 'noble', father: son, mother: sonWife });
  markDead(ctx, son, 'situation:old_age');
  markDead(ctx, hero, 'situation:old_age');
  const problems: string[] = [];
  if (heirCandidates(ctx, hero)[0]?.ch.id !== grandson.id) problems.push('ผู้สืบคนแรกไม่ใช่หลาน');
  if (!estateHeirs(ctx, hero).some((h) => h.ch.id === grandson.id && h.relation === 'grandchild')) problems.push('หลานไม่อยู่ในผู้รับมรดก');
  const b = failed;
  console.log('บุตรตายก่อน:');
  check('หลานรับแทน', problems);
  if (failed === b) console.log('  ✓ หลานเป็นผู้สืบและได้ส่วนมรดก');
}

// [5] ลูกที่ไม่ได้รักษาไข้พ่อไม่ได้ส่วนมรดก (ม.๒๙) — ติดราชการได้รับยกเว้น (lore: social.nursing_cremation_condition)
{
  const ctx = makeCtx(emptyState(13), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day += yearsToDays(20);
  const heroNode = S.familyNodes[hero.familyNodeId]!;
  const father = S.characters[S.familyNodes[heroNode.fatherId!]!.characterId!]!;
  const sibling = Object.values(S.characters).find((c) => c !== hero && S.familyNodes[c.familyNodeId]?.fatherId === heroNode.fatherId)!;
  const weightOf = (c: Character) => estateHeirs(ctx, father).find((h) => h.ch.id === c.id)?.weight ?? 0;
  const before = weightOf(hero);
  markNursing(ctx, hero, father, true);
  const problems: string[] = [];
  if (before <= 0) problems.push('ก่อนไม่รักษาไข้ไม่มีส่วนมรดกอยู่แล้ว');
  if (weightOf(hero) !== 0) problems.push(`น้ำหนักมรดก ${before} → ${weightOf(hero)} ยังได้ส่วน`);
  if (weightOf(sibling) !== before) problems.push('พี่น้องที่รักษาไข้เสียส่วนไปด้วย');
  sibling.office = { postId: 'muen', deptId: 'patrol', sinceDay: S.meta.day, favor: 0 };
  markNursing(ctx, sibling, father, true);
  if (weightOf(sibling) !== before) problems.push('ติดราชการแต่ยังเสียส่วน');
  const b = failed;
  console.log('ไม่ได้รักษาไข้:');
  check('ไม่ได้ส่วนมรดก', problems);
  if (failed === b) console.log('  ✓ ไม่ได้รักษาไข้ไม่ได้ส่วน ติดราชการได้เต็มส่วน');
}

// [5b] ผู้เล่นเป็นฝ่ายหญิง → บ้านชายเป็นฝ่ายออกเงิน สินสอดเข้าบ้านเจ้าสาว หนีตามกันแล้วชายช่วยออกค่าน้ำนมกึ่งหนึ่ง
{
  const ctx = makeCtx(emptyState(17), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day += yearsToDays(25);
  const wife = spawnCharacter(ctx, { name: 'ภรรยา', sex: 'f', birthYear: 2290, estate: 'noble', dynastyId: null, householdId: null });
  marry(ctx, hero, wife);
  const year = yearOf(ctx, S.meta.day);
  const daughter = (name: string, wealth: number) => spawnCharacter(ctx, {
    name, sex: 'f', birthYear: year - 18, estate: 'noble', father: hero, mother: wife, householdId: hero.householdId, wealth,
  });
  const suitor = (name: string) => spawnCharacter(ctx, { name, sex: 'm', birthYear: year - 22, estate: 'noble', dynastyId: null, householdId: null, wealth: 0 });
  const sum = (cs: Character[]) => [...new Set(cs)].reduce((a, c) => a + c.social.wealth, 0);
  const problems: string[] = [];

  const bride = daughter('ลูกสาวหนึ่ง', 0);
  const groom = suitor('เจ้าบ่าว');
  const household = () => [bride, hero, wife, S.characters[S.households[hero.householdId!]!.headId]!];
  const before = sum(household());
  applyMarriageStep(ctx, 'betroth', bride, groom);
  const sinsot = bride.betrothal?.sinsot ?? 0;
  if (!sinsot) problems.push('หมั้นแล้วไม่มีสินสอด');
  applyMarriageStep(ctx, 'wed', bride, groom);
  if (!S.familyNodes[bride.familyNodeId]!.spouseIds.length) problems.push('แต่งแล้วไม่เป็นผัวเมีย');
  if (Math.round(sum(household()) - before) !== sinsot) problems.push(`สินสอด ${sinsot} แต่บ้านเจ้าสาวได้ ${Math.round(sum(household()) - before)}`);

  const runaway = daughter('ลูกสาวสอง', 10);
  const lover = suitor('คนรัก');
  applyMarriageStep(ctx, 'elope', runaway, lover);
  const claim = runaway.eloped?.amount ?? 0;
  const parentsBefore = hero.social.wealth;
  applyMarriageStep(ctx, 'settleElope', runaway, lover);
  const his = Math.round(claim / 2);
  const hers = Math.min(claim - his, 10);
  if (runaway.social.wealth !== 10 - hers) problems.push(`ลูกสาวออก ${10 - runaway.social.wealth} ไม่ใช่ ${hers}`);
  if (hero.social.wealth - parentsBefore !== his + hers) problems.push(`พ่อได้ ${hero.social.wealth - parentsBefore} ไม่ใช่ ${his + hers}`);
  if (lover.social.wealth !== 0) problems.push('เงินของชายถูกหักทั้งที่บ้านเขาอยู่นอกฉาก');

  for (const id of ['marriage.refused_f', 'marriage.wedding_f', 'marriage.milk_claim_f']) if (!content.events[id]) problems.push(`ไม่มี event ${id}`);
  const local = spawnLocal(ctx, bride, { sex: 'm', age: 20, distance: 'near', trade: content.trades[0]!, single: true });
  const serve = planIntent(ctx, 'court', runaway, local).find((p) => p.def.id === 'serve');
  if (serve?.unavailable !== 'sex') problems.push('หญิงยังไปช่วยงานบ้านชายเพื่อเกี้ยวได้');

  const b = failed;
  console.log('ผู้เล่นเป็นฝ่ายหญิง:');
  check('ระบบแต่งงานฝั่งเจ้าสาว', problems);
  if (failed === b) console.log('  ✓ สินสอดเข้าบ้านเจ้าสาว ค่าน้ำนมแบ่งกึ่งหนึ่ง ไม่ต้องไปช่วยงานบ้านชาย');
}

// [5c] ตัวเลือกเสี่ยง: ทุก risk มีข้อความครบ, ทอยแล้วพลาดราวโอกาสที่บอก และพลาดแล้วได้ผลชุด fail
{
  const before = failed;
  console.log('ตัวเลือกเสี่ยง:');
  const text = load('text.th.json') as Record<string, string>;
  check('ข้อความของ risk', Object.values(content.events).flatMap((d) => d.options.flatMap((o) => {
    if (!o.risk) return [];
    const keys = [o.risk.hintKey, o.risk.fail.textKey, ...(o.risk.successKey ? [o.risk.successKey] : [])];
    return keys.filter((k) => !text[k]).map((k) => `${d.id}.${o.id}: ไม่มี ${k}`);
  })));
  const ctx = makeCtx(emptyState(23), content);
  const hero = bootstrapScenario(ctx);
  ctx.state.meta.day += yearsToDays(10);
  let fails = 0;
  let expected = 0;
  const problems: string[] = [];
  const N = 400;
  for (let i = 0; i < N; i++) {
    const p = prepareEvent(ctx, 'festival.holy_day', { actor: hero.id }, { moon: 'moon:full' });
    p.locked.clear();
    p.resist.clear(); // ดูเฉพาะผลของการทอย — ความหนักใจจากการฝืนใจ (คนใจบุญจับปลาวันพระ) เป็นคนละเรื่อง
    const opt = p.options.find((o) => o.id === 'fish')!;
    expected += riskChance(ctx, hero, opt.risk!, () => undefined);
    const stress = hero.stress = 0.5;
    const r = chooseOption(ctx, p, 'fish');
    if (r.outcome?.failed) fails++;
    if (r.outcome?.failed !== hero.stress > stress) problems.push(`ผล ${r.outcome?.failed ? 'พลาด' : 'สำเร็จ'} แต่ความหนักใจ ${stress} → ${hero.stress}`);
  }
  if (Math.abs(fails - expected) > N * 0.08) problems.push(`พลาด ${fails}/${N} ครั้ง แต่คาดไว้ราว ${Math.round(expected)}`);
  check('ทอยตัวเลือกเสี่ยง', problems.slice(0, 3));
  if (failed === before) console.log(`  ✓ ข้อความครบ · พลาด ${fails}/${N} (คาดไว้ ${Math.round(expected)}) · ผลตรงกับที่ทอยได้`);
}

// [5d] งานบุญทำตามนิสัย และใจ/บุญของญาติขยับเองทุกปี
{
  const before = failed;
  console.log('นิสัยและญาติ:');
  const ctx = makeCtx(emptyState(29), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day += yearsToDays(8);
  const holy = () => prepareEvent(ctx, 'festival.holy_day', { actor: hero.id }, { moon: 'moon:full' });
  const problems: string[] = [];
  const first = holy();
  if (habitOption(ctx, hero, first)) problems.push('ยังไม่เคยเลือกก็ทำตามนิสัยแล้ว');
  chooseOption(ctx, first, 'temple');
  chooseOption(ctx, holy(), 'temple');
  if (habitOption(ctx, hero, holy()) !== 'temple') problems.push('เลือกไปวัดสองครั้งแล้วยังถามอีก');
  S.meta.day += yearsToDays(content.balance.festivals.habitYears) + 1;
  if (habitOption(ctx, hero, holy())) problems.push('ครบปีแล้วไม่ถามใหม่');
  const mom = S.characters[S.familyNodes[S.familyNodes[hero.familyNodeId]!.motherId!]!.characterId!]!;
  const bathing = () => prepareEvent(ctx, 'festival.bathing', { actor: hero.id, parent: mom.id });
  chooseOption(ctx, bathing(), 'bathe');
  chooseOption(ctx, bathing(), 'bathe');
  const dad = S.characters[S.familyNodes[S.familyNodes[hero.familyNodeId]!.fatherId!]!.characterId!]!;
  if (habitOption(ctx, hero, prepareEvent(ctx, 'festival.bathing', { actor: hero.id, parent: dad.id })))
    problems.push('รดน้ำคนละคนกับที่เคย แต่ไม่ถาม');
  check('นิสัยงานบุญ', problems);

  const kin: string[] = [];
  mom.personality.piety = 0.8;
  mom.personality.neuroticism = 0.5; // เศร้ามากน้อยขึ้นกับนิสัย — ตรึงไว้ไม่ให้ขึ้นกับเลขสุ่ม
  mom.stress = 0.8;
  const merit0 = mom.merit;
  kinYearTick(ctx);
  if (!(mom.merit > merit0)) kin.push('ญาติไม่ได้บุญเลยทั้งปี');
  if (!(mom.stress < 0.8)) kin.push('ความหนักใจไม่คลายลง');
  const calm = (mom.stress = mom.personality.neuroticism * content.balance.life.stressRest); // ใจอยู่ระดับปกติแล้ว → ปีถัดไปขยับเพราะความเศร้าอย่างเดียว
  markDead(ctx, dad, 'situation:old_age');
  kinYearTick(ctx);
  if (!(mom.stress > calm)) kin.push('ผัวตายแล้วไม่หนักใจขึ้น');
  check('ญาติขยับเองรายปี', kin);
  if (failed === before) console.log('  ✓ เลือกแบบเดิมสองครั้งแล้วทำเอง ครบปีหรือเปลี่ยนคนถามใหม่ · ญาติได้บุญ หายหนักใจ และเศร้าเมื่อคนใกล้ชิดตาย');
}

// [5d2] ปีธรรมดาไม่ถาม (PLAN ข้อ 16 ก): ทำอย่างที่เคยเลือก ไม่ทำเรื่องที่เจ็บตัว/เสียความโปรดปรานแทนผู้เล่น และถามใหม่เมื่อมีเรื่องต่าง
{
  const before = failed;
  console.log('งานประจำปีในปีธรรมดา:');
  const problems: string[] = [];
  const F = content.balance.festivals;
  const setup = (age: number) => {
    const ctx = makeCtx(emptyState(37), content);
    const hero = bootstrapScenario(ctx);
    ctx.state.meta.day = yearStart(ctx, 2340);
    hero.birthDay = ctx.state.meta.day - yearsToDays(age);
    hero.sex = 'm';
    hero.social.wealth = 50;
    const kid = spawnCharacter(ctx, { name: 'บุญมี', sex: 'm', birthYear: 2334, estate: 'noble', father: hero, dynastyId: hero.dynastyId, householdId: hero.householdId });
    const local = spawnLocal(ctx, hero, { sex: 'f', age: 20, distance: 'near' });
    const ev = (id: string, b: Record<string, string> = {}, vars: Record<string, string> = {}) => {
      const p = prepareEvent(ctx, id, { actor: hero.id, ...b }, { moon: 'moon:full', boat: 'ก', rowerNote: '', ...vars } as never);
      p.locked.clear();
      p.resist.clear();
      return p;
    };
    return { ctx, hero, kid, local, ev, wait: (years: number) => { ctx.state.meta.day += yearsToDays(years); } };
  };
  for (const [id, option] of Object.entries(ROUTINE)) {
    const o = content.events[id]?.options.find((x) => x.id === option);
    if (!o || o.risk || o.conditions?.some((c) => c.type !== 'purse')) problems.push(`${id}: ข้อที่ทำแทน "${option}" ไม่มี เสี่ยง หรือมีเงื่อนไข`);
  }
  {
    const t = setup(30);
    if (routineOption(t.ctx, t.hero, t.ev('festival.holy_day'))) problems.push('ครั้งแรกในชีวิตไม่ถาม');
    chooseOption(t.ctx, t.ev('festival.holy_day'), 'fish');
    t.wait(1);
    const r = routineOption(t.ctx, t.hero, t.ev('festival.holy_day'));
    if (r?.optionId !== 'fish' || !r.usual) problems.push(`ปีถัดมาไม่ทำอย่างที่เคยเลือก (${JSON.stringify(r)})`);
    const asks0 = t.hero.habits!['festival.holy_day']!.asked!.day;
    chooseOption(t.ctx, t.ev('festival.holy_day'), 'fish', { auto: true });
    if (t.hero.habits!['festival.holy_day']!.asked!.day !== asks0) problems.push('ปีที่ทำแทนถูกนับว่าถามแล้ว');
    if (routineOption(t.ctx, t.hero, t.ev('festival.holy_day', { child: t.kid.id }))) problems.push('มีลูกเล็กตามไปครั้งแรกแต่ไม่ถาม');
    if (routineOption(t.ctx, t.hero, t.ev('festival.holy_day', { beloved: t.local.id }))) problems.push('มีคนรักแล้วแต่ไม่ถาม');
    t.wait(F.routineYears);
    if (routineOption(t.ctx, t.hero, t.ev('festival.holy_day'))) problems.push('ครบปีแล้วไม่ถามใหม่');
  }
  {
    const t = setup(30);
    chooseOption(t.ctx, t.ev('festival.temple_fair'), 'box');
    t.wait(1);
    const r = routineOption(t.ctx, t.hero, t.ev('festival.temple_fair'));
    if (r?.optionId !== 'lakhon' || r.usual) problems.push(`ขึ้นชกมวยแทนผู้เล่นได้ (${JSON.stringify(r)})`);
    if (!routineOption(t.ctx, t.hero, t.ev('festival.temple_fair', { stranger: t.local.id }))) problems.push('มีคนให้แอบมองปีถัดมาก็ถามอีก');
    t.wait(F.strangerYears);
    if (routineOption(t.ctx, t.hero, t.ev('festival.temple_fair', { stranger: t.local.id }))) problems.push(`มีคนให้แอบมอง เว้นแล้ว ${F.strangerYears} ปีแต่ไม่ถาม`);
    t.hero.social.wealth = 0;
    if (routineOption(t.ctx, t.hero, t.ev('festival.temple_fair'))) problems.push('ไม่มีเงินแต่ยังจ่ายแทน');
  }
  {
    const t = setup(30);
    chooseOption(t.ctx, t.ev('barge.official'), 'frugal');
    t.wait(1);
    if (routineOption(t.ctx, t.hero, t.ev('barge.official'))?.optionId !== 'custom') problems.push('เสี่ยงความโปรดปรานแทนขุนนาง');
    if (routineOption(t.ctx, t.hero, t.ev('barge.official', {}, { boat: 'ข' }))) problems.push('ได้เรือใหม่ตามยศแต่ไม่ถาม');
  }
  {
    const t = setup(19);
    chooseOption(t.ctx, t.ev('festival.lanterns'), 'small');
    t.wait(1.5);
    if (routineOption(t.ctx, t.hero, t.ev('festival.lanterns'))) problems.push('ข้ามช่วงวัยแล้วไม่ถาม');
  }
  const share = asked.yearly / Math.max(1, asked.all);
  if (share > 0.22) problems.push(`งานประจำปีเป็น ${(100 * share).toFixed(1)}% ของเรื่องที่เด้งถาม (เพดาน 22%)`);
  check('ปีธรรมดาไม่ถาม', problems);
  if (failed === before) console.log(`  ✓ ทำอย่างที่เคยเลือก ไม่เสี่ยงแทนผู้เล่น ถามใหม่เมื่อมีเรื่องต่าง · งานประจำปี ${(100 * share).toFixed(1)}% ของเรื่องที่เด้งถาม`);
}

// [5e] สายเรื่องวัด: ไปวัดสองวันพระ → ไหว้ผู้ใหญ่ (ครั้งเดียว) → ผู้ใหญ่แวะมาถามข่าว (ครั้งเดียวต่อคน)
{
  const before = failed;
  console.log('สายเรื่องวัด:');
  const ctx = makeCtx(emptyState(31), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day += yearsToDays(2);
  const mom = S.characters[S.familyNodes[S.familyNodes[hero.familyNodeId]!.motherId!]!.characterId!]!;
  const greet = content.events['temple.elder']!;
  const visit = content.events['temple.elder_visit']!;
  const elder = spawnLocal(ctx, hero, { sex: 'f', age: 65, distance: 'near' });
  const gb = { actor: hero.id, caregiver: mom.id, elder: elder.id };
  const problems: string[] = [];
  if (requirementsMet(ctx, greet, hero, gb)) problems.push('ยังไม่เคยไปวัดก็ไหว้ผู้ใหญ่แล้ว');
  for (let i = 0; i < 2; i++) chooseOption(ctx, prepareEvent(ctx, 'festival.holy_day', { actor: hero.id }, { moon: 'moon:full' }), 'temple');
  if (!requirementsMet(ctx, greet, hero, gb)) problems.push('ไปวัดสองครั้งแล้วยังไม่ถึงคิวไหว้ผู้ใหญ่');
  chooseOption(ctx, prepareEvent(ctx, 'temple.elder', gb), 'polite');
  if (requirementsMet(ctx, greet, hero, gb)) problems.push('ไหว้ผู้ใหญ่ซ้ำได้อีก');
  const vb = { actor: hero.id, elder: elder.id };
  if (!requirementsMet(ctx, visit, hero, vb)) problems.push('ไหว้แล้วผู้ใหญ่ไม่มีทางแวะมา');
  chooseOption(ctx, prepareEvent(ctx, 'temple.elder_visit', vb), 'host');
  if (requirementsMet(ctx, visit, hero, vb)) problems.push('ผู้ใหญ่คนเดิมแวะมาซ้ำได้');
  const other = spawnLocal(ctx, hero, { sex: 'm', age: 70, distance: 'near' });
  if (requirementsMet(ctx, visit, hero, { actor: hero.id, elder: other.id })) problems.push('ผู้ใหญ่ที่ไม่เคยไหว้ที่วัดก็แวะมาในฐานะคนที่เคยไหว้');
  check('เงื่อนไขสายเรื่อง', problems);
  if (failed === before) console.log('  ✓ ไปวัดสองครั้ง → ไหว้ผู้ใหญ่ครั้งเดียว → ผู้ใหญ่คนนั้นแวะมาครั้งเดียว');
}

// [5f] รายชื่อบ่าวในเรือนเป็นเมียน้อย, ปลูกเรือนแยกครั้งเดียวต่อคน และโหมงานตอนใจหนักมีโอกาสล้มป่วย
{
  const before = failed;
  console.log('เมียบ่าว ปลูกเรือนแยก และโหมงาน:');
  const ctx = makeCtx(emptyState(37), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day += yearsToDays(20);
  const hh = S.households[hero.householdId!]!;
  hh.headId = hero.id;
  hh.retainers = { that: 3, phrai: 2, loyalty: 0.6 };
  const wife = spawnCharacter(ctx, { name: 'เมียหลวง', sex: 'f', birthYear: yearOf(ctx, S.meta.day) - 20, estate: 'noble', dynastyId: null, householdId: hero.householdId });
  marry(ctx, hero, wife);
  const problems: string[] = [];

  const cands = findSlaveConcubines(ctx, hero);
  if (cands.length !== 3) problems.push(`มีทาส 3 คน แต่ได้รายชื่อ ${cands.length} คน`);
  const picked = cands[1]!;
  takeSlaveConcubine(ctx, hero, picked);
  dropMatches(ctx, hero, cands.map((c) => c.id), picked.id);
  if (hh.retainers.that !== 2) problems.push(`รับเมียบ่าวแล้วทาสเหลือ ${hh.retainers.that} คน`);
  if (!livingWives(ctx, hero).some((w) => w.id === picked.id && w.wifeRank === 'minor')) problems.push('คนที่เลือกไม่ได้เป็นเมียน้อย');
  if (S.characters[cands[0]!.id] || S.characters[cands[2]!.id]) problems.push('บ่าวที่ไม่ได้เลือกยังค้างอยู่ใน state');

  hero.social.wealth = 50;
  const j1 = prepareEvent(ctx, 'marriage.wife_jealousy_slave', { actor: hero.id, spouse: wife.id, other: picked.id });
  if (!j1.options.some((o) => o.id === 'separate')) problems.push('ยังไม่เคยปลูกเรือนแยกแต่ไม่มีตัวเลือก');
  chooseOption(ctx, j1, 'separate');
  const j2 = prepareEvent(ctx, 'marriage.wife_jealousy_slave', { actor: hero.id, spouse: wife.id, other: picked.id });
  if (j2.options.some((o) => o.id === 'separate')) problems.push('ปลูกเรือนแยกให้เมียน้อยคนนี้ไปแล้วแต่ยังกดซ้ำได้');
  const j3 = prepareEvent(ctx, 'marriage.wife_jealousy', { actor: hero.id, spouse: wife.id, other: picked.id });
  if (j3.options.some((o) => o.id === 'separate')) problems.push('พ้นทาสแล้วยังกดปลูกเรือนแยกซ้ำได้อีก');
  for (let i = 0; i < 20; i++) {
    if (jealousyEvent(ctx)) problems.push('เมียน้อยคนเดิมเกิดเรื่องเมียหลวงกีดกันซ้ำอีก');
  }

  hero.stress = 0.6;
  const hhEv = prepareEvent(ctx, 'adult.heavy_heart', { actor: hero.id });
  const workOpt = hhEv.options.find((o) => o.id === 'work');
  if (!workOpt?.risk) problems.push('ตัวเลือกโหมงานตอนใจหนักไม่มีความเสี่ยง');
  let workFailed = false;
  for (let i = 0; i < 30; i++) {
    hero.stress = 0.6;
    delete hero.illYear; // พลาดแล้วป่วยหนัก ปีนั้นโหมงานอีกไม่ได้ (เงื่อนไข fit) — ให้หายก่อนลองรอบใหม่
    const p = prepareEvent(ctx, 'adult.heavy_heart', { actor: hero.id });
    const r = chooseOption(ctx, p, 'work');
    if (r.outcome?.failed && hero.stress > 0.6) workFailed = true;
  }
  if (!workFailed) problems.push('โหมงานตอนใจหนักไม่เคยเกิดผลเสียเลย');

  check('เมียบ่าว ปลูกเรือนแยก และโหมงาน', problems);
  if (failed === before) console.log('  ✓ เลือกเมียบ่าวจากรายชื่อได้ · ปลูกเรือนแยกขึ้นครั้งเดียวต่อคน · โหมงานตอนใจหนักมีโอกาสพลาดเสียสุขภาพและงาน');
}

// [5g] ไปค้างเรือนเมีย: ครั้งแรกมีฉาก ครั้งต่อไปขึ้นเฉพาะเมื่อนางน้อยใจหรือท้องแก่; เกี้ยวเมียน้อย; ช่วยคนตกน้ำ
{
  const before = failed;
  console.log('ไปค้างเรือนเมีย เกี้ยวเมียน้อย ช่วยคนตกน้ำ:');
  const ctx = makeCtx(emptyState(41), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day += yearsToDays(20);
  hero.social.wealth = 200;
  const mk = (name: string) => spawnCharacter(ctx, { name, sex: 'f', birthYear: yearOf(ctx, S.meta.day) - 22, estate: 'noble', dynastyId: null, householdId: hero.householdId });
  const principal = mk('เมียหลวง');
  marry(ctx, hero, principal);
  const minor = mk('เมียน้อย');
  takeMinorWife(ctx, hero, minor);
  const problems: string[] = [];
  const setAff = (w: Character, v: number) => setRelation(ctx, w.id, hero.id, 'affection', v);
  const sceneOf = (r: ReturnType<typeof performInteraction>) => ('event' in r ? r.event.def.id : null);
  const again = (w: Character) => {
    S.meta.day += 61;
    return performInteraction(ctx, hero, w, 'visit');
  };

  // ครั้งแรกของแต่ละนาง → ฉากแรก (ทั้งเมียหลวงและเมียน้อย)
  if (sceneOf(performInteraction(ctx, hero, principal, 'visit')) !== 'marriage.visit_first') problems.push('ไปเรือนเมียหลวงครั้งแรกไม่มีฉาก');
  if (sceneOf(performInteraction(ctx, hero, minor, 'visit')) !== 'marriage.visit_first') problems.push('ไปเรือนเมียน้อยครั้งแรกไม่มีฉาก');
  // ครั้งต่อไป ปกติไม่มีฉาก
  setAff(principal, 0.6);
  if (sceneOf(again(principal))) problems.push('ไปค้างครั้งที่สองตอนนางสบายดีแต่มีฉาก');
  // น้อยใจ → ฉากน้อยใจ (ตรวจสถานะก่อนเยี่ยม)
  setAff(principal, 0.1);
  if (sceneOf(again(principal)) !== 'marriage.visit_cold') problems.push('นางน้อยใจแต่ไม่มีฉากน้อยใจ');
  // ท้องแก่ → ฉากท้อง ครั้งเดียวต่อท้อง
  setAff(principal, 0.6);
  principal.pregnancy = { memberId: principal.id, partnerId: hero.id, dueDay: S.meta.day + 30 };
  if (sceneOf(again(principal)) !== 'marriage.visit_pregnant') problems.push('นางท้องแก่แต่ไม่มีฉากท้อง');
  setAff(principal, 0.6);
  if (sceneOf(again(principal))) problems.push('ท้องเดียวกันขึ้นฉากท้องซ้ำ');
  delete principal.pregnancy;

  // ฉากแรกขึ้นเฉพาะคู่ที่เพิ่งแต่งจริง — ผู้เล่นแจ้งว่าแต่งมานานหรือกำลังท้องก็ยังขึ้น (2026-12-28)
  const firstPress = (daysMarried: number, change?: (c: Ctx, h: Character, w: Character) => void) => {
    const c = makeCtx(emptyState(42), content);
    const h = bootstrapScenario(c);
    c.state.meta.day += yearsToDays(30);
    const w = spawnCharacter(c, { name: 'เมีย', sex: 'f', birthYear: yearOf(c, c.state.meta.day) - 30, estate: 'noble', dynastyId: null, householdId: h.householdId });
    marry(c, h, w, c.state.meta.day - daysMarried);
    setRelation(c, w.id, h.id, 'affection', 0.6);
    change?.(c, h, w);
    return sceneOf(performInteraction(c, h, w, 'visit'));
  };
  const kid = (c: Ctx, h: Character, w: Character) => spawnCharacter(c, { name: 'ลูก', sex: 'm', birthYear: yearOf(c, c.state.meta.day), estate: 'noble', father: h, mother: w });
  const firsts: Array<[string, string | null, string | null]> = [
    ['เพิ่งแต่ง', firstPress(10), 'marriage.visit_first'],
    ['แต่งครบ 60 วัน', firstPress(60), 'marriage.visit_first'],
    ['แต่งมา 61 วัน', firstPress(61), null],
    ['แต่งมาสิบปี', firstPress(3650), null],
    ['แต่งมาสิบปีและน้อยใจ', firstPress(3650, (c, h, w) => setRelation(c, w.id, h.id, 'affection', 0.1)), 'marriage.visit_cold'],
    ['เพิ่งแต่งแต่ท้อง', firstPress(10, (c, h, w) => { w.pregnancy = { memberId: h.id, partnerId: w.id, dueDay: c.state.meta.day + 30 }; }), 'marriage.visit_pregnant'],
    ['มีลูกด้วยกัน', firstPress(10, (c, h, w) => { kid(c, h, w); }), null],
    ['ลูกด้วยกันตายแล้ว', firstPress(10, (c, h, w) => markDead(c, kid(c, h, w), 'situation:illness')), null],
    ['ไม่รู้วันแต่ง', firstPress(10, (c, h, w) => { delete c.state.relations[`${h.id}|${w.id}|spouse`]; }), null],
  ];
  // เมียคนที่สองเพิ่งแต่ง คนแรกแต่งมาสิบปี: แยกวันแต่งรายคน แม้วันแต่งที่ตัวผัวจะเป็นของคนล่าสุด
  const second = (visitNew: boolean) => {
    let scene: string | null = null;
    firstPress(3650, (c, h, w) => {
      const next = spawnCharacter(c, { name: 'เมียใหม่', sex: 'f', birthYear: yearOf(c, c.state.meta.day) - 20, estate: 'noble', dynastyId: null, householdId: h.householdId });
      takeMinorWife(c, h, next);
      h.marriedDay = c.state.meta.day;
      scene = sceneOf(performInteraction(c, h, visitNew ? next : w, 'visit'));
      if (!visitNew) delete h.lastActs;
    });
    return scene;
  };
  firsts.push(['เมียคนที่สองเพิ่งแต่ง', second(true), 'marriage.visit_first'], ['เมียคนแรกตอนมีเมียใหม่', second(false), null]);
  for (const [label, got, want] of firsts) if (got !== want) problems.push(`${label}: ฉาก ${got} (ควรเป็น ${want})`);

  // ทุกตัวเลือกของฉากใหม่ทำงานได้ และมีบรรทัดผลของบทพูด
  for (const id of ['marriage.visit_first', 'marriage.visit_pregnant', 'marriage.visit_cold']) {
    for (const o of content.events[id]!.options) {
      const p = prepareEvent(ctx, id, { actor: hero.id, spouse: minor.id });
      p.locked.clear();
      const r = chooseOption(ctx, p, o.id);
      if (!r.outcome?.textKey) problems.push(`${id}.${o.id}: ไม่มีบทตอบ`);
    }
  }

  // เกี้ยวเมียน้อย: event ขึ้นเฉพาะตอนมีเมียอยู่แล้ว
  const court = content.intents['court']!.midEvents.find((m) => m.event === 'intent.court.minor');
  if (!court?.married) problems.push('intent.court.minor ไม่ได้ตั้ง married');
  const target = spawnLocal(ctx, hero, { sex: 'f', age: 19, distance: 'near', single: true });
  for (const o of content.events['intent.court.minor']!.options) {
    const p = prepareEvent(ctx, 'intent.court.minor', { actor: hero.id, target: target.id });
    p.locked.clear();
    chooseOption(ctx, p, o.id);
  }

  // ช่วยคนตกน้ำ: ทุกตัวเลือกจบแบบไม่มีใครตาย
  const before2 = Object.values(S.characters).filter((c) => !isAlive(c)).length;
  for (const o of content.events['life.drowning']!.options) {
    for (let i = 0; i < 20; i++) {
      const kid = spawnLocal(ctx, hero, { sex: 'm', age: 7, distance: 'near', single: true });
      const p = prepareEvent(ctx, 'life.drowning', { actor: hero.id, victim: kid.id });
      p.locked.clear();
      const r = chooseOption(ctx, p, o.id);
      if (!r.outcome?.textKey) problems.push(`life.drowning.${o.id}: ไม่มีบรรทัดผล`);
    }
  }
  if (Object.values(S.characters).filter((c) => !isAlive(c)).length !== before2) problems.push('ฉากตกน้ำทำให้มีคนตาย');

  check('ไปค้างเรือนเมีย เกี้ยวเมียน้อย ช่วยคนตกน้ำ', problems);
  if (failed === before) console.log('  ✓ ครั้งแรกมีฉาก · ครั้งต่อไปขึ้นเฉพาะน้อยใจ/ท้องแก่ (ท้องละครั้ง) · ทุกตัวเลือกมีบทตอบ · ช่วยคนตกน้ำไม่มีใครตาย');
}

// [5h] ผู้ใหญ่ที่ยังไม่มีตำแหน่งฝากตัวเข้ากรมโดยตรง (ผู้สืบที่เลยวัยมหาดเล็ก) — ชายชั้นขุนนางเท่านั้น ได้ขั้นแรกของกรม
{
  const before = failed;
  console.log('ฝากตัวเข้ากรม:');
  const ctx = makeCtx(emptyState(43), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day += yearsToDays(25); // ผู้เล่นอายุ 32
  delete hero.office;
  const problems: string[] = [];
  const asked = (who: Character) => {
    for (let i = 0; i < 60; i++) if (careerYearTick(ctx).events.some((e) => e.event === 'career.petition' && e.bindings.actor === who.id)) return true;
    return false;
  };
  hero.sex = 'm';
  hero.social.estate = 'noble';
  if (!asked(hero)) problems.push('ชายขุนนางผู้ใหญ่ไม่มีตำแหน่งไม่เคยได้โอกาสฝากตัวใน 60 ปี');
  const p = prepareEvent(ctx, 'career.petition', { actor: hero.id });
  chooseOption(ctx, p, 'patrol');
  if (!hero.office || officeRank(ctx, hero) !== 1) problems.push(`ฝากตัวแล้วได้ขั้น ${hero.office ? officeRank(ctx, hero) : 'ไม่มี'} ไม่ใช่ขั้นแรกของกรม`);
  delete hero.office;
  hero.sex = 'f';
  if (asked(hero)) problems.push('ผู้หญิงได้โอกาสฝากตัวเข้ากรม');
  hero.sex = 'm';
  hero.social.estate = 'phrai_luang';
  if (asked(hero)) problems.push('ไพร่ได้โอกาสฝากตัวเข้ากรม');
  check('ฝากตัวเข้ากรม', problems);
  if (failed === before) console.log('  ✓ ชายขุนนางผู้ใหญ่ฝากตัวเข้ากรมได้ ได้ขั้นแรก · ผู้หญิงและไพร่ไม่ได้');
}

// [5i] ถูกถอดเพราะความผิด → ฝากตัวเข้ากรมเองไม่ได้จนกว่าจะครบปี/ผลัดแผ่นดิน (ไม่ใช่ยื่นสุ่มปีละ 15% ทันที)
{
  const before = failed;
  console.log('ถูกถอดเพราะความผิด:');
  const ctx = makeCtx(emptyState(44), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day += yearsToDays(25);
  delete hero.office;
  hero.sex = 'm';
  hero.social.estate = 'noble';
  const now = yearOf(ctx, S.meta.day);
  const problems: string[] = [];
  const asked = () => {
    for (let i = 0; i < 60; i++) if (careerYearTick(ctx).events.some((e) => e.event === 'career.petition' && e.bindings.actor === hero.id)) return true;
    return false;
  };
  hero.disgrace = { year: now };
  if (asked()) problems.push('เพิ่งถูกถอดแต่ฝากตัวเข้ากรมได้ทันที');
  if (!hero.disgrace) problems.push('ความผิดหายไปทั้งที่เพิ่งถูกถอด');
  hero.disgrace = { year: now - ctx.content.balance.career.disgraceYears };
  careerYearTick(ctx);
  if (hero.disgrace) problems.push('ครบกำหนดแล้วยังไม่พ้นความผิด');
  if (!asked()) problems.push('พ้นความผิดแล้วยังฝากตัวเข้ากรมไม่ได้');
  check('ถูกถอดเพราะความผิด', problems);
  if (failed === before) console.log('  ✓ ถูกถอดแล้วฝากตัวเองไม่ได้ · ครบกำหนดแล้วจึงยื่นได้อีก');
}

// [5i2] โทษขุนนางตามอาชญาหลวง: ผิดครั้งแรกตอนหนุ่มได้ภาคทัณฑ์ · ค่าปรับทวีคูณเมื่อผิดซ้ำ · ครั้งที่ห้าริบทรัพย์แล้วถอด · ผู้ใหญ่ที่ฝากตัวเสียด้วย
//  (docs/design-official-punishment.md)
{
  const before = failed;
  console.log('โทษขุนนาง (ภาคทัณฑ์ ทวีคูณ ครั้งที่ห้า):');
  const C = content.balance.career;
  const ctx = makeCtx(emptyState(45), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  hero.sex = 'm';
  hero.social.estate = 'noble';
  const problems: string[] = [];
  const setAge = (age: number) => { hero.birthDay = S.meta.day - yearsToDays(age) - 30; };
  const offend = () => {
    hero.office!.favor = -1;
    return careerYearTick(ctx).events.find((e) => e.bindings.actor === hero.id && e.event.startsWith('career.'))?.event;
  };
  const enter = () => {
    delete hero.office; delete hero.disgrace; hero.offences = 0;
    applyCareer(ctx, hero, 'enter_dept', 'patrol');
  };
  const patron = Object.values(S.characters).find((c) => c.id !== hero.id && isAlive(c))!;
  setRelation(ctx, hero.id, patron.id, 'patron', 0.8);
  const patronStrength = () => Object.values(S.relations).find((r) => r.from === hero.id && r.to === patron.id && r.kind === 'patron')?.strength ?? 0;

  setAge(25); enter();
  if (offend() !== 'career.probation') problems.push('ผิดครั้งแรกตอนหนุ่มไม่ได้ภาคทัณฑ์');
  if (offend() !== 'career.punished') problems.push('ผิดครั้งที่สองยังได้ภาคทัณฑ์อีก');
  setAge(45); enter();
  if (offend() !== 'career.punished') problems.push('ขุนนางอายุ 45 ผิดครั้งแรกได้ภาคทัณฑ์ (ตัวบทไม่ให้ขุนนางผู้ใหญ่)');

  // ค่าปรับไหม: ครั้งที่สองเป็นสองเท่าของครั้งแรก (ทวีคูณ) สูงสุดจัตุรคูณ
  const fineAt = (n: number) => {
    hero.offences = n; hero.social.wealth = 10000;
    const p = prepareEvent(ctx, 'career.punished', { actor: hero.id });
    p.locked.clear();
    chooseOption(ctx, p, 'gift');
    return 10000 - hero.social.wealth;
  };
  const [f1, f2, f4, f5] = [fineAt(1), fineAt(2), fineAt(4), fineAt(5)];
  if (!(f1 > 0 && Math.abs(f2 - 2 * f1) < 1e-9 && Math.abs(f4 - 4 * f1) < 1e-9 && Math.abs(f5 - f4) < 1e-9)) problems.push(`ค่าปรับไม่ทวีคูณ: ${f1}/${f2}/${f4}/${f5}`);

  // ครั้งที่ห้า: event ถูกถอด → ริบทรัพย์ ถอด ติดความผิด ผู้ใหญ่ที่ฝากตัวเสีย
  enter();
  hero.offences = C.removeAtOffence - 1;
  if (offend() !== 'career.removed') problems.push(`ผิดครั้งที่ ${C.removeAtOffence} ไม่ถูกถอด`);
  hero.social.wealth = 1000;
  const pBefore = patronStrength();
  const p = prepareEvent(ctx, 'career.removed', { actor: hero.id });
  p.locked.clear();
  chooseOption(ctx, p, 'take');
  if (hero.office || !hero.disgrace) problems.push('ถูกถอดครั้งที่ห้าแต่ยังมีตำแหน่งหรือไม่ติดความผิด');
  if (1000 - hero.social.wealth !== Math.round(1000 * C.removedWealthShare)) problems.push(`ริบทรัพย์ ${1000 - hero.social.wealth} ไม่ตรง ${Math.round(1000 * C.removedWealthShare)}`);
  if (!(patronStrength() < pBefore)) problems.push('ผู้ใหญ่ที่ฝากตัวไม่ได้รับผลเมื่อผู้เล่นถูกถอด');

  // ลดจนหลุดขั้นแรก (ยังไม่ถึงครั้งที่ห้า) ถอดและติดความผิดแต่ไม่ริบทรัพย์
  enter(); hero.offences = 2; hero.social.wealth = 1000;
  for (let i = 0; i < 5 && hero.office; i++) applyCareer(ctx, hero, 'demote');
  if (hero.office || !hero.disgrace || hero.social.wealth !== 1000) problems.push('ลดจนหลุดขั้นแรก: ควรถอดและติดความผิดโดยไม่ริบทรัพย์');
  check('โทษขุนนาง', problems);
  if (failed === before) console.log(`  ✓ หนุ่มผิดครั้งแรกภาคทัณฑ์ (อายุ 45 ไม่ได้) · ค่าปรับ ${f1}/${f2}/${f4} ตำลึง (ครั้งที่ 1/2/4+) · ครั้งที่ ${C.removeAtOffence} ริบทรัพย์แล้วถอด · ผู้ใหญ่ที่ฝากตัวเสียด้วย`);
}

// [5h2] วิชาช่วยเลื่อนยศ: ขั้นวิชาในสายของกรมเพิ่มความโปรดปรานรายปี และแผงตัวละครบอกผลให้เห็น
{
  const before = failed;
  console.log('วิชากับความก้าวหน้าในราชการ:');
  const ctx = makeCtx(emptyState(44), content);
  const hero = bootstrapScenario(ctx);
  ctx.state.meta.day += yearsToDays(25);
  hero.sex = 'm';
  hero.social.estate = 'noble';
  delete hero.office;
  const problems: string[] = [];
  applyCareer(ctx, hero, 'enter_dept', 'patrol');
  const yearFavor = (perks: string[]) => {
    hero.perks = perks;
    hero.office!.favor = 0;
    careerYearTick(ctx);
    return hero.office!.favor;
  };
  const none = yearFavor([]);
  const tier3 = yearFavor(['martial_1', 'martial_2', 'martial_3']);
  const wrongTrack = yearFavor(['learning_1', 'learning_2', 'learning_3']);
  const per = ctx.content.balance.career.skillFavorPerTier;
  if (!(tier3 > none)) problems.push(`วิชาสายต่อสู้ 3 ขั้นไม่ช่วยความโปรดปรานในกรมกองกระเวน (${none.toFixed(3)} → ${tier3.toFixed(3)})`);
  if (Math.abs(tier3 - none - 3 * per * ctx.content.balance.career.favorDecay) > 0.001) problems.push('ความโปรดปรานที่เพิ่มไม่ตรงขั้นวิชา × ค่าต่อขั้น');
  if (Math.abs(wrongTrack - none) > 0.001) problems.push('วิชาสายอื่นที่ไม่เกี่ยวกับกรมกลับช่วยเลื่อนยศ');
  hero.perks = [];
  if (!officeStatus(ctx, hero)?.includes('ฝึกวิชา')) problems.push('แผงตัวละครไม่บอกว่าฝึกวิชาช่วยเลื่อนยศ');
  hero.perks = ['martial_1', 'martial_2'];
  if (!officeStatus(ctx, hero)?.includes('ขั้น 2')) problems.push('แผงตัวละครไม่บอกผลของวิชาที่ปลดล็อก');
  check('วิชากับความก้าวหน้าในราชการ', problems);
  if (failed === before) console.log('  ✓ วิชาสายของกรมเพิ่มความโปรดปรานตามขั้น · สายอื่นไม่ช่วย · แผงตัวละครบอกผล');
}

// [5h2c] เพื่อนสนิทบ้านขุนนางช่วยเรื่องราชการ: ฝากฝังเข้ารับราชการบ่อยขึ้น พูดให้ทุกปี เสียหน้าเมื่อผู้เล่นต้องโทษ และบอกผู้เล่นก่อนผูกมิตร
{
  const before = failed;
  console.log('เพื่อนบ้านขุนนางกับราชการ:');
  const C = content.balance.career;
  const ctx = makeCtx(emptyState(47), content);
  const hero = bootstrapScenario(ctx);
  ctx.state.meta.day += yearsToDays(25);
  hero.sex = 'm';
  hero.social.estate = 'noble';
  delete hero.office;
  const problems: string[] = [];
  const nobleTrade = content.trades.find((t) => t.estate === 'noble')!;
  const farmTrade = content.trades.find((t) => t.id === 'farmer')!;
  const friend = spawnLocal(ctx, hero, { sex: 'm', age: 30, distance: 'near', trade: nobleTrade });
  const stranger = spawnLocal(ctx, hero, { sex: 'm', age: 30, distance: 'near', trade: nobleTrade });
  const farmer = spawnLocal(ctx, hero, { sex: 'm', age: 30, distance: 'near', trade: farmTrade });
  for (const c of [friend, stranger, farmer]) setRelation(ctx, hero.id, c.id, 'acquaintance', 0.5);
  const befriend = (strength: number) => {
    setRelation(ctx, hero.id, friend.id, 'friend', strength);
    setRelation(ctx, friend.id, hero.id, 'friend', strength);
  };
  const unfriend = () => {
    delete ctx.state.relations[`${hero.id}|${friend.id}|friend`];
    delete ctx.state.relations[`${friend.id}|${hero.id}|friend`];
  };

  // ยังไม่มีตำแหน่ง อายุเลยวัยมหาดเล็ก: นับปีที่ได้ฝากตัวเข้ากรม (career.petition) มี/ไม่มีเพื่อน
  const petitions = (n: number) => {
    let hits = 0, vouched = 0;
    for (let i = 0; i < n; i++) {
      const r = careerYearTick(ctx);
      if (r.events.some((e) => e.event === 'career.petition')) hits++;
      if (r.lines.some((l) => l.includes(friend.name) && l.includes('ฝากฝัง'))) vouched++;
    }
    return { rate: hits / n, vouched };
  };
  const alone = petitions(600);
  befriend(0.7);
  const helped = petitions(600);
  if (!(helped.rate - alone.rate > C.friendEntryBoost * 0.5)) problems.push(`เพื่อนบ้านขุนนางไม่ช่วยให้ได้ฝากตัวเข้ากรม (${alone.rate.toFixed(2)} → ${helped.rate.toFixed(2)})`);
  if (alone.vouched !== 0 || helped.vouched === 0) problems.push('บันทึกไม่บอกว่าเพื่อนช่วยฝากฝัง (หรือบอกทั้งที่ไม่มีเพื่อน)');

  // รับราชการแล้ว: เพื่อนพูดให้ทุกปี
  applyCareer(ctx, hero, 'enter_dept', 'patrol');
  const yearFavor = () => { hero.office!.favor = 0; careerYearTick(ctx); return hero.office!.favor; };
  const withFriend = yearFavor();
  unfriend();
  const without = yearFavor();
  if (Math.abs(withFriend - without - C.friendFavor * C.favorDecay) > 0.001) problems.push(`ความโปรดปรานจากเพื่อนไม่ตรง friendFavor (${without.toFixed(3)} → ${withFriend.toFixed(3)})`);
  befriend(0.7);
  if (!officeStatus(ctx, hero)?.includes(friend.name)) problems.push('แผงตัวละครไม่บอกว่าเพื่อนบ้านขุนนางช่วยพูดให้');
  // คู่ขัดในกรมไม่นับเป็นเพื่อนที่ช่วย
  setRelation(ctx, hero.id, friend.id, 'rival', 0.3);
  if (Math.abs(yearFavor() - without) > 0.001) problems.push('คู่ขัดในกรมยังช่วยพูดให้เหมือนเพื่อน');
  delete ctx.state.relations[`${hero.id}|${friend.id}|rival`];

  // ต้องโทษ: เพื่อนเสียหน้า ห่างเหินจนไม่ช่วยแล้ว
  befriend(0.6);
  hero.office!.favor = 0;
  const demoted = applyCareer(ctx, hero, 'demote');
  const after = ctx.state.relations[`${hero.id}|${friend.id}|friend`]?.strength ?? 0;
  if (!(after < 0.5) || !demoted.some((l) => l.includes(friend.name))) problems.push(`ถูกลดขั้นแล้วเพื่อนที่ฝากฝังไม่เสียหน้า (${after.toFixed(2)})`);

  // คำใบ้ก่อนผูกมิตร: คนบ้านขุนนางมี คนบ้านอื่นไม่มี · ผู้หญิงไม่ได้รับราชการจึงไม่บอก
  const hintFor = (t: Character) => interactionsFor(ctx, hero, t).find((a) => a.id === 'befriend')?.hint;
  if (!hintFor(stranger)?.includes('ราชการ')) problems.push('ปุ่มผูกมิตรกับคนบ้านขุนนางไม่บอกว่าช่วยเรื่องราชการ');
  if (hintFor(farmer)) problems.push('ปุ่มผูกมิตรกับชาวนาบอกว่าช่วยเรื่องราชการ');
  hero.sex = 'f';
  if (hintFor(stranger)) problems.push('ตัวละครหญิงได้คำใบ้เรื่องราชการ (ยังรับราชการไม่ได้)');
  hero.sex = 'm';
  check('เพื่อนบ้านขุนนางกับราชการ', problems);
  if (failed === before) console.log(`  ✓ ฝากตัวเข้ากรม ${Math.round(alone.rate * 100)}% → ${Math.round(helped.rate * 100)}% ต่อปี · พูดให้ทุกปี · คู่ขัดไม่นับ · ต้องโทษแล้วเพื่อนห่างเหิน · คำใบ้เฉพาะคนบ้านขุนนาง`);
}

// [5h2e] ออกจากราชการเพราะชรา: ก่อนมีกฎหมายอยู่ได้จนตาย (ขอพักได้) · ตั้งแต่ 2445 ออกที่ 55 ต่อได้ตามเพดาน · คงยศ ได้บำนาญ ไม่กลับเข้ามาอีก
{
  const before = failed;
  console.log('ออกจากราชการเพราะชรา:');
  const problems: string[] = [];
  const at = (year: number, age: number) => {
    const ctx = makeCtx(emptyState(61), content);
    const hero = bootstrapScenario(ctx);
    hero.sex = 'm'; hero.social.estate = 'noble'; delete hero.disgrace; delete hero.office;
    ctx.state.meta.day = yearStart(ctx, year) + 20;
    hero.birthDay = ctx.state.meta.day - yearsToDays(age) - 30;
    applyCareer(ctx, hero, 'enter_dept', 'patrol');
    hero.serviceYears = 30;
    return { ctx, hero, ask: () => careerYearTick(ctx).events.map((e) => e.event).find((e) => /retire|old_age/.test(e)) };
  };
  const pick = (g: ReturnType<typeof at>, id: string, option: string) => {
    const p = prepareEvent(g.ctx, id, { actor: g.hero.id });
    p.locked.clear();
    chooseOption(g.ctx, p, option);
  };
  if (at(2350, 59).ask()) problems.push('อายุ 59 ก่อนมีกฎหมายถูกถามเรื่องพักแล้ว');
  const old = at(2350, 72);
  if (old.ask() !== 'career.old_age') problems.push('ขุนนางชราก่อนมีกฎหมายไม่มีทางขอพัก');
  if (old.ask()) problems.push('ถามเรื่องพักซ้ำทุกปี');
  if (!old.hero.office) problems.push('ก่อนมีกฎหมายถูกให้ออกเอง (แหล่งว่ารับราชการจนตลอดชีวิต)');
  const title = old.hero.social.title;
  pick(old, 'career.old_age', 'rest');
  if (old.hero.office || old.hero.social.title !== title || old.hero.retired?.pension !== 0) problems.push('ขอพักก่อนมีกฎหมายแล้วไม่ออก เสียยศ หรือได้บำนาญ');
  if (at(2446, 54).ask()) problems.push('อายุ 54 ถูกให้ออกแล้ว');
  const law = at(2446, 55);
  if (law.ask() !== 'career.retire') problems.push('อายุครบ 55 หลังมีกฎหมายไม่ถูกถามเรื่องออก');
  applyCareer(law.ctx, law.hero, 'extend');
  if (law.hero.serviceUntilAge !== 60 || law.ask()) problems.push('ต่ออายุราชการแล้วยังถูกถามอีก หรือไม่ได้ 5 ปี');
  if (at(2446, 65).ask() !== 'career.retire_final') problems.push('อายุ 65 ยังขอต่อได้อีก');
  if (at(2475, 60).ask() !== 'career.retire_final') problems.push('ตั้งแต่ 2472 อายุ 60 ยังขอต่อได้อีก');
  pick(law, 'career.retire', 'retire');
  const pension = law.hero.retired?.pension ?? 0;
  if (!pension) problems.push('ออกตามเกณฑ์แล้วไม่ได้เบี้ยบำนาญ');
  const had = law.hero.social.wealth;
  const next = careerYearTick(law.ctx);
  if (law.hero.social.wealth - had !== pension || next.events.length) problems.push('ปีถัดมาไม่ได้เบี้ยบำนาญตามจำนวน หรือถูกชวนกลับเข้ารับราชการ');
  if (!officeStatus(law.ctx, law.hero)?.includes('เบี้ยบำนาญ')) problems.push('แผงตัวละครไม่บอกว่าออกจากราชการแล้ว');
  // คนอื่นที่มีตำแหน่งค้างอยู่ก็ออกตามเกณฑ์
  const other = at(2446, 40);
  const uncle = spawnLocal(other.ctx, other.hero, { sex: 'm', age: 70, distance: 'near' });
  applyCareer(other.ctx, uncle, 'enter_dept', 'patrol');
  careerYearTick(other.ctx);
  if (uncle.office) problems.push('คนอื่นอายุ 70 ยังมีตำแหน่งหลังมีกฎหมาย');
  check('ออกจากราชการเพราะชรา', problems);
  if (failed === before) console.log(`  ✓ ก่อน 2445 อยู่จนตายหรือขอพัก · หลังจากนั้นออกที่ 55 ต่อได้ถึง 65 (ตั้งแต่ 2472 ถึง 60) · คงยศ บำนาญปีละ ${pension} ตำลึงเมื่อรับราชการ 30 ปี`);
}

// [5h2f] หน่วยเงินที่แสดง: ตั้งแต่ 2441 ไม่มีคำว่าตำลึงบนจอ — ทุกข้อความต้องมีตัวเลขติดหน้าคำว่าตำลึง จึงแปลงได้ (engine/money.ts)
{
  const before = failed;
  console.log('หน่วยเงิน:');
  const problems: string[] = [];
  for (const [from, to] of [['5 ตำลึง', '20 บาท'], ['2.5 ตำลึง', '10 บาท'], ['0.3 ตำลึง', '1.2 บาท'], ['1,000 ตำลึง', '4,000 บาท'], ['3–5 ตำลึง', '12–20 บาท'], ['ต้นตำลึงริมรั้ว', 'ต้นตำลึงริมรั้ว']] as const) {
    if (inBaht(from) !== to) problems.push(`${from} → ${inBaht(from)} (ควรเป็น ${to})`);
  }
  const src = { a: ['จ่าย 2 ตำลึง'], n: 3, same: { x: 'ไม่มีเงิน' } };
  const out = moneyWords(src);
  if (out.a[0] !== 'จ่าย 8 บาท' || src.a[0] !== 'จ่าย 2 ตำลึง' || out.same !== src.same) problems.push('แปลงข้อความใน view ผิด หรือไปแก้ค่าเดิม');
  const texts = load('text.th.json') as Record<string, string>;
  for (const [k, v] of Object.entries(texts)) if (inBaht(v.replace(/\{\w+\}/g, '1')).includes('ตำลึง')) problems.push(`${k} มีคำว่าตำลึงที่ไม่มีตัวเลขนำหน้า`);
  for (const a of ACHIEVEMENTS) if (inBaht(a.desc).includes('ตำลึง')) problems.push(`ความสำเร็จ ${a.id} แปลงหน่วยเงินไม่ได้`);
  // ข้อความที่ประกอบในโค้ด: ต้องเป็น "${...} ตำลึง" หรือ "4 ตำลึง"
  const files = [...readdirSync('src/systems').map((f) => `src/systems/${f}`), 'src/engine/views.ts', 'src/main.ts'];
  for (const f of files) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      const code = line.replace(/\/\/.*$|\/\*.*?\*\//g, '');
      if (/(?<![\d}] ?)ตำลึง/.test(code)) problems.push(`${f}:${i + 1} คำว่าตำลึงไม่มีตัวเลขนำหน้า`);
      if (f === 'src/main.ts' && code.includes('ตำลึง') && !code.includes('coin(')) problems.push(`${f}:${i + 1} ข้อความเงินไม่ผ่าน coin()`);
    });
  }
  check('หน่วยเงิน', problems);
  if (failed === before) console.log('  ✓ ตั้งแต่ 2441 แสดงเป็นบาททุกข้อความ (1 ตำลึง = 4 บาท) ค่าในเซฟคงเดิม');
}

// [5h2d] ขอพระราชทานอภัยโทษ: ติดความผิดแล้วผู้เล่นเดินเรื่องเอง (ผู้ใหญ่ที่ฝากตัว / เพื่อนบ้านขุนนาง / ไถ่โทษ) ไม่มีการอภัยโทษอัตโนมัติ
{
  const before = failed;
  console.log('ขอพระราชทานอภัยโทษ:');
  const C = content.balance.career;
  const ctx = makeCtx(emptyState(48), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day += yearsToDays(25);
  hero.sex = 'm';
  hero.social.estate = 'noble';
  delete hero.office;
  const problems: string[] = [];
  const nobleTrade = content.trades.find((t) => t.estate === 'noble')!;
  const patron = spawnLocal(ctx, hero, { sex: 'm', age: 55, distance: 'near', trade: nobleTrade });
  const friend = spawnLocal(ctx, hero, { sex: 'm', age: 30, distance: 'near', trade: nobleTrade });
  const disgraced = () => {
    delete hero.office; delete hero.disgrace;
    applyCareer(ctx, hero, 'enter_dept', 'patrol');
    applyCareer(ctx, hero, 'remove');
  };
  const strength = (from: Character, to: Character, kind: 'patron' | 'friend') => S.relations[`${from.id}|${to.id}|${kind}`]?.strength ?? 0;
  const setPatron = () => { setRelation(ctx, hero.id, patron.id, 'patron', 0.8); setRelation(ctx, patron.id, hero.id, 'gratitude', 0.5); };
  const setFriend = () => { setRelation(ctx, hero.id, friend.id, 'friend', 0.8); setRelation(ctx, friend.id, hero.id, 'friend', 0.8); };
  const offered = () => careerYearTick(ctx).events.find((e) => e.event === 'career.seek_pardon');
  const year = () => yearOf(ctx, S.meta.day);

  // ไม่มีผู้ใหญ่/เพื่อน: เห็นแค่ไถ่โทษกับรอ · ปีที่ถูกถอดยังไม่มี event · ผู้ใหญ่ไม่กราบทูลให้เองแล้ว
  disgraced();
  hero.social.wealth = 100;
  if (offered()) problems.push('ได้ event ขออภัยโทษในปีเดียวกับที่ถูกถอด');
  setPatron(); setFriend();
  let offers = 0;
  const start = year();
  for (let i = 0; i < 10; i++) {
    S.meta.day += yearsToDays(1);
    if (ctx.content.history.some((h) => h.kind === 'succession' && h.year === year())) continue;
    const ev = offered();
    if (ev) {
      offers++;
      if (ev.bindings.patron !== patron.id || ev.bindings.friend !== friend.id) problems.push('event ไม่ผูกผู้ใหญ่ที่ฝากตัวหรือเพื่อนบ้านขุนนาง');
    }
  }
  if (hero.office || !hero.disgrace) problems.push(`ผู้ใหญ่ยังกราบทูลขออภัยให้เองโดยผู้เล่นไม่ได้เลือก (ปี ${start}–${year()})`);
  if (offers === 0) problems.push('10 ปีไม่ได้ event ขออภัยโทษเลย');
  const ids = (b: Record<string, Character['id']>) => prepareEvent(ctx, 'career.seek_pardon', b).options.map((o) => o.id).sort().join(',');
  if (ids({ actor: hero.id }) !== 'redeem,wait') problems.push(`ไม่มีผู้ช่วย: ตัวเลือก ${ids({ actor: hero.id })} (ควรมีแค่ไถ่โทษกับรอ)`);
  if (ids({ actor: hero.id, patron: patron.id, friend: friend.id }) !== 'friend,patron,redeem,wait') problems.push('มีผู้ใหญ่และเพื่อนแต่ตัวเลือกไม่ครบ');

  // ผลของแต่ละทาง: ทูลผ่านผู้ใหญ่สำเร็จ → กลับกรมเดิม; พลาด → ผู้ใหญ่ผูกพันลด · ไถ่โทษ → พ้นโทษไม่มีตำแหน่ง เสียเงิน
  const tally = (option: 'patron' | 'friend' | 'redeem', n: number) => {
    let ok = 0, hurt = 0, paid = 0, absolved = 0;
    for (let i = 0; i < n; i++) {
      disgraced(); setPatron(); setFriend(); hero.social.wealth = 100;
      hero.stress = 0; delete hero.troubles; // ถูกปฏิเสธซ้ำหลายร้อยรอบทำให้ใจหนักสะสมจนพลาดง่ายขึ้น — วัดโอกาสของคนใจปกติ
      const p0 = strength(hero, patron, 'patron'), f0 = strength(friend, hero, 'friend');
      const p = prepareEvent(ctx, 'career.seek_pardon', { actor: hero.id, patron: patron.id, friend: friend.id });
      p.locked.clear();
      chooseOption(ctx, p, option);
      if (hero.office?.deptId === 'patrol' && !hero.disgrace) ok++;
      if (!hero.office && !hero.disgrace) absolved++;
      if (strength(hero, patron, 'patron') < p0 || strength(friend, hero, 'friend') < f0) hurt++;
      if (hero.social.wealth < 100) paid++;
    }
    return { ok: ok / n, hurt: hurt / n, paid: paid / n, absolved: absolved / n };
  };
  const viaPatron = tally('patron', 200), viaFriend = tally('friend', 200), viaRedeem = tally('redeem', 200);
  if (!(viaPatron.ok > 0.5 && viaPatron.ok < 0.8 && Math.abs(viaPatron.ok + viaPatron.hurt - 1) < 1e-9)) problems.push(`ทูลผ่านผู้ใหญ่: สำเร็จ ${viaPatron.ok} เสียหน้า ${viaPatron.hurt} (ควรราว 0.65 และรวมกันเป็น 1)`);
  if (!(viaFriend.ok > 0.3 && viaFriend.ok < viaPatron.ok && viaFriend.hurt > 0)) problems.push(`ทูลผ่านเพื่อน: สำเร็จ ${viaFriend.ok} (ควรน้อยกว่าผ่านผู้ใหญ่) เสียหน้า ${viaFriend.hurt}`);
  if (!(viaRedeem.absolved > 0.4 && viaRedeem.absolved < 0.8 && viaRedeem.ok === 0 && viaRedeem.paid === 1)) problems.push(`ไถ่โทษ: พ้นโทษ ${viaRedeem.absolved} ได้ตำแหน่ง ${viaRedeem.ok} เสียเงิน ${viaRedeem.paid}`);

  // ผลัดแผ่นดินหรือครบ disgraceYears ยังล้างโทษเหมือนเดิม
  disgraced();
  S.meta.day += yearsToDays(C.disgraceYears);
  careerYearTick(ctx);
  if (hero.disgrace) problems.push(`ครบ ${C.disgraceYears} ปีแล้วยังติดความผิด`);
  check('ขอพระราชทานอภัยโทษ', problems);
  if (failed === before) console.log(`  ✓ ไม่มีอภัยโทษอัตโนมัติ · ได้ event ${offers}/10 ปี · ผ่านผู้ใหญ่สำเร็จ ${Math.round(viaPatron.ok * 100)}% ผ่านเพื่อน ${Math.round(viaFriend.ok * 100)}% ไถ่โทษ ${Math.round(viaRedeem.absolved * 100)}% · พลาดแล้วคนช่วยเสียหน้า`);
}

// [5h2b] ขั้นยศเชิงภาพ (ใช้เลือกภาพตัวละคร): มหาดเล็ก = page, ขั้นบนสุดของกรม = head, ขั้นที่ 1 = low, ขั้นที่ 2 = mid, ที่เหลือ = high
{
  const before = failed;
  console.log('ขั้นยศเชิงภาพ:');
  const ctx = makeCtx(emptyState(46), content);
  const hero = bootstrapScenario(ctx);
  ctx.state.meta.day += yearsToDays(25);
  hero.sex = 'm';
  hero.social.estate = 'noble';
  delete hero.office;
  const problems: string[] = [];
  if (officeTier(ctx, hero) !== undefined) problems.push('ไม่มีตำแหน่งแต่มีขั้นยศ');
  for (const dept of content.offices.departments) {
    const top = Math.max(...dept.posts.map((p) => p.rank));
    for (const post of dept.posts.filter((p) => p.rank > 0)) {
      hero.office = { postId: post.id, deptId: dept.id, sinceDay: ctx.state.meta.day, favor: 0 };
      const want = post.rank === top ? 'head' : post.rank === 1 ? 'low' : post.rank === 2 ? 'mid' : 'high';
      if (officeTier(ctx, hero) !== want) problems.push(`${dept.id}/${post.id} ได้ ${officeTier(ctx, hero)} ควรเป็น ${want}`);
    }
    hero.office = { postId: 'page', sinceDay: ctx.state.meta.day, favor: 0 };
    if (officeTier(ctx, hero) !== 'page') problems.push('มหาดเล็กไม่ได้ขั้น page');
  }
  check('ขั้นยศเชิงภาพ', problems);
  if (failed === before) console.log('  ✓ มหาดเล็ก/หมื่น/ขุน/ขั้นสูง/เจ้ากรมของทุกกรมได้ขั้นยศถูกต้อง');
}

// [5h2c] ศึกพม่า 2308 (docs/design-war-2308.md ขั้น 1): badge ตลอด 2308–2310, event ข่าวมาตามวันที่นัดครั้งเดียวต่อปี, ตัวเลือกมีผลจริง
{
  const before = failed;
  console.log('ศึกพม่า 2308:');
  const ctx = makeCtx(emptyState(48), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  const problems: string[] = [];
  const badge = (year: number) => { S.meta.day = yearStart(ctx, year) + 10; return eraConditions(ctx).some((b) => b.label === 'ศึกพม่า'); };
  for (const [year, want] of [[2307, false], [2308, true], [2309, true], [2310, true], [2311, false]] as const) {
    if (badge(year) !== want) problems.push(`badge ศึกพม่าปี ${year} ควร${want ? 'ขึ้น' : 'ไม่ขึ้น'}`);
  }
  S.meta.day = yearStart(ctx, 2308) + 38;
  const seen: PreparedEvent[] = [];
  while (S.meta.day < yearStart(ctx, 2308) + 150 && isAlive(S.characters[S.meta.playerCharacterId])) {
    for (const sig of advanceDay(ctx)) if (sig.type === 'event' && sig.prepared.def.id.startsWith('war.')) seen.push(sig.prepared);
  }
  const ids = seen.map((p) => p.def.id);
  if (ids.join() !== 'war.news_tenasserim,war.west_falls') problems.push(`event ศึกที่ได้ใน 2308: ${ids.join() || 'ไม่มี'}`);
  const [news, west] = seen;
  if (news && west) {
    hero.social.wealth = 10;
    const prep0 = S.meta.war?.prep ?? 0;
    chooseOption(ctx, news, 'store');
    if (Math.abs(hero.social.wealth - 9) > 0.001) problems.push(`เก็บของไว้แล้วเงินไม่ลด 1 ตำลึง (${hero.social.wealth})`);
    if ((S.meta.war?.prep ?? 0) - prep0 !== 1.5) problems.push('เก็บของแล้วการเตรียมตัวไม่เพิ่ม 1.5');
    const refugee = S.characters[west.instance.bindings.refugee!];
    if (!refugee?.local || refugee.local.distance !== 'far') problems.push('คนหนีศึกไม่ใช่คนรู้จักต่างถิ่นที่สร้างใหม่');
    chooseOption(ctx, west, 'shelter');
    if (refugee && !Object.values(S.relations).some((r) => r.from === refugee.id && r.to === hero.id && r.kind === 'gratitude')) problems.push('ให้ที่พักแล้วคนหนีศึกไม่รู้สึกบุญคุณ');
  }
  // ผู้เล่นอายุไม่ถึง 12 ไม่ได้ event (ตัวละครใหม่ที่เป็นเด็กตอนนั้น)
  const kid = makeCtx(emptyState(49), content);
  const kidHero = bootstrapScenario(kid);
  kid.state.meta.day = yearStart(kid, 2308) + 38;
  kidHero.birthDay = kid.state.meta.day - yearsToDays(8);
  let kidGot = 0;
  while (kid.state.meta.day < yearStart(kid, 2308) + 150 && isAlive(kid.state.characters[kid.state.meta.playerCharacterId])) {
    for (const sig of advanceDay(kid)) if (sig.type === 'event' && sig.prepared.def.id.startsWith('war.')) kidGot++;
  }
  if (kidGot) problems.push(`ผู้เล่นอายุ 8 ได้ event ศึก ${kidGot} ครั้ง`);
  check('ศึกพม่า 2308', problems);
  if (failed === before) console.log('  ✓ badge ปี 2308–2310 · ข่าวตะนาวศรีและหัวเมืองตะวันตกแตกมาครั้งเดียวตามวัน · เก็บของ/ให้ที่พักมีผลจริง · เด็กไม่ได้');
}

// [5h2d] ศึกพม่า ขั้น 2: ฝังทรัพย์ (ไหรอดการปล้นและขุดคืนตอนกรุงแตก) และหมายเรียกพล (ตัวเลือกเสี่ยงที่ผู้เล่นตายได้)
{
  const before = failed;
  console.log('เตรียมรับศึกและหมายเรียกพล:');
  const ctx = makeCtx(emptyState(50), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day = yearStart(ctx, 2308) + 264;
  hero.sex = 'm';
  const problems: string[] = [];

  // ฝังทรัพย์: เงินที่ใช้ได้ลด 60% และได้ไหทองซ่อนมูลค่าเท่าที่ฝัง
  const purse0 = purse(ctx, hero);
  chooseOption(ctx, prepareEvent(ctx, 'war.prepare', { actor: hero.id }), 'bury_most');
  const jar = Object.values(S.items).find((i) => i.id.startsWith('itm_war'));
  if (!jar?.hidden || jar.ownerCharacterId !== hero.id) problems.push('ฝังทรัพย์แล้วไม่ได้ไหทองซ่อนของผู้เล่น');
  else if (Math.abs(jar.value - purse0 * 0.6) > 1) problems.push(`ไหทองมูลค่า ${jar.value} ไม่ตรง 60% ของ ${purse0}`);
  if (Math.abs(purse(ctx, hero) - purse0 * 0.4) > 1) problems.push(`ฝังแล้วเงินที่ใช้ได้เหลือ ${purse(ctx, hero)} ควรราว ${purse0 * 0.4}`);

  // ไหที่ซ่อนรอดการปล้นตอนกรุงแตก: ถ้าผู้เล่นยังอยู่ ขุดคืน (เจอหรือไม่เจอก็ลบไหออก) — เงินสดโดนริบ
  S.meta.day = yearStart(ctx, 2310);
  const lines = applyHistoricalShocks(ctx, 2310);
  if (isAlive(hero) && !lines.some((l) => /ขุด(หา)?ไหทอง/.test(l))) problems.push('กรุงแตกแล้วไม่มีบรรทัดขุดไหทองที่ฝังไว้');
  if (isAlive(hero) && Object.values(S.items).some((i) => i.id.startsWith('itm_war'))) problems.push('ขุดไหแล้วไหยังอยู่ในคลัง');

  // โอกาสขุดเจอ ~80% (ตัวเลขของเกม) — ฝัง 30 ไหแล้วขุด
  const ctx2 = makeCtx(emptyState(51), content);
  const h2 = bootstrapScenario(ctx2);
  h2.social.wealth = 3000;
  for (let i = 0; i < 30; i++) buryValuables(ctx2, h2, 0.02);
  const found = unearthBuried(ctx2).filter((l) => l.includes('ขุดไหทองที่ฝังไว้ขึ้นมา')).length;
  if (found < 16 || found > 29) problems.push(`ขุดไหเจอ ${found}/30 (คาด ~24)`);

  // หมายเรียกพล: ชายวัย 18–50 เท่านั้น; จ้างแทนต้องมีเงิน; ไปเองเสี่ยงตายและความสามารถรบลดความเสี่ยง
  const lev = prepareEvent(ctx2, 'war.levy', { actor: h2.id });
  const poor = spawnCharacter(ctx2, { name: 'ยาจก', sex: 'm', birthYear: 2280, estate: 'phrai_som', dynastyId: null, householdId: null, wealth: 3 });
  if (prepareEvent(ctx2, 'war.levy', { actor: poor.id }).options.some((o) => o.id === 'pay')) problems.push('คนจนเห็นตัวเลือกจ้างคนแทนทั้งที่เงินไม่ถึง');
  if (!lev.options.some((o) => o.id === 'pay')) problems.push('คนมีเงินไม่มีตัวเลือกจ้างคนแทน');
  const serve = lev.options.find((o) => o.id === 'serve')!;
  const who = (role: string) => ctx2.state.characters[lev.instance.bindings[role] ?? ('' as Character['id'])];
  h2.skills['combat'] = 0;
  const weak = riskChance(ctx2, h2, serve.risk!, who);
  h2.skills['combat'] = 80;
  const strong = riskChance(ctx2, h2, serve.risk!, who);
  if (!(strong < weak) || weak > 0.3 || strong < 0.02) problems.push(`ความเสี่ยงไปรบ: ไม่มีทักษะ ${weak.toFixed(2)} ทักษะสูง ${strong.toFixed(2)}`);

  // ตายจริงและส่งต่อผู้สืบ (settlePlayerDeath ใช้ทั้งตายตามวัยและตายเพราะผลของตัวเลือก)
  h2.skills['combat'] = 0;
  let died = false;
  for (let i = 0; i < 300 && !died; i++) {
    chooseOption(ctx2, prepareEvent(ctx2, 'war.levy', { actor: h2.id }), 'serve');
    died = !isAlive(h2);
  }
  if (!died) problems.push('ไปรบ 300 ครั้งไม่เคยตายเลย');
  else {
    if (h2.deathCause !== 'history:burmese_invasion') problems.push(`ตายด้วย ${h2.deathCause} ไม่ใช่ศึกพม่า`);
    const pushed: string[] = [];
    const outcome = settlePlayerDeath(ctx2, [], (p) => pushed.push(p.type));
    if (!pushed.includes('playerDied')) problems.push('ตายแล้วไม่แจ้งการตาย');
    if (outcome === 'handed_over' && ctx2.state.meta.playerCharacterId === h2.id) problems.push('มีผู้สืบคนเดียวแต่ผู้เล่นยังเป็นคนตาย');
    if (outcome === 'extinct') problems.push('ผู้เล่นในฉากเริ่มมีน้องแต่ตระกูลสิ้นสาย');
  }

  // ผู้หญิงไม่ถูกเรียกพล แต่เตรียมตัวได้
  const ctx3 = makeCtx(emptyState(52), content);
  const h3 = bootstrapScenario(ctx3);
  h3.sex = 'f';
  ctx3.state.meta.day = yearStart(ctx3, 2308) + 174;
  const ids3: string[] = [];
  for (let i = 0; i < 100; i++) for (const sig of advanceDay(ctx3)) if (sig.type === 'event') ids3.push(sig.prepared.def.id);
  if (ids3.includes('war.levy')) problems.push('ผู้หญิงถูกเรียกพล');
  if (!ids3.includes('war.prepare')) problems.push('ผู้หญิงไม่ได้ event เตรียมรับศึก');
  check('เตรียมรับศึกและหมายเรียกพล', problems);
  if (failed === before) console.log('  ✓ ฝังทรัพย์ได้ไหซ่อนและขุดคืน ~80% · หมายเรียกพลเฉพาะชายวัยฉกรรจ์ · ไปรบเสี่ยงตายจริงและส่งต่อผู้สืบได้ · ผู้หญิงไม่ถูกเรียก');
}

// [5h2e] ศึกพม่า ขั้น 3: ตัดสินใจอยู่หรือหนี — ตัวเลือกตามหัวเรือน, รายชื่อคนที่ไปด้วย, ที่อยู่ต่างกันตอนกรุงแตกเสี่ยงตายต่างกัน
{
  const before = failed;
  console.log('ออกจากกรุงหรืออยู่:');
  const problems: string[] = [];
  const ctx = makeCtx(emptyState(53), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day = yearStart(ctx, 2308) + 319;
  hero.sex = 'm';
  const wife = spawnCharacter(ctx, { name: 'ภรรยา', sex: 'f', birthYear: 2285, estate: 'noble', dynastyId: null, householdId: hero.householdId });
  marry(ctx, hero, wife);
  for (const n of ['ลูกหนึ่ง', 'ลูกสอง']) spawnCharacter(ctx, { name: n, sex: 'm', birthYear: 2305, estate: 'noble', father: hero, mother: wife, householdId: hero.householdId });
  const hh = S.households[hero.householdId!]!;
  const optionIds = () => prepareEvent(ctx, 'war.decide_leave', { actor: hero.id }).options.map((o) => o.id).join();
  if (hh.headId === hero.id) problems.push('ฉากเริ่มผู้เล่นเป็นหัวเรือนอยู่แล้ว ข้อทดสอบเงื่อนไขหัวเรือนใช้ไม่ได้');
  if (optionIds().includes('east_all')) problems.push('คนที่ไม่ใช่หัวเรือนเห็นตัวเลือกยกทั้งเรือน');
  const father = S.characters[hh.headId]!;
  const members = hh.memberIds.filter((id) => isAlive(S.characters[id])).length;
  const choose = (id: string) => chooseOption(ctx, prepareEvent(ctx, 'war.decide_leave', { actor: hero.id }), id);
  choose('east_nuclear');
  const nuclear = S.meta.war?.party ?? [];
  if (nuclear.length !== 4 || !nuclear.includes(hero.id) || !nuclear.includes(wife.id)) problems.push(`พาคนใกล้ชิด ได้ ${nuclear.length} คน ควร 4 (ตัวเอง เมีย ลูก 2)`);
  if (nuclear.includes(father.id)) problems.push('พาคนใกล้ชิดแล้วพ่อซึ่งเป็นหัวเรือนไปด้วย');
  choose('east_alone');
  if (S.meta.war?.party?.length !== 1) problems.push('ไปคนเดียวแล้วมีคนอื่นไปด้วย');
  hh.headId = hero.id;
  if (!optionIds().includes('east_all')) problems.push('หัวเรือนไม่เห็นตัวเลือกยกทั้งเรือน');
  choose('east_all');
  if (S.meta.war?.party?.length !== members || S.meta.war?.dir !== 'east') problems.push(`ยกทั้งเรือน ได้ ${S.meta.war?.party?.length} คน ควร ${members}`);
  choose('forest_nuclear');
  if (S.meta.war?.dir !== 'forest') problems.push('หนีเข้าป่าแล้วทิศไม่ใช่ป่า');
  choose('stay');
  if (S.meta.war?.stance !== 'stay' || S.meta.war?.party) problems.push('ปักหลักแล้วยังมีรายชื่อคนที่ออกไป');
  S.meta.day = yearStart(ctx, 2309) + 10;
  if (!warBadges(ctx).some((b) => b.label === 'ปักหลักอยู่ในกรุง')) problems.push('ไม่มีป้ายสถานะปักหลักในกรุง');

  // ตอนกรุงแตก: ที่อยู่ต่างกัน → ความเสี่ยงตายและเงินสดที่ถูกริบต่างกัน (ตัวคูณของเกม: ตะวันออก 0.3 · กรุง 1 · ป่า 1.3)
  const outcome = (seed: number, where: 'city' | 'east' | 'forest' | 'camp', prep = 0) => {
    const c = makeCtx(emptyState(seed), content);
    const h = bootstrapScenario(c);
    const folk = Array.from({ length: 1000 }, (_, i) => spawnCharacter(c, {
      name: `ชาวบ้าน${i}`, sex: 'm', birthYear: 2280, estate: 'noble', dynastyId: h.dynastyId, householdId: null, wealth: 100,
    }));
    c.state.meta.war = where === 'city'
      ? { prep, stance: 'stay' }
      : { prep, stance: 'leave', dir: where, party: folk.map((f) => f.id) };
    applyHistoricalShocks(c, 2310);
    const alive = folk.filter((f) => isAlive(f));
    const captured = folk.filter((f) => f.deathCause === 'history:captive_after_fall').length;
    return {
      dead: folk.length - alive.length - captured, captured, survive: alive.length / folk.length,
      cash: alive.reduce((a, f) => a + f.social.wealth, 0) / Math.max(1, alive.length),
    };
  };
  const city = outcome(60, 'city');
  const east = outcome(61, 'east');
  const forest = outcome(62, 'forest');
  // เป้าผู้ใช้ (design-war-2308 ข้อ 8.4): ผู้ปักหลักในกรุงที่เตรียมตัวบ้างรอดราว 40–60% และการเตรียมตัวต้องช่วยจริง
  const prepared = outcome(63, 'city', 3);
  const wellPrepared = outcome(64, 'city', 5);
  // ยอมแพ้: ตายน้อยมากและเก็บเงินสดได้มากกว่า แต่ถูกกวาดต้อนบ่อย — ไม่ใช่ทางที่ดีกว่าทุกด้าน
  const camp = outcome(65, 'camp');
  if (!(camp.dead < city.dead * 0.3)) problems.push(`ยอมแพ้ตาย ${camp.dead}/1000 ไม่น้อยกว่ากรุง ${city.dead}/1000 พอ`);
  if (!(camp.captured > prepared.captured)) problems.push(`ยอมแพ้ถูกกวาดต้อน ${camp.captured}/1000 ไม่มากกว่าปักหลักเตรียมตัว ${prepared.captured}/1000`);
  if (!(camp.cash > city.cash + 10)) problems.push(`ยอมแพ้เงินสดเหลือ ${camp.cash.toFixed(0)} ไม่มากกว่าอยู่ในกรุง ${city.cash.toFixed(0)}`);
  if (!(camp.survive < east.survive)) problems.push(`ยอมแพ้รอด ${(camp.survive * 100).toFixed(0)}% ไม่น้อยกว่าหนีตะวันออก ${(east.survive * 100).toFixed(0)}%`);
  if (!(prepared.survive >= 0.4 && prepared.survive <= 0.6)) problems.push(`ปักหลักเตรียมตัวบ้าง (prep 3) รอด ${(prepared.survive * 100).toFixed(0)}% ควรอยู่ในช่วง 40–60%`);
  if (!(wellPrepared.survive > city.survive + 0.1)) problems.push(`เตรียมตัวเต็มที่รอด ${(wellPrepared.survive * 100).toFixed(0)}% ไม่มากกว่าไม่เตรียม ${(city.survive * 100).toFixed(0)}% พอ`);
  if (!(east.survive > prepared.survive + 0.1)) problems.push(`หนีตะวันออกรอด ${(east.survive * 100).toFixed(0)}% ไม่มากกว่าปักหลักเตรียมตัว ${(prepared.survive * 100).toFixed(0)}% พอ — ทางหนีควรปลอดภัยกว่า`);
  if (!(east.survive < 0.97)) problems.push(`หนีตะวันออกรอด ${(east.survive * 100).toFixed(0)}% ปลอดภัยเกินไป — ควรยังไม่แน่นอน`);
  if (!(forest.survive < prepared.survive)) problems.push(`หนีเข้าป่ารอด ${(forest.survive * 100).toFixed(0)}% ไม่น้อยกว่าปักหลักเตรียมตัว ${(prepared.survive * 100).toFixed(0)}%`);
  if (!(city.captured > 0 && city.dead > 0)) problems.push('กรุงแตกแล้วไม่มีทั้งคนตายและคนถูกกวาดต้อน');
  if (!(east.cash > 70 && city.cash < 55)) problems.push(`เงินสดที่เหลือ: หนีตะวันออก ${east.cash.toFixed(0)} · อยู่ในกรุง ${city.cash.toFixed(0)} (ควร >70 และ <55)`);
  check('ออกจากกรุงหรืออยู่', problems);
  if (failed === before) console.log(`  ✓ ตัวเลือกตามหัวเรือน · รายชื่อคนที่ไปด้วยถูก · กรุงแตก: ต่อพัน (ตาย/กวาดต้อน) กรุง ${city.dead}/${city.captured} ตะวันออก ${east.dead}/${east.captured} ป่า ${forest.dead}/${forest.captured} · รอด: กรุงไม่เตรียม ${(city.survive * 100).toFixed(0)}% prep3 ${(prepared.survive * 100).toFixed(0)}% prep5 ${(wellPrepared.survive * 100).toFixed(0)}% ตะวันออก ${(east.survive * 100).toFixed(0)}% ป่า ${(forest.survive * 100).toFixed(0)}% ยอมแพ้ ${(camp.survive * 100).toFixed(0)}% (ตาย/กวาดต้อน ${camp.dead}/${camp.captured}, เงินสด ${camp.cash.toFixed(0)}) · เงินสดเหลือ กรุง ${city.cash.toFixed(0)} ตะวันออก ${east.cash.toFixed(0)}`);
}

// [5h2f] ศึกเก้าทัพ 2328–2329 (docs/design-war-2328.md ขั้น 2): ข่าวและหมายเกณฑ์มาตามวันจริง, ตัวเลือกบันทึกใน meta.campaigns, คนในเรือนที่ถูกเกณฑ์ไม่ถูกสุ่มตาย
{
  const before = failed;
  console.log('ศึกเก้าทัพ 2328:');
  const problems: string[] = [];
  const ctx = makeCtx(emptyState(60), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  hero.sex = 'm';
  const yearOfShock = (tag: string) => content.history.find((h) => h.tag === tag)?.year;
  if (yearOfShock('history:nine_armies') !== 2329) problems.push('เก้าทัพต้องอยู่ปี 2329 (ลาดหญ้าแตก 17 ก.พ. 2329)');
  if (yearOfShock('history:tha_din_daeng') !== 2330) problems.push('ท่าดินแดงต้องอยู่ปี 2330');

  // ข่าวและหมายเกณฑ์มาตามวัน (ข่าวถึงกรุง 25 พ.ย. 2328 = วันที่ 328)
  S.meta.day = yearStart(ctx, 2328) + 327;
  homesInCapital(ctx); // เลื่อนวันข้ามยุคเอง เรือนต้องตามมาด้วย ไม่อย่างนั้นเป็นคนต่างเมืองที่ได้แค่ข่าว
  const seen: Array<[number, string]> = [];
  for (let i = 0; i < 12; i++) for (const sig of advanceDay(ctx)) if (sig.type === 'event' && sig.prepared.def.id.startsWith('war2328')) seen.push([dayOfYear(ctx, S.meta.day), sig.prepared.def.id]);
  if (!seen.some(([d, id]) => d === 328 && id === 'war2328.news')) problems.push(`ข่าวไม่มาวันที่ 328: ${JSON.stringify(seen)}`);
  if (!seen.some(([d, id]) => d === 335 && id === 'war2328.levy')) problems.push(`หมายเกณฑ์ไม่มาวันที่ 335: ${JSON.stringify(seen)}`);

  // ตัวเลือกหมายเกณฑ์: ไปเอง → campaigns.mode self; จ่ายแทนต้องมีเงิน 12 และหักเงิน; หลบ → dodge
  hero.social.wealth = 500;
  const opts = (id = 'war2328.levy') => prepareEvent(ctx, id, { actor: hero.id });
  const p0 = purse(ctx, hero);
  chooseOption(ctx, opts(), 'pay');
  if (S.meta.campaigns?.nine_armies?.mode !== 'pay') problems.push('จ่ายแทนแล้วไม่บันทึก mode pay');
  if (Math.abs(p0 - purse(ctx, hero) - 12) > 0.6) problems.push(`จ่ายแทนควรหัก 12 ตำลึง หักไป ${(p0 - purse(ctx, hero)).toFixed(1)}`);
  chooseOption(ctx, opts(), 'serve');
  const st = S.meta.campaigns?.nine_armies;
  if (st?.mode !== 'self' || st.soldier !== hero.id) problems.push('ไปเองแล้วไม่บันทึก mode self/soldier');
  hero.social.wealth = 1;
  for (const ch of Object.values(S.characters)) if (ch.id !== hero.id) ch.social.wealth = 0;
  if (opts().options.some((o) => o.id === 'pay')) problems.push('คนจนเห็นตัวเลือกจ้างคนแทน');
  const young = spawnCharacter(ctx, { name: 'เด็กหนุ่ม', sex: 'm', birthYear: 2315, estate: 'noble', dynastyId: null, householdId: null });
  if (prepareEvent(ctx, 'war2328.levy', { actor: young.id }).options.length === 0) problems.push('หมายเกณฑ์ไม่มีตัวเลือกให้ชายหนุ่ม');

  // คนในเรือนที่ถูกเกณฑ์ไม่ถูกสุ่มตายตอน shock ปี 2329 (ตายจากตัวเลือกเท่านั้น); ถ้าเรือนนั้นไม่ได้ถูกเกณฑ์ ยังเสี่ยงตามเดิม
  const manyMen = (c: typeof ctx) => Array.from({ length: 60 }, (_, i) => spawnCharacter(c, { name: `ชาย${i}`, sex: 'm', birthYear: 2295, estate: 'noble', dynastyId: c.state.characters[c.state.meta.playerCharacterId]!.dynastyId, householdId: c.state.characters[c.state.meta.playerCharacterId]!.householdId }));
  const men = manyMen(ctx);
  applyHistoricalShocks(ctx, 2329);
  if (men.some((m) => !isAlive(m))) problems.push('คนในเรือนที่ถูกเกณฑ์ถูกสุ่มตายตอน shock');
  const ctxB = makeCtx(emptyState(61), content);
  bootstrapScenario(ctxB);
  ctxB.state.meta.day = yearStart(ctxB, 2329); // อายุคนในเรือนคำนวณจากวันปัจจุบัน
  const menB = manyMen(ctxB);
  applyHistoricalShocks(ctxB, 2329);
  if (!menB.some((m) => !isAlive(m))) problems.push('เรือนที่ไม่ได้ถูกเกณฑ์ไม่มีใครตายจาก shock เลย (ควรเสี่ยง ~8%)');
  check('ศึกเก้าทัพ 2328', problems);
  if (failed === before) console.log('  ✓ ข่าววันที่ 328 หมายเกณฑ์วันที่ 335 · จ่ายแทนหัก 12 ตำลึง · เรือนที่ถูกเกณฑ์ไม่ถูกสุ่มตายตอน shock');
}

// [5h2g] ศึกเก้าทัพ ขั้น 3: ส่งคนในเรือนไปแทน — ลูกชาย/ญาติชาย/บ่าวชาย, หัวเรือนหญิงหรือชายสูงวัยก็ได้หมายเกณฑ์
{
  const before = failed;
  console.log('ส่งคนไปทัพแทน:');
  const problems: string[] = [];
  const ctx = makeCtx(emptyState(62), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day = yearStart(ctx, 2328) + 335;
  hero.sex = 'm';
  const hh = S.households[hero.householdId!]!;
  hh.headId = hero.id; // หัวเรือน = ผู้เล่น
  const ids = (id: string, actor = hero) => prepareEvent(ctx, id, { actor: actor.id, ...campaignBindings(ctx, actor, ['son', 'kin']) }).options.map((o) => o.id);
  // ยังไม่มีลูก/ญาติชาย: ไม่เห็นตัวเลือกส่งแทนคน แต่ยังจ่ายเงิน/ไปเองได้
  hero.social.wealth = 500;
  if (ids('war2328.levy').some((o) => o === 'send_son' || o === 'send_kin')) problems.push('ไม่มีลูก/ญาติชายแต่เห็นตัวเลือกส่งแทน');
  const son = spawnCharacter(ctx, { name: 'ลูกชาย', sex: 'm', birthYear: 2308, estate: 'noble', father: hero, dynastyId: hero.dynastyId, householdId: hero.householdId });
  const kid = spawnCharacter(ctx, { name: 'ลูกเล็ก', sex: 'm', birthYear: 2322, estate: 'noble', father: hero, dynastyId: hero.dynastyId, householdId: hero.householdId });
  const nephew = spawnCharacter(ctx, { name: 'หลานชาย', sex: 'm', birthYear: 2300, estate: 'noble', dynastyId: hero.dynastyId, householdId: hero.householdId });
  const bound = campaignBindings(ctx, hero, ['son', 'kin']);
  if (bound.son !== son.id) problems.push(`ลูกชายที่ส่งได้ควรเป็นลูกวัยฉกรรจ์ (ไม่ใช่เด็ก) ได้ ${bound.son}`);
  if (bound.kin !== nephew.id) problems.push(`ญาติชายที่ส่งได้ควรเป็นหลาน ได้ ${bound.kin}`);
  if (!ids('war2328.levy').includes('send_son') || !ids('war2328.levy').includes('send_kin')) problems.push('มีลูก/ญาติชายแล้วไม่เห็นตัวเลือกส่งแทน');
  // คนที่ไม่ใช่หัวเรือน (ลูกชายเอง) ส่งใครแทนไม่ได้
  if (ids('war2328.levy', son).some((o) => o.startsWith('send') || o === 'servant')) problems.push('ลูกที่ไม่ใช่หัวเรือนเห็นตัวเลือกส่งคนแทน');

  const stateNow = () => ctx.state.meta.campaigns?.nine_armies;
  const send = (opt: string) => {
    delete ctx.state.meta.campaigns;
    chooseOption(ctx, prepareEvent(ctx, 'war2328.levy', { actor: hero.id, ...campaignBindings(ctx, hero, ['son', 'kin']) }), opt);
    return stateNow();
  };
  const c1 = send('send_son');
  if (c1?.mode !== 'send' || c1.soldier !== son.id) problems.push('ส่งลูกชายแล้วไม่บันทึก soldier เป็นลูกชาย');
  const c2 = send('send_kin');
  if (c2?.mode !== 'send' || c2.soldier !== nephew.id) problems.push('ส่งญาติชายแล้วไม่บันทึก soldier เป็นหลาน');
  // บ่าว: ลดจำนวนบ่าวในเรือน 1 คน
  hh.retainers = { that: 3, phrai: 0, loyalty: 0.5 };
  if (!ids('war2328.levy').includes('servant')) problems.push('มีบ่าวแล้วไม่เห็นตัวเลือกส่งบ่าว');
  const c3 = send('servant');
  if (c3?.mode !== 'servant' || hh.retainers.that !== 2) problems.push(`ส่งบ่าวแล้วบ่าวควรเหลือ 2 เหลือ ${hh.retainers.that}`);
  hh.retainers = { that: 0, phrai: 0, loyalty: 0.5 };
  if (ids('war2328.levy').includes('servant')) problems.push('ไม่มีบ่าวแต่เห็นตัวเลือกส่งบ่าว');

  // หัวเรือนหญิง / ชายสูงวัย ได้หมายเกณฑ์แบบส่งแทน (ไม่มีตัวเลือกไปเอง) และมีทางเลือกที่ปลอดภัยเสมอ (ขอผ่อนผัน)
  hero.sex = 'f';
  const f = ids('war2328.levy_f');
  if (f.includes('serve') || !f.includes('send_son') || !f.includes('plead')) problems.push(`หมายเกณฑ์หัวเรือนหญิงตัวเลือกผิด: ${f}`);
  hero.sex = 'm';
  hero.birthDay = yearStart(ctx, 2270);
  const old = ids('war2328.levy_old');
  if (!old.includes('send_son') || old.includes('serve')) problems.push(`หมายเกณฑ์ชายสูงวัยตัวเลือกผิด: ${old}`);
  // schedule: ผู้เล่นแต่ละแบบได้เพียง event เดียวในวันนั้น
  const dayEvents = (sex: 'm' | 'f', birth: number) => {
    const c = makeCtx(emptyState(63), content);
    const h = bootstrapScenario(c);
    h.sex = sex;
    h.birthDay = yearStart(c, birth);
    c.state.households[h.householdId!]!.headId = h.id;
    c.state.meta.day = yearStart(c, 2328) + 334;
    return advanceDay(c).flatMap((s) => (s.type === 'event' && s.prepared.def.id.startsWith('war2328.levy') ? [s.prepared.def.id] : []));
  };
  const cases: Array<[string, 'm' | 'f', number, string]> = [['ชายวัยฉกรรจ์', 'm', 2290, 'war2328.levy'], ['หญิงหัวเรือน', 'f', 2290, 'war2328.levy_f'], ['ชายสูงวัยหัวเรือน', 'm', 2270, 'war2328.levy_old']];
  for (const [label, sex, birth, want] of cases) {
    const got = dayEvents(sex, birth);
    if (got.join() !== want) problems.push(`${label}ควรได้ ${want} ได้ ${got.join() || 'ไม่มี'}`);
  }
  check('ส่งคนไปทัพแทน', problems);
  if (failed === before) console.log('  ✓ ส่งลูกชาย/ญาติ/บ่าวแทนบันทึกถูก · ไม่มีคนก็ไม่เห็นตัวเลือก · ไม่ใช่หัวเรือนส่งแทนไม่ได้ · หัวเรือนหญิง/ชายสูงวัยได้หมายแบบส่งแทน มีทางขอผ่อนผัน');
}

// [5h2h] ศึกเก้าทัพ ขั้น 4: สนามรบ (เฉพาะผู้เล่นที่ไปเอง) + ข่าวชัยและผลของคนที่ส่งแทน — ตายได้เฉพาะตัวเลือกที่บอกความเสี่ยง
{
  const before = failed;
  console.log('สนามรบเก้าทัพ:');
  const problems: string[] = [];
  const mk = (seed: number) => {
    const c = makeCtx(emptyState(seed), content);
    const h = bootstrapScenario(c);
    h.sex = 'm';
    c.state.households[h.householdId!]!.headId = h.id;
    c.state.meta.day = yearStart(c, 2329) + 29;
    return { c, h };
  };
  const frontFor = (mode: 'self' | 'pay' | 'send' | 'dodge') => {
    const { c, h } = mk(70);
    c.state.meta.campaigns = { nine_armies: { mode, ...(mode === 'self' ? { soldier: h.id } : {}) } };
    return advanceDay(c).some((sig) => sig.type === 'event' && sig.prepared.def.id === 'war2328.front');
  };
  if (!frontFor('self')) problems.push('ผู้เล่นที่ไปทัพเองไม่ได้ event สนามรบวันที่ 30 ของ 2329');
  for (const m of ['pay', 'send', 'dodge'] as const) if (frontFor(m)) problems.push(`ผู้เล่นที่ ${m} ได้ event สนามรบ`);

  // ตัวเลือก: ยืนแนวหน้าและทำตามคำสั่งตายได้ (บอกความเสี่ยง) ถอยไม่ตายแต่เสียตำแหน่ง/ถูกเฆี่ยน; ทักษะ combat ช่วยลดเสี่ยง
  const { c: ctx, h: hero } = mk(71);
  ctx.state.meta.campaigns = { nine_armies: { mode: 'self', soldier: hero.id } };
  const ev = () => prepareEvent(ctx, 'war2328.front', { actor: hero.id });
  const who = (p: PreparedEvent) => (role: string) => ctx.state.characters[p.instance.bindings[role] ?? ('' as Character['id'])];
  const chance = (id: string, combat: number) => {
    hero.skills['combat'] = combat;
    const p = ev();
    return riskChance(ctx, hero, p.options.find((o) => o.id === id)!.risk!, who(p));
  };
  const f0 = chance('front', 0), f80 = chance('front', 80), o0 = chance('orders', 0), o80 = chance('orders', 80);
  if (!(f0 > o0) || !(f80 < f0) || !(o80 <= o0)) problems.push(`ความเสี่ยงไม่เรียงตามที่ออกแบบ: front ${f0.toFixed(2)}/${f80.toFixed(2)} orders ${o0.toFixed(2)}/${o80.toFixed(2)}`);
  if (Math.abs(o0 - SUBSTITUTE_DEATH) > 0.011) problems.push(`ความเสี่ยง "ทำตามคำสั่ง" ${o0.toFixed(3)} ไม่ตรง SUBSTITUTE_DEATH ${SUBSTITUTE_DEATH}`);
  hero.skills['combat'] = 80;
  if (Math.abs(chance('orders', 80) - substituteDeathChance(hero)) > 0.011) problems.push('ความเสี่ยงของคนที่ถูกส่งแทนไม่ตรงตัวเลือก "ทำตามคำสั่ง"');
  const fb = ev().options.find((o) => o.id === 'fallback')!;
  if (fb.risk!.fail.effects.some((e) => e.op === 'kill')) problems.push('ถอยแล้วตายได้ — ผู้ใช้ตัดสินว่าโทษถอยต้องไม่ถึงตาย');

  // ยืนแนวหน้า: รอดได้รางวัล (ความโปรดปราน บุญ) หรือตายจริงด้วยสาเหตุศึก
  const trial = (opt: string, n: number) => {
    let died = 0;
    let rewarded = 0;
    for (let i = 0; i < n; i++) {
      const { c, h } = mk(1000 + i);
      c.state.meta.campaigns = { nine_armies: { mode: 'self', soldier: h.id } };
      h.skills['combat'] = 0;
      const merit0 = h.merit;
      chooseOption(c, prepareEvent(c, 'war2328.front', { actor: h.id }), opt);
      if (!isAlive(h)) { died++; if (h.deathCause !== 'history:nine_armies') problems.push(`ตายด้วย ${h.deathCause} ไม่ใช่เก้าทัพ`); } else if (h.merit > merit0) rewarded++;
    }
    return { died, rewarded };
  };
  const t1 = trial('front', 200);
  if (t1.died < 20 || t1.died > 70) problems.push(`ยืนแนวหน้าตาย ${t1.died}/200 (คาด ~22% = 44)`);
  if (t1.rewarded < 100) problems.push(`รอดจากแนวหน้าแต่ไม่ได้บุญ ${t1.rewarded}`);
  const t2 = trial('orders', 200);
  if (t2.died < 5 || t2.died > 40) problems.push(`ทำตามคำสั่งตาย ${t2.died}/200 (คาด ~10% = 20)`);
  const t3 = trial('fallback', 100);
  if (t3.died !== 0) problems.push(`ถอยแล้วตาย ${t3.died}`);
  // โทษหนีศึกลามถึงเรือน (lore: social.rebellion_law_family_forfeiture): ริบเงินครึ่งหนึ่ง ริบบ่าว ลูกชายติดโทษ แล้วพ้นได้ด้วยอภัยโทษ
  {
    const { c, h } = mk(1200);
    const son = spawnCharacter(c, { name: 'ลูกคนหนีทัพ', sex: 'm', birthYear: yearOf(c, c.state.meta.day) - 20, estate: h.social.estate, father: h, dynastyId: h.dynastyId, householdId: h.householdId });
    const kids = livingChildren(c, h).length;
    const house = c.state.households[h.householdId!]!;
    house.headId = h.id;
    house.retainers = { that: 2, phrai: 1, loyalty: 0.5 };
    h.social.wealth = 100;
    const notes = applyCampaign(c, h, { op: 'campaign', role: 'actor', key: 'nine_armies', action: 'forfeit' });
    if (h.social.wealth !== 50 || house.retainers.that + house.retainers.phrai !== 0) problems.push(`ริบทรัพย์คนหนีทัพไม่ตรง: เหลือ ${h.social.wealth}`);
    if (!notes.some((l) => l.includes('ถูกริบ')) || notes.some((l) => l.includes('ลูกชาย')) !== (livingChildren(c, h).filter((x) => x.sex === 'm').length > 0)) problems.push(`บันทึกโทษครอบครัวไม่ตรง (ลูก ${kids})`);
    if (!son.disgrace?.kin) problems.push('ริบเรือนคนหนีทัพแล้วลูกชายไม่ติดโทษ');
    applyCareer(c, son, 'pardon');
    if (son.disgrace || son.office) problems.push('ลูกที่ติดโทษพ่อได้อภัยแล้วควรพ้นโทษโดยยังไม่มีตำแหน่ง');
  }

  // ศึกจบวันที่ 47: ทุกคนได้ข่าวชัย แม้ผู้เล่นตายแล้ว; ผู้ที่ถูกส่งแทนสุ่มผลอัตโนมัติ ~10%; บ่าวกลับ ~80%
  const { c: rc, h: rh } = mk(72);
  rc.state.meta.day = yearStart(rc, 2329) + 46;
  const logs = advanceDay(rc).flatMap((sig) => (sig.type === 'log' ? [sig.line] : []));
  if (!logs.some((l) => l.includes('ลาดหญ้า'))) problems.push('วันที่ 47 ของ 2329 ไม่มีข่าวชัยลาดหญ้า');
  markDead(rc, rh, 'situation:old_age');
  if (!resolveCampaign(rc, 'nine_armies').some((l) => l.includes('ลาดหญ้า'))) problems.push('ผู้เล่นตายแล้วไม่มีข่าวชัย');
  const rctx = makeCtx(emptyState(73), content);
  const rhead = bootstrapScenario(rctx);
  rctx.state.households[rhead.householdId!]!.headId = rhead.id;
  rctx.state.meta.day = yearStart(rctx, 2329) + 47;
  let lost = 0;
  for (let i = 0; i < 300; i++) {
    const m = spawnCharacter(rctx, { name: `ทหาร${i}`, sex: 'm', birthYear: 2300, estate: 'phrai_som', dynastyId: null, householdId: rhead.householdId });
    m.skills['combat'] = 0;
    rctx.state.meta.campaigns = { nine_armies: { mode: 'send', soldier: m.id } };
    resolveCampaign(rctx, 'nine_armies');
    if (!isAlive(m)) lost++;
  }
  if (lost < 15 || lost > 50) problems.push(`คนที่ถูกส่งแทนตาย ${lost}/300 (คาด ~10% = 30)`);
  const hh = rctx.state.households[rhead.householdId!]!;
  hh.retainers = { that: 0, phrai: 0, loyalty: 0.5 };
  for (let i = 0; i < 300; i++) { rctx.state.meta.campaigns = { nine_armies: { mode: 'servant' } }; resolveCampaign(rctx, 'nine_armies'); }
  if (hh.retainers.that < 210 || hh.retainers.that > 270) problems.push(`บ่าวที่ส่งไปกลับ ${hh.retainers.that}/300 (คาด ~80% = 240)`);
  check('สนามรบเก้าทัพ', problems);
  if (failed === before) console.log(`  ✓ event สนามรบเฉพาะผู้ไปเอง · แนวหน้าตาย ${t1.died}/200 คำสั่ง ${t2.died}/200 ถอย 0/100 · ผู้ถูกส่งแทนตาย ${lost}/300 · ข่าวชัยวันที่ 47`);
}

// [5h2i] ศึกเก้าทัพ ขั้น 5: ข้าวแพงจากน้ำมาก (ทางบ้าน) — ได้ทุกคนวัย 16 ขึ้นไป ตัวเลือกตามเงินและตามที่ตุนไว้
{
  const before = failed;
  console.log('ข้าวแพง 2328:');
  const problems: string[] = [];
  const ctx = makeCtx(emptyState(74), content);
  const hero = bootstrapScenario(ctx);
  hero.sex = 'f';
  ctx.state.meta.day = yearStart(ctx, 2328) + 344;
  const got = advanceDay(ctx).flatMap((sig) => (sig.type === 'event' ? [sig.prepared.def.id] : []));
  if (!got.includes('war2328.rice_dear')) problems.push(`ข้าวแพงไม่มาวันที่ 345 (หญิงอายุ ${ageOf(ctx, hero)}): ${got}`);
  const ids = () => prepareEvent(ctx, 'war2328.rice_dear', { actor: hero.id }).options.map((o) => o.id);
  hero.social.wealth = 1;
  for (const c of Object.values(ctx.state.characters)) if (c.id !== hero.id) c.social.wealth = 0;
  if (ids().join() !== 'wait') problems.push(`คนจนไม่ตุนข้าวควรเหลือแค่รอข้าวฉาง ได้ ${ids()}`);
  hero.social.wealth = 500;
  if (ids().includes('stock')) problems.push('ไม่ได้ตุนข้าวไว้แต่เห็นตัวเลือกเปิดยุ้ง');
  chooseOption(ctx, prepareEvent(ctx, 'war2328.news', { actor: hero.id }), 'store');
  if (!ids().includes('stock') || !ids().includes('buy') || !ids().includes('share')) problems.push(`ตุนข้าวแล้วตัวเลือกไม่ครบ: ${ids()}`);
  const w0 = purse(ctx, hero);
  chooseOption(ctx, prepareEvent(ctx, 'war2328.rice_dear', { actor: hero.id }), 'buy');
  if (Math.abs(w0 - purse(ctx, hero) - 15) > 0.6) problems.push('ซื้อข้าวแพงควรหัก 15 ตำลึง');
  check('ข้าวแพง 2328', problems);
  if (failed === before) console.log('  ✓ ข้าวแพงวันที่ 345 ได้ทุกคนวัย 16+ · คนจนเหลือรอข้าวฉาง · ตุนข้าวไว้ถึงเปิดยุ้งได้ · ซื้อหัก 15 ตำลึง');
}

// [5h2j] ศึกท่าดินแดง 2329–2330 (ขั้น 6): ใช้แม่แบบเดียวกับเก้าทัพ ศึกสั้นและชนะ ความเสี่ยงต่ำกว่า
{
  const before = failed;
  console.log('ศึกท่าดินแดง:');
  const problems: string[] = [];
  const mk = (seed: number, day: number) => {
    const c = makeCtx(emptyState(seed), content);
    const h = bootstrapScenario(c);
    h.sex = 'm';
    c.state.households[h.householdId!]!.headId = h.id;
    c.state.meta.day = day;
    return { c, h };
  };
  const eventsOn = (day: number) => {
    const { c } = mk(80, day);
    return advanceDay(c).flatMap((sig) => (sig.type === 'event' ? [sig.prepared.def.id] : []));
  };
  const yc = mk(81, 0).c;
  if (!eventsOn(yearStart(yc, 2329) + 299).includes('war2330.levy')) problems.push('หมายเกณฑ์ท่าดินแดงไม่มาวันที่ 300 ของ 2329');
  const { c: ctx, h: hero } = mk(82, yearStart(yc, 2329) + 299);
  hero.social.wealth = 500;
  const p0 = purse(ctx, hero);
  chooseOption(ctx, prepareEvent(ctx, 'war2330.levy', { actor: hero.id }), 'pay');
  if (ctx.state.meta.campaigns?.tha_din_daeng?.mode !== 'pay') problems.push('จ่ายแทนท่าดินแดงไม่บันทึกใน campaigns.tha_din_daeng');
  if (ctx.state.meta.campaigns?.nine_armies) problems.push('ท่าดินแดงไปเขียนทับ campaigns ของเก้าทัพ');
  if (Math.abs(p0 - purse(ctx, hero) - 8) > 0.6) problems.push('จ่ายแทนท่าดินแดงควรหัก 8 ตำลึง');
  chooseOption(ctx, prepareEvent(ctx, 'war2330.levy', { actor: hero.id }), 'serve');
  if (ctx.state.meta.campaigns?.tha_din_daeng?.mode !== 'self') problems.push('ไปเองท่าดินแดงไม่บันทึก mode self');
  // สนามรบ: ผู้ไปเองเท่านั้น ที่วันที่ 41 ของ 2330
  ctx.state.meta.day = yearStart(ctx, 2330) + 39;
  if (!advanceDay(ctx).some((sig) => sig.type === 'event' && sig.prepared.def.id === 'war2330.front')) problems.push('ไม่มี event สนามรบท่าดินแดง');
  // เสี่ยงต่ำกว่าเก้าทัพ
  const ev = prepareEvent(ctx, 'war2330.front', { actor: hero.id });
  const who = (role: string) => ctx.state.characters[ev.instance.bindings[role] ?? ('' as Character['id'])];
  hero.skills['combat'] = 0;
  const f = riskChance(ctx, hero, ev.options.find((o) => o.id === 'front')!.risk!, who);
  const o = riskChance(ctx, hero, ev.options.find((o) => o.id === 'orders')!.risk!, who);
  const nine = prepareEvent(ctx, 'war2328.front', { actor: hero.id });
  const nf = riskChance(ctx, hero, nine.options.find((x) => x.id === 'front')!.risk!, (role) => ctx.state.characters[nine.instance.bindings[role] ?? ('' as Character['id'])]);
  if (!(f < nf * 0.7) || f < 0.04 || o > 0.06 || o < 0.04) problems.push(`ความเสี่ยงท่าดินแดง front ${f.toFixed(2)} ควรต่ำกว่าเก้าทัพ ${nf.toFixed(2)} มาก · orders ${o.toFixed(2)} (คาด 0.05)`);
  if (Math.abs(substituteDeathChance(hero, 'tha_din_daeng') - 0.05) > 0.011) problems.push('ความเสี่ยงของคนที่ถูกส่งแทนท่าดินแดงควร ~5%');
  // ข่าวชัย วันที่ 54 ของ 2330
  ctx.state.meta.day = yearStart(ctx, 2330) + 52;
  const logs = advanceDay(ctx).flatMap((sig) => (sig.type === 'log' ? [sig.line] : []));
  if (!logs.some((l) => l.includes('ท่าดินแดง'))) problems.push('ไม่มีข่าวชัยท่าดินแดง');
  // คนในเรือนที่ถูกเกณฑ์ ไม่ถูกสุ่มตายตอน shock ปี 2330
  const { c: sc, h: sh } = mk(83, yearStart(yc, 2330));
  sc.state.meta.campaigns = { tha_din_daeng: { mode: 'pay' } };
  const men = Array.from({ length: 80 }, (_, i) => spawnCharacter(sc, { name: `ชาย${i}`, sex: 'm', birthYear: 2295, estate: 'noble', dynastyId: sh.dynastyId, householdId: sh.householdId }));
  applyHistoricalShocks(sc, 2330);
  if (men.some((m) => !isAlive(m))) problems.push('คนในเรือนที่ถูกเกณฑ์ท่าดินแดงถูกสุ่มตายตอน shock');
  check('ศึกท่าดินแดง', problems);
  if (failed === before) console.log(`  ✓ หมายเกณฑ์วันที่ 300 ของ 2329 · แยก campaigns ของเก้าทัพ · แนวหน้า ${f.toFixed(2)} (เก้าทัพ ${nf.toFixed(2)}) คำสั่ง ${o.toFixed(2)} · ข่าวชัยวันที่ 54 ของ 2330 · เรือนที่ถูกเกณฑ์ไม่ถูกสุ่มตาย`);
}

// [5h2j2] event ยุค รอบ 2 (docs/design-eras.md หัวข้อ 7): ทัพทวาย 2335–2336, ทัพญวน 2376–2377, ตั้วเหี่ย 2391, เวรในวัง 2394
{
  const before = failed;
  console.log('event ยุค รอบ 2 (ทวาย ญวน ตั้วเหี่ย เวรในวัง):');
  const problems: string[] = [];
  const mk = (seed: number, day: number, office = false) => {
    const c = makeCtx(emptyState(seed), content);
    const h = bootstrapScenario(c);
    h.sex = 'm';
    h.social.estate = 'noble';
    c.state.households[h.householdId!]!.headId = h.id;
    c.state.meta.day = day;
    homesInCapital(c);
    h.birthDay = day - yearsToDays(30);
    if (office) applyCareer(c, h, 'enter_dept', 'patrol');
    return { c, h };
  };
  const yc = mk(84, 0).c;
  /** event ที่ขึ้นเมื่อเดินจากวันก่อนหน้าเข้าวันที่ day ของปี (นับจาก 1 ม.ค. = 0) */
  const eventsOn = (year: number, day: number, office = false, prep?: (c: Ctx, h: Character) => void) => {
    const { c, h } = mk(85, yearStart(yc, year) + day - 1, office);
    prep?.(c, h);
    return advanceDay(c).flatMap((sig) => (sig.type === 'event' ? [sig.prepared.def.id] : []));
  };
  const logsOn = (c: Ctx, year: number, day: number) => {
    c.state.meta.day = yearStart(c, year) + day - 1;
    return advanceDay(c).flatMap((sig) => (sig.type === 'log' ? [sig.line] : []));
  };

  // ทวาย: หมายปลาย 2335 → กลางป่า 2336 วันที่ 20 → ถอยทัพวันที่ 70
  if (!eventsOn(2335, 330).includes('war2336.levy')) problems.push('หมายเกณฑ์ทัพทวายไม่มาวันที่ 330 ของ 2335');
  const { c: tc, h: th } = mk(86, yearStart(yc, 2335) + 330);
  th.social.wealth = 500;
  const tp = purse(tc, th);
  chooseOption(tc, prepareEvent(tc, 'war2336.levy', { actor: th.id }), 'pay');
  if (tc.state.meta.campaigns?.tavoy?.mode !== 'pay' || tc.state.meta.campaigns?.tha_din_daeng || tc.state.meta.campaigns?.nine_armies) problems.push('จ่ายแทนทวายไม่บันทึกใน campaigns.tavoy หรือไปเขียนทับศึกอื่น');
  if (Math.abs(tp - purse(tc, th) - 8) > 0.6) problems.push('จ่ายแทนทวายควรหัก 8 ตำลึง');
  chooseOption(tc, prepareEvent(tc, 'war2336.levy', { actor: th.id }), 'serve');
  tc.state.meta.day = yearStart(tc, 2336) + 19;
  if (!advanceDay(tc).some((sig) => sig.type === 'event' && sig.prepared.def.id === 'war2336.march')) problems.push('ไปทัพทวายเองแล้วไม่มี event กลางป่า');
  if (!logsOn(tc, 2336, 70).some((l) => l.includes('ถอยกลับจากทวาย'))) problems.push('ไม่มีข่าวถอยทัพจากทวาย');
  if (Math.abs(substituteDeathChance(th, 'tavoy') - SUBSTITUTE_FLOOR) > 0.011) problems.push('คนที่ส่งไปทวายแทนควรเสี่ยงราวขอบล่าง 5%');

  // ญวน: ขุนนางได้หมายคุมพล (วันที่ 295) แล้วไม่ได้หมายไพร่ซ้ำ · คนไม่มีตำแหน่งได้หมายไพร่ (วันที่ 300)
  if (!eventsOn(2376, 295, true).includes('war2376.muster')) problems.push('ขุนนางไม่ได้หมายคุมพลไปทัพญวน');
  if (eventsOn(2376, 295, false).includes('war2376.muster')) problems.push('คนไม่มีตำแหน่งได้หมายคุมพลของขุนนาง');
  if (!eventsOn(2376, 300, false).includes('war2376.levy')) problems.push('หมายเกณฑ์ทัพญวนไม่มาวันที่ 300');
  const mustered = eventsOn(2376, 300, true, (c, h) => chooseOption(c, prepareEvent(c, 'war2376.muster', { actor: h.id }), 'steady'));
  if (mustered.includes('war2376.levy')) problems.push('ขุนนางที่คุมพลไปแล้วยังได้หมายไพร่ซ้ำ');
  const { c: ac, h: ah } = mk(87, yearStart(yc, 2376) + 300, true);
  chooseOption(ac, prepareEvent(ac, 'war2376.muster', { actor: ah.id }), 'rush');
  if (ac.state.meta.campaigns?.annam?.mode !== 'self') problems.push('เร่งคุมพลไปแล้วไม่นับว่าไปทัพเอง');
  ac.state.meta.day = yearStart(ac, 2377) + 29;
  if (!advanceDay(ac).some((sig) => sig.type === 'event' && sig.prepared.def.id === 'war2376.front')) problems.push('ไปทัพญวนเองแล้วไม่มี event สนามรบ');
  if (!logsOn(ac, 2377, 90).some((l) => l.includes('ญวน'))) problems.push('ไม่มีข่าวจบศึกญวน');
  // shock ญวนย้ายไปวันที่ 330 — เรือนที่รับหมายแล้วไม่ถูกสุ่มตาย
  const { c: sc, h: sh } = mk(88, yearStart(yc, 2376) + 330);
  sc.state.meta.campaigns = { annam: { mode: 'pay' } };
  const men = Array.from({ length: 80 }, (_, i) => spawnCharacter(sc, { name: `ชาย${i}`, sex: 'm', birthYear: 2346, estate: 'noble', dynastyId: sh.dynastyId, householdId: sh.householdId }));
  applyHistoricalShocks(sc, 2376, 330);
  if (men.some((m) => !isAlive(m))) problems.push('คนในเรือนที่รับหมายทัพญวนถูกสุ่มตายตอน shock');
  if (content.history.find((h) => h.tag === 'history:annam_war_2376')?.day !== 330) problems.push('shock ทัพญวนต้องอยู่วันที่ 330 (หลังหมายเกณฑ์)');

  // ตั้วเหี่ย 2391: ทุกคน 16+ · ตัวเลือกคุมคนไปปราบเฉพาะผู้มีตำแหน่ง
  if (!eventsOn(2391, 99).includes('riot2391.news')) problems.push('ข่าวตั้วเหี่ยไม่มาวันที่ 99 ของ 2391');
  const { c: rc, h: rh } = mk(89, yearStart(yc, 2391) + 99);
  const riot = prepareEvent(rc, 'riot2391.news', { actor: rh.id });
  if (riot.options.some((o) => o.id === 'suppress') && !riot.locked.has('suppress')) problems.push('คนไม่มีตำแหน่งเลือกคุมคนไปปราบตั้วเหี่ยได้');
  if (!((content.history.find((h) => h.tag === 'history:tua_hia_chachoengsao')?.day ?? 0) > 99)) problems.push('shock ตั้วเหี่ยต้องมาหลังข่าว (วันที่ 99)');

  // เวรในวัง 2394: เฉพาะผู้มีตำแหน่ง
  if (!eventsOn(2394, 75, true).includes('court2394.watch')) problems.push('ขุนนางไม่ได้เวรในวัง 2394');
  if (eventsOn(2394, 75, false).includes('court2394.watch')) problems.push('คนไม่มีตำแหน่งได้เวรในวัง');

  // ข้อความครบ ไม่มี {ตัวแปร} ค้าง
  const text = load('text.th.json') as Record<string, string>;
  for (const id of ['war2336.levy', 'war2336.levy_f', 'war2336.levy_old', 'war2336.march', 'war2376.muster', 'war2376.levy', 'war2376.levy_f', 'war2376.levy_old', 'war2376.front', 'riot2391.news', 'court2394.watch']) {
    const v = eventView(rc, prepareEvent(rc, id, { actor: rh.id }), text);
    if (!v.title || v.title.includes('event.') || /\{[a-z]+\}/.test(v.text) || v.options.some((o) => o.text.includes('event.') || /\{[a-z]+\}/.test(o.text))) problems.push(`ข้อความ ${id} ไม่ครบ`);
  }
  check('event ยุค รอบ 2', problems);
  if (failed === before) console.log('  ✓ ทวาย: หมาย/กลางป่า/ถอยทัพ แยก campaigns · ญวน: ขุนนางคุมพลแล้วไม่ได้หมายซ้ำ สนามรบ ข่าวจบ shock วันที่ 330 ไม่สุ่มตายเรือนที่รับหมาย · ตั้วเหี่ยวันที่ 99 ปราบได้เฉพาะขุนนาง · เวรในวังเฉพาะขุนนาง · ข้อความครบ');
}

// [5h2j2] ศึกยุครัชกาลที่ 2–3 รอบ 3: ถลาง 2352 · เจ้าอนุวงศ์ 2369 · โจฎก 2384 — หมายมาก่อน shock, สนามรบเฉพาะคนที่ไปเอง, ข่าวจบ, เรือนที่รับหมายไม่ถูกสุ่มตาย
{
  const before = failed;
  console.log('ศึกยุครัชกาลที่ 2–3 รอบ 3:');
  const problems: string[] = [];
  const text = load('text.th.json') as Record<string, string>;
  for (const [key, pre, field, tag] of [
    ['thalang', 'war2352', 'war2352.front', 'history:thalang_war'], ['anuwong', 'war2369', 'war2369.front', 'history:anuwong_revolt'], ['chau_doc', 'war2384', 'war2384.siege', 'history:chau_doc_2384'],
  ] as const) {
    const slot = (f: (s: (typeof content.historyEvents)[number]) => boolean) => content.historyEvents.find(f)!;
    const levy = slot((s) => s.event === `${pre}.levy`);
    const fight = slot((s) => s.event === field);
    const end = slot((s) => s.resolve === key);
    const shock = content.history.find((h) => h.tag === tag)!;
    const at = (c: Ctx, s: { year: number; day?: number }) => yearStart(c, s.year) + (s.day ?? 0);
    for (const goes of [true, false]) {
      const c = makeCtx(emptyState(31900), content);
      const h = bootstrapScenario(c);
      if (!(at(c, levy) < at(c, shock) && at(c, fight) < at(c, end))) problems.push(`${key}: ลำดับวันหมาย/shock/สนามรบ/จบผิด`);
      c.state.meta.day = at(c, levy) - 1;
      h.birthDay = c.state.meta.day - 25 * 365;
      h.social.wealth = 200;
      const got = advanceDay(c).flatMap((s) => (s.type === 'event' ? [s.prepared] : [])).find((p) => p.def.id === `${pre}.levy`);
      if (!got) { problems.push(`${key}: หมายไม่มา`); continue; }
      const v = eventView(c, got, text);
      if (/event\.|outcome\.|[{}]/.test(JSON.stringify([v.title, v.text, v.options.map((o) => o.text)]))) problems.push(`${key}: ข้อความหมายไม่ครบ`);
      chooseOption(c, got, goes ? 'serve' : 'pay');
      const men = goes ? [] : Array.from({ length: 80 }, (_, i) => spawnCharacter(c, { name: `ชาย${i}`, sex: 'm', birthYear: shock.year - 25, estate: 'noble', dynastyId: h.dynastyId, householdId: h.householdId }));
      applyHistoricalShocks(c, shock.year, shock.day);
      if (men.some((m) => !isAlive(m))) problems.push(`${key}: เรือนที่รับหมายแล้วถูกสุ่มตาย`);
      c.state.meta.day = at(c, fight) - 1;
      const f = advanceDay(c).flatMap((s) => (s.type === 'event' ? [s.prepared] : [])).find((p) => p.def.id === field);
      if (!!f !== goes) problems.push(`${key}: สนามรบ${goes ? 'ไม่มา' : 'มาหาคนที่จ่ายแทน'}`);
      if (f && /event\.|[{}]/.test(JSON.stringify(eventView(c, f, text).options.map((o) => [o.text, o.hint])))) problems.push(`${key}: ข้อความสนามรบไม่ครบ`);
      c.state.meta.day = at(c, end) - 1;
      if (!advanceDay(c).some((s) => s.type === 'log' && s.line === CAMPAIGNS[key].victory)) problems.push(`${key}: ไม่มีข่าวจบศึก`);
    }
  }
  check('ศึกยุครัชกาลที่ 2–3 รอบ 3', problems);
  if (failed === before) console.log('  ✓ ถลาง เจ้าอนุวงศ์ โจฎก: หมายมาก่อน shock · ไปเองเท่านั้นที่เจอสนามรบ · ข่าวจบ · เรือนที่รับหมายไม่ถูกสุ่มตาย');
}

// [5h2k] ศึกเก้าทัพ/ท่าดินแดง: ข้อความของทุก event และตัวเลือกครบ ชื่อคนในตัวเลือกส่งแทนถูกแทนที่ ไม่มี {ตัวแปร} ค้าง
{
  const before = failed;
  console.log('ข้อความศึกเก้าทัพ:');
  const problems: string[] = [];
  const text = load('text.th.json') as Record<string, string>;
  const ctx = makeCtx(emptyState(90), content);
  const hero = bootstrapScenario(ctx);
  hero.sex = 'm';
  ctx.state.households[hero.householdId!]!.headId = hero.id;
  ctx.state.meta.day = yearStart(ctx, 2328) + 335;
  hero.social.wealth = 500;
  ctx.state.households[hero.householdId!]!.retainers = { that: 2, phrai: 0, loyalty: 0.5 };
  spawnCharacter(ctx, { name: 'ลูกชายคนโต', sex: 'm', birthYear: 2308, estate: 'noble', father: hero, dynastyId: hero.dynastyId, householdId: hero.householdId });
  spawnCharacter(ctx, { name: 'น้องชายพ่อ', sex: 'm', birthYear: 2279, estate: 'noble', dynastyId: hero.dynastyId, householdId: hero.householdId });
  ctx.state.meta.campaigns = { nine_armies: { mode: 'self', soldier: hero.id, stocked: true }, tha_din_daeng: { mode: 'self', soldier: hero.id } };
  const ids = Object.keys(content.events).filter((id) => /^war23(28|30)./.test(id));
  if (ids.length !== 10) problems.push(`event ศึกเก้าทัพ/ท่าดินแดงควรมี 10 ตัว มี ${ids.length}`);
  let rendered = 0;
  for (const id of ids) {
    const p = prepareEvent(ctx, id, { actor: hero.id, ...campaignBindings(ctx, hero, ['son', 'kin']) });
    const v = eventView(ctx, p, text);
    if (v.title === id) problems.push(`${id}: ไม่มีชื่อ event`);
    if (!v.text || v.text === p.def.textKey || /[{}]/.test(v.text)) problems.push(`${id}: ข้อความหลักไม่ครบ/มีตัวแปรค้าง: ${v.text.slice(0, 60)}`);
    for (const o of v.options) {
      if (!o.text || o.text.startsWith('event.') || /[{}]/.test(o.text)) problems.push(`${id}.${o.id}: ข้อความตัวเลือกไม่ครบ: ${o.text}`);
    }
    if (v.options.length === 0) problems.push(`${id}: ไม่มีตัวเลือก`);
    rendered++;
    // คำเตือนความเสี่ยงต้องตรงความหมายของตัวเลือก (เคยมี regex ทำให้ "หลบ" ขึ้นคำเตือนของ "ขอผ่อนผัน")
    for (const [opt, word] of [['dodge', 'จับได้'], ['plead', 'ปฏิเสธ']] as const) {
      const o = v.options.find((x) => x.id === opt);
      if (o && !o.hint?.includes(word)) problems.push(`${id}.${opt}: คำเตือนควรมีคำว่า "${word}" ได้ "${o.hint}"`);
    }
    if (id === 'war2328.levy') {
      const send = v.options.find((o) => o.id === 'send_son');
      if (!send?.text.includes('ลูกชายคนโต')) problems.push(`ตัวเลือกส่งลูกไม่ใส่ชื่อลูก: ${send?.text}`);
      const kin = v.options.find((o) => o.id === 'send_kin');
      if (!kin?.text.includes('น้องชายพ่อ')) problems.push(`ตัวเลือกส่งญาติไม่ใส่ชื่อ: ${kin?.text}`);
    }
  }
  check('ข้อความศึกเก้าทัพ', problems);
  if (failed === before) console.log(`  ✓ ครบ ${rendered} event ชื่อ/ข้อความ/ตัวเลือกไม่มีตัวแปรค้าง · ตัวเลือกส่งแทนใส่ชื่อคนที่ส่ง`);
}

// [5h3] เล่นต่อหลัง 2490: สำรับเหตุการณ์สมมติ — ไม่จั่วก่อน 2490, ไม่ซ้ำจนกว่าสำรับหมด, ห่างกัน 8–15 ปี, deterministic, เซฟได้
{
  const before = failed;
  console.log('เล่นต่อหลัง 2490 (เรื่องสมมติ):');
  const problems: string[] = [];
  const F = content.fiction;
  if (!F) problems.push('rules.json ไม่มี fiction');
  else {
    const run = (seed: number, from: number, to: number) => {
      const c = makeCtx(emptyState(seed), content);
      bootstrapScenario(c);
      const drawn: Array<{ year: number; tag: string }> = [];
      const rngBefore = c.rng.state;
      for (let y = from; y <= to; y++) for (const d of drawFictionEvents(c, y)) drawn.push({ year: y, tag: d.ev.tag });
      return { c, drawn, rngBefore };
    };
    const early = run(70, 2300, 2489);
    if (early.drawn.length || early.c.rng.state !== early.rngBefore || early.c.state.meta.fiction) problems.push('ก่อน 2490 จั่วเหตุการณ์สมมติหรือใช้ rng');
    const a = run(71, 2490, 2885);
    const b = run(71, 2490, 2885);
    if (JSON.stringify(a.drawn) !== JSON.stringify(b.drawn)) problems.push('seed เดียวกันจั่วไม่เหมือนกัน');
    const gaps = a.drawn.slice(1).map((d, i) => d.year - a.drawn[i]!.year);
    if (a.drawn.length < 20 || gaps.some((g) => g < F.gap[0] - 1 || g > F.gap[1] + 1)) problems.push(`ช่วงห่างจั่วผิดปกติ: ${a.drawn.length} ครั้ง ห่าง ${Math.min(...gaps)}–${Math.max(...gaps)} ปี`);
    for (let i = 0; i + F.deck.length <= a.drawn.length; i += F.deck.length) {
      const round = new Set(a.drawn.slice(i, i + F.deck.length).map((d) => d.tag));
      if (round.size !== F.deck.length) { problems.push(`รอบสำรับที่ ${i / F.deck.length + 1} มีใบซ้ำ`); break; }
    }
    // ป้าย "สภาวะ" ของที่เพิ่งจั่วต้องขึ้น แล้วหมดตาม lasts
    const first = a.drawn[a.drawn.length - 1]!;
    const def = F.deck.find((d) => d.tag === first.tag)!;
    if (!activeFiction(a.c, first.year).some((e) => e.tag === first.tag)) problems.push('ป้ายเหตุการณ์สมมติไม่ขึ้นในปีที่จั่ว');
    if (activeFiction(a.c, first.year + (def.lasts ?? 1) + 7).some((e) => e.tag === first.tag && e.year === first.year)) problems.push('ป้ายเหตุการณ์สมมติไม่หมดอายุ');
    if (!isFictionYear(a.c, 2490) || isFictionYear(a.c, 2489)) problems.push('isFictionYear ผิด');
    // เซฟ/โหลด: คัดลอก state กลางทางแล้วจั่วต่อต้องได้ผลเหมือนเดิม
    const mid = run(72, 2490, 2535);
    commitRng(mid.c);
    const clone = makeCtx(JSON.parse(JSON.stringify(mid.c.state)), content);
    const rest1: string[] = [];
    const rest2: string[] = [];
    for (let y = 2536; y <= 2685; y++) {
      rest1.push(...drawFictionEvents(mid.c, y).map((d) => `${y}${d.ev.tag}`));
      rest2.push(...drawFictionEvents(clone, y).map((d) => `${y}${d.ev.tag}`));
    }
    if (JSON.stringify(rest1) !== JSON.stringify(rest2)) problems.push('เซฟแล้วโหลดกลางทาง จั่วต่อไม่เหมือนเดิม');
    // ปีดี (boon) ต้องเพิ่มทรัพย์ ส่วนปีร้ายต้องไม่เพิ่ม; ทุกใบมีป้ายชื่อและบรรทัดเล่า
    for (const d of F.deck) {
      if (!content.tags[d.tag]) problems.push(`ไม่มี tag ${d.tag}`);
      if (!d.note) problems.push(`${d.tag} ไม่มีบรรทัดเล่า`);
    }
    const shockOf = (tag: string) => {
      const c = makeCtx(emptyState(73), content);
      const h = bootstrapScenario(c);
      h.social.wealth = 100;
      c.state.meta.fiction = { next: 2491, bag: [tag], recent: [] };
      applyHistoricalShocks(c, 2491);
      return { wealth: h.social.wealth, stress: h.stress };
    };
    const good = shockOf('fiction:good_harvest');
    const flood = shockOf('fiction:great_flood');
    if (!(good.wealth > 100)) problems.push(`ปีข้าวดีแล้วทรัพย์ไม่เพิ่ม (${good.wealth.toFixed(1)})`);
    if (!(flood.wealth < 100)) problems.push(`น้ำท่วมใหญ่แล้วทรัพย์ไม่ลด (${flood.wealth.toFixed(1)})`);
    if (good.stress < 0 || good.stress > 1) problems.push('ความหนักใจหลุดช่วง 0–1 หลังปีดี');
    check('เล่นต่อหลัง 2490', problems);
    if (failed === before) console.log(`  ✓ ไม่จั่วก่อน 2490 · จั่ว ${a.drawn.length} ครั้งใน 400 ปี ห่าง ${Math.min(...gaps)}–${Math.max(...gaps)} ปี ไม่ซ้ำภายในรอบสำรับ · deterministic และเซฟกลางทางได้ · ปีข้าวดีทรัพย์ 100→${good.wealth.toFixed(0)} · น้ำท่วมใหญ่ →${flood.wealth.toFixed(0)}`);
  }
  if (!F) check('เล่นต่อหลัง 2490', problems);
}

// [5h2f] ศึกพม่า ขั้น 4: ล้อมกรุง ข้าวหมด ฝ่าวงล้อมตามพระยาตาก — เฉพาะคนที่ยังอยู่ในกรุง; เงินสดและการเตรียมตัวมีประโยชน์จริง
{
  const before = failed;
  console.log('ล้อมกรุงและพระยาตาก:');
  const problems: string[] = [];
  const warEventsBetween = (c: Ctx, fromDay: number, days: number) => {
    c.state.meta.day = fromDay;
    const ids: string[] = [];
    for (let i = 0; i < days; i++) for (const sig of advanceDay(c)) if (sig.type === 'event') ids.push(sig.prepared.def.id);
    return ids.filter((id) => id.startsWith('war.'));
  };

  // คนที่ออกไปแล้วไม่ได้ event ล้อมกรุง คนที่ยังอยู่ได้
  const stay = makeCtx(emptyState(54), content);
  const hs = bootstrapScenario(stay);
  hs.sex = 'm';
  const gone = makeCtx(emptyState(54), content);
  const hg = bootstrapScenario(gone);
  hg.sex = 'm';
  gone.state.meta.war = { prep: 0, stance: 'leave', dir: 'east', party: [hg.id] };
  if (!warEventsBetween(stay, yearStart(stay, 2309) + 38, 6).includes('war.siege_begins')) problems.push('คนที่อยู่ในกรุงไม่ได้ event เริ่มล้อมกรุง');
  if (warEventsBetween(gone, yearStart(gone, 2309) + 38, 6).includes('war.siege_begins')) problems.push('คนที่ออกจากกรุงแล้วได้ event ล้อมกรุง');

  // ข้าวหมด: แบ่งข้าวต้องเตรียมตัวไว้ก่อน, ซื้อข้าวต้องมีเงินสด (ไหที่ฝังไว้ใช้ไม่ได้), ไม่มีทั้งสองอย่างเหลือแค่ลอบออกหรืออดทน
  const ctx = makeCtx(emptyState(55), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day = yearStart(ctx, 2309) + 300;
  hero.sex = 'm';
  const wife = spawnCharacter(ctx, { name: 'ภรรยา', sex: 'f', birthYear: 2285, estate: 'noble', dynastyId: null, householdId: hero.householdId });
  marry(ctx, hero, wife);
  const riceOptions = (actor: Character) => prepareEvent(ctx, 'war.rice_gone', { actor: actor.id }).options.map((o) => o.id).join();
  S.meta.war = { prep: 0 };
  if (riceOptions(hero) !== 'buy,slip,surrender,endure') problems.push(`ไม่ได้เตรียมตัวแต่มีเงิน ได้ตัวเลือก ${riceOptions(hero)}`);
  S.meta.war = { prep: 3 };
  if (riceOptions(hero) !== 'share,buy,slip,surrender,endure') problems.push(`เตรียมตัวไว้และมีเงิน ได้ตัวเลือก ${riceOptions(hero)}`);
  const poor = spawnCharacter(ctx, { name: 'ยาจก', sex: 'm', birthYear: 2280, estate: 'phrai_som', dynastyId: null, householdId: null, wealth: 3 });
  S.meta.war = { prep: 0 };
  if (riceOptions(poor) !== 'slip,surrender,endure') problems.push(`ไม่มีทั้งข้าวและเงิน ได้ตัวเลือก ${riceOptions(poor)}`);
  // ฝังเงินไว้หมดแล้วซื้อข้าวไม่ได้
  hero.social.wealth = 0;
  const father = S.characters[S.households[hero.householdId!]!.headId]!;
  const buried = purse(ctx, hero);
  buryValuables(ctx, hero, 1);
  if (purse(ctx, hero) > 1 || buried < 20) problems.push(`ฝังเงินจนหมดแล้วเงินที่ใช้ได้ยังเหลือ ${purse(ctx, hero)} (ก่อนฝัง ${buried}) ${father.name}`);
  S.meta.war = { prep: 0 };
  if (riceOptions(hero).includes('buy')) problems.push('เงินฝังไว้หมดแล้วยังซื้อข้าวได้');

  // ลอบออกจากกรุง: สำเร็จ → ออกไปกับคนใกล้ชิด · พลาด → ยังอยู่ในกรุง; ผลทั้งสองแบบต้องเกิดได้
  let slipped = 0;
  let caught = 0;
  for (let i = 0; i < 80 && !(slipped && caught); i++) {
    hero.social.wealth = 100;
    S.meta.war = { prep: 0, stance: 'stay' };
    chooseOption(ctx, prepareEvent(ctx, 'war.rice_gone', { actor: hero.id }), 'slip');
    if (S.meta.war?.stance === 'leave') {
      slipped++;
      const party = S.meta.war.party ?? [];
      if (!party.includes(hero.id) || !party.includes(wife.id) || S.meta.war.dir !== 'east') problems.push('ลอบออกสำเร็จแต่รายชื่อ/ทิศไม่ถูก');
    } else caught++;
  }
  if (!slipped || !caught) problems.push(`ลอบออก 80 ครั้ง สำเร็จ ${slipped} พลาด ${caught} — ต้องเกิดได้ทั้งสองแบบ`);

  // การเตรียมตัวลดความเสี่ยงตายของคนในกรุง (สูงสุด 40%) ไม่มีผลกับคนที่ออกไปแล้ว
  S.meta.war = { prep: 0 };
  const m0 = warDeathMult(ctx, hero.id);
  S.meta.war = { prep: 5 };
  const m5 = warDeathMult(ctx, hero.id);
  S.meta.war = { prep: 50 };
  const mMax = warDeathMult(ctx, hero.id);
  S.meta.war = { prep: 5, stance: 'leave', dir: 'east', party: [hero.id] };
  const mEast = warDeathMult(ctx, hero.id);
  if (Math.abs(m0 - 1) > 1e-9 || Math.abs(m5 - 0.6) > 1e-9 || Math.abs(mMax - 0.6) > 1e-9) problems.push(`ตัวคูณความเสี่ยงของคนในกรุง prep 0/5/50 = ${m0}/${m5}/${mMax} (ควร 1/0.6/0.6)`);
  if (Math.abs(mEast - 0.3) > 1e-9) problems.push(`คนที่หนีตะวันออกได้ตัวคูณ ${mEast} ควร 0.3 (prep ไม่เกี่ยว)`);

  // ฝ่าวงล้อมตามพระยาตาก: เฉพาะชายอายุ 18–45 ที่มีทักษะรบ ≥ 10 และยังอยู่ในกรุง
  const bo = makeCtx(emptyState(56), content);
  const hb = bootstrapScenario(bo);
  hb.sex = 'm';
  hb.skills['combat'] = 0;
  if (warEventsBetween(bo, yearStart(bo, 2310) + 4, 6).includes('war.taksin_breakout')) problems.push('ไม่มีทักษะรบแต่ได้ event ตามพระยาตาก');
  hb.skills['combat'] = 20;
  if (!warEventsBetween(bo, yearStart(bo, 2310) + 4, 6).includes('war.taksin_breakout')) problems.push('ชายมีทักษะรบไม่ได้ event ตามพระยาตาก');
  let ok = 0;
  let dead = 0;
  for (let i = 0; i < 200 && !(ok && dead); i++) {
    bo.state.meta.war = { prep: 0, stance: 'stay' };
    hb.deathDay = null;
    hb.deathCause = null;
    chooseOption(bo, prepareEvent(bo, 'war.taksin_breakout', { actor: hb.id }), 'follow');
    if (!isAlive(hb)) dead++;
    else if (bo.state.meta.war?.taksin && bo.state.meta.war.party?.length === 1 && bo.state.meta.war.dir === 'east') ok++;
  }
  if (!ok || !dead) problems.push(`ตามพระยาตาก 200 ครั้ง รอด ${ok} ตาย ${dead} — ต้องเกิดได้ทั้งสองแบบ`);

  // ผู้ที่ตามพระยาตากได้ความโปรดปรานในราชการช่วง 2311–2324
  const cr = makeCtx(emptyState(57), content);
  const hc = bootstrapScenario(cr);
  hc.sex = 'm';
  hc.social.estate = 'noble';
  delete hc.office;
  applyCareer(cr, hc, 'enter_dept', 'patrol');
  const favorAfterTick = (taksin: boolean) => {
    cr.state.meta.day = yearStart(cr, 2312) + 100;
    cr.state.meta.war = { prep: 0, ...(taksin ? { taksin: true } : {}) };
    hc.office!.favor = 0;
    careerYearTick(cr);
    return hc.office!.favor;
  };
  const withTaksin = favorAfterTick(true);
  const without = favorAfterTick(false);
  if (!(withTaksin > without + 0.1)) problems.push(`ตามพระยาตากแล้วความโปรดปรานช่วง 2312 ไม่เพิ่ม (${without.toFixed(2)} → ${withTaksin.toFixed(2)})`);
  check('ล้อมกรุงและพระยาตาก', problems);
  if (failed === before) console.log('  ✓ คนที่ออกไปแล้วไม่ได้ event ล้อมกรุง · ข้าวหมด: แบ่งข้าว/ซื้อข้าว/ลอบออกต่างเงื่อนไข เงินที่ฝังซื้อข้าวไม่ได้ · เตรียมตัวลดความเสี่ยงสูงสุด 40% · ตามพระยาตากรอด/ตายได้ ได้ความโปรดปรานช่วงธนบุรี');
}

// [5h3] ข้อแลกเปลี่ยนใน event ที่เจอบ่อย: งานบุญและผลผูกมิตรต้องมีตัวเลือกที่เสียเงินกับตัวเลือกที่ไม่เสีย และเสียแล้วเงินลดจริง
{
  const before = failed;
  console.log('ข้อแลกเปลี่ยนใน event ที่เจอบ่อย:');
  const ctx = makeCtx(emptyState(45), content);
  const hero = bootstrapScenario(ctx);
  ctx.state.meta.day += yearsToDays(12);
  hero.sex = 'm';
  const target = spawnLocal(ctx, hero, { sex: 'm', age: 20, distance: 'near' });
  const problems: string[] = [];
  const costOf = (o: { effects: Array<{ op: string; role?: string; delta?: number }> }) =>
    -o.effects.filter((e) => e.op === 'wealth' && e.role === 'actor').reduce((a, e) => a + (e.delta ?? 0), 0);
  for (const id of ['festival.holy_day', 'festival.temple_fair', 'festival.lanterns', 'intent.befriend.done', 'intent.befriend.failed']) {
    const p = prepareEvent(ctx, id, { actor: hero.id, target: target.id });
    const costs = p.options.map(costOf);
    if (p.options.length < 2) problems.push(`${id} มีตัวเลือกเดียว ผู้เล่นไม่ได้ตัดสินใจ`);
    if (!costs.some((c) => c > 0) || !costs.some((c) => c <= 0)) problems.push(`${id} ไม่มีทั้งตัวเลือกที่เสียเงินและไม่เสียเงิน`);
  }
  hero.social.wealth = 10;
  setRelation(ctx, hero.id, target.id, 'acquaintance', 0.5);
  const done = prepareEvent(ctx, 'intent.befriend.done', { actor: hero.id, target: target.id });
  chooseOption(ctx, done, 'feast');
  if (Math.abs(hero.social.wealth - 9) > 0.001) problems.push(`เลี้ยงฉลองเพื่อนแล้วเงินไม่ลด 1 ตำลึง (${hero.social.wealth})`);
  // คำใบ้บอกการได้วิชา (ของตัวเองและของลูก) และเงินที่ได้ — ไม่งั้นฝั่ง "ได้" ของข้อแลกเปลี่ยนมองไม่เห็น
  const text = load('text.th.json') as Record<string, string>;
  const kid = spawnCharacter(ctx, { name: 'บุญมี', sex: 'm', birthYear: yearOf(ctx, ctx.state.meta.day) - 6, estate: 'noble', father: hero, dynastyId: hero.dynastyId, householdId: hero.householdId });
  const hintOf = (id: string, opt: string, b: Record<string, string>) =>
    eventView(ctx, prepareEvent(ctx, id, { actor: hero.id, ...b }, { moon: 'moon:full' }), text).options.find((o) => o.id === opt)?.hint ?? '';
  const holyChild = hintOf('festival.holy_day', 'child', { child: kid.id });
  if (!holyChild.includes('บุญมีได้ฝึก') || !holyChild.includes('เสียเงิน 0.3')) problems.push(`วันพระ พาลูกไปวัด: คำใบ้ไม่บอกว่าลูกได้ฝึกวิชา/เสียเงิน (${holyChild})`);
  const fish = hintOf('festival.holy_day', 'fish', { child: kid.id });
  if (!fish.includes('ได้เงิน 0.3')) problems.push(`วันพระ หาปลา: คำใบ้ไม่บอกว่าได้เงิน (${fish})`);
  const spar = hintOf('skill.muay_sparring', 'spar', {});
  if (!spar.startsWith('ได้ฝึก')) problems.push(`ซ้อมมวย: คำใบ้ไม่บอกว่าได้ฝึกวิชา (${spar})`);
  const bath = hintOf('festival.bathing', 'temple', { parent: hero.id });
  if (!bath.includes('ได้บุญ') || !bath.includes('เสียเงิน')) problems.push(`รดน้ำผู้ใหญ่ ไปวัดก่อน: คำใบ้ไม่ครบ (${bath})`);
  check('ข้อแลกเปลี่ยนใน event ที่เจอบ่อย', problems);
  if (failed === before) console.log(`  ✓ งานบุญและผลผูกมิตรมีทั้งตัวเลือกเสียเงินและไม่เสีย · เสียแล้วเงินลดจริง · คำใบ้: "${holyChild}" / "${fish}" / "${spar}"`);
}

// [5h3b] ตัวเลือกแพ้ขาด (docs/design-tradeoffs.md): event ที่ผู้เล่นเจอ ≥ 1% ต้องไม่มีตัวเลือกที่อีกตัวเลือกดีกว่าหรือเท่ากันทุกด้าน
// และดีกว่าอย่างน้อยหนึ่งด้าน — เทียบเฉพาะผลที่เป็นตัวเลข; ตัวเลือกที่มีผลชนิดอื่น (แต่งงาน ตั้งชื่อ ความสัมพันธ์ ฯลฯ) หรือไม่มีผลเลย ไม่เอามาเทียบ
{
  const before = failed;
  console.log('ตัวเลือกแพ้ขาดใน event ที่เจอบ่อย:');
  /** ตั้งใจให้มีตัวเลือกชนะขาด — ใส่เหตุผลทุกข้อ */
  const ALLOW: Record<string, string> = {};
  const total = Object.values(seenEvents).reduce((a, n) => a + n, 0);
  const frequent = Object.entries(seenEvents).filter(([, n]) => n / total >= 0.01).map(([id]) => id);
  const NUMERIC = new Set(['wealth', 'merit', 'stress', 'skill', 'favor', 'prestige', 'bond']);
  type Opt = (typeof content.events)[string]['options'][number];
  /** ค่าบวก = ดี */
  const score = (o: Opt): Record<string, number> | undefined => {
    if (!o.effects.length || o.effects.some((e) => !NUMERIC.has(e.op))) return undefined;
    const v: Record<string, number> = { wealth: 0, merit: 0, calm: 0, skillSelf: 0, skillOther: 0, favor: 0, prestige: 0, bond: 0, safe: -(o.risk?.base ?? 0) };
    for (const e of o.effects as Array<{ op: string; role?: string; delta?: number; affection?: number; perSakdina?: number }>) {
      if (e.op === 'wealth') v.wealth! += (e.delta ?? 0) + (e.perSakdina ?? 0) * 400; // ศักดินา 400 = ขุนนางผู้น้อยราวกลางเกม (ใช้แค่เทียบทิศทาง)
      else if (e.op === 'merit') v.merit! += e.delta ?? 0;
      else if (e.op === 'stress') v.calm! -= e.delta ?? 0;
      else if (e.op === 'skill') v[e.role === 'actor' ? 'skillSelf' : 'skillOther']! += e.delta ?? 0;
      else if (e.op === 'favor') v.favor! += e.delta ?? 0;
      else if (e.op === 'prestige') v.prestige! += e.delta ?? 0;
      else if (e.op === 'bond') v.bond! += e.affection ?? 0;
    }
    return v;
  };
  const problems: string[] = [];
  for (const id of frequent) {
    if (ALLOW[id]) continue;
    const opts = content.events[id]!.options.map((o) => ({ id: o.id, v: score(o) })).filter((o) => o.v);
    for (const a of opts) for (const b of opts) {
      if (a === b) continue;
      const keys = Object.keys(a.v!);
      if (keys.every((k) => b.v![k]! >= a.v![k]! - 1e-9) && keys.some((k) => b.v![k]! > a.v![k]! + 1e-9)) problems.push(`${id}: "${b.id}" ดีกว่า "${a.id}" ทุกด้าน`);
    }
  }
  // ตั้งชื่อลูก/หลาน (design-tradeoffs.md หัวข้อ 8): ไม่มีตัวเลือกได้บุญฟรี (เดิม "ให้พระตั้งชื่อ" ไม่มีหลักฐาน lore naming.naming_customs)
  //  และให้หมอดูตั้งต้องเสียเงิน — ตัวตรวจแพ้ขาดข้างบนข้าม event ตั้งชื่อเพราะมี op name
  for (const id of ['family.newborn', 'family.grandchild_naming']) {
    const opts = content.events[id]!.options;
    if (opts.some((o) => o.effects.some((e) => e.op === 'merit') && !o.effects.some((e) => e.op === 'wealth'))) problems.push(`${id}: มีตัวเลือกได้บุญฟรี`);
    const astro = opts.find((o) => o.id === 'astrologer');
    if (!astro?.effects.some((e) => e.op === 'wealth' && (e.delta ?? 0) < 0)) problems.push(`${id}: ให้หมอดูตั้งชื่อไม่เสียเงิน`);
  }
  check('ตัวเลือกแพ้ขาด', problems);
  if (failed === before) console.log(`  ✓ event ที่เจอ ≥ 1% (${frequent.length} ชนิด) ไม่มีตัวเลือกแพ้ขาด · ตั้งชื่อลูก/หลานไม่มีบุญฟรี`);
}

// [5h4p] หมุดบนหลอดยุค: เหตุการณ์ที่ผ่านแล้วมีชื่อ ที่ยังไม่ถึงไม่บอกชื่อ/ชนิด (กันสปอยล์เสียกรุง), ชื่อซ้ำเป็นหมุดเดียว, นับวันที่ shock ลง
{
  const before = failed;
  console.log('หมุดบนหลอดยุค:');
  const problems: string[] = [];
  const ctx = makeCtx(emptyState(78), content);
  bootstrapScenario(ctx);
  const at = (year: number, day = 0) => { ctx.state.meta.day = yearStart(ctx, year) + day; return eraPins(ctx); };
  const tags = new Set(content.history.filter((h) => h.year <= END_YEAR).map((h) => h.tag));
  const start = at(2290);
  if (start.pins.length !== tags.size) problems.push(`หมุด ${start.pins.length} อัน ไม่ตรงกับเหตุการณ์ ${tags.size} ชื่อ (ชื่อซ้ำควรเป็นหมุดเดียว)`);
  if (start.pins.some((p) => p.label || p.tone || p.state !== 'future')) problems.push('ปี 2290 มีหมุดที่บอกชื่อหรือชนิดก่อนเกิด');
  if (start.note?.includes('เสียกรุง') || start.note?.includes('ล่าสุด')) problems.push(`บรรทัดใต้หลอดตอนต้นเกมสปอยล์: ${start.note}`);
  const mid = at(2330, 200);
  const named = mid.pins.filter((p) => p.label);
  if (!named.some((p) => p.label!.includes('2310')) || mid.pins.some((p) => p.label?.includes('2336'))) problems.push('ปี 2330: หมุดที่ผ่านแล้ว/ยังไม่ถึงไม่ถูก');
  if (!mid.note?.includes('ล่าสุด') || !mid.note.includes('ยังมีเหตุการณ์ใหญ่อีก')) problems.push(`ปี 2330: บรรทัดใต้หลอดไม่บอกเหตุการณ์ล่าสุด/ที่เหลือ (${mid.note})`);
  // ผลัดแผ่นดิน 2325 shock วันที่ 120 — ก่อนวันนั้นยังไม่บอกชื่อ
  const succ = content.history.find((h) => h.tag === 'history:thonburi_succession')!;
  const pinOf = (r: ReturnType<typeof eraPins>) => r.pins.find((p) => Math.abs(p.pos - ((succ.year - 2288) / (END_YEAR - 2288)) * 100) < 0.11 && (p.label?.includes(String(succ.year)) ?? true));
  if (pinOf(at(succ.year, (succ.day ?? 0) - 5))?.label) problems.push('ผลัดแผ่นดิน 2325 บอกชื่อก่อนวันที่เกิด');
  if (!pinOf(at(succ.year, (succ.day ?? 0) + 5))?.label) problems.push('ผลัดแผ่นดิน 2325 ผ่านวันที่เกิดแล้วยังไม่บอกชื่อ');
  const late = at(END_YEAR + 5);
  if (late.pins.some((p) => p.state === 'future') || late.note?.includes('ยังมี')) problems.push('หลัง 2400 ยังมีหมุดที่ยังไม่ถึง');
  if (start.pins.some((p) => p.pos < 0 || p.pos > 100)) problems.push('หมุดอยู่นอกหลอด');
  if (start.pins.some((p) => !content.eras.some((e) => p.year >= e.from && p.year < e.to))) problems.push('หมุดมีปีที่ไม่อยู่ในยุคใด หน้าจอวางลงช่องไม่ได้');
  if (content.eras.some((e, i) => i > 0 && content.eras[i - 1]!.to !== e.from)) problems.push('ยุคไม่ต่อกัน');
  check('หมุดบนหลอดยุค', problems);
  if (failed === before) console.log(`  ✓ ${start.pins.length} หมุด · ที่ยังไม่ถึงไม่บอกชื่อ · นับวันที่ shock ลง · บรรทัดใต้หลอดปี 2330: ${mid.note}`);
}

// [5h4s] แผนที่และที่ตั้งเรือน (docs/design-travel.md ขั้น 1): เมืองหลวงตามวัน, เรือนย้ายตาม, เรือนต่างเมืองไม่ถูกย้าย, ระยะทางตรง lore
{
  const before = failed;
  console.log('แผนที่และที่ตั้งเรือน:');
check('มีตำแหน่งเกินอายุราชการ', [...overAge]);
console.log(`  · ออกจากราชการเพราะชรา: ถูกถามเรื่องพักก่อนมีกฎหมาย ${seenEvents['career.old_age'] ?? 0} · ครบเกณฑ์อายุ ${(seenEvents['career.retire'] ?? 0) + (seenEvents['career.retire_final'] ?? 0)}`);
  const problems: string[] = [...strayHomes].slice(0, 3);
  const c = makeCtx(emptyState(1), content);
  bootstrapScenario(c);
  for (const [year, day, want] of [[2288, 0, 'ayutthaya'], [2309, 364, 'ayutthaya'], [2310, 0, 'thonburi'], [2325, 119, 'thonburi'], [2325, 120, 'bangkok'], [2400, 0, 'bangkok']] as const) {
    const got = capitalAt(c, yearStart(c, year) + day);
    if (got !== want) problems.push(`เมืองหลวง ${year} วันที่ ${day} = ${got} ควรเป็น ${want}`);
  }
  for (const e of content.eras) if (capitalAt(c, yearStart(c, e.to) - 1) !== e.capital && e.id !== 'burmese_war') problems.push(`ยุค ${e.id}: capital ไม่ตรงกับ capitals ปลายยุค`);
  // เรือนที่อยู่เมืองอื่นไม่ถูกย้ายตามเมืองหลวง
  const S = c.state;
  const mine = S.households[S.characters[S.meta.playerCharacterId]!.householdId!]!;
  const far = createHousehold(c, spawnCharacter(c, { name: 'คนไกล', sex: 'm', birthYear: 2260, estate: 'phrai_luang' }));
  far.placeId = 'phetchaburi';
  S.meta.day = yearStart(c, 2310);
  const lines = followCapital(c);
  if (mine.placeId !== 'thonburi' || far.placeId !== 'phetchaburi') problems.push(`ย้ายผิด: เรือนผู้เล่น ${mine.placeId} เรือนไกล ${far.placeId}`);
  if (lines.length !== 1 || !lines[0]!.includes('จากกรุงศรีอยุธยาไปตั้งที่ธนบุรี')) problems.push(`บรรทัดย้ายเรือน: ${lines.join(' | ')}`);
  // ระยะรวมตามหลักฐาน: อยุธยา–ปากน้ำราว 2 วัน, กรุงเทพฯ–เพชรบุรีราว 2.5–3 วัน (ยอมคลาดเล็กน้อย)
  const span = (stops: string[], season: 'flood' | 'dry') => stops.slice(1).reduce((n, b, i) => {
    const r = content.routes.find((x) => (x.a === stops[i] && x.b === b) || (x.b === stops[i] && x.a === b));
    if (!r) problems.push(`ไม่มีเส้นทาง ${stops[i]}–${b}`);
    return n + (r?.days[season] ?? 0);
  }, 0);
  for (const season of ['flood', 'dry'] as const) {
    const main = span(['ayutthaya', 'samkhok', 'pakkret', 'nonthaburi', 'bangkok', 'paklat', 'paknam'], season);
    const west = span(['bangkok', 'thonburi', 'sakhonburi', 'maeklong', 'phetchaburi'], season);
    if (main < 1.7 || main > 2.3) problems.push(`อยุธยา–ปากน้ำ ${season} ${main.toFixed(2)} วัน`);
    if (west < 2.2 || west > 3.1) problems.push(`กรุงเทพฯ–เพชรบุรี ${season} ${west.toFixed(2)} วัน`);
  }
  const moves = Object.entries(homeMoves);
  if (!LONG && (moves.length !== 2 || !moves.some(([k]) => k.startsWith('2310/0 ')) || !moves.some(([k]) => k.startsWith('2325/120 ')))) problems.push(`บันทึกย้ายเรือนในการรันโลก: ${moves.map(([k, n]) => `${k} ×${n}`).join(' | ')}`);
  check('แผนที่และที่ตั้งเรือน', problems);
  if (failed === before) console.log(`  ✓ ${Object.keys(content.places).length} เมือง ${content.routes.length} เส้นทาง · ${moves.map(([k, n]) => `${k} ×${n}`).join(' · ')} · 2325 ยังอยู่เรือนไม้ไผ่ ×${hutMoves}`);
}

// [5h4r] เนื้อหายุครอบ 3 (design-eras.md หัวข้อ 8): ก่อกำแพงพระนคร 2326 (ขุนนาง/ไพร่คนละ event), สมโภชพระนคร 2328,
//  ลงหุ้นสำเภา (ผลมาต้นปีถัดไป ตามอัตราใน balance.junk), ปลูกฝีวัวตั้งแต่ 2383
{
  const before = failed;
  console.log('เนื้อหายุครอบ 3 (กำแพง สมโภช สำเภา ฝีวัว):');
  const problems: string[] = [];
  const J = content.balance.junk;
  const fresh = (seed: number) => {
    const ctx = makeCtx(emptyState(seed), content);
    const hero = bootstrapScenario(ctx);
    hero.sex = 'm'; hero.social.estate = 'noble'; delete hero.office;
    return { ctx, hero };
  };
  /** ข่าวผลสำเภา: อยู่เรือนเป็นหน้าต่างเรื่อง ไม่อยู่เรือนเป็นบรรทัดในบันทึก */
  const junkNews = (t: ReturnType<typeof junkToday>) => t.events.find((e) => e.def.id === 'trade.junk_result')?.instance.vars.news ?? t.lines[0] ?? '';
  const at = (ctx: Ctx, hero: Character, year: number, day: number, age = 30) => {
    ctx.state.meta.day = yearStart(ctx, year) + day;
    homesInCapital(ctx);
    hero.birthDay = ctx.state.meta.day - yearsToDays(age) - 30;
    return historyEventsToday(ctx).map((p) => p.def.id);
  };
  // ก. ก่อกำแพง: ไม่มีตำแหน่ง → หมายไพร่ · มีตำแหน่งขั้น 1 ขึ้นไป → คุมช่วงกำแพง · หญิงไม่ได้
  {
    const { ctx, hero } = fresh(81);
    if (at(ctx, hero, 2326, 60).includes('city2326.levy')) problems.push('ลูกขุนนางที่ไม่มีตำแหน่งได้หมายก่อกำแพง');
    hero.social.estate = 'phrai_luang';
    const plain = at(ctx, hero, 2326, 60);
    if (!plain.includes('city2326.levy') || plain.includes('city2326.wall')) problems.push(`ชายไม่มีตำแหน่ง 2326: ${plain.join(',')}`);
    applyCareer(ctx, hero, 'enter_dept', 'patrol');
    const off = at(ctx, hero, 2326, 60);
    if (!off.includes('city2326.wall') || off.includes('city2326.levy')) problems.push(`ขุนนาง 2326: ${off.join(',')}`);
    delete hero.office; hero.sex = 'f';
    if (at(ctx, hero, 2326, 60).some((id) => id.startsWith('city2326.'))) problems.push('หญิงได้หมายก่อกำแพง');
  }
  // ข. สมโภช 2328: ทุกคนอายุ 8 ขึ้นไป · ทำข้าวกระทงเฉพาะผู้มีตำแหน่ง
  {
    const { ctx, hero } = fresh(82);
    hero.social.wealth = 50;
    const ids = (official: boolean) => {
      delete hero.office;
      if (official) applyCareer(ctx, hero, 'enter_dept', 'patrol');
      ctx.state.meta.day = yearStart(ctx, 2328) + 100;
      const p = historyEventsToday(ctx).find((x) => x.def.id === 'festival.city_celebration');
      return p ? p.options.map((o) => o.id) : null;
    };
    at(ctx, hero, 2328, 100);
    const plain = ids(false), off = ids(true);
    if (!plain || plain.includes('kathong')) problems.push(`สมโภช (ไม่มีตำแหน่ง): ${plain}`);
    if (!off?.includes('kathong')) problems.push(`สมโภช (ขุนนาง): ไม่มีตัวเลือกข้าวกระทง ${off}`);
  }
  // ง. สำเภา: ลงหุ้นแล้วรู้ผลต้นปีถัดไป อัตราตาม balance · ค้ำประกันแล้วเรือเสียหายต้องเสียเงิน
  let lossRate = 0, meanBack = 0;
  {
    const N = 400;
    let losses = 0, back = 0, fines = 0, guaranteeLosses = 0;
    const saved = J.offerChance;
    (J as { offerChance: number }).offerChance = 1;
    for (let i = 0; i < N; i++) {
      const { ctx, hero } = fresh(1000 + i);
      const option = i % 4 === 0 ? 'guarantee' : 'big';
      hero.social.wealth = 100;
      ctx.state.meta.day = yearStart(ctx, 2360) + J.offerDay;
      hero.birthDay = ctx.state.meta.day - yearsToDays(30);
      const offer = junkToday(ctx).events[0];
      if (!offer) { problems.push('ปี 2360 วันชวน ไม่มี event ลงหุ้นสำเภา'); break; }
      chooseOption(ctx, offer, option);
      const afterPay = hero.social.wealth;
      if (option === 'big' && afterPay !== 80) problems.push(`ลงหุ้นใหญ่แล้วเงินเหลือ ${afterPay} (ควร 80)`);
      ctx.state.meta.day = yearStart(ctx, 2360) + J.resolveDay;
      if (junkNews(junkToday(ctx))) problems.push('รู้ผลสำเภาในปีเดียวกับที่ลงหุ้น');
      ctx.state.meta.day = yearStart(ctx, 2361) + J.resolveDay;
      const r = junkToday(ctx);
      if (!junkNews(r) || ctx.state.meta.junk) problems.push('ต้นปีถัดไปไม่มีผลสำเภา');
      const got = hero.social.wealth - afterPay;
      if (option === 'big') { if (got === 0) losses++; back += got; }
      else if (got < 0) { guaranteeLosses++; fines += -got; }
      if (problems.length > 3) break;
    }
    (J as { offerChance: number }).offerChance = saved;
    const bigN = N - N / 4;
    lossRate = losses / bigN; meanBack = back / bigN / J.stake.big;
    if (Math.abs(lossRate - J.loss) > 0.07) problems.push(`สำเภาเสียหาย ${lossRate.toFixed(2)} ห่างจาก ${J.loss}`);
    const expect = J.even + (1 - J.loss - J.even) * J.profitMult;
    if (Math.abs(meanBack - expect) > 0.15) problems.push(`ได้คืนเฉลี่ย ${meanBack.toFixed(2)} เท่า ห่างจาก ${expect.toFixed(2)}`);
    if (guaranteeLosses === 0 || fines / guaranteeLosses !== J.guaranteeFine) problems.push(`ค้ำประกันแล้วเรือเสียหาย: ${guaranteeLosses} ครั้ง เสียเฉลี่ย ${guaranteeLosses ? fines / guaranteeLosses : 0}`);
    // นอกช่วงปีไม่ชวน
    const { ctx, hero } = fresh(99);
    (J as { offerChance: number }).offerChance = 1;
    ctx.state.meta.day = yearStart(ctx, 2340) + J.offerDay;
    hero.birthDay = ctx.state.meta.day - yearsToDays(30);
    if (junkToday(ctx).events.length) problems.push('ชวนลงหุ้นสำเภาก่อน 2352');
    (J as { offerChance: number }).offerChance = saved;
  }
  // ฉ. ปลูกฝีวัว: มีตั้งแต่ 2383 · มีเชื้อแล้วเด็กพ้นไข้ทรพิษ ไม่มีความเสี่ยงตาย
  let cowOk = 0;
  {
    const N = 200;
    for (let i = 0; i < N; i++) {
      const { ctx, hero } = fresh(3000 + i);
      const kid = spawnCharacter(ctx, { name: 'ทดลอง', sex: 'm', birthYear: 2380, estate: 'noble', father: hero });
      hero.social.wealth = 20;
      ctx.state.meta.day = yearStart(ctx, i === 0 ? 2382 : 2385);
      const p = prepareEvent(ctx, 'health.inoculation', { actor: hero.id, child: kid.id });
      const has = p.options.some((o) => o.id === 'cowpox');
      if (i === 0) { if (has) problems.push('มีตัวเลือกฝีวัวก่อน 2383'); continue; }
      if (!has) { problems.push('ปี 2385 ไม่มีตัวเลือกฝีวัว'); break; }
      p.locked.clear();
      chooseOption(ctx, p, 'cowpox');
      if (!isAlive(kid)) problems.push('ปลูกฝีวัวแล้วเด็กตาย');
      if (kid.hadSmallpox) cowOk++;
    }
    const rate = cowOk / (N - 1);
    if (Math.abs(rate - 0.6) > 0.1) problems.push(`ปลูกฝีวัวมีเชื้อ ${rate.toFixed(2)} (ควรราว 0.6)`);
  }
  // เณรอยู่วัดไม่ได้เรื่องสมโภช 2328 (historyEvents.ts กรองตามที่อยู่)
  {
    const { ctx, hero } = fresh(83);
    if (!at(ctx, hero, 2328, 100, 9).includes('festival.city_celebration')) problems.push('เด็ก 9 ขวบอยู่เรือนไม่ได้เรื่องสมโภช');
    hero.noviceUntilYear = 2330;
    if (at(ctx, hero, 2328, 100, 9).length) problems.push('เณรอยู่วัดได้เรื่องสมโภช');
  }
  // สำเภา: คนไม่มีเงินไม่ถูกชวน/ค้ำประกันไม่ได้ · ค้ำไว้แล้วเงินหมดก่อนรู้ผล → ไม่ขึ้น "0 ตำลึง" และหนักใจกว่าปกติ
  {
    const offerWith = (wealth: number) => {
      const { ctx, hero } = fresh(84);
      ctx.state.meta.day = yearStart(ctx, 2360) + J.offerDay;
      hero.birthDay = ctx.state.meta.day - yearsToDays(30);
      for (const c of Object.values(ctx.state.characters)) c.social.wealth = 0;
      hero.social.wealth = wealth;
      return junkToday(ctx).events[0]?.options.map((o) => o.id);
    };
    const saved = J.offerChance;
    (J as { offerChance: number }).offerChance = 1;
    if (offerWith(0)) problems.push('คนไม่มีเงินถูกชวนลงหุ้นสำเภา');
    if (offerWith(10)?.includes('guarantee') !== false) problems.push('เงินไม่พอค่าปรับแต่รับค้ำประกันได้');
    if (!offerWith(J.guaranteeFine)?.includes('guarantee')) problems.push('มีเงินพอค่าปรับแต่ค้ำประกันไม่ได้');
    (J as { offerChance: number }).offerChance = saved;
    let broke = 0;
    for (let i = 0; i < 40; i++) {
      const { ctx, hero } = fresh(4000 + i);
      for (const c of Object.values(ctx.state.characters)) c.social.wealth = 0;
      ctx.state.meta.day = yearStart(ctx, 2361) + J.resolveDay;
      ctx.state.meta.junk = { year: 2360, action: 'guarantee', stake: 0 };
      hero.stress = 0;
      const line = junkNews(junkToday(ctx));
      if (!line.includes('คุก')) continue;
      broke++;
      if (line.includes('0 ตำลึง') || hero.stress <= J.guaranteeStress) problems.push('ค้ำประกันแล้วไม่มีเงินไถ่ แต่ไม่เสียอะไรเพิ่ม');
    }
    if (!broke) problems.push('ตัวตรวจค้ำประกันไม่เจอเรือเสียหายเลย');
  }
  // ผลสำเภา: ข้อความในหน้าต่างครบ และผู้สืบเห็นชื่อคนที่ลงหุ้นจริง · ไปวัดเป็นเณร → บรรทัดในบันทึก
  {
    const { ctx, hero } = fresh(85);
    const settle = () => {
      ctx.state.meta.day = yearStart(ctx, 2361) + J.resolveDay;
      ctx.state.meta.junk = { year: 2360, action: 'big', stake: 20, by: 'ปู่ทดลอง' };
      return junkToday(ctx);
    };
    const p = settle().events[0];
    const v = p && eventView(ctx, p, load('text.th.json') as Record<string, string>);
    if (!v || !/สำเภา/.test(v.text) || /[{}]/.test(v.text) || v.options.length < 1) problems.push(`หน้าต่างผลสำเภาข้อความไม่ครบ: ${v?.text}`);
    if (![...Array(20)].some(() => junkNews(settle()).includes('ปู่ทดลอง'))) problems.push('ผลสำเภาไม่บอกชื่อคนที่ลงหุ้น');
    hero.noviceUntilYear = 2365;
    const away = settle();
    if (away.events.length || !away.lines.length) problems.push('ไม่อยู่เรือนแต่ได้หน้าต่างผลสำเภา');
  }
  // ฝีวัว: หมอไม่มีเชื้อ → ปีหน้าเสนออีก · ปลูกสำเร็จหรือไม่เอา → ไม่เสนอซ้ำ
  for (let i = 0, none = 0, ok = 0; i < 60 && !(none && ok); i++) {
    const { ctx, hero } = fresh(5000 + i);
    for (const c of Object.values(ctx.state.characters)) c.inoculationOffered = true;
    ctx.state.meta.day = yearStart(ctx, 2385);
    const kid = spawnCharacter(ctx, { name: 'ทดลอง', sex: 'm', birthYear: 2380, estate: 'noble', father: hero });
    hero.social.wealth = 20;
    const p = inoculationEvent(ctx);
    if (!p) { problems.push('ไม่เสนอปลูกฝีปี 2385'); break; }
    chooseOption(ctx, p, 'cowpox');
    if (kid.hadSmallpox) ok++; else none++;
    ctx.state.meta.day = yearStart(ctx, 2386);
    if (!!inoculationEvent(ctx) === !!kid.hadSmallpox) problems.push(kid.hadSmallpox ? 'ปลูกฝีวัวสำเร็จแล้วยังเสนอซ้ำ' : 'หมอไม่มีเชื้อแล้วไม่เสนอซ้ำปีหน้า');
  }
  check('เนื้อหายุครอบ 3', problems);
  if (failed === before) console.log(`  ✓ กำแพง 2326 ขุนนาง/ไพร่คนละ event · สมโภช 2328 ข้าวกระทงเฉพาะขุนนาง · สำเภาเสียหาย ${Math.round(lossRate * 100)}% ได้คืนเฉลี่ย ${meanBack.toFixed(2)} เท่า · ค้ำประกันเสีย ${J.guaranteeFine} · ฝีวัวตั้งแต่ 2383 มีเชื้อ ${Math.round((cowOk / 199) * 100)}%`);
}

// [5h5] หลังเลิกทาสและเลิกเกณฑ์ไพร่ (docs/design-2453.md): กติกาเก่าต้องหยุด, ทหารประจำการครบ 2 ปีแล้วกลับเรือน
{
  const before = failed;
  console.log('หลังเลิกทาส:');
  const problems: string[] = [];
  const setup = (year: number, day = 0) => {
    const c = makeCtx(emptyState(78), content);
    const h = bootstrapScenario(c);
    c.state.meta.day = yearStart(c, year) + day;
    h.sex = 'm';
    h.birthDay = c.state.meta.day - yearsToDays(18) - 5;
    delete h.office;
    h.social.estate = 'phrai_som';
    h.social.wealth = 200;
    const hh = c.state.households[h.householdId!]!;
    hh.headId = h.id;
    hh.retainers = { that: 3, phrai: 4 } as never;
    return { c, h, hh };
  };
  const old = setup(2447);
  try { buyHouseholdSlave(old.c, old.h); } catch (e) { problems.push(`ปี 2447 ซื้อทาสไม่ได้: ${(e as Error).message}`); }
  const now = setup(2449);
  let refused = false;
  try { buyHouseholdSlave(now.c, now.h); } catch { refused = true; }
  if (!refused) problems.push('ปี 2449 ยังซื้อทาสได้');
  servantsYearTick(now.c, now.hh.id);
  if (now.hh.retainers!.that || now.hh.retainers!.phrai) problems.push(`ปี 2449 ยังมีทาส ${now.hh.retainers!.that} ไพร่ ${now.hh.retainers!.phrai}`);
  now.h.social.estate = 'that';
  endSlaveEstate(now.c);
  if ((now.h.social.estate as string) !== 'phrai_som') problems.push('ฐานะทาสไม่เปลี่ยนเป็นไท');
  for (let i = 0; i < 200; i++) if (spawnLocal(now.c, now.h, { sex: 'm', age: 20, distance: 'near' }).social.estate === 'that') { problems.push('ยังมีคนนอกเรือนที่เป็นทาส'); break; }
  if (draftCallEvent(old.c)) problems.push('ปี 2447 มีหมายเรียกเกณฑ์ทหาร');
  const call = draftCallEvent(now.c);
  if (!call) problems.push('ชายอายุ 18 ปี 2449 ไม่ได้หมายเรียก');
  else {
    chooseOption(now.c, call, 'volunteer');
    if (whereabouts(now.c, now.h) !== 'army') problems.push('ทหารประจำการยังอยู่เรือน');
    if (draftCallEvent(now.c)) problems.push('ถูกเรียกซ้ำ');
    now.c.state.meta.day += yearsToDays(2);
    if (!draftToday(now.c).length || whereabouts(now.c, now.h) !== 'home') problems.push('ครบ 2 ปีแล้วไม่ได้กลับเรือน');
  }
  const ab = setup(2448, 92);
  const law = prepareEvent(ab.c, 'slaves2448.abolition', { actor: ab.h.id });
  chooseOption(ab.c, law, 'free');
  if (ab.hh.retainers!.that) problems.push('ฉีกสารกรมธรรม์แล้วยังมีทาส');
  check('กติกาหลัง 2448', problems);

  // นามสกุลและทะเบียนสมรส (docs/design-2484.md)
  const late: string[] = [];
  for (const style of ['ancestor', 'place', 'district'] as const) for (let i = 0; i < 40; i++) {
    const s = setup(2456, 100);
    for (let k = 0; k <= i; k++) s.c.rng.next();
    const d = s.c.state.dynasties[s.h.dynastyId!]!;
    chooseOption(s.c, historyEventsToday(s.c).find((p) => p.def.id === 'surname2456.choose')!, style);
    if (!d.surname || d.surname.length > 10) { late.push(`นามสกุลแบบ ${style} ผิดกฎหมาย: ${d.surname}`); break; }
    const first = d.surname;
    if (takeSurname(s.c, s.h, 'district') || d.surname !== first) { late.push('จดนามสกุลซ้ำแล้วเปลี่ยนได้'); break; }
  }
  const wait = setup(2458, 200);
  if (surnameYearTick(wait.c).length) late.push('อำเภอตั้งนามสกุลให้ก่อนพ้นกำหนด');
  wait.c.state.meta.day = yearStart(wait.c, 2459);
  if (surnameYearTick(wait.c).length !== 1 || surnameYearTick(wait.c).length) late.push('พ้นกำหนดแล้วอำเภอไม่ตั้งนามสกุลให้ครั้งเดียว');
  const LAW = 'กฎหมายให้จดทะเบียนเมียได้คนเดียว';
  for (const [year, day, banned] of [[2478, 272, false], [2478, 273, true]] as const) {
    const m = setup(year, day);
    m.h.birthDay -= yearsToDays(12);
    marry(m.c, m.h, spawnCharacter(m.c, { name: 'เมีย', sex: 'f', birthYear: year - 25, estate: 'phrai_som', dynastyId: null, householdId: m.h.householdId }));
    if ((minorWifeProblem(m.c, m.h) === LAW) !== banned) late.push(`ปี ${year} วัน ${day} เรื่องเมียน้อย: ${minorWifeProblem(m.c, m.h)}`);
    m.c.state.meta.day = yearStart(m.c, 2478) + 280;
    const reg = historyEventsToday(m.c).find((p) => p.def.id === 'marriage2478.register');
    if (!reg?.instance.bindings.spouse) late.push('คนมีคู่ไม่ได้เรื่องจดทะเบียนสมรส หรือไม่ผูกคู่ครอง');
    else chooseOption(m.c, reg, 'go');
  }
  const single = setup(2478, 280);
  if (historyEventsToday(single.c).length) late.push('คนโสดได้เรื่องจดทะเบียนสมรส');
  check('นามสกุลและทะเบียนสมรส', late);
  if (failed === before) console.log('  ✓ ซื้อทาสไม่ได้ ทาสและไพร่พ้นเรือน ไม่มีคนนอกเรือนเป็นทาส ทหารครบ 2 ปีกลับเรือน');
}

// [5h4] ชั้นยุค (docs/design-eras.md): ยุคต่อกันครบช่วงเกม, เงื่อนไขปี/ยุค, สถาบันเริ่มและเลิกตรงวัน (docs/design-2453.md),
// ข้าวแจกที่ธนบุรีออกเฉพาะ 2311–2312, เลือกข้างตอนผลัดแผ่นดิน 2325 ก่อน shock (ลงกลางปี) และฝ่ายพระยาสรรค์ถูกกวาดล้าง
{
  const before = failed;
  console.log('ชั้นยุค:');
  const problems: string[] = [];
  const eras = content.eras;
  if (eras[0]!.from > 2288 || eras[eras.length - 1]!.to < END_YEAR) problems.push(`ยุคไม่ครอบคลุม 2288–${END_YEAR}`);
  for (let i = 1; i < eras.length; i++) if (eras[i]!.from !== eras[i - 1]!.to) problems.push(`ยุค ${eras[i - 1]!.id} → ${eras[i]!.id} ไม่ต่อกัน`);
  const eraIds = new Set(eras.map((e) => e.id));
  for (const d of Object.values(content.events)) {
    const conds = [...(d.trigger.requires ?? []), ...d.options.flatMap((o) => o.conditions ?? [])];
    for (const c of conds) {
      if (c.type === 'era') for (const id of c.in) if (!eraIds.has(id)) problems.push(`${d.id}: ไม่มียุค ${id}`);
      if (c.type === 'year' && ((c.max ?? Infinity) < 2288 || (c.min ?? -Infinity) > END_YEAR)) problems.push(`${d.id}: เงื่อนไขปีอยู่นอกช่วงเกม`);
    }
  }
  const ctx = makeCtx(emptyState(77), content);
  const hero = bootstrapScenario(ctx);
  hero.sex = 'm';
  const at = (year: number, day = 0) => { ctx.state.meta.day = yearStart(ctx, year) + day; };
  for (const y of [2290, 2350, 2399]) for (const id of ['slavery', 'corvee', 'sakdinaIncome'] as const) {
    at(y);
    if (!institutionActive(ctx, id)) problems.push(`${id} ไม่มีผลปี ${y} (ต้องยังไม่เลิก)`);
  }
  // วันสุดท้าย/วันแรกของแต่ละสถาบันหลัง 2400
  for (const [id, y, d, want] of [
    ['slavery', 2448, 89, true], ['slavery', 2448, 90, false], ['slavery', 2449, 0, false],
    ['corvee', 2448, 239, true], ['corvee', 2448, 240, false], ['conscription', 2448, 239, false], ['conscription', 2448, 240, true], ['conscription', 2453, 300, true],
    ['sakdinaIncome', 2434, 364, true], ['sakdinaIncome', 2435, 0, false], ['salary', 2434, 364, false], ['salary', 2435, 0, true], ['minorWives', 2478, 272, true], ['minorWives', 2478, 273, false], ['surnames', 2455, 364, false], ['surnames', 2456, 200, true],
  ] as const) {
    at(y, d);
    if (institutionActive(ctx, id) !== want) problems.push(`${id} วันที่ ${d} ปี ${y} ควรเป็น ${want}`);
  }
  at(2381); if (institutionActive(ctx, 'inoculation')) problems.push('ปลูกฝีมีก่อน 2382');
  at(2382); if (!institutionActive(ctx, 'inoculation')) problems.push('ปลูกฝีไม่มีปี 2382');
  at(2320); if (eraAt(ctx).id !== 'thonburi') problems.push(`ปี 2320 ไม่อยู่ยุคธนบุรี (${eraAt(ctx).id})`);
  const dole = content.events['thonburi.rice_dole']!;
  for (const [y, want] of [[2310, false], [2311, true], [2312, true], [2313, false]] as const) {
    at(y, 100);
    if (requirementsMet(ctx, dole, hero, { actor: hero.id }) !== want) problems.push(`ข้าวแจก ปี ${y}: ควร${want ? '' : 'ไม่'}ออก`);
  }
  // เลือกข้าง 2325: ต้องมีตำแหน่ง; event มาวันที่นัด (90) ก่อน shock (120)
  const shock = content.history.find((h) => h.tag === 'history:thonburi_succession')!;
  const sched = content.historyEvents.find((h) => h.event === 'thonburi.succession_side')!;
  if (!(sched.year === shock.year && sched.day < (shock.day ?? 0))) problems.push('event เลือกข้างไม่ได้มาก่อน shock ผลัดแผ่นดิน');
  at(2325, sched.day);
  hero.birthDay = ctx.state.meta.day - yearsToDays(30);
  if (historyEventsToday(ctx).some((p) => p.def.id === 'thonburi.succession_side')) problems.push('คนไม่มีตำแหน่งได้ event เลือกข้าง');
  applyCareer(ctx, hero, 'enter_dept', 'patrol');
  const side = historyEventsToday(ctx).find((p) => p.def.id === 'thonburi.succession_side');
  if (!side) problems.push('ข้าราชการไม่ได้ event เลือกข้างปี 2325');
  else chooseOption(ctx, side, 'san');
  const dyn = ctx.state.dynasties[hero.dynastyId!]!;
  if (dyn.faction !== 'faction:phraya_san') problems.push(`เลือกฝ่ายพระยาสรรค์แล้วตระกูลไม่เป็นฝ่ายนั้น (${dyn.faction})`);
  // shock ลงวันที่ 120 ผ่าน advanceDay (ลงกลางปี) — กวาดล้างตามโอกาส ทอยหลายรอบให้เห็นผล
  let purged = 0;
  const N = 40;
  for (let i = 0; i < N; i++) {
    hero.social.wealth = 100;
    hero.social.title ??= 'หมื่นทดสอบ';
    dyn.faction = 'faction:phraya_san';
    at(2325, (shock.day ?? 0) - 1);
    const sigs = advanceDay(ctx);
    if (i === 0 && !sigs.some((g) => g.type === 'log' && g.kind === 'history')) problems.push('shock ผลัดแผ่นดินไม่ลงกลางปีผ่าน advanceDay');
    if (hero.social.wealth <= 20) purged++;
    if (!isAlive(hero)) break;
  }
  if (purged < N * 0.4 || purged > N * 0.95) problems.push(`ฝ่ายพระยาสรรค์ถูกกวาดล้าง ${purged}/${N} (ควรราว 70%)`);
  // ข้อความของ event ยุคธนบุรีครบ ไม่มีตัวแปรค้าง
  const text = load('text.th.json') as Record<string, string>;
  at(2311, 100);
  for (const id of ['thonburi.rice_dole', 'thonburi.succession_side']) {
    const v = eventView(ctx, prepareEvent(ctx, id, { actor: hero.id }), text);
    if (v.title === id || !v.text || /[{}]/.test(v.text) || v.options.some((o) => !o.text || /[{}]|^event\./.test(o.text))) problems.push(`${id}: ข้อความไม่ครบ`);
  }
  check('ชั้นยุค', problems);
  if (failed === before) console.log(`  ✓ ${eras.length} ยุคต่อกัน · เงื่อนไขปี/ยุค · สถาบันยังเปิด · ข้าวแจกเฉพาะ 2311–2312 · เลือกข้างก่อน shock · ฝ่ายพระยาสรรค์ถูกกวาดล้าง ${purged}/${N}`);
}

// [5h4d0] ราชการระหว่างไปทัพ: world.ts ไม่ส่ง event ราชการ → ห้ามนับความผิดหรือบอกว่าเพื่อนฝากฝังโดยไม่มีเรื่องให้เห็น
{
  const before = failed;
  console.log('ราชการระหว่างไปทัพ:');
  const problems: string[] = [];
  let homeVouched = 0;
  const setup = (seed: number, office: boolean, mode: 'serve' | 'pay') => {
    const ctx = makeCtx(emptyState(seed), content);
    const hero = bootstrapScenario(ctx);
    hero.sex = 'm'; hero.social.estate = 'noble'; delete hero.office; hero.social.wealth = 500;
    ctx.state.meta.day = yearStart(ctx, 2328) + 335;
    hero.birthDay = ctx.state.meta.day - yearsToDays(30);
    if (office) applyCareer(ctx, hero, 'enter_dept', 'patrol');
    chooseOption(ctx, prepareEvent(ctx, 'war2328.levy', { actor: hero.id }), mode);
    ctx.state.meta.day = yearStart(ctx, 2329);
    return { ctx, hero };
  };
  for (let i = 0; i < 40; i++) {
    const { ctx, hero } = setup(6000 + i, true, 'serve');
    hero.office!.favor = -0.9;
    if (!atWar(ctx, hero)) { problems.push('ตัวตรวจ: ไม่ได้อยู่ในทัพ'); break; }
    const r = careerYearTick(ctx);
    if (hero.offences || r.events.length) problems.push('นับความผิดระหว่างไปทัพ');
    ctx.state.meta.day = yearStart(ctx, 2330);
    const back = careerYearTick(ctx);
    if (hero.offences !== 1 || back.events.length !== 1) problems.push('กลับจากทัพแล้วไม่ได้ชำระความที่ค้าง');
    for (const mode of ['serve', 'pay'] as const) {
      const s = setup(6100 + i, false, mode);
      for (let k = 0; k < 60 && !nobleFriend(s.ctx, s.hero); k++) {
        const f = spawnLocal(s.ctx, s.hero, { sex: 'm', age: 30, distance: 'near' });
        setRelation(s.ctx, s.hero.id, f.id, 'friend', 0.9);
        setRelation(s.ctx, f.id, s.hero.id, 'friend', 0.9);
      }
      const t = careerYearTick(s.ctx);
      const vouched = t.lines.some((l) => l.includes('ช่วยฝากฝัง'));
      if (mode === 'serve' && (vouched || t.events.length)) problems.push('ไปทัพอยู่แต่บันทึกว่าเพื่อนฝากฝัง');
      if (mode === 'pay' && vouched) homeVouched++;
    }
  }
  if (!homeVouched) problems.push('อยู่บ้านแล้วเพื่อนไม่เคยฝากฝังเลย — ตัวตรวจไม่ได้ตรวจอะไร');
  check('ราชการระหว่างไปทัพ', problems);
  if (failed === before) console.log(`  ✓ ไปทัพ 40 seed ไม่นับความผิด กลับมาแล้วชำระความ · ไม่มีบรรทัดฝากฝังลอยๆ (อยู่บ้านได้ ${homeVouched}/40)`);
}

// [5h4d] ไปทัพเองไม่อยู่บ้าน (BACKLOG 2026-11-07 → PLAN ข้อ 5): ตั้งแต่รับหมายว่าไปเองจนศึกจบ ไม่มี event งานบ้าน งานวัด ทาบทาม เฝ้าไข้
//  เทียบกับเรือนที่จ่ายแทน (อยู่บ้าน) ในช่วงวันเดียวกัน — ต้องมี event บ้านเกิดบ้าง ไม่งั้นตัวตรวจนี้ไม่ได้ตรวจอะไร
{
  const before = failed;
  console.log('ไปทัพเองไม่อยู่บ้าน:');
  const problems: string[] = [];
  const end = content.historyEvents.find((h) => h.resolve === 'nine_armies')!;
  const run = (seed: number, mode: 'serve' | 'pay') => {
    const ctx = makeCtx(emptyState(seed), content);
    const hero = bootstrapScenario(ctx);
    hero.sex = 'm';
    hero.social.wealth = 500;
    ctx.state.meta.day = yearStart(ctx, 2328) + 335;
    hero.birthDay = ctx.state.meta.day - yearsToDays(25);
    chooseOption(ctx, prepareEvent(ctx, 'war2328.levy', { actor: hero.id }), mode);
    const home: string[] = [];
    let awayDays = 0;
    const last = yearStart(ctx, end.year) + end.day;
    while (ctx.state.meta.day < last - 1 && isAlive(hero) && ctx.state.meta.playerCharacterId === hero.id) {
      const sigs = advanceDay(ctx);
      checkWhereabouts(ctx, sigs);
      if (atWar(ctx, hero)) awayDays++;
      for (const s of sigs) {
        if (s.type !== 'event' && s.type !== 'habit') continue;
        const id = s.prepared.def.id;
        if (!/^(war2328\.|body\.)/.test(id) && !s.prepared.def.trigger.at?.includes('army')) home.push(id);
      }
    }
    // วันศึกจบแล้วต้องกลับบ้าน
    ctx.state.meta.day = last;
    const back = !atWar(ctx, hero);
    return { home, awayDays, back };
  };
  let leak: string[] = [];
  let stayHome = 0;
  for (let i = 0; i < 40; i++) {
    const a = run(700 + i, 'serve');
    leak.push(...a.home);
    if (a.awayDays === 0) problems.push(`seed ${700 + i}: ไปเองแล้วไม่นับว่าอยู่ในทัพ`);
    if (!a.back) problems.push(`seed ${700 + i}: ศึกจบแล้วยังนับว่าอยู่ในทัพ`);
    stayHome += run(700 + i, 'pay').home.length;
  }
  leak = [...new Set(leak)];
  if (leak.length) problems.push(`ไปทัพอยู่แต่ได้ event ที่บ้าน: ${leak.join(', ')}`);
  if (stayHome === 0) problems.push('เรือนที่จ่ายแทนไม่ได้ event บ้านเลยในช่วงนี้ — ตัวตรวจไม่ได้ตรวจอะไร');
  check('ไปทัพเองไม่อยู่บ้าน', problems);
  if (failed === before) console.log(`  ✓ ไปทัพ 40 seed ไม่มี event บ้าน · อยู่บ้าน (จ่ายแทน) ช่วงเดียวกันได้ ${stayHome} เรื่อง · ศึกจบแล้วกลับบ้าน`);
}

// [5h4e] ผัวอยู่ในทัพวันทอยตั้งครรภ์ (1 ม.ค.) → เมียไม่ตั้งครรภ์ปีนั้น — ไปเองและส่งไปแทน · เรือนที่จ่ายแทนยังตั้งครรภ์ตามปกติ
{
  const before = failed;
  console.log('เมียไม่ตั้งครรภ์ระหว่างผัวไปทัพ:');
  const problems: string[] = [];
  const N = 300;
  const trial = (seed: number, mode: 'serve' | 'pay' | 'sent') => {
    const ctx = makeCtx(emptyState(seed), content);
    const hero = bootstrapScenario(ctx);
    hero.sex = 'm';
    hero.social.wealth = 500;
    ctx.state.meta.day = yearStart(ctx, 2328) + 335;
    hero.birthDay = ctx.state.meta.day - yearsToDays(28);
    for (const w of livingWives(ctx, hero)) markDead(ctx, w, 'situation:illness');
    const wife = spawnCharacter(ctx, { name: 'เมีย', sex: 'f', birthYear: 2306, estate: hero.social.estate, dynastyId: null, householdId: null });
    marry(ctx, hero, wife, ctx.state.meta.day - yearsToDays(3));
    hero.marriedDay = ctx.state.meta.day - yearsToDays(3); // marry() ไม่ตั้งวันแต่ง (applyMarriageStep ตั้ง)
    if (mode === 'sent') ctx.state.meta.campaigns = { nine_armies: { mode: 'send', soldier: hero.id } }; // ผัวเป็นคนที่ถูกส่งไปแทน (ทางเดียวกับลูก/ญาติ)
    else chooseOption(ctx, prepareEvent(ctx, 'war2328.levy', { actor: hero.id }), mode);
    ctx.state.meta.day = yearStart(ctx, 2329) - 1;
    advanceDay(ctx); // 1 ม.ค. 2329 — วันทอยตั้งครรภ์ ศึกยังไม่จบ (จบวันที่ 47)
    return wife.pregnancy?.memberId === hero.id;
  };
  const count = (mode: 'serve' | 'pay' | 'sent') => Array.from({ length: N }, (_, i) => trial(900 + i, mode)).filter(Boolean).length;
  const serve = count('serve');
  const sent = count('sent');
  const pay = count('pay');
  if (serve > 0) problems.push(`ผัวไปทัพเองแต่เมียตั้งครรภ์ ${serve}/${N}`);
  if (sent > 0) problems.push(`ผัวถูกส่งไปแทนแต่เมียตั้งครรภ์ ${sent}/${N}`);
  if (pay < N * 0.2) problems.push(`เรือนที่จ่ายแทนตั้งครรภ์แค่ ${pay}/${N} (ควรราว 35%) — ตัวตรวจไม่ได้ตรวจอะไร`);
  check('เมียไม่ตั้งครรภ์ระหว่างผัวไปทัพ', problems);
  if (failed === before) console.log(`  ✓ ไปเอง ${serve}/${N} · ถูกส่งไปแทน ${sent}/${N} · จ่ายแทน (อยู่บ้าน) ${pay}/${N}`);
}

// [5h4g] เณรอยู่วัด (ผู้ใช้ลองเล่น 2026-11-07 → PLAN ข้อ 5): ระหว่างเป็นเณรไม่มีงานบ้าน เทศกาล ไปเที่ยว เรื่องสุ่มในเรือน · สึกแล้วกลับมามีตามปกติ
//  เทียบกับเด็กคนเดียวกันที่ไม่ได้เป็นเณร — ต้องมี event บ้านเกิดบ้าง ไม่งั้นตัวตรวจนี้ไม่ได้ตรวจอะไร
{
  const before = failed;
  console.log('เณรอยู่วัด:');
  const problems: string[] = [];
  const W = content.balance.world;
  const run = (seed: number, novice: boolean) => {
    const ctx = makeCtx(emptyState(seed), content);
    const hero = bootstrapScenario(ctx);
    hero.sex = 'm';
    ctx.state.meta.day = yearStart(ctx, 2340);
    hero.birthDay = ctx.state.meta.day - yearsToDays(9) - 100;
    if (novice) hero.noviceUntilYear = 2340 + W.noviceYears;
    const during: string[] = [];
    let after = 0;
    let disrobed = 0;
    let wrongSpan = 0;
    while (ctx.state.meta.day < yearStart(ctx, 2340 + W.noviceYears + 2) && isAlive(hero) && ctx.state.meta.playerCharacterId === hero.id) {
      const sigs = advanceDay(ctx);
      checkWhereabouts(ctx, sigs);
      const inWindow = ctx.state.meta.day < yearStart(ctx, 2340 + W.noviceYears);
      if (novice && isNovice(ctx, hero) !== inWindow) wrongSpan++;
      for (const s of sigs) {
        if (s.type === 'log' && s.line === `${hero.name}สึกจากเณรกลับมาอยู่เรือน`) disrobed++;
        if (s.type !== 'event' && s.type !== 'habit') continue;
        if (inWindow) during.push(s.prepared.def.id);
        else after++;
      }
    }
    return { during, after, disrobed, wrongSpan, lived: isAlive(hero) && ctx.state.meta.playerCharacterId === hero.id };
  };
  const leak = new Set<string>();
  let back = 0;
  let control = 0;
  let atTempleEvents = 0;
  for (let i = 0; i < 30; i++) {
    const n = run(1500 + i, true);
    // ที่ยังเกิดได้: ป่วย/บาดเจ็บของตัวเอง และงานศพคนในตระกูล (เณรกลับมาร่วมงานศพได้) — ที่เหลือคือรั่ว
    for (const id of n.during) if (!/^(body\.|family\.death$|novice\.|pali\.)/.test(id)) leak.add(id);
    atTempleEvents += n.during.filter((id) => id.startsWith('novice.')).length;
    if (n.wrongSpan) problems.push(`seed ${1500 + i}: isNovice ไม่ตรงช่วงปีที่เป็นเณร ${n.wrongSpan} วัน`);
    if (n.lived && n.disrobed !== 1) problems.push(`seed ${1500 + i}: บรรทัดสึกจากเณรออก ${n.disrobed} ครั้ง (ควร 1)`); // เด็กตายก่อนสึก (ไข้ ฯลฯ) ไม่นับ
    back += n.after;
    const c = run(1500 + i, false);
    control += c.during.length;
    if ([...c.during].some((id) => id.startsWith('novice.') && id !== 'novice.send')) problems.push(`seed ${1500 + i}: ไม่ได้เป็นเณรแต่ได้ event เณร`);
  }
  if (leak.size) problems.push(`เป็นเณรอยู่แต่ได้ event ที่บ้าน: ${[...leak].join(', ')}`);
  if (back === 0) problems.push('สึกแล้วไม่กลับมามี event ที่บ้านเลย');
  if (atTempleEvents < 30) problems.push(`ช่วงเป็นเณรได้ event เณรแค่ ${atTempleEvents} เรื่องใน 30 seed`);
  // ขอลาสึกก่อนกำหนด → ไม่เป็นเณรทันที ไม่มีบรรทัดสึกซ้ำตอนปีใหม่
  {
    const ctx = makeCtx(emptyState(11), content);
    const hero = bootstrapScenario(ctx);
    hero.sex = 'm';
    ctx.state.meta.day = yearStart(ctx, 2340) + 100;
    hero.birthDay = ctx.state.meta.day - yearsToDays(9);
    hero.noviceUntilYear = 2340 + W.noviceYears;
    const cg = hero.caregiverIds.map((id) => ctx.state.characters[id]).find(isAlive);
    if (!cg) problems.push('ตัวตรวจลาสึก: ไม่มีคนเลี้ยง');
    else {
      const p = prepareEvent(ctx, 'novice.food', { actor: hero.id, caregiver: cg.id });
      const r = chooseOption(ctx, p, 'go_home');
      if (isNovice(ctx, hero) || !r.notes.some((l) => l.includes('ลาสึก'))) problems.push('ขอลาสึกแล้วยังเป็นเณร/ไม่มีบรรทัดบอก');
      if (!eventView(ctx, p, load('text.th.json') as Record<string, string>).text) problems.push('ข้อความ novice.food ว่าง');
    }
  }
  if (control === 0) problems.push('เด็กที่ไม่ได้เป็นเณรไม่ได้ event เลยในช่วงเดียวกัน — ตัวตรวจไม่ได้ตรวจอะไร');
  // เข้าเป็นเณรตอน 8 ขวบ: ตั้งปีสึก นับว่าโกนจุกแล้ว · ลูกที่เป็นเณรไม่ตามผู้ใหญ่ไปงานบุญ
  {
    const ctx = makeCtx(emptyState(9), content);
    const dad = bootstrapScenario(ctx);
    ctx.state.meta.day = yearStart(ctx, 2340);
    const boy = spawnCharacter(ctx, { name: 'เณรน้อย', sex: 'm', birthYear: 2332, estate: dad.social.estate, father: dad.sex === 'm' ? dad : undefined, mother: dad.sex === 'f' ? dad : undefined });
    const was = companions(ctx, dad).child === boy.id;
    ctx.state.meta.day = yearStart(ctx, 2340) + 92;
    const ask = noviceSendEvent(ctx);
    if (ask?.def.id !== 'novice.send_child') problems.push('ลูกชายวัยแปดขวบ ไม่ได้ถามเรื่องส่งไปวัด');
    else chooseOption(ctx, ask, 'near');
    if (boy.noviceUntilYear !== 2340 + W.noviceYears || boy.topknotCutYear === undefined) problems.push(`เข้าเป็นเณรแล้วไม่ตั้งปีสึก/ไม่นับว่าโกนจุก (${boy.noviceUntilYear}, ${boy.topknotCutYear})`);
    if (!was) problems.push('ก่อนเป็นเณร ลูกไม่ได้ตามไปงานบุญ — ตัวตรวจไม่ได้ตรวจอะไร');
    if (companions(ctx, dad).child === boy.id) problems.push('ลูกที่เป็นเณรยังตามพ่อแม่ไปงานบุญ');
  }
  check('เณรอยู่วัด', problems);
  if (failed === before) console.log(`  ✓ เป็นเณร ${W.noviceYears} ปี 30 seed ไม่มีงานบ้าน/เทศกาล/เรื่องสุ่มในเรือน ได้เรื่องที่วัด ${atTempleEvents} เรื่อง (เด็กไม่ได้เป็นเณรช่วงเดียวกัน ${control} เรื่อง) · ลาสึกก่อนกำหนดได้ · สึกแล้วมี ${back} เรื่อง · ลูกเณรไม่ตามไปงานบุญ`);
}

// [5h4h] ที่อยู่ตอนนี้ (PLAN ข้อ 5b): ทุก event ที่ส่งถึงผู้เล่นใน [1] [5h4d] [5h4g] เกิดในที่ที่ actor อยู่ตาม trigger.at
//  ต้องมี event ที่เกิดตอนอยู่ในทัพและที่วัดบ้าง ไม่งั้นตัวตรวจนี้ไม่ได้ตรวจอะไร
{
  const before = failed;
  console.log('event เกิดตรงที่อยู่:');
  const problems: string[] = [];
  if (misplaced.size) problems.push(`เกิดผิดที่: ${[...misplaced].map(([k, n]) => `${k} ×${n}`).join(', ')}`);
  if (!awayEvents.army || !awayEvents.temple) problems.push(`ไม่มี event ตอนอยู่ในทัพ (${awayEvents.army}) หรือที่วัด (${awayEvents.temple}) — ตัวตรวจไม่ได้ตรวจอะไร`);
  for (const def of Object.values(content.events)) {
    for (const w of def.trigger.at ?? []) if (!['home', 'army', 'temple'].includes(w)) problems.push(`${def.id}: trigger.at ไม่รู้จัก "${w}"`);
  }
  check('event เกิดตรงที่อยู่', problems);
  if (failed === before) console.log(`  ✓ ทุก event อยู่ในที่ที่เกิดได้ · ตอนอยู่ในทัพ ${awayEvents.army} เรื่อง · ที่วัด ${awayEvents.temple} เรื่อง`);
}

// [5h4f] ขบวนเรือหลวงเดือน 12 (docs/design-barge-procession.md, PLAN ข้อ 15): ปีที่มี/งด · หมายฝีพายเฉพาะไพร่ชาย · ปีละเรื่องเดียวตามฐานะ · ข้อความครบ · โอกาสตามที่ตั้ง
{
  const before = failed;
  console.log('ขบวนเรือหลวงเดือน 12:');
  const problems: string[] = [];
  const text = load('text.th.json') as Record<string, string>;
  const B = content.balance.barge;
  const probe = makeCtx(emptyState(1), content);
  for (const y of [2308, 2315, 2324, 2328, 2329, 2335, 2336, 2376, 2453, 2460, 2475, 2489]) if (bargeYear(probe, y)) problems.push(`ปี ${y} ไม่ควรมีขบวน`);
  for (const y of [2290, 2300, 2325, 2340, 2399, 2452]) if (!bargeYear(probe, y)) problems.push(`ปี ${y} ควรมีขบวน`);
  const findDay = (ctx: Ctx, year: number, month: number, waxing: boolean, d: number) => {
    for (let day = yearStart(ctx, year); day < yearStart(ctx, year + 1); day++) {
      const l = lunarOf(ctx, day);
      if (l.month === month && l.waxing === waxing && l.phaseDay === d) return day;
    }
    return -1;
  };
  const setup = (seed: number, opts: { sex?: 'm' | 'f'; age?: number; office?: boolean; noble?: boolean } = {}) => {
    const ctx = makeCtx(emptyState(seed), content);
    const hero = bootstrapScenario(ctx);
    hero.sex = opts.sex ?? 'm';
    hero.social.wealth = 50;
    ctx.state.meta.day = yearStart(ctx, 2340);
    homesInCapital(ctx);
    hero.social.estate = opts.noble ? 'noble' : 'phrai_luang';
    hero.birthDay = ctx.state.meta.day - yearsToDays(opts.age ?? 25);
    if (opts.office) applyCareer(ctx, hero, 'enter_dept', 'patrol');
    const levy = findDay(ctx, 2340, B.levyMonth, false, B.levyDay);
    const proc = findDay(ctx, 2340, B.month, true, B.day);
    return { ctx, hero, levy, proc };
  };
  const at = (ctx: Ctx, day: number) => { ctx.state.meta.day = day; return bargeToday(ctx); };
  const viewOk = (ctx: Ctx, p: PreparedEvent) => {
    const v = eventView(ctx, p, text);
    return v.title !== p.def.id && !!v.text && !/[{}]/.test(v.text) && v.options.every((o) => !!o.text && !/[{}]|^(event|risk|outcome)\./.test(o.text));
  };
  {
    const s = setup(5);
    if (s.levy < 0 || s.proc < 0 || s.levy >= s.proc) problems.push(`วันหมาย/วันขบวนผิด (${s.levy}, ${s.proc})`);
  }
  // หมายฝีพาย: ไพร่ชายราว levyChance · หญิงและขุนนางไม่ได้
  let levied = 0;
  let female = 0;
  let officialLevy = 0;
  let nobleLevy = 0;
  for (let i = 0; i < 200; i++) {
    const m = setup(1000 + i);
    if (at(m.ctx, m.levy).events.some((e) => e.event === 'barge.levy')) levied++;
    const f = setup(1000 + i, { sex: 'f' });
    if (at(f.ctx, f.levy).events.length) female++;
    const o = setup(1000 + i, { office: true });
    if (at(o.ctx, o.levy).events.length) officialLevy++;
    const n = setup(1000 + i, { noble: true });
    if (at(n.ctx, n.levy).events.length) nobleLevy++;
  }
  if (Math.abs(levied / 200 - B.levyChance) > 0.1) problems.push(`ได้หมายฝีพาย ${levied}/200 (ควรราว ${B.levyChance * 100}%)`);
  if (nobleLevy) problems.push(`ลูกขุนนางที่ไม่มีตำแหน่งได้หมายฝีพาย ${nobleLevy}`);
  if (female || officialLevy) problems.push(`หญิงได้หมาย ${female} · ขุนนางได้หมาย ${officialLevy}`);
  // วันขบวน: ปีละเรื่องเดียวตามฐานะ + ข้อความครบ
  const kinds = new Map<string, number>();
  let multi = 0;
  let badText = 0;
  for (let i = 0; i < 120; i++) {
    const mode = (['official', 'rower', 'other'] as const)[i % 3];
    const s = setup(2000 + i, { office: mode === 'official' });
    if (mode === 'rower') {
      s.ctx.state.meta.day = s.levy;
      chooseOption(s.ctx, prepareEvent(s.ctx, 'barge.levy', { actor: s.hero.id }), 'serve');
    }
    const r = at(s.ctx, s.proc);
    if (r.events.length > 1) multi++;
    for (const e of r.events) {
      kinds.set(`${mode}:${e.event}`, (kinds.get(`${mode}:${e.event}`) ?? 0) + 1);
      if (!viewOk(s.ctx, prepareEvent(s.ctx, e.event, e.bindings, e.vars))) badText++;
    }
  }
  if (multi) problems.push(`วันขบวนได้หลายเรื่องพร้อมกัน ${multi} ครั้ง`);
  if (badText) problems.push(`ข้อความ event ขบวนไม่ครบ ${badText} ครั้ง`);
  if (!kinds.get('official:barge.official')) problems.push('ขุนนางไม่ได้หมายเข้ากระบวน');
  if (!kinds.get('rower:barge.rowing')) problems.push('ไพร่ที่ไปพายเองไม่ได้ event พายเรือ');
  if (!kinds.get('other:festival.barge_watch')) problems.push('คนทั่วไปไม่ได้ไปดูกระบวน');
  if ([...kinds.keys()].some((k) => (k.startsWith('official:') && k !== 'official:barge.official') || (k.startsWith('rower:') && k !== 'rower:barge.rowing'))) problems.push(`ได้เรื่องผิดฐานะ: ${[...kinds.keys()].join(', ')}`);
  // ปีงดไม่มีอะไรเลย
  {
    const s = setup(77);
    s.ctx.state.meta.day = yearStart(s.ctx, 2315);
    const proc = findDay(s.ctx, 2315, B.month, true, B.day);
    if (at(s.ctx, proc).events.length) problems.push('ปี 2315 (ธนบุรี) มีขบวน');
  }
  // คนหัวเรือ: พูดจา 40 + เคยพายแล้วขอได้ · ขอแล้วปีหลังได้ตัวเลือกนั่งหัวเรือ (ติดตัว)
  {
    const s = setup(88);
    s.hero.skills.speech = 45;
    const opts = () => prepareEvent(s.ctx, 'barge.rowing', { actor: s.hero.id }).options.map((o) => o.id);
    if (opts().includes('ask_lead')) problems.push('ยังไม่เคยพายแต่เห็นตัวเลือกขอนั่งหัวเรือ');
    chooseOption(s.ctx, prepareEvent(s.ctx, 'barge.rowing', { actor: s.hero.id }), 'steady');
    if (!opts().includes('ask_lead')) problems.push('เคยพายแล้ว พูดจา 45 แต่ไม่เห็นตัวเลือกขอนั่งหัวเรือ');
    chooseOption(s.ctx, prepareEvent(s.ctx, 'barge.rowing', { actor: s.hero.id }), 'ask_lead');
    const after = opts();
    if (after.includes('ask_lead') || !after.includes('lead_he')) problems.push(`ขอนั่งหัวเรือแล้วปีหลังไม่ได้ตัวเลือกคนหัวเรือ (${after.join(',')})`);
  }
  // หลบถูกจับราว 25% · ขุนนางประหยัดเรือตามไม่ทันราว 30%
  let caught = 0;
  let late = 0;
  for (let i = 0; i < 200; i++) {
    const s = setup(3000 + i);
    s.ctx.state.meta.day = s.levy;
    const w0 = s.hero.social.wealth;
    chooseOption(s.ctx, prepareEvent(s.ctx, 'barge.levy', { actor: s.hero.id }), 'dodge');
    if (s.hero.social.wealth < w0) caught++;
    const o = setup(3000 + i, { office: true });
    o.ctx.state.meta.day = o.proc;
    const f0 = o.hero.office?.favor ?? 0;
    chooseOption(o.ctx, prepareEvent(o.ctx, 'barge.official', { actor: o.hero.id }, { boat: 'x' } as never), 'frugal');
    if ((o.hero.office?.favor ?? 0) < f0) late++;
  }
  if (caught < 30 || caught > 75) problems.push(`หลบหมายฝีพายถูกจับ ${caught}/200 (ควรราว 25%)`);
  if (late < 40 || late > 85) problems.push(`ขุนนางประหยัดแล้วเรือตามไม่ทัน ${late}/200 (ควรราว 30%)`);
  check('ขบวนเรือหลวงเดือน 12', problems);
  if (failed === before) console.log(`  ✓ งด 2308–2324 และปีศึก · หมายฝีพาย ${levied}/200 (หญิง/ขุนนางไม่ได้) · ปีละเรื่องตามฐานะ ข้อความครบ · คนหัวเรือติดตัว · หลบถูกจับ ${caught}/200 · ประหยัดตามไม่ทัน ${late}/200`);
}

// [5h4c] ข้าหลวงเดิม 2367 (docs/design-eras.md หัวข้อ 7b): มาหลัง shock ผลัดแผ่นดิน · เฉพาะผู้มีตำแหน่ง · ฝากตัวเลื่อนขั้นราว 45% · ข้อความครบ
{
  const before = failed;
  console.log('ข้าหลวงเดิม 2367:');
  const problems: string[] = [];
  const text = load('text.th.json') as Record<string, string>;
  const sched = content.historyEvents.find((h) => h.event === 'rama3.old_retainers')!;
  const shock = content.history.find((h) => h.tag === 'history:rama3_accession')!;
  if (!(sched.year === shock.year && sched.day > (shock.day ?? 0))) problems.push('ข้าหลวงเดิมไม่ได้มาหลังผลัดแผ่นดิน 2367');
  const setup = (seed: number) => {
    const ctx = makeCtx(emptyState(seed), content);
    const hero = bootstrapScenario(ctx);
    hero.sex = 'm';
    ctx.state.meta.day = yearStart(ctx, 2367) + sched.day;
    hero.birthDay = ctx.state.meta.day - yearsToDays(30);
    const find = () => historyEventsToday(ctx).find((p) => p.def.id === 'rama3.old_retainers');
    return { ctx, hero, find };
  };
  {
    const { ctx, hero, find } = setup(43);
    if (find()) problems.push('คนไม่มีตำแหน่งได้ event ข้าหลวงเดิม');
    applyCareer(ctx, hero, 'enter_dept', 'patrol');
    const p = find();
    if (!p) problems.push('ผู้มีตำแหน่งไม่ได้ event ข้าหลวงเดิม');
    else {
      const v = eventView(ctx, p, text);
      if (v.title === p.def.id || !v.text || /[{}]/.test(v.text) || v.options.some((o) => !o.text || /[{}]|^(event|risk|outcome)\./.test(o.text))) problems.push('ข้าหลวงเดิม: ข้อความไม่ครบ');
    }
  }
  let promoted = 0;
  for (let i = 0; i < 60; i++) {
    const s = setup(400 + i);
    applyCareer(s.ctx, s.hero, 'enter_dept', 'patrol');
    s.hero.social.wealth = 10;
    const rank = officeRank(s.ctx, s.hero) ?? 0;
    const q = s.find();
    if (!q) continue;
    chooseOption(s.ctx, q, 'patron');
    if ((officeRank(s.ctx, s.hero) ?? 0) > rank) promoted++;
  }
  if (promoted < 15 || promoted > 42) problems.push(`ฝากตัวกับข้าหลวงเดิมเลื่อนขั้น ${promoted}/60 (ควรราว 45%)`);
  check('ข้าหลวงเดิม 2367', problems);
  if (failed === before) console.log(`  ✓ มาหลังผลัดแผ่นดิน · เฉพาะผู้มีตำแหน่ง · ฝากตัวเลื่อน ${promoted}/60 · ข้อความครบ`);
}

// [5h5] ถูกกวาดต้อนไปพม่าไม่มีงานศพ (ยังไม่ตาย) แต่ทรัพย์ยังตกแก่ญาติ — คนตายตามปกติยังมีงานศพ
{
  const before = failed;
  console.log('ผู้ถูกกวาดต้อน:');
  const problems: string[] = [];
  const ctx = makeCtx(emptyState(31), content);
  const hero = bootstrapScenario(ctx);
  const mk = (name: string) => spawnCharacter(ctx, { name, sex: 'm', birthYear: 2270, estate: 'noble', dynastyId: hero.dynastyId, householdId: hero.householdId });
  const taken = mk('ถูกต้อน'); taken.social.wealth = 50;
  const dead = mk('ตายปกติ'); dead.social.wealth = 50;
  markDead(ctx, taken, CAPTIVE_TAG);
  markDead(ctx, dead, 'situation:illness');
  const a = settleDeath(ctx, taken).lines, b = settleDeath(ctx, dead).lines;
  if (a.some((l) => l.includes('งานศพ'))) problems.push(`จัดงานศพให้คนที่ถูกกวาดต้อน: ${a.join(' / ')}`);
  if (!b.some((l) => l.includes('งานศพ'))) problems.push('คนตายปกติไม่มีงานศพ');
  check('ผู้ถูกกวาดต้อน', problems);
  if (failed === before) console.log('  ✓ ไม่มีงานศพให้คนที่ถูกกวาดต้อน · คนตายปกติยังมีงานศพ');
}

// [5i] ผู้เล่นรู้สึกหนักใจเอง: ญาติใกล้ชิดตาย (ยิ่งรักยิ่งหนัก) เมียที่ไม่รักแล้ว และเหตุการณ์บ้านเมือง
{
  const before = failed;
  console.log('ความหนักใจของผู้เล่น:');
  const ctx = makeCtx(emptyState(47), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day += yearsToDays(20);
  hero.sex = 'm';
  hero.personality.neuroticism = 0.5;
  const problems: string[] = [];
  const mk = (name: string) => spawnCharacter(ctx, { name, sex: 'f', birthYear: yearOf(ctx, S.meta.day) - 22, estate: 'noble', dynastyId: null, householdId: hero.householdId });
  const wife = mk('เมียรัก');
  marry(ctx, hero, wife);
  const rested = () => { hero.stress = 0; setRelation(ctx, wife.id, hero.id, 'affection', 0.6); };
  const tick = () => { hero.stress = 0; kinYearTick(ctx); return hero.stress; };

  // ปกติไม่มีเรื่องหนักใจ (ลงมาอยู่ที่ระดับพักของนิสัย ไม่เกิน 0.1)
  rested();
  const calm = tick();
  if (calm > 0.1) problems.push(`ไม่มีเรื่องอะไรแต่หนักใจ ${calm.toFixed(2)}`);
  // เมียไม่รัก → หนักใจขึ้น
  setRelation(ctx, wife.id, hero.id, 'affection', 0.1);
  const cold = tick();
  if (cold <= calm) problems.push(`เมียไม่รักแล้วแต่หนักใจไม่ขึ้น (${calm.toFixed(3)} → ${cold.toFixed(3)})`);
  // คนใกล้ชิดตาย: ยิ่งรักยิ่งหนัก
  const lose = (aff: number) => {
    const w = mk(`เมีย${aff}`);
    marry(ctx, hero, w);
    setRelation(ctx, hero.id, w.id, 'affection', aff);
    markDead(ctx, w, 'tag:test' as never);
    return tick();
  };
  setRelation(ctx, wife.id, hero.id, 'affection', 0.6);
  const loveless = lose(0.1);
  const loved = lose(0.9);
  if (!(loved > loveless + 0.05)) problems.push(`ยิ่งรักยิ่งต้องหนักกว่า แต่ ${loveless.toFixed(2)} vs ${loved.toFixed(2)}`);
  // เหตุการณ์บ้านเมือง (โรคระบาด) ทำให้หนักใจ
  rested();
  hero.stress = 0;
  applyHistoricalShocks(ctx, 2365); // 2363/2392 ลามตามแผนที่ ดู [5l2]
  if (isAlive(hero) && hero.stress <= 0) problems.push('โรคระบาดผ่านไปแต่ผู้เล่นไม่หนักใจเลย');
  check('ความหนักใจของผู้เล่น', problems);
  if (failed === before) console.log('  ✓ ปกติใจเบา · เมียไม่รักทำให้หนักใจ · คนที่รักตายหนักกว่า · โรคระบาดทำให้หนักใจ');
}

// [6] การจัดการเรือน วิชาความชำนาญ และมรดกตระกูล
{
  const before = failed;
  console.log('จัดการเรือน วิชาความชำนาญ และมรดกตระกูล:');
  const problems: string[] = [];
  const ctx = makeCtx(emptyState(9010), content);
  const hero = bootstrapScenario(ctx);
  const S = ctx.state;
  S.meta.day += yearsToDays(20); // อายุ 26 ปี
  const hh = S.households[hero.householdId!]!;
  hh.headId = hero.id;
  hero.social.wealth = 200;

  const cap0 = houseCapacity(ctx, hh);
  expandHousehold(ctx, hero);
  const cap1 = houseCapacity(ctx, hh);
  if (cap1 <= cap0) problems.push(`ขยายเรือนแล้วความจุไม่เพิ่ม (${cap0} -> ${cap1})`);

  const m0 = householdMonth(ctx, hh);
  buyHouseholdLand(ctx, hero);
  const m1 = householdMonth(ctx, hh);
  if (m1.landYield <= m0.landYield) problems.push('ซื้อที่นาแล้วรายได้จากที่นาไม่เพิ่ม');

  const slaves0 = hh.retainers?.that ?? 0;
  buyHouseholdSlave(ctx, hero);
  if ((hh.retainers?.that ?? 0) !== slaves0 + 1) problems.push('ไถ่ทาสเพิ่มแล้วจำนวนทาสไม่เพิ่ม');
  freeHouseholdSlave(ctx, hero);
  if ((hh.retainers?.that ?? 0) !== slaves0) problems.push('ปล่อยทาสเป็นไทแล้วจำนวนทาสไม่ลด');

  // ฝึกวิชาและปลดล็อกขั้นวิชา
  setSkillFocus(ctx, hero, 'martial');
  if (hero.focus !== 'martial') problems.push('ตั้งใจฝึกวิชาต่อสู้ไม่สำเร็จ');
  // บรรทัด "พร้อมสำเร็จวิชา" ออกครั้งเดียวตอนแต้มเต็ม และแยกจากบรรทัดทั่วไป (UI แสดงเด่นในหมวดวิชา)
  const readyLines = Array.from({ length: 26 }, () => skillsMonthTick(ctx)).flatMap((r) => r.ready);
  if (readyLines.length !== 1) problems.push(`บรรทัดพร้อมสำเร็จวิชาควรออกครั้งเดียว ออก ${readyLines.length} ครั้ง`);
  if ((hero.skills['combat'] ?? 0) <= 0) problems.push('ฝึกวิชาต่อสู้รายเดือนแล้วค่าวิชาไม่เพิ่ม');
  if (hero.skillPoints?.martial !== 1) problems.push(`ฝึกวิชา 26 เดือนแต่ยังไม่ได้แต้มแรก (ในหลอด ${hero.skillXp?.martial})`);
  unlockNextPerk(hero, 'martial');
  if (!hasPerk(hero, 'martial_1')) problems.push('ปลดล็อกวิชาขั้นแรกของสายต่อสู้ไม่สำเร็จ');

  // ซ้อมมวยซ้อมดาบ & นำลูกหมู่ปราบโจรเอง
  const sparEv = prepareEvent(ctx, 'skill.muay_sparring', { actor: hero.id });
  if (sparEv.options.length < 3) problems.push('กิจกรรมซ้อมมวยซ้อมดาบมีตัวเลือกไม่ครบ');
  chooseOption(ctx, sparEv, 'sword');

  const patrolEv = prepareEvent(ctx, 'career.patrol_thief', { actor: hero.id });
  const leadOpt = patrolEv.options.find((o) => o.id === 'lead');
  if (!leadOpt?.risk) problems.push('ไม่มีตัวเลือกถือดาบนำลูกหมู่ปราบโจรด้วยตัวเอง');

  // มรดกตระกูล
  const dyn = S.dynasties[hero.dynastyId!]!;
  dyn.headNodeId = hero.familyNodeId;
  dyn.prestige = 50;
  unlockDynastyLegacy(ctx, hero, 'warrior');
  if (legacyLevel(ctx, hero, 'warrior') !== 1) problems.push('จารึกมรดกตระกูลสายนักรบไม่สำเร็จ');

  // ผลของมรดก/วิชาที่ประกาศไว้ต้องมีผลจริง
  const sh0 = mortalityShield(ctx, hero, 3);
  dyn.legacies = { ...dyn.legacies, kin: 2, wisdom: 4, warrior: 4 };
  if (!(mortalityShield(ctx, hero, 3) < sh0)) problems.push('มรดกสายญาติไม่ลดความเสี่ยงตายของเด็ก');
  const merit0 = hero.merit;
  const pres0 = dyn.prestige;
  hero.stress = 0.5;
  skillsYearTick(ctx);
  if (!(hero.merit > merit0 && dyn.prestige > pres0)) problems.push('มรดกสายปราชญ์/นักรบไม่ให้บุญหรือบารมีรายปี');
  for (const sk of SKILL_TRACKS) {
    for (const pk of sk.perks) {
      if (!/\d/.test(pk.desc)) problems.push(`วิชา ${pk.id} ไม่มีตัวเลขผล`);
    }
  }
  // ปล่อยทาสถี่ไม่ได้ และไม่ซื้อคืนอัตโนมัติทันที
  hh.retainers!.that = 3;
  let freedTwice = true;
  try { freeHouseholdSlave(ctx, hero); } catch { freedTwice = false; }
  if (freedTwice) problems.push('ปล่อยทาสซ้ำในปีเดียวกันได้');
  // ฝึกวิชาเสียค่าครู
  const purse0 = hero.social.wealth;
  setSkillFocus(ctx, hero, 'diplomacy');
  skillsMonthTick(ctx);
  if (!(hero.social.wealth < purse0)) problems.push('ฝึกวิชาแล้วไม่เสียค่าครู');

  check('จัดการเรือน วิชา และมรดกตระกูล', problems);
  if (failed === before) console.log('  ✓ ขยายเรือน/ซื้อที่นา/ไถ่-ปล่อยทาส · ฝึกวิชาและปลดล็อกขั้นวิชา · ซ้อมมวยและนำทีมปราบโจร · จารึกมรดกตระกูล');
}

// [5i2] ผังวิชา: โครงผังถูกต้อง ทุกวิชาไปถึงได้ ทางแยกปิดจริง วิชาร่วมต้องมีสายอื่น เซฟเก่าเรียนต่อได้ และผลที่ประกาศมีผลจริง
{
  const before = failed;
  const problems: string[] = [];
  const all = SKILL_TRACKS.flatMap((t) => t.perks);
  if (new Set(all.map((p) => p.id)).size !== all.length) problems.push('id วิชาซ้ำ');
  const hints = Object.values(content.events).flatMap((e) => e.options.map((o) => o.risk?.hintKey)).filter(Boolean) as string[];
  for (const t of SKILL_TRACKS) {
    const own = new Map(t.perks.map((p) => [p.id, p]));
    if (new Set(t.perks.map((p) => `${p.tier}:${p.col}`)).size !== t.perks.length) problems.push(`${t.id}: วิชาซ้อนช่องกัน`);
    for (const p of t.perks) {
      if (p.tier > 1 && !p.needs?.length) problems.push(`${p.id}: ไม่มีทางมา`);
      for (const n of p.needs ?? []) if (!own.has(n) || own.get(n)!.tier >= p.tier) problems.push(`${p.id}: ทางมา ${n} ไม่อยู่แถวก่อนหน้า`);
      if (p.also && (own.has(p.also) || !perkById(p.also))) problems.push(`${p.id}: วิชาร่วมต้องมาจากสายอื่น`);
      if (p.excludes && own.get(p.excludes)?.excludes !== p.id) problems.push(`${p.id}: ทางแยกไม่จับคู่กัน`);
      for (const h of p.effects?.risk?.hints ?? []) if (!hints.some((k) => k.startsWith(`risk.${h}`))) problems.push(`${p.id}: ไม่มีตัวเลือกเสี่ยงชื่อ ${h}`);
      if (!p.effects && !Object.keys(p.skillBonus).length) problems.push(`${p.id}: ไม่มีผล`);
    }
  }
  const ctx = makeCtx(emptyState(91), content);
  const hero = bootstrapScenario(ctx);
  ctx.state.meta.day += yearsToDays(30);
  const reset = (perks: string[] = []) => { hero.perks = perks; hero.skillPoints = { martial: 1, diplomacy: 1, stewardship: 1, learning: 1 }; };
  const refuses = (id: string) => { try { unlockPerk(hero, id); return false; } catch { return true; } };
  // ทุกวิชาไปถึงได้: เดินผังทั้งสี่สายโดยเลือกแต่ละฝั่งของทางแยก
  const reached = new Set<string>();
  for (const last of [false, true]) {
    reset();
    for (let i = 0; i < all.length; i++) {
      const open = SKILL_TRACKS.flatMap((t) => openPerks(hero, t));
      const next = last ? open[open.length - 1] : open[0];
      if (!next) break;
      hero.skillPoints = { martial: 1, diplomacy: 1, stewardship: 1, learning: 1 };
      unlockPerk(hero, next.id);
      reached.add(next.id);
    }
    if (hero.perks!.length !== all.length - SKILL_TRACKS.length) problems.push(`เดินผังจนสุดได้ ${hero.perks!.length} วิชา ควรได้ ${all.length - SKILL_TRACKS.length}`);
  }
  if (reached.size !== all.length) problems.push(`วิชาที่ไปไม่ถึง: ${all.filter((p) => !reached.has(p.id)).map((p) => p.id).join(' ')}`);
  // ปลายสายถึงได้โดยไม่ต้องพึ่งสายอื่น
  for (const t of SKILL_TRACKS) {
    reset();
    for (let i = 0; i < 11 && openPerks(hero, t).length; i++) { hero.skillPoints = { [t.id]: 1 }; unlockPerk(hero, openPerks(hero, t)[0]!.id); }
    if (!hasPerk(hero, `${t.id}_4`)) problems.push(`${t.id}: ฝึกสายเดียวไปไม่ถึงปลายสาย`);
  }
  // ทางแยก วิชาก่อนหน้า วิชาร่วม แต้ม
  reset(['martial_1', 'martial_2', 'martial_3', 'martial_front']);
  if (perkState(hero, perkById('martial_back')!) !== 'closed' || !refuses('martial_back')) problems.push('เลือกทางแยกแล้วอีกทางยังเรียนได้');
  if (!refuses('martial_medic')) problems.push('เรียนวิชาร่วมได้ทั้งที่ยังไม่มีวิชาของสายอื่น');
  if (!refuses('martial_1')) problems.push('เรียนวิชาเดิมซ้ำได้');
  hero.skillPoints = {};
  hero.skillXp = { martial: 99 };
  if (!refuses('martial_4')) problems.push('ไม่มีแต้มแต่เรียนได้');
  reset(['learning_1', 'learning_2', 'martial_1', 'martial_tough', 'martial_guard']);
  unlockPerk(hero, 'martial_medic');
  // เซฟเก่าที่เรียนครบ 4 ขั้นแบบเส้นตรง: ของเดิมยังอยู่ และเรียนแขนงใหม่ต่อได้
  reset(['martial_1', 'martial_2', 'martial_3', 'martial_4']);
  if (!openPerks(hero, SKILL_TRACKS[0]!).length) problems.push('เซฟเก่าที่ครบ 4 ขั้นเรียนแขนงใหม่ไม่ได้');
  // ผลจริง
  const cut = perkRiskMult(hero, 'risk.war_retreat');
  hero.perks = [...hero.perks!, 'martial_back'];
  if (!(perkRiskMult(hero, 'risk.war_retreat') < cut) || perkRiskMult(hero, 'risk.drunk') !== 1) problems.push('วิชาลดความเสี่ยงไม่ตรงเรื่อง');
  const risk = { base: 0.5, hintKey: 'risk.war_retreat', fail: { effects: [] } } as unknown as Parameters<typeof riskChance>[2];
  if (!(Math.abs(riskChance(ctx, hero, risk, () => undefined) - 0.5 * 0.85) < 1e-9)) problems.push('riskChance ไม่นับวิชา');
  hero.perks = [];
  const fee = focusCost(hero);
  hero.perks = ['stewardship_save'];
  if (focusCost(hero) !== fee / 2) problems.push('ค่าครูไม่ลดครึ่ง');
  hero.focus = 'martial';
  hero.social.wealth = 50;
  const gain = (perks: string[]) => { hero.perks = perks; hero.skillXp = {}; skillsMonthTick(ctx); return hero.skillXp!.martial ?? 0; };
  if (!(gain(['learning_note']) > gain([]))) problems.push('วิชาจดไว้ไม่ให้สูญไม่ทำให้ฝึกเร็วขึ้น');
  const yearly = (perks: string[]) => { hero.perks = perks; const m = hero.merit, p = ctx.state.dynasties[hero.dynastyId!]!.prestige; skillsYearTick(ctx); return [hero.merit - m, ctx.state.dynasties[hero.dynastyId!]!.prestige - p] as const; };
  if (yearly(['diplomacy_open']).some((v, i) => !(v > yearly([])[i]!))) problems.push('วิชาพูดตรงคนเชื่อไม่ให้บุญและบารมี');
  if (perkSum(hero, 'income') !== 0) problems.push('ไม่มีวิชาแต่มีผล');
  // คำเตือนยังไม่ได้เลือกสาย
  const idle = () => playerView(ctx, load('text.th.json') as Record<string, string>).skills.idle;
  hero.social.estate = 'noble';
  hero.perks = [];
  delete hero.focus;
  if (idle() !== 'none') problems.push('ยังไม่เลือกสายฝึกแต่ไม่เตือน');
  hero.focus = 'martial';
  if (idle() !== null) problems.push('ฝึกอยู่แล้วแต่ยังเตือน');
  hero.perks = SKILL_TRACKS[0]!.perks.filter((p) => p.id !== 'martial_back').map((p) => p.id);
  if (idle() !== 'done') problems.push('สายที่ฝึกครบแล้วไม่เตือนให้เปลี่ยน');
  check('ผังวิชา', problems);
  if (failed === before) console.log(`  ✓ ${all.length} วิชา ไปถึงได้ทุกวิชา · ทางแยก ${all.filter((p) => p.excludes).length / 2} คู่ · วิชาร่วม ${all.filter((p) => p.also).length} · เซฟเก่าเรียนต่อได้ · เตือนเมื่อยังไม่เลือกสาย`);
}

// [5j] ความเสี่ยงถึงชีวิตจากตัวเลือก: kill + chance ใน risk.fail (docs/design-choice-risk.md ขั้น 1) — ยังไม่มี event จริงใช้ ทดสอบด้วย event สมมติ
{
  const before = failed;
  console.log('ความเสี่ยงถึงชีวิตจากตัวเลือก:');
  const problems: string[] = [];
  const mkEvent = (id: string, kill: Record<string, unknown> | null, opts: { hint?: string; safe?: boolean; inEffects?: boolean } = {}): GameEventDef => {
    const k = kill ? [{ op: 'kill', role: 'actor', cause: 'situation:drowning', allowKin: true, ...kill }] : [];
    const risky = {
      id: 'risky', textKey: `event.${id}.risky`,
      effects: opts.inEffects ? k : [],
      ...(!opts.inEffects && kill ? { risk: { base: 1, hintKey: opts.hint ?? 'risk.test', fail: { textKey: `event.${id}.fail`, effects: k } } } : {}),
    };
    return {
      id, textKey: `event.${id}`, contextTags: [], roles: { actor: {} }, trigger: { weight: 0 }, percepts: [],
      options: opts.safe === false ? [risky] : [risky, { id: 'safe', textKey: `event.${id}.safe`, effects: [] }],
    } as unknown as GameEventDef;
  };
  const raw = (extra: Record<string, GameEventDef>) => buildContentDB({
    names: load('names.json'), tags: load('tags.json'), anatomy: load('anatomy.json'), traitKinds: load('traitKinds.json'),
    events: { ...load('events.json'), ...extra }, rules: load('rules.json'), intents: load('intents.json'),
    offices: load('offices.json'), chores: load('chores.json'), balance: load('balance.json'), places: load('places.json'),
  });
  const rejects = (label: string, ev: GameEventDef) => {
    try { raw({ [ev.id]: ev }); problems.push(`ตรวจเนื้อหาไม่ปฏิเสธ: ${label}`); } catch { /* ถูกต้อง */ }
  };
  rejects('ตายตรงๆ ใน effects', mkEvent('t_direct', {}, { inEffects: true }));
  rejects('ตายได้แต่ไม่มี hintKey', mkEvent('t_nohint', { chance: 0.1 }, { hint: '' }));
  rejects('ทุกตัวเลือกตายได้', mkEvent('t_alllethal', { chance: 0.1 }, { safe: false }));
  try { raw({ t_ok: mkEvent('t_ok', { chance: 0.1 }) }); } catch (e) { problems.push(`เนื้อหาที่ถูกกลับถูกปฏิเสธ: ${(e as Error).message}`); }

  // ทอยจริง: chance 0 ไม่ตาย, chance 1 ตายและแจ้งการตาย, chance 0.3 ตายราว 30%
  const trial = (chance: number | undefined, n: number) => {
    let dead = 0;
    for (let i = 0; i < n; i++) {
      const ev = mkEvent('t_roll', chance === undefined ? {} : { chance });
      const db = raw({ t_roll: ev });
      const c = makeCtx(emptyState(9000 + i), db);
      const h = bootstrapScenario(c);
      chooseOption(c, prepareEvent(c, 't_roll', { actor: h.id }), 'risky');
      if (!isAlive(h)) {
        dead++;
        if (h.deathCause !== 'situation:drowning') problems.push(`ตายด้วย ${h.deathCause}`);
        if (i === 0 && !advanceDay(c).some((s) => s.type === 'playerDied')) problems.push('ผู้เล่นตายจากตัวเลือกแล้วไม่มีสัญญาณ playerDied');
      }
    }
    return dead;
  };
  if (trial(0, 60) !== 0) problems.push('chance 0 แต่ตาย');
  // risk.base 1 ถูกบีบเหลือ 0.95 (riskChance) → พลาดแล้วตายแน่ราว 95% ของครั้ง
  const d1 = trial(1, 40);
  if (d1 < 34) problems.push(`chance 1 ตาย ${d1}/40 (คาดราว 38)`);
  const d30 = trial(0.3, 200);
  if (d30 < 35 || d30 > 85) problems.push(`chance 0.3 ตาย ${d30}/200 (คาดราว 60)`);
  check('ความเสี่ยงถึงชีวิตจากตัวเลือก', problems.slice(0, 4));
  if (failed === before) console.log('  ✓ ตรวจเนื้อหา 4 กรณี · chance 0/1/0.3 ตายตามโอกาสและแจ้ง playerDied');
}

// [5k] ความเสี่ยงชั้น 1: จมน้ำ ปราบโจร แผลเน่าถึงตาย (เฉพาะผู้เล่น) การรักษา และความหนักใจ — docs/design-choice-risk.md
{
  const before = failed;
  console.log('ความเสี่ยงชั้น 1 (จมน้ำ แผลเน่า ความหนักใจ):');
  const problems: string[] = [];
  // ทุก event ต้องมีชื่อหัวข้อ (<textKey>.title) — ไม่งั้นหน้าต่างเลือกแสดง id ดิบ (พบตอนลองเล่น body.wound_infected / plague.news)
  const textTh = load('text.th.json') as Record<string, string>;
  const untitled = Object.values(content.events).filter((e) => !textTh[`${e.textKey}.title`]).map((e) => e.id);
  if (untitled.length) problems.push(`event ไม่มีชื่อหัวข้อ: ${untitled.slice(0, 4).join(', ')}`);
  // ทุกข้อความของ event ต้องมี text และ {ชื่อบทบาท} ต้องมีอยู่จริงใน roles/variables (ไม่งั้นผู้เล่นเห็น "{avenger}" ดิบ) — family.legend_truth ใช้ตัวแปร {told}/{truth} ที่เติมนอก event
  const badText: string[] = [];
  for (const e of Object.values(content.events)) {
    if (e.id === 'family.legend_truth') continue;
    const keys = new Set<string>([e.textKey]);
    for (const t of e.texts ?? []) keys.add(t.key);
    for (const r of everyReply(e)) for (const k of [r.key, r.why, r.sign]) if (k) keys.add(k);
    for (const o of everyOption(e)) { keys.add(o.textKey); for (const t of o.texts ?? []) keys.add(t.key); for (const c of o.closed ?? []) keys.add(c.reason); if (o.replyKey) for (const t of o.replyKey.includes('$tell') ? CAUSES : ['']) keys.add(o.replyKey.replace('$tell', t)); if (o.risk) { if (o.risk.successKey) keys.add(o.risk.successKey); keys.add(o.risk.fail.textKey); } }
    const names = new Set<string>([...Object.keys(e.roles), ...Object.keys(e.variables ?? {}), ...Object.keys(e.slots ?? {}), ...(e.id === 'trade.junk_result' ? ['news'] : []), ...(e.id === 'kin.raised' ? ['post'] : e.id === 'kin.case' ? ['post', 'upheaval'] : []), ...(['home.kin_troubled', 'home.kin_drinks', 'home.snap', 'home.crowded_quarrel'].includes(e.id) ? ['worry'] : []), ...(e.id === 'home.ask_leave' ? ['people'] : []), ...(e.travel === 'visit' ? ['place', 'kin'] : []), ...(e.id === 'body.wound_infected' ? ['wound', 'origin', 'cause'] : []), ...(e.id.startsWith('goal.') ? ['goal'] : []), ...(e.id === 'raise.tired' ? ['plan', 'why'] : []), ...(e.id === 'dark.battlefield' ? ['feud'] : []), ...(e.id === 'dark.blackmail' ? ['secret'] : [])]); // {plan} {why} มาจาก raiseMenu.ts, {feud} {secret} มาจาก dark.ts, {news} มาจาก junk.ts, {place} {kin} มาจาก lifeEvents.ts
    for (const k of keys) {
      const t = textTh[k];
      if (t === undefined) { badText.push(`${e.id}: ไม่มีข้อความ ${k}`); continue; }
      for (const m of t.matchAll(/{([a-zA-Z_]+)}/g)) if (!names.has(m[1]!)) badText.push(`${e.id} ${k}: {${m[1]}} ไม่ใช่บทบาท`);
    }
  }
  if (badText.length) problems.push(...badText.slice(0, 3));
  const lethalOpt = (evId: string, optId: string) => {
    const o = content.events[evId]!.options.find((x) => x.id === optId)!;
    return o.risk?.fail.effects.some((f) => f.op === 'kill' && f.chance !== undefined && f.allowKin) ?? false;
  };
  if (!lethalOpt('life.drowning', 'dive')) problems.push('กระโดดช่วยคนตกน้ำไม่มีโอกาสตายใน risk.fail');
  if (!lethalOpt('career.patrol_thief', 'lead')) problems.push('นำจับโจรไม่มีโอกาสตายใน risk.fail');
  if (content.events['life.drowning']!.options.find((o) => o.id === 'pole')!.risk!.fail.effects.some((f) => f.op === 'kill')) problems.push('ใช้ไม้ยื่นช่วย (ทางปลอดภัย) ไม่ควรตาย');

  // แผลหนองเน่าของผู้เล่น: ไม่รักษา vs รักษาดี — ตายเฉพาะผู้เล่น และการรักษาลดโอกาสตาย
  const festering = (quality: number, asPlayer: boolean, n: number) => {
    let dead = 0;
    for (let i = 0; i < n; i++) {
      const c = makeCtx(emptyState(7000 + i), content);
      const h = bootstrapScenario(c);
      const victim = asPlayer ? h : Object.values(c.state.characters).find((x) => x.id !== h.id && isAlive(x) && ageOf(c, x) > 15)!;
      const part = selectPart(c, victim, { tag: 'body:torso' })!;
      const w = inflictWound(c, victim, part, 'cut', 0.7, quality > 0 ? { quality, by: null, remedy: null } : null, null);
      w.stage = 'festering';
      w.stageSinceDay = c.state.meta.day - 10;
      if (tickWounds(c, victim).some((o) => o.result === 'fatal')) dead++;
    }
    return dead;
  };
  const untreated = festering(0, true, 300);
  const treated = festering(0.75, true, 300);
  const npc = festering(0, false, 100);
  if (untreated < 70 || untreated > 150) problems.push(`แผลเน่าไม่รักษา ตาย ${untreated}/300 (คาดราว 108)`);
  if (!(treated < untreated * 0.7)) problems.push(`รักษาดีแล้วตาย ${treated}/300 ไม่น้อยกว่าไม่รักษา ${untreated}/300 ชัดเจน`);
  if (npc !== 0) problems.push(`NPC ตายจากแผลเน่า ${npc} (ควรเป็นเฉพาะผู้เล่น)`);

  // event "แผลอักเสบ" ออกครั้งเดียวต่อแผล และ treat ใส่คุณภาพการรักษา
  const c2 = makeCtx(emptyState(41), content);
  const p2 = bootstrapScenario(c2);
  const w2 = inflictWound(c2, p2, selectPart(c2, p2, { tag: 'body:torso' })!, 'cut', 0.6, null, null);
  w2.stage = 'infected';
  w2.stageSinceDay = c2.state.meta.day;
  const seen = (): number => advanceDay(c2).filter((s) => s.type === 'event' && s.prepared.def.id === 'body.wound_infected').length;
  const first = seen();
  let again = 0;
  for (let i = 0; i < 3; i++) again += seen();
  if (first !== 1 || again !== 0) problems.push(`event แผลอักเสบออก ${first} ครั้งแรก แล้วซ้ำ ${again} (ควร 1 แล้ว 0)`);
  // แผลเบา: ไม่ถาม คนในเรือนพอกยาให้เอง และเน่าแล้วไม่ถึงตาย
  const lightAsk = (() => {
    const c = makeCtx(emptyState(43), content);
    const h = bootstrapScenario(c);
    const w = inflictWound(c, h, selectPart(c, h, { tag: 'body:torso' })!, 'blunt', 0.2, null, null);
    w.stage = 'infected';
    w.stageSinceDay = c.state.meta.day;
    const asked = advanceDay(c).some((s) => s.type === 'event' && s.prepared.def.id === 'body.wound_infected');
    return asked || !w.treatment;
  })();
  if (lightAsk) problems.push('แผลเบาอักเสบแล้วยังถาม หรือไม่ได้พอกยาให้');
  let lightDead = 0;
  for (let i = 0; i < 200; i++) {
    const c = makeCtx(emptyState(7600 + i), content);
    const h = bootstrapScenario(c);
    const w = inflictWound(c, h, selectPart(c, h, { tag: 'body:torso' })!, 'blunt', 0.2, null, null);
    w.stage = 'festering';
    w.stageSinceDay = c.state.meta.day - 10;
    if (tickWounds(c, h).some((o) => o.result === 'fatal')) lightDead++;
  }
  if (lightDead) problems.push(`แผลเบาเน่าถึงตาย ${lightDead}/200`);
  // อายุถึงร้อยปี (คิดเฉพาะเจ็บไข้/ชรา นับจากอายุ 15): ไม่มีตัวช่วยแทบเป็นไปไม่ได้ ตัวช่วยราวครึ่งหนึ่งพอมีลุ้น — docs/PLAN.md ข้อ 10
  // อายุ 100 ขึ้นไปมีพื้นความเสี่ยง (centuryFrom) ที่ไม่มีตัวช่วยใดลดได้ — ถึง 110 ต้องหายาก ถึง 120 แทบเป็นไปไม่ได้ (PLAN ข้อ 18b ขั้น 1)
  const toAge = (age: number, shield: number | ((a: number) => number)) => {
    // เฉลี่ยตามร่างกายแต่กำเนิด (riskPerSD) ด้วยตาราง ±3 SD
    const k = content.balance.constitution.riskPerSD;
    let sum = 0, weight = 0;
    for (let z = -3; z <= 3; z += 0.25) {
      let alive = 1;
      for (let a = 15; a < age; a++) alive *= 1 - yearlyDeathRisk(c2, a, Math.exp(-k * z - (k * k) / 2), typeof shield === 'number' ? shield : shield(a));
      const pdf = Math.exp(-(z * z) / 2);
      sum += pdf * alive; weight += pdf;
    }
    return sum / weight;
  };
  // ตัวช่วยครบจริง: เรียนทุกวิชาที่เรียนได้ (ทางแยกเลือกวิชาที่ลดเจ็บไข้ก่อน) + มรดกทุกสายเต็ม แล้วถาม mortalityShield — เพิ่มวิชาใหม่แล้วตัวเลขนี้ตามเอง
  const best = makeCtx(emptyState(44), content);
  const elder = bootstrapScenario(best);
  for (;;) {
    const open = SKILL_TRACKS.flatMap((t) => openPerks(elder, t)).sort((a, b) => (b.effects?.illness ?? 0) - (a.effects?.illness ?? 0));
    if (!open.length) break;
    elder.perks = [...(elder.perks ?? []), open[0]!.id];
  }
  const missed = SKILL_TRACKS.flatMap((t) => t.perks).filter((p) => p.effects?.illness && !hasPerk(elder, p.id));
  if (missed.length) problems.push(`ตัวช่วยครบยังขาดวิชา ${missed.map((p) => p.id).join(' ')}`);
  best.state.dynasties[elder.dynastyId!]!.legacies = Object.fromEntries(LEGACY_TRACKS.map((t) => [t.id, t.steps.length]));
  const fullShield = (age: number) => mortalityShield(best, elder, age);
  const toHundred = (shield: Parameters<typeof toAge>[1]) => toAge(100, shield);
  const [none, one, half, all] = [1, 0.85, 0.85 * 0.85, fullShield].map(toHundred) as [number, number, number, number];
  const all110 = toAge(110, fullShield);
  const all120 = toAge(120, fullShield);
  if (all < 0.05 || all > 0.15 || all110 > 0.01 || all120 > 1e-5) problems.push(`ตัวช่วยครบ (${fullShield(100).toFixed(3)}): ถึง 100 ${(all * 100).toFixed(2)}% (5–15) ถึง 110 ${(all110 * 100).toFixed(3)}% (ไม่เกิน 1) ถึง 120 ${(all120 * 100).toFixed(5)}% (ไม่เกิน 0.001)`);
  if (none > 1 / 2000 || half < 0.005 || half > 0.03 || all < half) problems.push(`อายุร้อยปี: ไม่มีตัวช่วย ${(none * 100).toFixed(3)}% ครึ่งหนึ่ง ${(half * 100).toFixed(2)}% ครบ ${(all * 100).toFixed(2)}%`);
  console.log(`  · ถึงอายุร้อยปี: ไม่มีตัวช่วย ${(none * 100).toFixed(3)}% · หนึ่งอย่าง ${(one * 100).toFixed(2)}% · ครึ่งหนึ่ง ${(half * 100).toFixed(2)}% · ครบ ${(all * 100).toFixed(1)}% (ถึง 110 ${(all110 * 100).toFixed(2)}% ถึง 120 ${(all120 * 100).toFixed(5)}%)`);
  // พื้นความเสี่ยงต้องคิดหลังตัวคูณทุกตัวในการทอยจริง ทั้งผู้เล่นและญาติ · คนที่ได้ข้อยกเว้นจากเซฟเก่าใช้กฎเดิม
  const centuryDeaths = (who: 'player' | 'kin', age: number, exempt: boolean, n: number) => {
    let dead = 0;
    for (let i = 0; i < n; i++) {
      const c = makeCtx(emptyState(8800 + i), content);
      const h = bootstrapScenario(c);
      c.state.meta.day = yearStart(c, 2430);
      h.perks = [...elder.perks!];
      h.stress = 0;
      h.constitution = 3;
      c.state.dynasties[h.dynastyId!]!.legacies = { ...best.state.dynasties[elder.dynastyId!]!.legacies };
      const ch = who === 'player' ? h : spawnCharacter(c, { name: 'ลุงทวด', sex: 'm', birthYear: 2330, estate: 'noble', dynastyId: h.dynastyId, householdId: h.householdId });
      ch.constitution = 3;
      h.birthDay = c.state.meta.day - yearsToDays(30);
      ch.birthDay = c.state.meta.day - yearsToDays(age) - 30;
      if (exempt) ch.centuryExempt = true;
      mortalityYearTick(c);
      if (!isAlive(ch)) dead++;
    }
    return dead / n;
  };
  for (const who of ['player', 'kin'] as const) {
    const at100 = centuryDeaths(who, 100, false, 1500);
    const at130 = centuryDeaths(who, 130, false, 50);
    const spared = centuryDeaths(who, 130, true, 400);
    if (Math.abs(at100 - 0.12) > 0.03 || at130 !== 1 || spared > 0.2) problems.push(`พื้นความเสี่ยงวัยเกินร้อย (${who}): อายุ 100 ตาย ${at100.toFixed(3)} (0.12) อายุ 130 ${at130} (1) อายุ 130 ที่ยกเว้น ${spared.toFixed(3)} (ไม่เกิน 0.2)`);
  }
  chooseOption(c2, prepareEvent(c2, 'body.wound_infected', { actor: p2.id }), 'physician');
  const q2 = Object.values(c2.state.wounds).find((x) => x.characterId === p2.id)?.treatment?.quality;
  if (q2 !== 0.75) problems.push(`เลือกหมอยาแล้วคุณภาพการรักษา ${q2}`);

  // ใจหนักมากเพิ่มความเสี่ยงตายรายปี (คนอื่นก็ด้วย — src/systems/stress.test.ts)
  const yearDeaths = (stress: number, n: number) => {
    let dead = 0;
    for (let i = 0; i < n; i++) {
      const c = makeCtx(emptyState(8000 + i), content);
      const h = bootstrapScenario(c);
      c.state.meta.day = yearStart(c, 2330);
      h.birthDay = c.state.meta.day - 70 * 365;
      h.stress = stress;
      mortalityYearTick(c);
      if (!isAlive(h)) dead++;
    }
    return dead;
  };
  // เทียบที่อายุ 40 ตายปีละไม่กี่คนในพัน — นับพันสุดท้ายแกว่งจนตกเอง จึงวัดที่อายุ 70 ซึ่งตายมากพอ (ผู้ตรวจ 0.16.0)
  const calm = yearDeaths(0.2, 3000);
  const tense = yearDeaths(0.95, 3000);
  const expectRatio = content.balance.stress.bands.breaking.death;
  // seed ชุดเดียวกันทั้งสองกลุ่ม ถ้าความหนักใจไม่มีผลจะได้จำนวนเท่ากันพอดี
  if (!(tense >= calm * (1 + (expectRatio - 1) * 0.4))) problems.push(`ความหนักใจสูงตาย ${tense}/3000 vs ปกติ ${calm}/3000 (คาดอัตราส่วนราว ${expectRatio.toFixed(2)})`);
  check('ความเสี่ยงชั้น 1', problems.slice(0, 4));
  if (failed === before) console.log(`  ✓ จมน้ำ/ปราบโจรมี kill chance · แผลเน่าตาย ไม่รักษา ${untreated}/300 รักษาดี ${treated}/300 NPC 0 · event แผลอักเสบครั้งเดียว · ความหนักใจสูงตายมากขึ้น (${calm}→${tense}/3000)`);
}

/** ฉากทดสอบเริ่มปี 2288 แล้วกระโดดมาปี 2363 — ย้ายเรือนไปเมืองหลวงของปีนั้นเอง (ในเกมจริงย้ายตาม 2310/2325) */
function followToBangkok(c: Ctx): void {
  for (const hh of Object.values(c.state.households)) hh.placeId = 'bangkok';
}
/** เดินเฉพาะโรคระบาดวันต่อวันจนจบ */
function runEpidemic(c: Ctx, each?: (lines: string[], day: number) => void): void {
  for (let d = 0; d < 400 && (d === 0 || c.state.meta.epidemic); d++) {
    const lines = epidemicToday(c).map((l) => l.line);
    each?.(lines, c.state.meta.day);
    c.state.meta.day++;
  }
}

// [5l2] ไข้ป่วง 2363 ลามตามแผนที่ (docs/design-travel.md ขั้น 2): ถึงกรุงราว 15 วันผ่านปากน้ำ, อยู่ในเดือน 7, ยอดตายเท่าแบบลงพร้อมกันทั้งแผ่นดิน,
//  เมืองที่โรคยังไม่ถึงไม่มีใครตาย, เซฟกลางคันเล่นต่อได้ผลเดิม, เซฟเก่าที่ผ่านแบบเดิมแล้วไม่โดนซ้ำ
{
  const before = failed;
  console.log('ไข้ป่วง 2363 ลามตามแผนที่:');
  const problems: string[] = [];
  const setup = (seed: number, db = content) => {
    const c = makeCtx(emptyState(seed), db);
    bootstrapScenario(c);
    c.state.meta.day = yearStart(c, 2363) + 120;
    followToBangkok(c);
    return c;
  };
  // เส้นเวลา
  const c0 = setup(1);
  const start = c0.state.meta.day;
  const arrive: Record<string, number> = {};
  const news: string[] = [];
  const homeCurve: Array<[number, number]> = [];
  runEpidemic(c0, (lines, day) => {
    news.push(...lines.filter((l) => l.includes('ไข้ป่วง') && !l.includes('เสียชีวิต')));
    for (const [id, p] of Object.entries(c0.state.meta.epidemic?.places ?? {})) if (p.arrivedDay !== undefined) arrive[id] ??= day - start;
    const b = c0.state.meta.epidemic?.places.bangkok;
    if (b) homeCurve.push([day, b.i + b.r]);
  });
  const bkk = arrive.bangkok ?? NaN;
  if (!(bkk >= 12 && bkk <= 18)) problems.push(`ถึงกรุงเทพฯ วันที่ ${bkk} หลังเริ่ม (ควรราว 15)`);
  if (Object.keys(arrive).length !== Object.keys(content.places).length) problems.push(`โรคไปไม่ครบทุกเมือง: ${Object.keys(arrive).join(' ')}`);
  if (!(arrive.phetchaburi! < arrive.paknam! && arrive.paknam! < bkk && arrive.paklat! < bkk && bkk < arrive.ayutthaya!)) problems.push(`ลำดับเมืองผิด ${JSON.stringify(arrive)}`);
  if (arrive.sakhonburi! + 1 < arrive.paklat!) problems.push('โรคเข้ากรุงทางคลองตะวันตกก่อนทางปากน้ำ (พงศาวดารว่าเข้าทางปากน้ำ)');
  const total = homeCurve[homeCurve.length - 1]![1];
  const dayAt = (q: number) => homeCurve.find(([, v]) => v >= q * total)![0];
  const [d10, d90] = [dayAt(0.1), dayAt(0.9)];
  for (const d of [d10, d90]) if (lunarOf(c0, d).month !== 7) problems.push(`ช่วงที่ตายมากไม่อยู่ในเดือน 7 (${formatLunar(lunarOf(c0, d))})`);
  if (d90 - d10 > 15) problems.push(`โรคในกรุงแรงอยู่ ${d90 - d10} วัน นานกว่า 15 วัน`);
  if (!news[0]?.includes('เพชรบุรี') || news.filter((l) => l.includes('ถึงกรุงเทพฯ')).length !== 1 || !news.some((l) => l.includes('ซาลง'))) problems.push(`ข่าว: ${news.join(' | ')}`);

  // ยอดตายเทียบแบบเดิม (ถอด spread ออก = ลงพร้อมกันทั้งแผ่นดิน)
  const oldContent: ContentDB = { ...content, history: content.history.map(({ spread: _s, ...h }) => h) };
  const rate = (db: ContentDB, run: (c: Ctx) => void, n: number) => {
    const sum = { m: [0, 0], f: [0, 0] };
    for (let i = 0; i < n; i++) {
      const c = setup(9000 + i, db);
      const people: Character[] = Object.values(c.state.characters).filter((x) => x.deathDay === null);
      run(c);
      for (const x of people) { sum[x.sex][1]!++; if (x.deathDay !== null) sum[x.sex][0]!++; }
    }
    return { m: sum.m[0]! / sum.m[1]!, f: sum.f[0]! / sum.f[1]!, all: (sum.m[0]! + sum.f[0]!) / (sum.m[1]! + sum.f[1]!), n: sum.m[1]! + sum.f[1]! };
  };
  const spreadRate = rate(content, (c) => runEpidemic(c), 500);
  const shockRate = rate(oldContent, (c) => applyHistoricalShocks(c, 2363, 120), 500);
  const target = content.history.find((h) => h.spread)!.shock.deathRiskBySex!;
  for (const s of ['m', 'f'] as const) {
    if (Math.abs(spreadRate[s] - target[s]) > 0.03 || Math.abs(shockRate[s] - target[s]) > 0.03) problems.push(`ยอดตาย ${s}: ลาม ${spreadRate[s].toFixed(3)} เดิม ${shockRate[s].toFixed(3)} เป้า ${target[s]}`);
  }

  // คนอยู่อยุธยา (โรคถึงช้า) ยังไม่มีใครตายตอนที่กรุงเทพฯ ตายไปแล้ว — กรุงเทพฯ ก็ไม่มีใครตายก่อนโรคลง
  let early = 0, farEarly = 0;
  for (let i = 0; i < 150; i++) {
    const c = setup(12000 + i);
    if (i % 2) for (const hh of Object.values(c.state.households)) hh.placeId = 'ayutthaya';
    const mine = Object.values(c.state.characters).filter((x) => x.householdId);
    for (let d = 0; d < (i % 2 ? 24 : bkk - 2); d++) { epidemicToday(c); c.state.meta.day++; }
    const dead = mine.filter((x) => !isAlive(x)).length;
    if (i % 2) farEarly += dead; else early += dead;
  }
  if (early > 2 || farEarly > 2) problems.push(`ตายก่อนโรคถึง: กรุงเทพฯ ${early} อยุธยา ${farEarly}`);

  // เซฟกลางการระบาด → เล่นต่อได้ผลเดิม
  const a = setup(77);
  for (let d = 0; d < 20; d++) { epidemicToday(a); a.state.meta.day++; }
  commitRng(a);
  const b = makeCtx(JSON.parse(JSON.stringify(a.state)), content);
  runEpidemic(a); runEpidemic(b);
  const deadIds = (c: Ctx) => Object.values(c.state.characters).filter((x) => !isAlive(x)).map((x) => `${x.id}@${x.deathDay}`).join();
  if (deadIds(a) !== deadIds(b)) problems.push('เซฟกลางการระบาดแล้วเล่นต่อได้ผลต่างกัน');

  // เซฟเก่ากลางปี 2363 ผ่านโรคแบบเดิมแล้ว → ไม่เกิดซ้ำ
  const old = setup(5);
  old.state.meta.pastEpidemic = 'history:cholera_2363';
  if (epidemicToday(old).length || old.state.meta.epidemic) problems.push('เซฟเก่าโดนไข้ป่วง 2363 ซ้ำ');
  // ป้ายสภาวะบ้านเมืองไม่บอกล่วงหน้าตั้งแต่ต้นปี
  const badge = (day: number) => { const c = setup(6); c.state.meta.day = yearStart(c, 2363) + day; return eraConditions(c).length; };
  if (badge(60) !== 0 || badge(121) !== 1) problems.push('ป้ายไข้ป่วงขึ้นผิดวัน');

  check('ไข้ป่วง 2363 ลามตามแผนที่', problems.slice(0, 5));
  if (failed === before) console.log(`  ✓ เพชรบุรี → ปากน้ำ ${arrive.paknam} → ปากลัด ${arrive.paklat} → กรุงเทพฯ ${bkk} → อยุธยา ${arrive.ayutthaya} วัน · แรงในกรุง ${formatLunar(lunarOf(c0, d10))} ถึง ${formatLunar(lunarOf(c0, d90))} · ตาย ${(spreadRate.all * 100).toFixed(1)}% (แบบเดิม ${(shockRate.all * 100).toFixed(1)}%, n=${spreadRate.n})`);
}

// [5l] ชั้น 2b: เตรียมรับโรคระบาด (ไข้ป่วงใหญ่ 2363/2392) — ข่าวตอนโรคลงหัวเมืองตะวันตก ผู้เล่นเลือกหนี/ปิดเรือน/ทำบุญ ผลต่อคนในเรือนเท่านั้น
{
  const before = failed;
  console.log('เตรียมรับโรคระบาด:');
  const problems: string[] = [];
  for (const y of [2363, 2392]) {
    if (!content.historyEvents.some((s) => s.year === y && s.event === 'plague.news')) problems.push(`ไม่มีข่าวโรคระบาดตามตาราง ${y}`);
  }
  // ไข้ป่วง 2363 ลามตามแผนที่: เดินเฉพาะโรคตั้งแต่วันได้ข่าว (วันที่ 123) จนจบ
  const trial = (kind: string | null, n: number) => {
    let members = 0;
    let dead = 0;
    let outsiders = 0;
    for (let i = 0; i < n; i++) {
      const c = makeCtx(emptyState(6000 + i), content);
      const h = bootstrapScenario(c);
      c.state.meta.day = yearStart(c, 2363) + 120;
      followToBangkok(c);
      epidemicToday(c);
      c.state.meta.day += 3;
      if (kind) {
        const [first, to] = kind.split('>');
        const p = prepareEvent(c, 'plague.news', { actor: h.id });
        const next = prepareFollowUp(c, p, chooseOption(c, p, first!));
        if (to) chooseOption(c, next!, `go:${to}`);
      }
      const house = Object.values(c.state.characters).filter((x) => isAlive(x) && x.householdId && x.householdId === h.householdId);
      const others = Object.values(c.state.characters).filter((x) => isAlive(x) && !house.includes(x));
      runEpidemic(c);
      members += house.length;
      dead += house.filter((x) => !isAlive(x)).length;
      outsiders += others.filter((x) => !isAlive(x)).length;
      if (c.state.meta.plague) problems.push('meta.plague ไม่ถูกลบหลังใช้');
    }
    return { members, dead, rate: dead / members, outsiders };
  };
  const none = trial(null, 250);
  const flee = trial('flee>ayutthaya', 250);
  const west = trial('flee>nakhonchaisi', 250);
  const near = trial('flee>nonthaburi', 250);
  const home = trial('home', 250);
  const merit = trial('merit', 250);
  if (none.rate < 0.12 || none.rate > 0.28) problems.push(`ไม่เตรียมตัว คนในเรือนตาย ${(none.rate * 100).toFixed(0)}% (คาดราว 20%)`);
  if (!(flee.rate < none.rate * 0.7)) problems.push(`หนี ${(flee.rate * 100).toFixed(0)}% ไม่ต่ำกว่าไม่เตรียมตัว ${(none.rate * 100).toFixed(0)}% ชัดเจน`);
  // หนีถูกทาง (เหนือ ไกลจากทางที่โรคมา) ต้องดีกว่าหนีไปเมืองที่โรคถึงไล่ๆ กับกรุงชัดเจน
  if (!(flee.rate < west.rate * 0.6 && flee.rate < near.rate * 0.6)) problems.push(`หนีเหนือ ${(flee.rate * 100).toFixed(0)}% ไม่ดีกว่าหนีไปนครไชยศรี ${(west.rate * 100).toFixed(0)}% / นนทบุรี ${(near.rate * 100).toFixed(0)}% ชัดเจน`);
  if (west.rate > none.rate * 1.05 || near.rate > none.rate * 1.05) problems.push('หนีผิดทางแย่กว่าไม่ทำอะไรเลย');
  if (!(home.rate < none.rate * 0.88)) problems.push(`ปิดเรือน ${(home.rate * 100).toFixed(0)}% ไม่ต่ำกว่าไม่เตรียมตัว`);
  if (merit.rate > none.rate * 1.08) problems.push(`ทำบุญ ${(merit.rate * 100).toFixed(0)}% แย่กว่าไม่เตรียมตัว`);
  // คนนอกเรือนไม่ได้อานิสงส์ (ตายใกล้เคียงกัน ในสัดส่วนเดียวกัน)
  const base = none.outsiders / 250;
  for (const [label, t] of [['หนี', flee], ['ปิดเรือน', home], ['ทำบุญ', merit]] as const) {
    if (Math.abs(t.outsiders / 250 - base) > base * 0.25) problems.push(`คนนอกเรือนตายต่างกันเมื่อ${label} (${(t.outsiders / 250).toFixed(1)} vs ${base.toFixed(1)})`);
  }
  check('เตรียมรับโรคระบาด', problems.slice(0, 4));
  if (failed === before) console.log(`  ✓ คนในเรือนตาย: ไม่เตรียม ${(none.rate * 100).toFixed(0)}% · หนีไปกรุงเก่า ${(flee.rate * 100).toFixed(0)}% นครไชยศรี ${(west.rate * 100).toFixed(0)}% นนทบุรี ${(near.rate * 100).toFixed(0)}% · ปิดเรือน ${(home.rate * 100).toFixed(0)}% · ทำบุญ ${(merit.rate * 100).toFixed(0)}% · คนนอกเรือนไม่ได้อานิสงส์ · ข่าว 2363/2392 อยู่ในตาราง`);
}

// [5l3] เลือกเส้นทาง (docs/design-travel.md หัวข้อ 11): ทางที่ต่างกันจริง, หนีโรคแล้วทั้งเรือนอยู่เมืองนั้นและกลับเองเมื่อกรุงซา,
//  ไปเฝ้าไข้พ่อแม่ต่างเมือง, ได้ราชการแล้วย้ายเข้ากรุง, ไข้ป่วง 2392 ถึงกรุงเดือน 7 แรม 1 ค่ำ
{
  const before = failed;
  console.log('เลือกเส้นทาง:');
  const problems: string[] = [];
  const text = load('text.th.json') as Record<string, string>;
  const mk = (year: number, day: number) => {
    const c = makeCtx(emptyState(41), content);
    const h = bootstrapScenario(c);
    c.state.meta.day = yearStart(c, year) + day;
    for (const hh of Object.values(c.state.households)) hh.placeId = capitalAt(c);
    h.birthDay = c.state.meta.day - yearsToDays(30);
    h.social.wealth = 100;
    return { c, h, hh: c.state.households[h.householdId!]! };
  };
  const shown = (c: Ctx, p: PreparedEvent) => {
    const v = eventView(c, p, text);
    for (const o of v.options) if (!o.text || /[{}]|^travel\.|^event\./.test(`${o.text}${o.hint ?? ''}`)) problems.push(`ข้อความค้าง: ${o.text} | ${o.hint}`);
    return v;
  };
  // เส้นทาง: กรุงเทพฯ–แม่กลองมีทั้งทางคลองและทางทะเล, กรุงเทพฯ–อยุธยามีทางเดียว
  {
    const { c } = mk(2350, 100);
    const paths = findTrips(c, 'bangkok', 'maeklong').map((t) => t.path.join('>'));
    if (paths.length !== 2 || !paths[0]!.includes('sakhonburi') || !paths[1]!.includes('paknam')) problems.push(`กรุงเทพฯ–แม่กลอง: ${paths.join(' | ')}`);
    if (findTrips(c, 'bangkok', 'ayutthaya').length !== 1) problems.push('กรุงเทพฯ–อยุธยาควรมีทางเดียว');
    // โรคอยู่ที่สาครบุรี → มีทางที่ไม่ผ่านสาครบุรี และทางที่ผ่านบอกว่ามีโรค
    c.state.meta.epidemic = { tag: 'history:cholera_2392', places: { sakhonburi: { i: 0.1, r: 0.1, arrivedDay: 0 } } };
    const sick = findTrips(c, 'bangkok', 'maeklong');
    if (!sick.some((t) => !t.sick.length) || !sick.some((t) => t.sick.includes('sakhonburi') && t.risk.disease > 0)) problems.push('ไม่มีทางเลี่ยงโรค');
  }
  // หนีโรค
  let fleeText = '';
  {
    const { c, h, hh } = mk(2363, 120);
    epidemicToday(c);
    c.state.meta.day += 3;
    const news = prepareEvent(c, 'plague.news', { actor: h.id });
    shown(c, news);
    const p = prepareFollowUp(c, news, chooseOption(c, news, 'flee'))!;
    const v = shown(c, p);
    fleeText = v.options.map((o) => `${o.text} [${o.hint ?? ''}]`).join(' / ');
    if (p.options.map((o) => o.id).join() !== 'go:nonthaburi,go:ayutthaya,go:nakhonchaisi,stay') problems.push(`เมืองที่หนีไปได้: ${p.options.map((o) => o.id).join()}`);
    chooseOption(c, p, 'go:ayutthaya');
    if (placeOf(c, h) !== 'ayutthaya' || hh.placeId !== 'bangkok') problems.push('หนีแล้วไม่ได้อยู่กรุงเก่า หรือที่ตั้งเรือนเปลี่ยน');
    const lines: string[] = [];
    for (const x of Object.values(c.state.characters)) x.deathGraceUntil = c.state.meta.day + 400;
    let backAfter = 0;
    runEpidemic(c, (l) => { lines.push(...l); if (!backAfter && placeOf(c, h) === 'bangkok') backAfter = c.state.meta.day - yearStart(c, 2363) - 120; });
    if (!(backAfter > 23 && backAfter < 40) || lines.filter((l) => l.includes('กลับบ้าน')).length !== 1) problems.push(`กลับกรุงวันที่ ${backAfter}: ${lines.filter((l) => l.includes('กลับ')).join('|')}`);
    if (c.state.meta.plague) problems.push('meta.plague ค้างหลังโรคจบ');
  }
  // เฝ้าไข้ต่างเมือง
  let visitText = '';
  {
    const { c, h } = mk(2350, 170);
    const mom = spawnCharacter(c, { name: 'แม่ไกล', sex: 'f', birthYear: 2280, estate: 'noble' });
    Object.assign(c.state.familyNodes[h.familyNodeId]!, { motherId: mom.familyNodeId, fatherId: null });
    createHousehold(c, mom).placeId = 'maeklong';
    const B = content.balance.life;
    const keep = B.illnessChance;
    B.illnessChance = 1;
    const p = parentIllnessEvent(c);
    B.illnessChance = keep;
    if (p?.def.id !== 'family.parent_illness_away') problems.push(`พ่อแม่ป่วยต่างเมืองได้ event ${p?.def.id}`);
    else {
      const v = shown(c, p);
      visitText = v.options.map((o) => `${o.text} [${o.hint ?? ''}]`).join(' / ');
      const routes = p.options.filter((o) => o.id.startsWith('route:'));
      if (routes.length !== 3 || new Set(routes.map((o) => o.textKey + o.params!.way)).size !== 3) problems.push(`ทางไปแม่กลอง ${routes.length} ทาง`);
      if (!(routes[0]!.risk!.base > routes[1]!.risk!.base)) problems.push('แจวกลางคืนไม่เสี่ยงกว่าแวะนอนวัด');
      const w = h.social.wealth;
      chooseOption(c, p, 'route:1');
      if (mom.neglectedBy?.includes(h.id) || h.social.wealth >= w) problems.push('ไปเฝ้าไข้แล้วยังนับว่าทอดทิ้ง หรือไม่เสียค่าเดินทาง');
    }
  }
  // ได้ราชการทั้งที่เรือนอยู่ต่างเมือง
  {
    const { c, h, hh } = mk(2350, 10);
    hh.placeId = 'phetchaburi';
    if (moveForOffice(c).length) problems.push('ไม่มีตำแหน่งแต่ถูกย้ายเข้ากรุง');
    applyCareer(c, h, 'enter');
    if (moveForOffice(c).length !== 1 || (hh.placeId as string) !== 'bangkok') problems.push('รับราชการแล้วไม่ย้ายเข้ากรุง');
  }
  // 2392: ถึงกรุงเดือน 7 แรม 1 ค่ำ (lore event.cholera_2392)
  {
    const { c } = mk(2392, 141);
    let at = 0;
    runEpidemic(c, (_l, day) => { at ||= c.state.meta.epidemic?.places.bangkok?.arrivedDay !== undefined ? day : 0; });
    const when = formatLunar(lunarOf(c, at));
    if (!when.includes('แรม 1 ค่ำ') || lunarOf(c, at).month !== 7) problems.push(`ไข้ป่วง 2392 ถึงกรุง ${when}`);
  }
  check('เลือกเส้นทาง', problems.slice(0, 5));
  if (failed === before) console.log(`  ✓ หนี: ${fleeText}\n  ✓ เฝ้าไข้: ${visitText}\n  ✓ เรือนที่เคยอยู่ต่างเมืองในการรันโลก ${awayHomes.size} เรือน · event ไข้จากต่างเมือง พ่อแม่ ${seenEvents['family.parent_illness_away'] ?? 0} ลูก/พี่น้อง ${seenEvents['family.kin_illness_away'] ?? 0} ครั้ง`);
}

// [5l4] เรื่องในเรือน (systems/homelife.ts): ราชการของผัว สอนลูก วิชาของญาติ ฉากหลังเลื่อนยศ รอยร้าวหลังผลัดรุ่น แผลที่ลำตัวไม่ทำให้ลำตัวหาย
{
  const before = failed;
  console.log('เรื่องในเรือน:');
  const problems: string[] = [];
  const H = content.balance.homelife;
  // ผู้เล่นหญิง ผัวบ้านขุนนาง 30 ปี
  const husbands = { offers: 0, promoted: 0, punished: 0, duty: 0, incomes: 0 };
  for (let seed = 0; seed < 25; seed++) {
    const c = makeCtx(emptyState(31000 + seed), content);
    const hero = bootstrapScenario(c);
    const wife = spawnLocal(c, hero, { sex: 'f', age: 22, distance: 'near' });
    hero.birthDay = c.state.meta.day - 26 * 365;
    wed(c, hero, wife);
    wife.dynastyId = hero.dynastyId;
    c.state.meta.playerCharacterId = wife.id;
    for (let y = 0; y < 30; y++) {
      hero.deathDay = null;
      const r = husbandYearTick(c);
      husbands.incomes += r.lines.length;
      const id = r.event?.def.id;
      if (id === 'husband.office_offer') { husbands.offers++; chooseOption(c, r.event!, 'patrol'); }
      else if (id === 'husband.promoted') { husbands.promoted++; const was = hero.social.sakdina; chooseOption(c, r.event!, 'quiet'); if (hero.social.sakdina <= was) problems.push('ผัวได้เลื่อนยศแล้วศักดินาไม่ขึ้น'); }
      else if (id === 'husband.punished') { husbands.punished++; chooseOption(c, r.event!, 'accept'); }
      else if (r.event) { husbands.duty++; chooseOption(c, r.event, r.event.def.id === 'husband.gift_for_wife' ? 'take' : 'excuse'); }
      c.state.meta.day += 365;
      hero.birthDay += 365; // คงอายุไว้ในวัยราชการ
    }
  }
  if (!husbands.offers || !husbands.promoted || !husbands.duty || !husbands.incomes) problems.push(`ราชการของผัวไม่เดิน ${JSON.stringify(husbands)}`);
  // ผู้เล่นชายไม่ได้เรื่องของผัว
  {
    const c = makeCtx(emptyState(31100), content);
    bootstrapScenario(c);
    if (husbandYearTick(c).event) problems.push('ผู้เล่นชายได้ event ราชการของผัว');
  }
  // สอนลูก: ไม่เกินที่ครูรู้ และตำราประจำตระกูลใช้ได้
  {
    const c = makeCtx(emptyState(31200), content);
    const h = bootstrapScenario(c);
    const kid = spawnCharacter(c, { name: 'ลูก', sex: 'm', birthYear: 2280, estate: 'noble', father: h });
    h.skills['combat'] = 24;
    kid.skills['combat'] = 20;
    const p = prepareEvent(c, 'family.teach_child', { actor: h.id, child: kid.id });
    if (p.options.some((o) => o.id === 'medicine') || !p.options.some((o) => o.id === 'combat') || !p.options.some((o) => o.id === 'manual')) problems.push(`ตัวเลือกสอนลูกผิด: ${p.options.map((o) => o.id).join(',')}`);
    chooseOption(c, p, 'combat');
    if (kid.skills['combat'] !== 24) problems.push(`สอนเกินที่ครูรู้: ${kid.skills['combat']}`);
    chooseOption(c, prepareEvent(c, 'family.teach_child', { actor: h.id, child: kid.id }), 'manual');
    if (!((kid.skills['goldsmith'] ?? 0) > H.teachGain)) problems.push('เรียนจากตำราช่างทองแล้วไม่ได้วิชา');
  }
  // ญาติเก่งขึ้นตามวัย ไม่เกินเพดาน
  {
    const c = makeCtx(emptyState(31300), content);
    const h = bootstrapScenario(c);
    for (let y = 0; y < 40; y++) { kinSkillsYearTick(c); c.state.meta.day += 365; }
    const kin = Object.values(c.state.characters).filter((x) => x.id !== h.id && x.dynastyId === h.dynastyId);
    const tops = kin.map((x) => Math.max(0, ...Object.values(x.skills)));
    if (!tops.some((t) => t >= H.kinSkillCap[0] * 0.9)) problems.push(`ญาติไม่เก่งขึ้นตามวัย (${tops.join(',')})`);
    if (tops.some((t) => t > H.kinSkillCap[1])) problems.push('วิชาของญาติเกินเพดาน');
  }
  // เลื่อนยศแล้วมีฉากกับเมีย เฉพาะคนที่มีเมีย
  {
    const c = makeCtx(emptyState(31400), content);
    const h = bootstrapScenario(c);
    h.birthDay = c.state.meta.day - 26 * 365;
    applyCareer(c, h, 'enter_dept', 'patrol');
    const single = prepareEvent(c, 'career.promotion', { actor: h.id });
    if (prepareFollowUp(c, single, chooseOption(c, single, 'accept'))) problems.push('คนไม่มีเมียได้ฉากบอกข่าวเมีย');
    const wife = spawnLocal(c, h, { sex: 'f', age: 22, distance: 'near' });
    wed(c, h, wife);
    const down = prepareEvent(c, 'career.punished', { actor: h.id, spouse: wife.id });
    if (prepareFollowUp(c, down, chooseOption(c, down, 'demote'))?.def.id !== 'family.demoted_home') problems.push('ถูกลดยศแล้วไม่มีฉากกลับเรือน');
  }
  // แผลที่ลำตัว/ศีรษะเน่า: ตายหรือหาย แต่ไม่ "สูญเสียลำตัว"
  let lostTorso = 0;
  for (let i = 0; i < 200; i++) {
    const c = makeCtx(emptyState(31500 + i), content);
    const h = bootstrapScenario(c);
    const w = inflictWound(c, h, selectPart(c, h, { tag: 'body:torso' })!, 'cut', 0.7, null, null);
    w.stage = 'festering';
    w.stageSinceDay = c.state.meta.day - 10;
    if (tickWounds(c, h).some((o) => o.result === 'lost_part')) lostTorso++;
  }
  if (lostTorso) problems.push(`สูญเสียลำตัวทั้งที่ยังมีชีวิต ${lostTorso}/200`);
  check('เรื่องในเรือน', problems.slice(0, 5));
  if (failed === before) console.log(`  ✓ ผัว 25 เรือน × 30 ปี: ชวนเข้ากรม ${husbands.offers} เลื่อนยศ ${husbands.promoted} ต้องโทษ ${husbands.punished} เรื่องในกรม ${husbands.duty} · สอนลูกไม่เกินที่ครูรู้ · ฉากหลังเลื่อนยศเฉพาะคนมีเมีย · ลำตัวไม่หาย`);
}

// [5l5] ความสำเร็จ ฉายาชีวิต และการ์ดสรุป (systems/achievements.ts, views.ts) — ปลดครั้งเดียวต่อเกม ฉายาไม่ว่าง การ์ดไม่มีค่าหลุด
{
  const before = failed;
  console.log('ความสำเร็จและการ์ดสรุป:');
  const problems: string[] = [];
  if (new Set(ACHIEVEMENTS.map((a) => a.id)).size !== ACHIEVEMENTS.length) problems.push('id ความสำเร็จซ้ำ');
  const c = makeCtx(emptyState(31600), content);
  const h = bootstrapScenario(c);
  if (newAchievements(c).length) problems.push(`เริ่มเกมก็ปลดแล้ว: ${Object.keys(c.state.meta.achieved ?? {}).join(',')}`);
  h.social.wealth = 1200;
  h.merit = 120;
  const got = newAchievements(c).map((a) => a.id);
  if (!got.includes('rich') || !got.includes('merit')) problems.push(`เงิน 1,200 บุญ 120 แล้วไม่ปลด: ${got.join(',')}`);
  if (newAchievements(c).length) problems.push('ปลดซ้ำ');
  if (achievementsView(c).filter((a) => a.year !== undefined).length !== got.length) problems.push('หน้ารวมไม่ตรงกับที่ปลด');
  if (achievementsView(null).some((a) => a.year !== undefined)) problems.push('ยังไม่มีเกมแต่หน้ารวมบอกว่าปลดแล้ว');
  h.deathDay = c.state.meta.day;
  h.deathCause = 'situation:smallpox';
  const pushed: Push[] = [];
  settlePlayerDeath(c, [], (m) => pushed.push(m));
  const died = pushed.find((m) => m.type === 'playerDied');
  const lives = c.state.dynasties[c.state.meta.playerDynastyId]!.lives ?? [];
  if (died?.type !== 'playerDied' || !died.notice.epithet || lives.length !== 1 || lives[0]!.epithet !== died.notice.epithet) problems.push('ตายแล้วไม่จดฉายา หรือฉายาไม่ตรงกัน');
  const cards = [died?.type === 'playerDied' ? died.notice.card : null, endingView(c, 'era', 2288).card];
  for (const k of cards) if (!k || /undefined|NaN|null|\{[a-z]+\}/.test(JSON.stringify(k))) problems.push(`การ์ดมีค่าหลุด: ${JSON.stringify(k)}`);
  check('ความสำเร็จและการ์ดสรุป', problems);
  if (failed === before) console.log(`  ✓ ความสำเร็จ ${ACHIEVEMENTS.length} อย่าง ปลดครั้งเดียว · ฉายา "${lives[0]!.epithet}" · การ์ดชีวิตและการ์ดตระกูลครบ`);
}

// [5l6] อาชีพ ราคาข้าว เป้าหมายหลายปี และข่าวตามระยะ (systems/livelihood.ts)
{
  const before = failed;
  console.log('อาชีพและเศรษฐกิจ:');
  const problems: string[] = [];
  const c = makeCtx(emptyState(31700), content);
  const h = bootstrapScenario(c);
  const at = (y: number) => { c.state.meta.day = yearStart(c, y) + 40; h.birthDay = c.state.meta.day - 30 * 365; };
  const income = (id: string) => yearlyIncome(c, h, workTrades(c).find((t) => t.id === id)!);
  for (const t of workTrades(c)) h.skills[t.skill] = 40;
  const mean = (id: string, ys: number[]) => ys.reduce((a, y) => { at(y); return a + income(id); }, 0) / ys.length;
  const calm = [2290, 2292, 2294, 2296, 2298, 2300, 2340, 2345];
  const ratio = Object.fromEntries(workTrades(c).map((t) => [t.id, mean(t.id, [2311, 2312]) / mean(t.id, calm)]));
  if (!(ratio['farmer']! > ratio['goldsmith']! + 0.3)) problems.push(`ปีข้าวยากกระทบชาวนากับช่างไม่ต่างกัน ${JSON.stringify(ratio)}`);
  at(2311);
  const famine = ricePrice(c, 'ayutthaya');
  at(2292);
  if (!(famine > 1.8 && ricePrice(c, 'ayutthaya') < 1.4)) problems.push(`ราคาข้าวปีข้าวยาก ${famine.toFixed(2)}`);
  if (ricePrice(c, 'ayutthaya') !== ricePrice(c, 'ayutthaya')) problems.push('ราคาข้าวไม่คงที่ในปีเดียวกัน');
  // เปลี่ยนอาชีพได้ และเข้ารับราชการแล้วอาชีพหยุด
  setOccupation(c, h, 'farmer');
  setOccupation(c, h, 'boat_trader');
  const purse0 = h.social.wealth;
  livelihoodMonthTick(c);
  if (!(h.social.wealth > purse0)) problems.push('ทำงานครบเดือนแล้วไม่ได้เงิน');
  applyCareer(c, h, 'enter_dept', 'patrol');
  livelihoodMonthTick(c);
  if (h.occupation) problems.push('รับราชการแล้วยังมีอาชีพเดิม');
  // เป้าหมาย: ใช้เวลาหลายปี สำเร็จและล้มได้ทั้งคู่
  const tally: Record<string, [number, number]> = {};
  for (const goal of ['trade:goldsmith', 'shop']) {
    const t = (tally[goal] = [0, 0]);
    for (let i = 0; i < 80; i++) {
      const g = makeCtx(emptyState(31800 + i), content);
      const p = bootstrapScenario(g);
      p.birthDay = g.state.meta.day - 25 * 365;
      p.social.wealth = 100;
      startGoal(g, p, goal);
      const began = g.state.meta.day;
      while (p.goal && g.state.meta.day - began < 9 * 365) {
        g.state.meta.day += 365;
        const e = goalYearEvent(g);
        if (e && g.state.meta.day - began < 365 * 2 && /_done|failed/.test(e.def.id)) problems.push(`${goal} รู้ผลเร็วไป`);
        if (e?.def.id.endsWith('_done')) t[0]++;
        else if (e?.def.id === 'goal.failed_last') t[1]++;
        if (e) chooseOption(g, e, e.def.id === 'goal.failed' ? 'retry' : e.options.find((o) => !e.locked.has(o.id) && o.id !== 'drop')!.id);
      }
      if (p.goal) problems.push(`${goal} ไม่จบ`);
    }
    if (!t[0] || !t[1]) problems.push(`${goal} สำเร็จ ${t[0]} ล้ม ${t[1]} — ต้องเกิดได้ทั้งสองทาง`);
  }
  // ข่าวตามระยะ
  if (newsDelay(c, capitalAt(c)) !== 0) problems.push('อยู่เมืองหลวงแต่ข่าวช้า');
  const far = Object.keys(content.places).map((p) => newsDelay(c, p));
  if (!(Math.max(...far) >= 2)) problems.push(`เมืองไกลได้ข่าวไม่ช้ากว่า (${far.join(',')})`);
  check('อาชีพและเศรษฐกิจ', [...new Set(problems)]);
  if (failed === before) console.log(`  ✓ ปีข้าวยากรายได้เทียบปีปกติ ${Object.entries(ratio).map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(' · ')} · เป้าหมาย (สำเร็จ/ล้ม) ${Object.entries(tally).map(([k, v]) => `${k} ${v.join('/')}`).join(' · ')} · ข่าวถึงเมืองไกลสุดช้า ${Math.max(...far)} วัน`);
}

// [5l7] บวชไม่สึก (systems/monk.ts) และลักษณะที่ตกทอด/คำชาวบ้าน (factory.ts, views.ts familyTalk)
{
  const before = failed;
  console.log('บวชไม่สึกและลักษณะตกทอด:');
  const problems: string[] = [];
  const c = makeCtx(emptyState(32000), content);
  const h = bootstrapScenario(c);
  const son = spawnCharacter(c, { name: 'ลูกชาย', sex: 'm', birthYear: 2262, estate: 'noble', father: h, dynastyId: h.dynastyId, householdId: h.householdId });
  h.birthDay = c.state.meta.day - 55 * 365;
  h.social.wealth = 100;
  setOccupation(c, Object.assign(h, { skills: { ...h.skills, farming: 10 } }), 'farmer');
  const home = h.householdId!;
  c.state.households[home]!.headId = h.id;
  chooseOption(c, prepareEvent(c, 'ritual.late_ordination', { actor: h.id }), 'ordain');
  if (whereabouts(c, h) !== 'temple' || h.householdId || h.occupation || h.social.wealth !== 0 || son.social.wealth < 100) problems.push('บวชไม่สึกแล้วยังอยู่เรือน มีอาชีพ หรือไม่ได้แบ่งทรัพย์');
  if (c.state.households[home]?.headId === h.id) problems.push('พระยังเป็นหัวเรือน');
  const seen = new Set<string>();
  for (let d = 0; d < 365 * 6 && isAlive(h); d++) for (const s of advanceDay(c)) if (s.type === 'event') {
    seen.add(s.prepared.def.id);
    if (!(s.prepared.def.trigger.at ?? ['home']).includes('temple')) problems.push(`พระได้เรื่องที่ไม่ใช่ที่วัด: ${s.prepared.def.id}`);
    const o = s.prepared.options.find((x) => !s.prepared.locked.has(x.id) && x.id !== 'disrobe');
    if (o) chooseOption(c, s.prepared, o.id);
  }
  if (isAlive(h) && ![...seen].some((id) => id.startsWith('monk.'))) problems.push('อยู่วัด 6 ปีไม่มีเรื่องที่วัดเลย');
  const txt = load('text.th.json') as Record<string, string>;
  if (isAlive(h)) {
    playerView(c, txt); // พระไม่มีเรือน — ทุกแผงต้องเปิดได้
    if (minorWifeProblem(c, h) !== 'บวชอยู่' || goalOffers(c, h).some((o) => !o.problem) || workTrades(c).some((t) => !occupationProblem(c, h, t))) problems.push('พระยังรับเมีย ตั้งเป้าหมาย หรือทำอาชีพได้');
    chooseOption(c, prepareEvent(c, 'monk.leave', { actor: h.id }), 'disrobe');
    if (whereabouts(c, h) !== 'home' || !h.householdId || h.social.estate !== 'noble') problems.push('ลาสิกขาแล้วไม่ได้กลับเรือน');
  }
  // ความดกตกทอดและมีผลจริง
  const g = makeCtx(emptyState(32001), content);
  const kidsOf = (f: number) => {
    const p = spawnCharacter(g, { name: 'พ่อ', sex: 'm', birthYear: 2250, estate: 'noble' });
    const m = spawnCharacter(g, { name: 'แม่', sex: 'f', birthYear: 2252, estate: 'noble' });
    p.fecundity = m.fecundity = f;
    let sum = 0;
    for (let i = 0; i < 400; i++) sum += spawnCharacter(g, { name: 'ลูก', sex: 'f', birthYear: 2275, estate: 'noble', father: p, mother: m }).fecundity ?? 0;
    return sum / 400;
  };
  const [up, down] = [kidsOf(1.5), kidsOf(-1.5)];
  if (!(up > 0.55 && down < -0.55)) problems.push(`ความดกไม่ตกทอด (${up.toFixed(2)} / ${down.toFixed(2)})`);
  const talk = (body: number, kids: number) => familyTalk(g, { constitution: body, fecundity: kids } as Character);
  if (!talk(1, 1) || !talk(-1, -1) || talk(0, 0) || /[0-9%]/.test(talk(1, -1))) problems.push('คำชาวบ้านไม่ตรงกับลักษณะ หรือบอกเป็นตัวเลข');
  check('บวชไม่สึกและลักษณะตกทอด', [...new Set(problems)]);
  if (failed === before) console.log(`  ✓ บวชแล้วอยู่วัด แบ่งทรัพย์ พ้นหัวเรือน ได้เฉพาะเรื่องที่วัด (${[...seen].join(', ')}) ลาสิกขากลับเรือนได้ · ลูกของบ้านลูกดก ${up.toFixed(2)} บ้านลูกน้อย ${down.toFixed(2)} · คำชาวบ้านไม่มีตัวเลข`);
}

// [5l8] คืนสวรรคต พ.ศ. 2301 (event princes2301.*) และกรมพระคลัง/กรมหมอยา (offices.json)
{
  const before = failed;
  console.log('เจ้าสามกรม 2301 และกรมใหม่:');
  const problems: string[] = [];
  const at = (seed: number, day: number) => {
    const c = makeCtx(emptyState(seed), content);
    const h = bootstrapScenario(c);
    h.sex = 'm';
    h.social.estate = 'noble';
    h.birthDay = yearStart(c, 2301) - yearsToDays(20);
    c.state.meta.day = yearStart(c, 2301) + day;
    return { c, h };
  };
  const today = (c: Ctx) => historyEventsToday(c).map((p) => p.def.id).filter((id) => id.startsWith('princes2301.'));
  // วันสวรรคตตามพงศาวดาร: แรม 5 ค่ำ เดือน 6 · วันสำเร็จโทษ แรม 13 ค่ำ (lore: event.three_princes_2301)
  const lunar = (d: number) => { const { c } = at(33000, d); const l = lunarOf(c); return `${l.month}/${l.waxing ? 'ขึ้น' : 'แรม'} ${l.phaseDay}`; };
  const days = ['princes2301.night', 'princes2301.news'].map((e) => content.historyEvents.find((s) => s.event === e)!.day);
  if (lunar(days[0]!) !== '6/แรม 5' || lunar(days[1]!) !== '6/แรม 13') problems.push(`วันไม่ตรงพงศาวดาร (${days.map(lunar).join(', ')})`);
  let caught = 0;
  for (let i = 0; i < 60; i++) for (const pick of ['princes', 'doors']) {
    const { c, h } = at(33001 + i, days[0]!);
    if (today(c).join() !== 'princes2301.night') { problems.push(`คืนสวรรคตได้ ${today(c).join() || 'ไม่มีเรื่อง'}`); continue; }
    chooseOption(c, prepareEvent(c, 'princes2301.night', { actor: h.id }), pick);
    c.state.meta.day += days[1]! - days[0]!;
    const want = pick === 'princes' ? 'princes2301.hunted' : 'princes2301.news';
    if (today(c).join() !== want) problems.push(`เลือก ${pick} แล้วได้ ${today(c).join() || 'ไม่มีเรื่อง'} แทน ${want}`);
    if (pick === 'princes') {
      const wounds = Object.keys(c.state.wounds).length;
      chooseOption(c, prepareEvent(c, 'princes2301.hunted', { actor: h.id }), 'wait');
      if (Object.keys(c.state.wounds).length > wounds) caught++;
    }
  }
  if (caught < 12 || caught > 42) problems.push(`อยู่เฉยถูกลงโทษ ${caught}/60 ไม่ใกล้ 45%`);
  // กรมใหม่: ไม่มีวิชาเลือกไม่ได้ มีวิชาแล้วไต่ถึงขั้นสูงสุดได้ และชื่อบรรดาศักดิ์ครบ
  const tops: string[] = [];
  for (const [opt, dept, skill] of [['treasury', 'royal_treasury', 'stewardship'], ['physicians', 'royal_physicians', 'medicine']] as const) {
    const { c, h } = at(33100, 10);
    h.office = { postId: 'page', sinceDay: c.state.meta.day, favor: 0 };
    h.skills[skill] = 0;
    if (prepareEvent(c, 'career.assign_department', { actor: h.id }).options.some((o) => o.id === opt)) problems.push(`${dept} เลือกได้ทั้งที่ไม่มีวิชา`);
    h.skills[skill] = 40;
    const p = prepareEvent(c, 'career.assign_department', { actor: h.id });
    if (!p.options.some((o) => o.id === opt)) { problems.push(`${dept} มีวิชาแล้วยังเลือกไม่ได้`); continue; }
    chooseOption(c, p, opt);
    const posts = content.offices.departments.find((d) => d.id === dept)!.posts;
    const titles = [h.social.title];
    for (let r = 1; r < posts.length - 1; r++) { chooseOption(c, prepareEvent(c, 'career.promotion', { actor: h.id }), 'accept'); titles.push(h.social.title); }
    if (h.office?.deptId !== dept || h.office.postId !== posts[posts.length - 1]!.id || titles.some((t) => t?.includes('{'))) problems.push(`${dept} ไต่ไม่ถึงขั้นสูงสุด (${titles.join(' → ')})`);
    tops.push(titles.join(' → '));
  }
  check('เจ้าสามกรม 2301 และกรมใหม่', [...new Set(problems)]);
  if (failed === before) console.log(`  ✓ วันตรงจันทรคติ · เข้าข้างเจ้าสามกรมถูกตามตัว (อยู่เฉยถูกโบย ${caught}/60) คนอื่นได้แค่ข่าว · ${tops.join(' · ')}`);
}

// [5l9] เรื่องงานของหญิง (event women.*): หญิงเจอในการเล่นจริง ชายไม่เจอ และทุกตัวเลือกเลือกแล้วจบได้
{
  const before = failed;
  console.log('เรื่องงานของหญิง:');
  const problems: string[] = [];
  const ids = Object.keys(content.events).filter((id) => id.startsWith('women.'));
  const seen = { m: new Map<string, number>(), f: new Map<string, number>() };
  for (const sex of ['m', 'f'] as const) for (let i = 0; i < 12; i++) {
    const c = makeCtx(emptyState(34000 + i), content);
    const h = bootstrapScenario(c);
    c.state.meta.day = yearStart(c, 2330) + 5;
    h.sex = sex;
    h.birthDay = c.state.meta.day - yearsToDays(24);
    h.social.wealth = 100;
    for (let d = 0; d < 365 * 15 && isAlive(h); d++) for (const s of advanceDay(c)) if (s.type === 'event') {
      if (s.prepared.def.id.startsWith('women.')) seen[sex].set(s.prepared.def.id, (seen[sex].get(s.prepared.def.id) ?? 0) + 1);
      const open = s.prepared.options.filter((x) => !s.prepared.locked.has(x.id));
      if (open.length) chooseOption(c, s.prepared, open[(i + d) % open.length]!.id);
    }
  }
  if (seen.m.size) problems.push(`ชายได้เรื่องของหญิง: ${[...seen.m.keys()].join(', ')}`);
  for (const id of ids) if (!seen.f.has(id)) problems.push(`หญิง 12 ชีวิตไม่เคยเจอ ${id}`);
  for (const id of ids) for (const o of content.events[id]!.options) {
    const c = makeCtx(emptyState(34100), content);
    const h = bootstrapScenario(c);
    h.sex = 'f';
    h.social.wealth = 100;
    const p = prepareEvent(c, id, { actor: h.id });
    if (!p.options.some((x) => x.id === o.id)) problems.push(`${id}/${o.id} มีเงินพอแต่เลือกไม่ได้`);
    else chooseOption(c, p, o.id);
  }
  check('เรื่องงานของหญิง', problems);
  if (failed === before) console.log(`  ✓ 12 ชีวิต × 15 ปี: ${ids.map((id) => `${id.slice(6)} ${seen.f.get(id)}`).join(' · ')} · ชายไม่เจอ`);
}

// [5n] PLAN 3b ลูกไข้หนัก (docs/design-sick-child.md): ลูกของผู้เล่นในเรือนที่ทอยตายด้วยไข้ ส่วนหนึ่งกลายเป็น event ให้เลือกรักษา
// (หลานไม่ได้) · ตายใน event แล้วได้งานศพ/มรดก/ออกจากเรือนทันที · ตัวเลือกมีครบและหมอยาเสียเงิน
{
  const before = failed;
  console.log('ลูกไข้หนัก:');
  const problems: string[] = [];
  const M = content.balance.mortality;
  const keep = { young: M.young, smallpoxYearChance: M.smallpoxYearChance };
  M.young = 0.4; M.smallpoxYearChance = 0; // ให้ทอยตายบ่อยพอจะเห็นทั้งสองทาง (คืนค่าท้ายข้อ)
  let events = 0, diceDeaths = 0, grandEvents = 0;
  for (let i = 0; i < 60; i++) {
    const ctx = makeCtx(emptyState(500 + i), content);
    const hero = bootstrapScenario(ctx);
    ctx.state.meta.day = yearStart(ctx, 2300);
    hero.birthDay = ctx.state.meta.day - yearsToDays(30);
    const kid = spawnCharacter(ctx, { name: 'ลูกป่วย', sex: 'm', birthYear: 2297, estate: 'noble', father: hero, dynastyId: hero.dynastyId, householdId: hero.householdId });
    kid.constitution = 0;
    mortalityYearTick(ctx);
    if (ctx.state.meta.childIllness === kid.id) events++;
    else if (!isAlive(kid)) diceDeaths++;
    // หลาน (ลูกของลูก) ไม่ได้ event — ใช้ลูกเต๋าเดิม
    delete ctx.state.meta.childIllness;
    const grown = spawnCharacter(ctx, { name: 'ลูกโต', sex: 'm', birthYear: 2280, estate: 'noble', father: hero, dynastyId: hero.dynastyId, householdId: hero.householdId });
    const grand = spawnCharacter(ctx, { name: 'หลานป่วย', sex: 'm', birthYear: 2297, estate: 'noble', father: grown, dynastyId: hero.dynastyId, householdId: hero.householdId });
    grand.constitution = 0;
    for (const c of Object.values(ctx.state.characters)) if (c.id !== grand.id && c.id !== hero.id) c.deathGraceUntil = ctx.state.meta.day + 400;
    mortalityYearTick(ctx);
    if (ctx.state.meta.childIllness === grand.id) grandEvents++;
  }
  Object.assign(M, keep);
  if (events < 10 || diceDeaths < 5) problems.push(`ลูกของผู้เล่นควรได้ทั้ง event และตายด้วยลูกเต๋า (event ${events} ลูกเต๋า ${diceDeaths} จาก 60)`);
  if (grandEvents) problems.push(`หลานได้ event ลูกไข้หนัก ${grandEvents} ครั้ง (ควรเป็นเฉพาะลูกของผู้เล่น)`);
  // event: ตัวเลือกครบ หมอยาเสียเงิน ตายแล้วถูกจัดการทันที
  const text = load('text.th.json') as Record<string, string>;
  let settled = false, paid = false;
  for (let i = 0; i < 40 && !settled; i++) {
    const ctx = makeCtx(emptyState(700 + i), content);
    const hero = bootstrapScenario(ctx);
    hero.social.wealth = 20;
    const kid = spawnCharacter(ctx, { name: 'ลูกป่วย', sex: 'f', birthYear: yearOf(ctx, ctx.state.meta.day) - 2, estate: 'noble', father: hero, dynastyId: hero.dynastyId, householdId: hero.householdId });
    const p = prepareEvent(ctx, 'family.child_grave_illness', { actor: hero.id, child: kid.id });
    if (i === 0) {
      const v = eventView(ctx, p, text);
      if (v.options.length !== 4 || v.options.some((o) => !o.text || /[{}]/.test(o.text) || !o.hint?.includes('ราว'))) problems.push(`ตัวเลือกลูกไข้หนักไม่ครบ/ไม่มีคำใบ้ความเสี่ยง: ${v.options.map((o) => o.text + ' | ' + o.hint).join(' / ')}`);
      if (/[{}]/.test(v.text)) problems.push(`ข้อความลูกไข้หนักมีตัวแปรค้าง: ${v.text}`);
      const w = hero.social.wealth;
      chooseOption(ctx, p, 'physician');
      paid = hero.social.wealth <= w - 3 + 1e-9;
      continue;
    }
    chooseOption(ctx, p, 'wait');
    if (!isAlive(kid)) {
      settled = !ctx.state.households[hero.householdId!]!.memberIds.includes(kid.id);
      if (!settled) problems.push('ลูกที่ตายใน event ยังค้างอยู่ในเรือน (ไม่ได้จัดการการตาย)');
      settled = true;
    }
  }
  if (!paid) problems.push('ตามหมอยาแล้วเงินไม่ลด 3 ตำลึง');
  // ผู้เล่นตายในรอบทอยเดียวกับที่ลูกได้ event → ไม่มีใครเลือก ลูกต้องทอยตายด้วยค่าเฉลี่ยของตัวเลือก (0.5) ไม่รอดฟรี
  let orphanDeaths = 0, orphanLogs = 0, orphanStuck = 0;
  const ORPHAN_N = 200;
  for (let i = 0; i < ORPHAN_N; i++) {
    const ctx = makeCtx(emptyState(900 + i), content);
    const hero = bootstrapScenario(ctx);
    ctx.state.meta.day = yearStart(ctx, 2300) - 1;
    const kid = spawnCharacter(ctx, { name: 'ลูกป่วย', sex: 'f', birthYear: 2297, estate: 'noble', father: hero, dynastyId: hero.dynastyId, householdId: hero.householdId });
    kid.deathGraceUntil = ctx.state.meta.day + 400; // กันลูกเต๋ารายปีฆ่าก่อน — วัดเฉพาะทางที่ส่ง event ไม่ได้
    ctx.state.meta.childIllness = kid.id;
    markDead(ctx, hero, 'situation:illness');
    const out = advanceDay(ctx);
    if (ctx.state.meta.childIllness) problems.push('ค้าง meta.childIllness หลังผู้เล่นตาย');
    if (out.some((o) => o.type === 'event' && o.prepared.def.id === 'family.child_grave_illness')) problems.push('ส่ง event ลูกไข้หนักทั้งที่ผู้เล่นตายแล้ว');
    if (!isAlive(kid)) {
      orphanDeaths++;
      if (out.some((o) => o.type === 'log' && o.line.startsWith(`${kid.name}เจ็บไข้ตาย`))) orphanLogs++;
      if (Object.values(ctx.state.households).some((h) => h.memberIds.includes(kid.id))) orphanStuck++;
    }
  }
  const orphanRate = orphanDeaths / ORPHAN_N;
  if (orphanRate < 0.38 || orphanRate > 0.62) problems.push(`ลูกไข้หนักที่ผู้เล่นตายไปก่อน ตาย ${(orphanRate * 100).toFixed(0)}% (ควรราว 50% เท่าเลือกสุ่ม)`);
  if (orphanLogs !== orphanDeaths) problems.push(`ลูกไข้หนักที่ตายเพราะไม่มีคนรักษา ไม่ขึ้น log ${orphanDeaths - orphanLogs} คน`);
  if (orphanStuck) problems.push(`ลูกไข้หนักที่ตายเพราะไม่มีคนรักษา ยังค้างในเรือน ${orphanStuck} คน`);
  check('ลูกไข้หนัก', problems);
  if (failed === before) console.log(`  ✓ ลูกของผู้เล่น: event ${events} · ตายด้วยลูกเต๋า ${diceDeaths} (จาก 60, ความเสี่ยงที่ตั้งไว้สูง) · หลานไม่ได้ event · ตัวเลือก 4 แบบมีคำใบ้ · หมอยาเสียเงิน · ตายแล้วออกจากเรือนทันที · ผู้เล่นตายก่อน ลูกยังเสี่ยง ${(orphanRate * 100).toFixed(0)}% (n=${ORPHAN_N})`);
}

// [5m] ชั้น 2c: ปลูกฝีให้ลูก (ตั้งแต่ 2382) — เสนอครั้งเดียวต่อเด็กที่ยังไม่เคยเป็นไข้ทรพิษ; ปลูกแล้วภูมิคุ้มกัน; เสี่ยงตายต่ำ
{
  const before = failed;
  console.log('ปลูกฝี:');
  const problems: string[] = [];
  /** ผู้เล่น + ภรรยา + ลูกอายุ 5 ขวบ ณ ปี year (ฉากเริ่มผู้เล่นอายุ 7 ไม่มีลูก) */
  const family = (seed: number, year: number) => {
    const c = makeCtx(emptyState(seed), content);
    const h = bootstrapScenario(c);
    const wife = spawnCharacter(c, { name: 'ภรรยา', sex: 'f', birthYear: 2290, estate: 'noble', dynastyId: null, householdId: null });
    marry(c, h, wife);
    const kid = spawnCharacter(c, { name: 'ลูกทดสอบ', sex: 'f', birthYear: 2285, estate: 'noble', father: h, mother: wife });
    c.state.meta.day = yearStart(c, year);
    kid.birthDay = c.state.meta.day - 5 * 365;
    kid.hadSmallpox = false;
    return { c, h, kid };
  };
  const early = family(31, 2381);
  if (inoculationEvent(early.c)) problems.push('ออก event ปลูกฝีก่อน 2382');
  const f1 = family(32, 2390);
  const first = inoculationEvent(f1.c);
  if (first?.def.id !== 'health.inoculation') problems.push('หลัง 2382 ไม่เสนอปลูกฝีให้ลูกที่ยังไม่เคยเป็นไข้ทรพิษ');
  if (inoculationEvent(f1.c)) problems.push('เสนอซ้ำให้เด็กที่ถูกเสนอแล้ว');
  const f2 = family(33, 2390);
  f2.kid.hadSmallpox = true;
  if (inoculationEvent(f2.c)) problems.push('เสนอให้เด็กที่เคยเป็นไข้ทรพิษแล้ว');
  const f3 = family(34, 2390);
  f3.kid.birthDay = f3.c.state.meta.day - 16 * 365;
  if (inoculationEvent(f3.c)) problems.push('เสนอให้คนอายุเกิน 14');

  let dead = 0;
  let immune = 0;
  let declinedDead = 0;
  const N = 1200;
  for (let i = 0; i < N; i++) {
    const t = family(9000 + i, 2390);
    chooseOption(t.c, prepareEvent(t.c, 'health.inoculation', { actor: t.h.id, child: t.kid.id }), 'inoculate');
    if (!isAlive(t.kid)) dead++;
    else if (t.kid.hadSmallpox) immune++;
    const u = family(19000 + i, 2390);
    chooseOption(u.c, prepareEvent(u.c, 'health.inoculation', { actor: u.h.id, child: u.kid.id }), 'decline');
    if (!isAlive(u.kid)) declinedDead++;
  }
  if (immune + dead < N * 0.97) problems.push(`ปลูกแล้วไม่ได้ภูมิ: ${immune} รอด + ${dead} ตาย จาก ${N}`);
  if (dead < N * 0.005 || dead > N * 0.04) problems.push(`ปลูกฝีตาย ${dead}/${N} (คาดราว 1.8% ≈ ${Math.round(N * 0.018)})`);
  if (declinedDead) problems.push(`ไม่ปลูกแล้วเด็กตายทันที ${declinedDead}`);
  check('ปลูกฝี', problems.slice(0, 4));
  if (failed === before) console.log(`  ✓ ไม่ออกก่อน 2382 · เสนอครั้งเดียวต่อเด็กที่ยังไม่เคยเป็นไข้ทรพิษอายุ 1–14 · ปลูกแล้วได้ภูมิ ตาย ${dead}/${N} (${(100 * dead / N).toFixed(1)}%) · ไม่ปลูกไม่มีใครตาย`);
}

// [5m9] ทางสายมืด (dark.ts): ถูกจับแล้วต้องเจ็บจริง ความลับปิดได้ เด็กไม่เกี่ยวกับเรื่องชู้ และไม่มีใครชวนคบคิดหลัง 2434
{
  const before = failed;
  console.log('ทางสายมืด:');
  const problems: string[] = [];
  const mk = (seed: number, year = 2300) => {
    const c = makeCtx(emptyState(seed), content);
    const h = bootstrapScenario(c);
    c.state.meta.day = yearStart(c, year) + 10;
    h.birthDay = c.state.meta.day - yearsToDays(35);
    h.sex = 'm';
    h.social.wealth = 200;
    return { c, h };
  };
  // ขายข่าว: พลาด = ริบครึ่ง + บางคนถูกประหาร · สำเร็จ = มีความลับติดตัว
  let caught = 0; let dead = 0; let sold = 0;
  for (let i = 0; i < 300; i++) {
    const { c, h } = mk(15000 + i, 2309);
    const r = chooseOption(c, prepareEvent(c, 'dark.sell_news', { actor: h.id }), 'sell');
    if (r.outcome?.failed) {
      caught++;
      if (!isAlive(h)) dead++;
      else if (h.social.wealth > 100) problems.push(`ถูกจับขายข่าวแต่เงินเหลือ ${h.social.wealth}`);
      if (hasSecret(h)) problems.push('ถูกจับแล้วยังนับเป็นความลับ');
    } else {
      sold++;
      if (!hasSecret(h) || h.social.wealth !== 240) problems.push('ขายข่าวสำเร็จแต่ไม่มีความลับติดตัวหรือเงินผิด');
    }
  }
  if (!sold || !caught || dead / Math.max(1, caught) < 0.12 || dead / Math.max(1, caught) > 0.38) problems.push(`ขายข่าว: สำเร็จ ${sold} ถูกจับ ${caught} ตาย ${dead}`);
  // ความลับ → มีคนมาขู่ได้ · จ่ายแล้วจบ
  {
    const { c, h } = mk(77);
    h.marks = { 'dark:secret': c.state.meta.day - 100 };
    let hit = false;
    for (let i = 0; i < 200 && !hit; i++) hit = darkYearEvent(c, h)?.def.id === 'dark.blackmail';
    if (!hit) problems.push('มีความลับแต่ไม่เคยถูกขู่');
    const k = spawnLocal(c, h, { sex: 'm', age: 40, distance: 'near' });
    chooseOption(c, prepareEvent(c, 'dark.blackmail', { actor: h.id, knower: k.id }), 'pay');
    if (hasSecret(h)) problems.push('จ่ายเงินปิดปากแล้วความลับยังอยู่');
    // ความสำเร็จ: เก็บความลับ 20 ปี / ยอมรับเอง / บัญชีเล่มเดียว — ไม่ให้แต้มกับเรื่องที่ทำร้ายคน
    const earned = (marks: Record<string, number>) => {
      const g = mk(81, 2400); g.c.state.meta.playerCharacterId = g.h.id; g.h.marks = marks;
      return newAchievements(g.c).map((x) => x.id).filter((x) => x.startsWith('dark_')).join();
    };
    const now = yearStart(c, 2400);
    if (earned({ 'dark:secret': now - 21 * 365, 'dark:did:ledger': 1 }) !== 'dark_kept') problems.push('เก็บความลับ 20 ปีแล้วไม่ได้ความสำเร็จ');
    if (earned({ 'dark:secret': now - 5 * 365 })) problems.push('เก็บความลับ 5 ปีได้ความสำเร็จแล้ว');
    if (earned({ 'dark:secret': now - 21 * 365, 'dark:quiet': now - 100 })) problems.push('ความลับที่ปิดเรื่องไปแล้วยังได้ความสำเร็จ');
    for (const did of ['field', 'forge']) if (earned({ 'dark:secret': now - 21 * 365, [`dark:did:${did}`]: 1 })) problems.push(`ให้ความสำเร็จกับเรื่องที่ทำร้ายคน (${did})`);
    h.marks = { 'dark:secret': now - 100 };
    chooseOption(c, prepareEvent(c, 'dark.blackmail', { actor: h.id, knower: k.id }), 'confess');
    if (h.marks['dark:confessed'] === undefined) problems.push('ยอมรับเองแล้วไม่ถูกจด');
    chooseOption(c, prepareEvent(c, 'dark.ledger', { actor: h.id }), 'honest');
    if (h.marks['dark:honest'] === undefined) problems.push('ทำบัญชีตรงแล้วไม่ถูกจด');
  }
  // เรื่องชู้: เฉพาะผู้ใหญ่สองฝ่าย และหญิงมีผัว
  {
    const { c, h } = mk(78);
    const her = spawnLocal(c, h, { sex: 'f', age: 30, distance: 'near' });
    const offers = () => interactionsFor(c, h, her).some((a) => a.id === 'affair');
    delete her.local!.wed;
    if (offers()) problems.push('เล่นชู้กับหญิงที่ไม่มีผัว — ต้องเป็นทางเกี้ยวปกติ');
    her.local!.wed = true;
    if (!offers()) problems.push('หญิงมีผัววัยผู้ใหญ่แต่ไม่มีทางเล่นชู้');
    her.birthDay = c.state.meta.day - yearsToDays(17);
    if (offers()) problems.push('มีทางเล่นชู้กับคนอายุต่ำกว่า 18');
    her.birthDay = c.state.meta.day - yearsToDays(30);
    h.birthDay = c.state.meta.day - yearsToDays(17);
    if (offers()) problems.push('ผู้เล่นอายุต่ำกว่า 18 มีทางเล่นชู้');
  }
  // หลังตั้งกระทรวงไม่มีการชวนคบคิด
  {
    const { c, h } = mk(79, PLOT_UNTIL + 2);
    const dept = content.offices.departments[0]!;
    h.office = { deptId: dept.id, postId: dept.posts.find((p) => p.rank >= 1)!.id, sinceDay: c.state.meta.day, favor: 0 };
    for (let i = 0; i < 400; i++) if (darkYearEvent(c, h)?.def.id === 'dark.plot') { problems.push('ยังชวนคบคิดหลัง 2434'); break; }
  }
  check('ทางสายมืด', problems.slice(0, 5));
  if (failed === before) console.log(`  ✓ ขายข่าว 300 ครั้ง: สำเร็จ ${sold} ถูกจับ ${caught} ถูกประหาร ${dead} · ความลับถูกขู่และปิดได้ · ชู้เฉพาะผู้ใหญ่`);
}

// [5m10] ทางสายมืดและเรื่องปลายยุค — จุดที่ผู้ตรวจอิสระลองทำให้พังแล้วเทสต์เดิมจับไม่ได้ (2026-12-27)
{
  const before = failed;
  console.log('ทางสายมืดผ่านเกมจริง:');
  const problems: string[] = [];
  const mk = (seed: number, year = 2300, day = 10) => {
    const c = makeCtx(emptyState(seed), content);
    const h = bootstrapScenario(c);
    c.state.meta.day = yearStart(c, year) + day;
    h.birthDay = c.state.meta.day - yearsToDays(35);
    h.sex = 'm';
    h.social.wealth = 200;
    c.state.households[h.householdId!]!.headId = h.id;
    return { c, h };
  };
  const post = (c: Ctx, h: Character) => {
    const dept = content.offices.departments[0]!;
    h.office = { deptId: dept.id, postId: dept.posts.find((p) => p.rank >= 1)!.id, sinceDay: c.state.meta.day, favor: 0 };
  };
  /** ลองหลาย seed จนพลาดครบ want ครั้ง แล้วตรวจสภาพหลังพลาด */
  const onFail = (id: string, opt: string, base: number, make: (c: Ctx, h: Character) => Record<string, Character['id']>, look: (c: Ctx, h: Character) => string | false) => {
    let fails = 0;
    for (let i = 0; i < 80 && fails < 8; i++) {
      const { c, h } = mk(base + i);
      post(c, h);
      const r = chooseOption(c, prepareEvent(c, id, { actor: h.id, ...make(c, h) }), opt);
      if (!r.outcome?.failed) continue;
      fails++;
      const bad = look(c, h);
      if (bad) { problems.push(`${id}.${opt} พลาดแล้ว${bad}`); return; }
    }
    if (!fails) problems.push(`${id}.${opt} ไม่เคยพลาดเลยใน 80 ครั้ง`);
  };
  const lost = (h: Character) => h.social.wealth < 200;
  onFail('dark.plot', 'join', 16000, () => ({}), (_c, h) => (h.social.wealth > 100 ? 'ไม่ถูกริบทรัพย์' : h.office ? 'ยังมีตำแหน่ง' : false));
  onFail('dark.plot', 'fund', 16100, () => ({}), (_c, h) => (h.social.wealth > 100 ? 'ไม่ถูกริบทรัพย์' : h.office ? 'ยังมีตำแหน่ง' : false));
  onFail('dark.ledger', 'skim', 16200, () => ({}), (_c, h) => (!lost(h) ? 'ไม่เสียเงิน' : h.office ? 'ยังมีตำแหน่ง' : false));
  onFail('dark.affair', 'meet', 16300, (c, h) => ({ target: spawnLocal(c, h, { sex: 'f', age: 30, distance: 'near' }).id }), (_c, h) => (!lost(h) ? 'ไม่เสียค่าปรับ' : !h.woundIds.length ? 'ไม่เจ็บตัว' : false));
  for (const o of ['whisper', 'paper']) onFail('dark.slander', o, 16400, (c, h) => ({ target: spawnLocal(c, h, { sex: 'm', age: 30, distance: 'near' }).id }), (_c, h) => (!lost(h) ? 'ไม่เสียเงิน' : false));
  for (const key of ['war2328', 'war2330', 'war2376', 'war2352', 'war2369']) onFail(`${key}.front`, 'fallback', 16500, () => ({}), (_c, h) => (h.social.wealth > 100 ? 'ไม่ถูกริบทรัพย์' : false));

  // ใส่ร้าย: ปีละครั้งรวมทุกคน ไม่ใช่ต่อคน · ไม่ทำกับเด็ก · สำเร็จแล้วเหยื่อเดือดร้อนจริง
  {
    const { c, h } = mk(16600);
    const [a, b, kid] = [30, 32, 12].map((age) => spawnLocal(c, h, { sex: 'm', age, distance: 'near' })) as [Character, Character, Character];
    const no = (t: Character) => interactionsFor(c, h, t).find((x) => x.id === 'slander')?.problem;
    if (no(a) || no(b)) problems.push('ใส่ร้ายครั้งแรกควรทำได้');
    if (!no(kid)) problems.push('ใส่ร้ายเด็กได้');
    performInteraction(c, h, a, 'slander');
    if (!no(a) || !no(b)) problems.push('ใส่ร้ายคนที่สองได้ในวันเดียวกัน');
    c.state.meta.day += 366;
    if (no(b)) problems.push('ครบปีแล้วยังใส่ร้ายไม่ได้');
    let hurt = false;
    for (let i = 0; i < 30 && !hurt; i++) {
      const s0 = b.stress;
      const r = chooseOption(c, prepareEvent(c, 'dark.slander', { actor: h.id, target: b.id }), 'whisper');
      if (r.outcome?.failed) continue;
      hurt = b.stress > s0;
      break;
    }
    if (!hurt) problems.push('ใส่ร้ายสำเร็จแต่เป้าหมายไม่เดือดร้อน');
  }
  // ในทัพ: เกมจริงพาไปเจออริ จดว่าเจอแล้ว และไม่ออกซ้ำในศึกเดียวกัน
  {
    let met = 0;
    for (let i = 0; i < 30; i++) {
      const { c, h } = mk(16700 + i, 2329);
      c.state.meta.campaigns = { nine_armies: { mode: 'self', soldier: h.id } };
      if (!atWar(c, h)) { problems.push('ตั้งให้ไปทัพแล้วแต่ atWar ไม่รับ'); break; }
      let n = 0;
      for (let d = 0; d < 65 && isAlive(h) && atWar(c, h); d++) n += advanceDay(c).filter((s) => s.type === 'event' && s.prepared.def.id === 'dark.battlefield' && (/[{}]/.test(eventView(c, s.prepared, load('text.th.json') as Record<string, string>).text) ? problems.push('ข้อความอริกลางศึกมีช่องว่างไม่ถูกเติม') : true)).length;
      if (n > 1) problems.push(`เจออริกลางศึก ${n} ครั้งในศึกเดียว`);
      if (n) met++;
      if (h.marks?.['dark:foe:nine_armies'] === undefined && isAlive(h)) problems.push('ผ่านศึกแล้วไม่จดว่าเจออริหรือยัง');
    }
    if (met < 5 || met > 25) problems.push(`เจออริกลางศึก ${met}/30 (คาดราวครึ่ง)`);
  }
  // เกมจริงถามเรื่องลับทุกต้นปี · บัญชีสองเล่มเว้นอย่างน้อย 8 ปี
  {
    let asked = 0;
    for (let i = 0; i < 40; i++) {
      const { c, h } = mk(16800 + i, 2300, 0);
      h.marks = { 'dark:secret': c.state.meta.day - 5 };
      c.state.meta.day = yearStart(c, 2301) - 1;
      for (let d = 0; d < 3; d++) for (const s of advanceDay(c)) if (s.type === 'event' && s.prepared.def.id === 'dark.blackmail') { asked++; if (/[{}]/.test(eventView(c, s.prepared, load('text.th.json') as Record<string, string>).text)) problems.push('ข้อความคนมาขู่มีช่องว่างไม่ถูกเติม'); }
    }
    if (!asked) problems.push('เดินเวลาข้ามปี 40 เกม ไม่มีใครมาขู่เลย');
    const { c, h } = mk(16900);
    post(c, h);
    const days: number[] = [];
    for (let i = 0; i < 600; i++) {
      c.state.meta.day += 100;
      h.birthDay = c.state.meta.day - yearsToDays(35);
      if (darkYearEvent(c, h)?.def.id === 'dark.ledger') days.push(c.state.meta.day);
    }
    if (days.length < 2) problems.push('บัญชีสองเล่มไม่ออกซ้ำเลย');
    if (days.some((d, i) => i > 0 && d - days[i - 1]! <= 8 * 365)) problems.push('บัญชีสองเล่มออกถี่กว่า 8 ปี');
  }
  // โทษที่ลูกรับร่วม: ริบจริงแล้วลูกติดโทษ เห็นบนหน้าตัวละคร และลูกมีทางขออภัยโทษ
  {
    const { c, h } = mk(17000, 2329);
    const son = spawnCharacter(c, { name: 'ลูก', sex: 'm', birthYear: 2329 - 20, estate: h.social.estate, father: h, dynastyId: h.dynastyId, householdId: h.householdId });
    applyCampaign(c, h, { op: 'campaign', role: 'actor', key: 'nine_armies', action: 'forfeit' });
    if (!son.disgrace?.kin) problems.push('พ่อถูกริบเรือนแต่ลูกชายไม่ติดโทษ');
    c.state.meta.playerCharacterId = son.id;
    if (!playerView(c, load('text.th.json') as Record<string, string>).statuses.some((s) => s.label.includes('เข้ารับราชการไม่ได้'))) problems.push('หน้าตัวละครไม่บอกว่าติดโทษ');
    let offered = false;
    for (let i = 0; i < 40 && !offered; i++) {
      son.disgrace = { year: 2329, kin: true };
      c.state.meta.day = yearStart(c, 2331);
      offered = careerYearTick(c).events.some((e) => e.event === 'career.seek_pardon_kin');
    }
    if (!offered) problems.push('ลูกที่ติดโทษไม่เคยได้ทางขออภัยโทษ');
  }
  // เรื่องปลายยุคออกครบในเมืองหลวง · เรือนต่างเมืองได้ข่าวแทนเรื่องที่เกิดในพระนคร
  {
    for (const id of ['siren2485.night', 'flood2485.street', 'cloth2486.mend', 'raid2487.leave', 'peace2488.day', 'rama8.mourning']) {
      const slot = content.historyEvents.find((s) => s.event === id);
      if (!slot) { problems.push(`${id} ไม่อยู่ในตาราง`); continue; }
      const run = (away: boolean) => {
        const { c, h } = mk(17100, slot.year, slot.day);
        c.state.households[h.householdId!]!.placeId = away ? 'ayutthaya' as never : capitalAt(c);
        return { ev: historyEventsToday(c).some((p) => p.def.id === id), news: historyNewsToday(c).length };
      };
      const home = run(false), far = run(true);
      if (!home.ev || home.news) problems.push(`${id} ไม่ออกในเมืองหลวง หรือได้ข่าวซ้อน`);
      if (slot.place === 'capital' ? far.ev || !far.news : !far.ev) problems.push(`${id} ที่ต่างเมืองผิด (event ${far.ev} ข่าว ${far.news})`);
    }
    const { c, h } = mk(17200, 2487, 156);
    h.social.wealth = 0;
    const p = prepareEvent(c, 'raid2487.leave', { actor: h.id });
    if (p.options.filter((o) => !o.risk).length < 1) problems.push('คนไม่มีเงินไม่มีทางหลบระเบิดเลย');
  }
  check('ทางสายมืดผ่านเกมจริง', problems.slice(0, 8));
  if (failed === before) console.log('  ✓ ทุกทางมีโทษจริงเมื่อพลาด · ใส่ร้ายปีละครั้ง · อริกลางศึกครั้งเดียว · ลูกติดโทษและขออภัยได้ · เรื่องปลายยุคออกครบและดูเมืองที่อยู่');
}

// [5m11] บุตรบุญธรรม: ถามเฉพาะคนที่ไม่เหลือผู้สืบ รับแล้วเด็กไม่เกิน 7 ขวบเป็นผู้สืบได้จริง และเกมจริงถามเอง
{
  const before = failed;
  console.log('บุตรบุญธรรม:');
  const problems: string[] = [];
  const lone = (seed: number, age = 50) => {
    const c = makeCtx(emptyState(seed), content);
    const h = bootstrapScenario(c);
    c.state.meta.day = yearStart(c, 2340) - 1;
    for (const x of Object.values(c.state.characters)) if (x.id !== h.id && isAlive(x)) markDead(c, x, 'situation:old_age');
    h.birthDay = c.state.meta.day - yearsToDays(age);
    return { c, h };
  };
  let asked = 0;
  for (let i = 0; i < 40; i++) {
    const { c, h } = lone(18000 + i);
    if (heirCandidates(c, h).length) { problems.push('ตั้งฉากไม่เหลือผู้สืบไม่สำเร็จ'); break; }
    for (let d = 0; d < 2; d++) for (const s of advanceDay(c)) if (s.type === 'event' && s.prepared.def.id === 'family.adopt_child') {
      asked++;
      chooseOption(c, s.prepared, 'take');
      const heir = heirCandidates(c, h)[0]?.ch;
      if (!heir) { problems.push('รับลูกบุญธรรมแล้วยังไม่มีผู้สืบ'); continue; }
      if (ageOf(c, heir) > 7) problems.push(`ลูกบุญธรรมอายุ ${ageOf(c, heir)} เกิน 7 ขวบ`);
      if (c.state.familyNodes[heir.familyNodeId]?.parentage !== 'adopted' || heir.dynastyId !== h.dynastyId || heir.householdId !== h.householdId) problems.push('ลูกบุญธรรมไม่ได้เข้าตระกูลหรือเรือน');
      if (adoptionEvent(c, { ...h, marks: {} })) problems.push('มีผู้สืบแล้วยังถามรับลูก');
      markDead(c, h, 'situation:old_age');
      performHandover(c, h.id);
      if (c.state.meta.playerCharacterId !== heir.id) problems.push('พ่อแม่บุญธรรมตายแล้วเด็กไม่ได้สืบ');
    }
  }
  if (asked < 8 || asked > 32) problems.push(`ถามรับลูก ${asked}/40 (คาดราวครึ่ง)`);
  { const { c, h } = lone(18100, 25); for (let i = 0; i < 30; i++) if (adoptionEvent(c, h)) { problems.push('ถามคนหนุ่มสาวที่ยังมีลูกเองได้'); break; } }
  check('บุตรบุญธรรม', problems.slice(0, 5));
  if (failed === before) console.log(`  ✓ ถาม ${asked}/40 ของคนไม่เหลือผู้สืบ · เด็กไม่เกิน 7 ขวบ เข้าตระกูลและสืบต่อได้`);
}

// [5n] ชั้น 2a: ลอบฆ่าสำเร็จ → ญาติล้างแค้น; พลาดแล้วถูกโบย — เฉพาะผู้เล่นที่สั่งฆ่า
{
  const before = failed;
  console.log('ล้างแค้น:');
  const problems: string[] = [];
  // 1) ลอบฆ่าสำเร็จ → มีเรื่องรอ; พลาด → ถูกโบยเป็นบาดแผล
  let success = 0;
  let caught = 0;
  let caughtWound = 0;
  for (let i = 0; i < 80; i++) {
    const c = makeCtx(emptyState(11000 + i), content);
    const h = bootstrapScenario(c);
    h.birthDay = c.state.meta.day - 25 * 365;
    const victim = spawnLocal(c, h, { sex: 'm', age: 30, distance: 'near' });
    const r = chooseOption(c, prepareEvent(c, 'scheme.assassin', { actor: h.id, target: victim.id }), 'cheap');
    if (r.outcome?.failed) { caught++; if (h.woundIds.length) caughtWound++; }
    else if (c.state.meta.feuds?.some((f) => f.actorId === h.id && f.dueDay > c.state.meta.day)) success++;
  }
  if (success === 0) problems.push('ลอบฆ่าสำเร็จแล้วไม่มีเรื่องล้างแค้นรอ');
  if (caught === 0 || caughtWound !== caught) problems.push(`พลาดถูกจับ ${caught} ครั้ง แต่ถูกโบยเป็นแผล ${caughtWound}`);

  // 2) เรื่องถึงกำหนด → event ออกครั้งเดียวให้ผู้สั่งฆ่า; ผู้สั่งตายแล้วเรื่องจบ ไม่ตกถึงผู้สืบ
  const c2 = makeCtx(emptyState(41), content);
  const h2 = bootstrapScenario(c2);
  h2.birthDay = c2.state.meta.day - 25 * 365;
  c2.state.meta.feuds = [{ actorId: h2.id, dueDay: c2.state.meta.day + 10 }];
  if (feudEvent(c2)) problems.push('ล้างแค้นออกก่อนถึงกำหนด');
  c2.state.meta.day += 20;
  const ev = feudEvent(c2);
  if (ev?.def.id !== 'feud.revenge') problems.push('ถึงกำหนดแล้วไม่มี event ล้างแค้น');
  if (feudEvent(c2)) problems.push('ล้างแค้นออกซ้ำ');
  const c3 = makeCtx(emptyState(42), content);
  const h3 = bootstrapScenario(c3);
  h3.birthDay = c3.state.meta.day - 25 * 365;
  c3.state.meta.feuds = [{ actorId: h3.id, dueDay: c3.state.meta.day - 1 }];
  markDead(c3, h3, 'situation:old_age');
  if (feudEvent(c3) || c3.state.meta.feuds) problems.push('ผู้สั่งฆ่าตายแล้วเรื่องล้างแค้นยังค้างอยู่');

  // 3) ผลของตัวเลือก: ไกล่เกลี่ย/ย้ายไม่มีใครตาย; คุ้มกันตาย ~2.5%; เพิกเฉยตาย ~12%
  const rate = (opt: string, n: number) => {
    let dead = 0;
    for (let i = 0; i < n; i++) {
      const c = makeCtx(emptyState(13000 + i), content);
      const h = bootstrapScenario(c);
      h.birthDay = c.state.meta.day - 25 * 365;
      h.skills['combat'] = 0;
      const a = spawnLocal(c, h, { sex: 'm', age: 35, distance: 'far' });
      chooseOption(c, prepareEvent(c, 'feud.revenge', { actor: h.id, avenger: a.id }), opt);
      if (!isAlive(h)) dead++;
    }
    return dead / n;
  };
  const settle = rate('settle', 300);
  const move = rate('move', 300);
  const guards = rate('guards', 1500);
  const ignore = rate('ignore', 800);
  if (settle !== 0 || move !== 0) problems.push(`ไกล่เกลี่ย/ย้ายไม่ควรมีคนตาย (${settle}, ${move})`);
  if (guards < 0.005 || guards > 0.06) problems.push(`จ้างคนคุ้มกัน ตาย ${(guards * 100).toFixed(1)}% (คาดราว 2.5%)`);
  if (ignore < 0.06 || ignore > 0.2) problems.push(`เพิกเฉย ตาย ${(ignore * 100).toFixed(1)}% (คาดราว 12%)`);
  if (!(ignore > guards * 2)) problems.push('เพิกเฉยควรอันตรายกว่าจ้างคนคุ้มกันชัดเจน');
  check('ล้างแค้น', problems.slice(0, 4));
  if (failed === before) console.log(`  ✓ ฆ่าสำเร็จมีเรื่องรอ (${success}/80) · พลาดถูกโบยเป็นแผลทุกครั้ง (${caught}) · event ออกครั้งเดียวและไม่ตกถึงผู้สืบ · ตาย: ไกล่เกลี่ย/ย้าย 0 · คุ้มกัน ${(guards * 100).toFixed(1)}% · เพิกเฉย ${(ignore * 100).toFixed(1)}%`);
}

// [5o] ผลชดเชยเมื่อตายจากการกระทำกล้า (จมน้ำตอนช่วยคน / ฟันตอนนำจับโจร): ตระกูลได้บารมี ผู้สืบเห็นข้อความ — ตายแบบอื่นไม่ได้
{
  const before = failed;
  console.log('ผลชดเชยการตายอย่างกล้า:');
  const problems: string[] = [];
  const run = (cause: string) => {
    const c = makeCtx(emptyState(77), content);
    const h = bootstrapScenario(c);
    const dyn = c.state.dynasties[h.dynastyId!]!;
    markDead(c, h, cause as never);
    const rep = performHandover(c, h.id);
    return { prestige: dyn.prestige, said: rep.log.some((l) => l.includes('จากไปด้วยความกล้า')) };
  };
  const base = run('situation:old_age');
  const B = content.balance.inheritance;
  for (const cause of B.heroicDeathCauses) {
    const r = run(cause);
    if (!r.said) problems.push(`${cause}: ไม่มีข้อความถึงผู้สืบ`);
    if (Math.abs(r.prestige - base.prestige - B.heroicDeathPrestige) > 0.01) problems.push(`${cause}: บารมีต่างจากตายตามวัย ${(r.prestige - base.prestige).toFixed(2)} (คาด ${B.heroicDeathPrestige})`);
  }
  for (const cause of ['situation:illness', 'situation:feud', 'situation:wound_fever', 'situation:old_age']) {
    const r = run(cause);
    if (r.said || Math.abs(r.prestige - base.prestige) > 0.01) problems.push(`${cause}: ไม่ควรได้ผลชดเชย`);
  }
  // ตัวเลือกที่ตายได้โดยกล้าต้องเป็นสาเหตุเดียวกับที่ชดเชย (กันแก้ cause ใน event แล้วชดเชยหลุด)
  const causesOf = (evId: string, optId: string) => content.events[evId]!.options.find((o) => o.id === optId)!.risk!.fail.effects.flatMap((f) => (f.op === 'kill' ? [f.cause] : []));
  for (const [evId, optId] of [['life.drowning', 'dive'], ['career.patrol_thief', 'lead']] as const) {
    for (const cause of causesOf(evId, optId)) if (!B.heroicDeathCauses.includes(cause)) problems.push(`${evId}.${optId} ตายด้วย ${cause} ที่ไม่อยู่ใน heroicDeathCauses`);
  }
  check('ผลชดเชยการตายอย่างกล้า', problems.slice(0, 4));
  if (failed === before) console.log(`  ✓ ${B.heroicDeathCauses.join(', ')} → บารมีตระกูล +${B.heroicDeathPrestige} และผู้สืบเห็นข้อความ · ตายแบบอื่นไม่ได้`);
}

// [5p] งานเล็กของชุดความเสี่ยง: โหมงานจนป่วยหนัก (เสี่ยงตายรายปีสูงขึ้น) · ใส่ความคู่แข่งพลาดแล้วถูกโบย · ป้าย "รอดตายมาแล้ว N ครั้ง"
{
  const before = failed;
  console.log('งานเล็กชุดความเสี่ยง:');
  const problems: string[] = [];
  const failFx = (evId: string, optId: string) => content.events[evId]!.options.find((o) => o.id === optId)!.risk!.fail.effects;
  if (!failFx('adult.heavy_heart', 'work').some((f) => f.op === 'ill')) problems.push('โหมงานพลาดแล้วไม่ป่วยหนัก');
  if (!failFx('career.rival_accuses', 'counter').some((f) => f.op === 'wound')) problems.push('ใส่ความพลาดแล้วไม่ถูกโบย');

  // ป่วยหนักปีที่ผ่านมา → ความเสี่ยงตายรายปีของผู้เล่นเพิ่ม ×illMult (ไม่เพิ่มให้ NPC)
  const yearDeaths = (ill: boolean, n: number) => {
    let dead = 0;
    for (let i = 0; i < n; i++) {
      const c = makeCtx(emptyState(15000 + i), content);
      const h = bootstrapScenario(c);
      c.state.meta.day = yearStart(c, 2330);
      h.birthDay = c.state.meta.day - 45 * 365;
      h.stress = 0;
      if (ill) h.illYear = 2329;
      mortalityYearTick(c);
      if (!isAlive(h)) dead++;
    }
    return dead;
  };
  const well = yearDeaths(false, 4000);
  const sick = yearDeaths(true, 4000);
  if (!(sick > well * 1.25)) problems.push(`ป่วยหนักตาย ${sick}/4000 ไม่มากกว่าปกติ ${well}/4000 ชัดเจน (คาด ×${content.balance.mortality.illMult})`);

  // รอดตายแล้วนับ closeCalls และขึ้นป้าย
  const c = makeCtx(emptyState(66), content);
  const h = bootstrapScenario(c);
  h.closeCalls = 2;
  const badges = playerView(c).statuses.map((b) => b.label);
  if (!badges.includes('รอดตายมาแล้ว 2 ครั้ง')) problems.push(`ไม่มีป้ายรอดตาย (มี: ${badges.join(', ')})`);
  let survived = 0;
  for (let i = 0; i < 300; i++) {
    const cc = makeCtx(emptyState(16000 + i), content);
    const hh = bootstrapScenario(cc);
    hh.birthDay = cc.state.meta.day - 25 * 365;
    const a = spawnLocal(cc, hh, { sex: 'm', age: 35, distance: 'far' });
    chooseOption(cc, prepareEvent(cc, 'feud.revenge', { actor: hh.id, avenger: a.id }), 'ignore');
    if (isAlive(hh) && hh.woundIds.length && (hh.closeCalls ?? 0) > 0) survived++;
  }
  if (survived === 0) problems.push('รอดการลอบทำร้ายแล้ว closeCalls ไม่เพิ่ม');
  check('งานเล็กชุดความเสี่ยง', problems.slice(0, 4));
  if (failed === before) console.log(`  ✓ โหมงานพลาด→ป่วยหนัก (ตายรายปี ${well}→${sick}/4000) · ใส่ความพลาด→ถูกโบย · ป้ายรอดตาย + นับเมื่อรอดจริง (${survived}/300)`);
}

// [5q] ไข้หนัก: ผู้เล่นอายุ 15–59 ที่ทอยตายด้วยไข้ ส่วนหนึ่งกลายเป็น event ให้เลือกวิธีรักษา — ตายเฉลี่ยของผู้เล่นสุ่มคงเดิม รอบคอบดีกว่า ประมาทแย่กว่า
{
  const before = failed;
  console.log('ไข้หนัก (เลือกวิธีรักษา):');
  const problems: string[] = [];
  const M = content.balance.mortality;
  const optionRate = (opt: string, n: number) => {
    let dead = 0;
    for (let i = 0; i < n; i++) {
      const c = makeCtx(emptyState(21000 + i), content);
      const h = bootstrapScenario(c);
      h.birthDay = c.state.meta.day - 40 * 365;
      chooseOption(c, prepareEvent(c, 'body.grave_illness', { actor: h.id }), opt);
      if (!isAlive(h)) { dead++; if (h.deathCause !== 'situation:fever') problems.push(`ตายด้วย ${h.deathCause}`); }
    }
    return dead / n;
  };
  const phys = optionRate('physician', 800);
  const folk = optionRate('folk', 800);
  const endure = optionRate('endure', 800);
  if (Math.abs(phys - 0.3) > 0.07 || Math.abs(folk - 0.5) > 0.07 || Math.abs(endure - 0.7) > 0.07) problems.push(`ตายตามวิธีรักษา หมอยา ${phys.toFixed(2)} (0.3) พื้นบ้าน ${folk.toFixed(2)} (0.5) ทนเอง ${endure.toFixed(2)} (0.7)`);
  if (!(phys < folk && folk < endure)) problems.push('ลำดับความเสี่ยงของวิธีรักษาผิด');

  // ตายเฉลี่ยทั้งปีของผู้เล่นอายุ 55: ลูกเต๋าล้วน (diceShare 1) เทียบกับมี event + เลือกวิธีรักษาแบบสุ่ม — ต้องใกล้กัน
  const yearDeaths = (diceShare: number, policy: 'random' | 'physician' | 'endure', n: number) => {
    const saved = M.graveIllnessDiceShare;
    M.graveIllnessDiceShare = diceShare;
    let dead = 0;
    let events = 0;
    for (let i = 0; i < n; i++) {
      const c = makeCtx(emptyState(30000 + i), content);
      const h = bootstrapScenario(c);
      c.state.meta.day = yearStart(c, 2330);
      h.birthDay = c.state.meta.day - 55 * 365;
      h.stress = 0;
      mortalityYearTick(c);
      if (c.state.meta.graveIllness) {
        events++;
        const opts = ['physician', 'folk', 'endure'];
        const pick = policy === 'random' ? opts[Math.floor(c.rng.next() * 3)]! : policy;
        chooseOption(c, prepareEvent(c, 'body.grave_illness', { actor: h.id }), pick);
      }
      if (!isAlive(h)) dead++;
    }
    M.graveIllnessDiceShare = saved;
    return { dead, events };
  };
  const N = 15000;
  const dice = yearDeaths(1, 'random', N);
  const rnd = yearDeaths(M.graveIllnessDiceShare, 'random', N);
  const careful = yearDeaths(M.graveIllnessDiceShare, 'physician', N);
  const reckless = yearDeaths(M.graveIllnessDiceShare, 'endure', N);
  if (dice.events !== 0) problems.push('diceShare 1 แต่ยังมี event ไข้หนัก');
  if (Math.abs(rnd.dead - dice.dead) > dice.dead * 0.22) problems.push(`ผู้เล่นสุ่มตาย ${rnd.dead}/${N} ต่างจากลูกเต๋าล้วน ${dice.dead}/${N} เกิน 22%`);
  if (!(careful.dead < rnd.dead && rnd.dead < reckless.dead)) problems.push(`ลำดับตายรายปี รอบคอบ ${careful.dead} สุ่ม ${rnd.dead} ประมาท ${reckless.dead}`);
  check('ไข้หนัก', problems.slice(0, 4));
  if (failed === before) console.log(`  ✓ ตายตามวิธีรักษา ${(phys * 100).toFixed(0)}/${(folk * 100).toFixed(0)}/${(endure * 100).toFixed(0)}% · ตายรายปีอายุ 55 (n=${N}): ลูกเต๋าล้วน ${dice.dead} · สุ่ม ${rnd.dead} · หมอยา ${careful.dead} · ทนเอง ${reckless.dead}`);
}

// [7] ปฏิทินจันทรคติเทียบวันที่ที่รู้แน่ (Gislén & Eade, JAHH 22(3) 2019 และวันที่ในพงศาวดาร)
{
  const before = failed;
  console.log('ปฏิทินจันทรคติ:');
  const jdCases: Array<[number, number, number, boolean, number]> = [
    // JD, จ.ศ., เดือน, เดือน 8 หลัง, วันที่ในเดือน (1–30)
    [2337769, 1050, 8, false, 1],
    [2337872, 1050, 11, false, 15],
    [2337919, 1050, 1, false, 3],
    [2392934, 1201, 8, true, 2],
  ];
  check('วันที่อ้างอิง', jdCases.flatMap(([jd, y, m, second, d]) => {
    const l = lunarFromJd(jd);
    return l.csYear === y && l.month === m && l.secondEighth === second && l.day === d ? [] : [`JD ${jd} → จ.ศ. ${l.csYear} เดือน ${l.month} วัน ${l.day}`];
  }));
  const chronicle: Array<[[number, number, number], string]> = [
    [[1680, 4, 10], 'วันพุธ ขึ้น 12 ค่ำ เดือน 5 ปีวอก จ.ศ. 1042'], // vocab.chronicle_date_format
    [[1767, 4, 7], 'วันอังคาร ขึ้น 9 ค่ำ เดือน 5 ปีกุน จ.ศ. 1129'], // เสียกรุงครั้งที่ 2
  ];
  check('วันที่ในพงศาวดาร', chronicle.flatMap(([[y, m, d], want]) => {
    const got = formatLunar(lunarFromJd(gregorianToJd(y, m, d)));
    return got === want ? [] : [`${y}-${m}-${d}: ${got} ≠ ${want}`];
  }));
  const pt = formatPortuguese(solarDate(2280, gregorianToJd(1680, 4, 10) - epochJd(2280)));
  check('วันที่แบบโปรตุเกส', pt === '10 de Abril de 1680' ? [] : [pt]);
  if (failed === before) console.log('  ✓ ตรงทุกวัน');
}

if (failed) {
  console.log(`\nไม่ผ่าน ${failed} ข้อ`);
  process.exit(1);
}
console.log('\nผ่านทั้งหมด');
