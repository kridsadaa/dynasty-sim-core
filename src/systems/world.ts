import { DAYS_PER_YEAR } from '../core/calendar';
import { tallyYear } from './tally';
import { ageOf, dayOfYear, inRobe, isAlive, lunarOf, must, yearOf, yearsBetween, grown, type Ctx } from '../core/ctx';
import type { Character, GameEventDef, TagId } from '../core/types';
import { tickWounds, woundOrigin, woundText, type WoundOutcome } from './body';
import { chooseOption, prepareEvent, prepareFollowUp, requirementsMet, type EventReport, type PreparedEvent } from './events';
import { familiarity, findCourtier, forgetLocal, knownLocals, meetPeople, newCourtier, setRelation, spawnLocal } from './acquaintance';
import {
  inLawNames, joinHousehold, livingChildren, livingParents, livingSpouse, marriesThisYear, namesInUse, newbornAvoid,
  pickName, spawnCharacter, spouseAgeFor, wed,
} from './factory';
import { fictionEventsOfYear } from './fiction';
import { appointLivingHead, applyHistoricalShocks, historyHeadline, historyOn, driftLine, heirCandidates, isGraced, markDead, performHandover, settleDeath } from './handover';
import { careerYearTick, deptOf, officeRank } from './career';
import { campaignResolutionsToday, historyEventsToday, historyNewsToday } from './historyEvents';
import { pruneState } from './prune';
import { legendTruthEvent, renderLegend } from './legend';
import { divorceEvent, jealousyEvent, livingWives, minorWifeEvent } from './wives';
import { raisedWifeEvent } from './raisedWife';
import { besieged } from './war';
import { endSlaveEstate, householdMonthTick, servantsYearTick } from './servants';
import { draftCallEvent, draftToday } from './draft';
import { surnameYearTick } from './surname';
import { goodsYearTick, sewingEvent } from './goods';
import { skillsMonthTick, skillsYearTick } from './skills';
import { pointLine } from './skillxp';
import { drowningEvent, elderPreceptsEvent, kinIllnessAwayEvent, parentIllnessEvent, topknotEvent, kinYearTick } from './lifeEvents';
import { tickChores, tickOutings } from './chores';
import { habitOption, routineOption, tickFestivals } from './festivals';
import { arrangedMatchEvent, awayLabor, tickIntents } from './intent';
import { withArmy } from './campaign';
import { promiseToday } from './promise';
import { promiseDayEvent, raiseYearEvent } from './raiseMenu';
import { raisingYearTick } from './raising';
import { sonCareerYearTick } from './sonCareer';
import { kinPrestigeYearTick } from './prestige';
import { allowedAt, whereabouts } from './whereabouts';
import { bargeToday } from './barge';
import { epidemicToday } from './epidemic';
import { followCapital, moveForOffice, placeName, placeOf } from './places';
import { junkToday } from './junk';
import { originYearTick } from './origin';
import { childWrongEvent, householdRiftEvent, husbandYearTick, kinSkillsYearTick, palaceSchoolEvent, teachChildEvent } from './homelife';
import { isMonk, kinMonkYearTick, lateOrdinationEvent } from './monk';
import { afterWarEvent, cloisterToday, kinMonkEvent } from './cloister';
import { asksBeforeNovice, noviceMourning, noviceSendEvent, studyToday } from './study';
import { askRobeProblem, rainsAway, rainsVisitEvent, vassaToday } from './vassa';
import { goalYearEvent, livelihoodMonthTick, newsArriving, newsDelay } from './livelihood';
import { settleNpcSinsot, tickMarriage } from './marriage';
import { householdYearTick } from './socialLearning';
import { frailty, hardToRaiseEvent, inoculationEvent, mortalityYearTick, unattendedChildIllness } from './mortality';
import { kinDeathEvent, kinTie } from './mourning';
import { offspringCount, tieClass } from './facts';
import { CAPTIVE_TAG } from './war';
import { feudEvent } from './feud';
import { askLeaveEvent, crowdedQuarrelEvent, neighboursHelpEvent, snapEvent, troubledKinEvent } from './troubles';
import { branchYearTick, kinGather } from './branching';
import { houseYearTick, loseHouses, rainsTick, repairEvent, resettleEvent } from './house';
import { buildingTick, newStyleLines } from './houseStyle';
import { adoptionEvent } from './adoption';
import { battlefieldFoeEvent, darkYearEvent } from './dark';

// ============================================================================
// World tick — 1 call = 1 วัน. Pure function ของ (state, content, rng) → deterministic
// ไม่รู้จัก DOM / Worker / IndexedDB เลย → รันได้ทั้งใน Worker, Node (test/demo) และ server ถ้าจำเป็น
// ============================================================================

/** หมวดของบรรทัดใน log — UI ใช้กรอง ('choice' มาจากฝั่ง UI/worker ตอนผู้เล่นเลือกหรือสั่งเอง) */
export type LogKind = 'family' | 'death' | 'inherit' | 'body' | 'household' | 'daily' | 'skill' | 'people' | 'career' | 'history' | 'choice';

export type WorldSignal =
  /** art: tag เลือกภาพจิตรกรรมให้บรรทัดนี้ (หัวเหตุการณ์ประวัติศาสตร์) */
  | { type: 'log'; kind: LogKind; line: string; art?: string[] }
  | { type: 'event'; prepared: PreparedEvent }
  /** งานบุญที่ทำตามนิสัย — เลือกให้แล้ว (report) ไม่ต้องถามผู้เล่น */
  /** งานประจำปีที่ทำแทนโดยไม่ถาม — usual = ทำอย่างที่ผู้เล่นเคยเลือก */
  | { type: 'habit'; prepared: PreparedEvent; report: EventReport; usual: boolean }
  | { type: 'playerDied' };

const WOUND_RESULT_TH: Record<WoundOutcome['result'], string> = {
  healed_clean: 'หายสนิท',
  scarred: 'หายแล้ว',
  impaired: 'หายแต่ใช้การได้ไม่เต็มที่',
  lost_part: 'ลุกลามจนเสียอวัยวะ',
  fatal: 'ลุกลามจนถึงแก่ชีวิต',
};

/**
 * เรื่องในเรือนที่ไม่ผูกกับวันขึ้นปี — ปีละครั้งเท่าเดิม แต่คนละวัน (นับจาก 1 ม.ค. = 0) ไม่ให้เวลาหยุดด้วยหลายหน้าต่างพร้อมกันวันที่ 1 ม.ค.
 * บวชมาก่อนทาบทามคู่ (การบวชยุติการสมรส lore: kinship.marriage_law_three_seals) · วันเป็นของเกม
 * เรื่องที่ต้องคิดวันขึ้นปี (คนตาย งานศพ ไข้หนัก ราชการ ลูกแต่งงาน) อยู่ในรอบรายปีตามเดิม
 */
export const YEARLY_HOME_EVENTS: ReadonlyArray<{ day: number; make: (ctx: Ctx) => PreparedEvent | null }> = [
  { day: 20, make: (ctx) => inoculationEvent(ctx) },
  { day: 25, make: (ctx) => resettleEvent(ctx) },
  { day: 35, make: (ctx) => raiseYearEvent(ctx) },
  { day: 92, make: (ctx) => noviceSendEvent(ctx) },
  { day: 95, make: (ctx) => draftCallEvent(ctx) },
  { day: 50, make: (ctx) => divorceEvent(ctx) ?? raisedWifeEvent(ctx) },
  { day: 85, make: (ctx) => jealousyEvent(ctx) },
  { day: 115, make: (ctx) => minorWifeEvent(ctx) },
  { day: 150, make: (ctx) => ordinationEvent(ctx) },
  { day: 120, make: (ctx) => rainsVisitEvent(ctx) },
  { day: 100, make: (ctx) => householdRiftEvent(ctx) },
  { day: 130, make: (ctx) => teachChildEvent(ctx) },
  { day: 140, make: (ctx) => palaceSchoolEvent(ctx) },
  { day: 260, make: (ctx) => childWrongEvent(ctx) },
  { day: 160, make: (ctx) => goalYearEvent(ctx) },
  { day: 170, make: (ctx) => parentIllnessEvent(ctx) },
  { day: 185, make: (ctx) => repairEvent(ctx) },
  { day: 190, make: (ctx) => arrangedMatchEvent(ctx) },
  { day: 215, make: (ctx) => sewingEvent(ctx) },
  { day: 105, make: (ctx) => lateOrdinationEvent(ctx) }, // ก่อนเข้าพรรษานานพอให้ไปพูดกับเมียและขอไว้ที่วัดทัน
  { day: 110, make: (ctx) => afterWarEvent(ctx) },
  { day: 315, make: (ctx) => kinMonkEvent(ctx) },
  { day: 210, make: (ctx) => elderPreceptsEvent(ctx) },
  { day: 225, make: (ctx) => kinIllnessAwayEvent(ctx) },
  { day: 240, make: (ctx) => topknotEvent(ctx) },
  { day: 270, make: (ctx) => drowningEvent(ctx) },
  { day: 60, make: (ctx) => troubledKinEvent(ctx) },
  { day: 280, make: (ctx) => snapEvent(ctx) },
  { day: 75, make: (ctx) => askLeaveEvent(ctx) },
  { day: 250, make: (ctx) => crowdedQuarrelEvent(ctx) },
  { day: 330, make: (ctx) => neighboursHelpEvent(ctx) },
  { day: 310, make: (ctx) => legendTruthPrepared(ctx) },
];

/** กลางหน้าฝน ก่อนเรื่องซ่อมเรือน (วันที่ 185) — หลังคาเปิดแล้วจึงถาม */
const RAINS_DAY = 183;

/** ความลับตำนานแตก: ญาติที่ทันเห็นเรื่องจริงเล่าให้ฟัง — ส่งข้อความตำนานทั้งสองแบบเป็นตัวแปรของ event */
function legendTruthPrepared(ctx: Ctx): PreparedEvent | null {
  const truth = legendTruthEvent(ctx);
  return truth && prepareEvent(ctx, 'family.legend_truth', { actor: ctx.state.meta.playerCharacterId, elder: truth.witness.id }, {
    legend: truth.legend.id, told: renderLegend(ctx, truth.legend, 'current'), truth: renderLegend(ctx, truth.legend, 'truth'),
  } as Record<string, TagId>);
}

export function advanceDay(ctx: Ctx): WorldSignal[] {
  const S = ctx.state;
  const B = ctx.content.balance;
  const out: WorldSignal[] = [];
  const player = S.characters[S.meta.playerCharacterId];

  S.meta.day++;
  const year = yearOf(ctx, S.meta.day);
  // ที่อยู่ตอนนี้ (whereabouts.ts): ไปทัพ/เป็นเณร → ไม่อยู่เรือน งดเรื่องที่ต้องอยู่เรือน/ในหมู่บ้าน (เกี้ยว แต่งงาน งานบุญ งานศพ ฯลฯ)
  //  เรื่องสุ่มกรองตาม trigger.at ใน pickEvent (เณรได้เรื่องที่วัด)
  const where = player && isAlive(player) ? whereabouts(ctx, player) : 'home';
  const atHome = where === 'home';

  // แต้มวิชาที่ได้จากตัวเลือกหรือการกระทำเมื่อวาน (รอบฝึกประจำเดือนขึ้นบรรทัดเองข้างล่าง)
  if (player?.skillNews) {
    for (const track of player.skillNews) out.push({ type: 'log', kind: 'skill', line: pointLine(player, track) });
    delete player.skillNews;
  }

  // รายวัน: แผล
  const wounded = new Set(Object.values(S.wounds).map((w) => w.characterId));
  for (const cid of wounded) {
    const ch = S.characters[cid];
    if (!ch) continue;
    for (const o of tickWounds(ctx, ch)) {
      if (o.result === 'fatal') markDead(ctx, ch, 'situation:wound_fever');
      if (ch.id === player?.id) out.push({ type: 'log', kind: 'body', line: `แผลของ${ch.name}${WOUND_RESULT_TH[o.result]}${o.scar ? ' (กลายเป็นแผลเป็น)' : ''}` });
    }
  }

  // แผลของผู้เล่นเริ่มอักเสบ → ถามว่าจะรักษาอย่างไร (ครั้งเดียวต่อแผล) — ทางเลือกนี้กำหนดโอกาสรอดของแผลหนองเน่า
  if (player && isAlive(player)) {
    const w = Object.values(S.wounds).find((x) => x.characterId === player.id && x.stage === 'infected' && !x.consulted);
    const B = ctx.content.balance.wound;
    if (w && w.severity < B.lightBelow) {
      // แผลเบา: คนในเรือนพอกยาให้เอง ไม่ต้องหยุดถาม และไม่ลุกลามถึงตาย (tickWounds)
      w.consulted = true;
      w.treatment ??= { quality: B.lightCareQuality, by: null, remedy: null };
      out.push({ type: 'log', kind: 'body', line: `${woundText(ctx, player, w)}ของ${player.name}บวมแดงขึ้นมา แต่ไม่หนัก พอกยาที่มีอยู่ก็ค่อยยุบ` });
    } else if (w) {
      w.consulted = true;
      const { origin, cause } = woundOrigin(ctx, w);
      out.push({ type: 'event', prepared: prepareEvent(ctx, 'body.wound_infected', { actor: player.id }, {
        wound: woundText(ctx, player, w) as TagId, origin: origin as TagId, cause: cause as TagId,
      }) });
    }
  }

  // รายเดือน (ขึ้น 1 ค่ำ): ความตั้งใจของผู้เล่น (เกี้ยว ผูกมิตร) เดินหน้า กินแรงงานที่บ้าน และอาจมี event แทรก
  if (lunarOf(ctx).day === 1) {
    // ไปทัพ: ความตั้งใจหยุดเดินไว้ก่อน (กลับมาแล้วทำต่อ)
    const r = !atHome ? { lines: [], events: [] } : tickIntents(ctx);
    for (const line of r.lines) out.push({ type: 'log', kind: 'people', line });
    for (const prepared of r.events) out.push({ type: 'event', prepared });
    // งานบ้านของเด็ก: ถูกเรียกไปช่วย หัดขั้นใหม่ หรือนิสัยตัดสินเอง
    const chores = player ? tickChores(ctx, awayLabor(ctx, player)) : { lines: [], events: [] };
    for (const line of chores.lines) out.push({ type: 'log', kind: 'daily', line });
    for (const req of chores.events) out.push({ type: 'event', prepared: prepareEvent(ctx, req.event, req.bindings, req.vars) });
    for (const req of player ? tickOutings(ctx, awayLabor(ctx, player)) : []) out.push({ type: 'event', prepared: prepareEvent(ctx, req.event, req.bindings, req.vars) });
    // หมั้นถึงวันนัด / ถูกทวงค่าน้ำนม / ช่วยงานบ้านพ่อตาแม่ยาย
    const m = !atHome ? { lines: [], events: [] } : tickMarriage(ctx);
    for (const line of m.lines) out.push({ type: 'log', kind: 'family', line });
    for (const req of m.events) out.push({ type: 'event', prepared: prepareEvent(ctx, req.event, req.bindings) });
  }

  // เด็กเกิด: ผู้เล่นตั้งชื่อลูกเอง (namingEvent)
  const onBirth = (kid: Character, parent: Character, spouse: Character) => {
    if (!atHome) return false; // ไม่อยู่เรือน — คนที่บ้านตั้งชื่อให้
    const naming = namingEvent(ctx, kid, parent, spouse);
    if (naming) out.push({ type: 'event', prepared: naming });
    return !!naming;
  };
  for (const line of deliverBirths(ctx, onBirth)) out.push({ type: 'log', kind: 'family', line });
  // ค่ากินอยู่ งานของทาส และการฝึกวิชาประจำเดือน — เดือนละครั้ง (ทุก 30 วัน)
  if (S.meta.day % 30 === 0) {
    for (const hh of Object.values(S.households)) householdMonthTick(ctx, hh.id);
    livelihoodMonthTick(ctx);
    for (const line of buildingTick(ctx)) out.push({ type: 'log', kind: 'household', line });
    const foe = player && isAlive(player) ? battlefieldFoeEvent(ctx, player) : null;
    if (foe) out.push({ type: 'event', prepared: foe });
    const sk = skillsMonthTick(ctx);
    for (const line of sk.lines) out.push({ type: 'log', kind: 'daily', line });
    for (const line of sk.ready) out.push({ type: 'log', kind: 'skill', line });
  }

  /** NPC ที่ตายวันนี้ → งานศพ มรดก ผู้สืบ และยุบคนตาย — ทำทุกวันที่มีคนตายจาก shock (1 ม.ค. หรือกลางปี) */
  const settleDeathsToday = () => {
    // NPC ที่ตายวันนี้ (แก่ / ศึกสงคราม) — ผู้เล่นจัดการผ่าน playerDied
    const diedToday = Object.values(S.characters).filter((ch) => ch.deathDay === S.meta.day && ch.id !== player?.id);
    const isHeadWithHeir = (ch: Character) =>
      !!ch.dynastyId && S.dynasties[ch.dynastyId]?.headNodeId === ch.familyNodeId && heirCandidates(ctx, ch).length > 0;
    // คนทั่วไป → งานศพ แบ่งมรดก ออกจากเรือน; ทำก่อน handover เพราะ handover prune ตัวละครที่ตายแล้วทิ้ง
    for (const ch of diedToday.filter((c) => !isHeadWithHeir(c))) {
      const r = settleDeath(ctx, ch);
      if (player && r.heirIds.includes(player.id)) for (const line of r.lines) out.push({ type: 'log', kind: 'inherit', line });
      appointLivingHead(ctx, ch); // หัวหน้าตระกูลที่ไม่มีผู้สืบตามสายเลือด แต่ตระกูลยังมีคนอยู่
    }
    // หัวหน้าตระกูลที่เป็น NPC → สืบทอดตระกูลทันที ผู้เล่นได้ส่วนถ้าเป็นทายาท
    for (const ch of diedToday.filter(isHeadWithHeir)) {
      if (!S.characters[ch.id]) continue;
      const cands = heirCandidates(ctx, ch);
      if (!cands.length) {
        settleDeath(ctx, ch);
        continue;
      }
      const heirId = cands.some((c) => c.ch.id === player?.id) ? player!.id : undefined;
      const r = performHandover(ctx, ch.id, heirId, { asPlayer: false });
      out.push({ type: 'log', kind: 'inherit', line: `มรดกของ${r.deceased} ตกถึง${r.heir} ผู้นำตระกูลคนใหม่` });
      for (const line of r.log) out.push({ type: 'log', kind: 'inherit', line });
    }
    // ยุบคนตายทุกปี ไม่รอ handover ครั้งหน้า (ซึ่งอาจห่างหลายสิบปี) — หลังแบ่งมรดกและสร้าง event งานศพแล้ว
    // คนที่ event ยังรอคำตอบอ้างถึง (งานศพ) และผู้เล่นที่เพิ่งตาย (worker ทำ handover ต่อ) ยุบรอบหน้า
    const drifted = driftLine(pruneState(ctx));
    if (drifted) out.push({ type: 'log', kind: 'family', line: drifted });
  };

  // เหตุการณ์ประวัติศาสตร์ที่ลงกลางปี (HistoricalEvent.day) — ของ 1 ม.ค. อยู่ในรอบรายปีด้านล่าง
  const doy = dayOfYear(ctx, S.meta.day);
  /** เมืองหลวงย้ายวันนี้ → เรือนย้ายตาม (หลัง shock ก่อนมีเรือนใหม่ของวันนี้) */
  const moveHouses = () => {
    const fallen = historyOn(ctx, year, doy).some((e) => e.tag === 'history:fall_of_ayutthaya') ? loseHouses(ctx, 'ayutthaya') : [];
    for (const line of [...fallen, ...followCapital(ctx), ...moveForOffice(ctx)]) out.push({ type: 'log', kind: 'household', line });
  };
  // ข่าวบ้านเมืองออกจากเมืองหลวง — อยู่เมืองไกลรู้ช้ากว่า (livelihood.ts)
  const history = (line: string, art: string[]) => {
    const delay = player && isAlive(player) ? newsDelay(ctx, placeOf(ctx, player)) : 0;
    if (!delay) out.push({ type: 'log', kind: 'history', line, art: art as TagId[] });
    else (S.meta.news ??= []).push({ day: S.meta.day + delay, line, art: art as TagId[] });
  };
  for (const n of newsArriving(ctx)) out.push({ type: 'log', kind: 'history', line: `ข่าวจากเมืองหลวงเพิ่งมาถึง — ${n.line.replace(/^== | ==$/g, '')}`, ...(n.art ? { art: n.art } : {}) });
  if (doy !== 0 && historyOn(ctx, year, doy).length) {
    const events = historyOn(ctx, year, doy);
    for (const line of applyHistoricalShocks(ctx, year, doy)) {
      const ev = events.find((e) => line === historyHeadline(ctx, e));
      if (ev) history(line, [ev.tag, `historykind:${ev.kind}`]);
      else out.push({ type: 'log', kind: 'history', line });
    }
    moveHouses();
    settleDeathsToday();
  }

  // โรคระบาดที่ลามตามแผนที่ (epidemic.ts) — คนตายได้ทุกวันระหว่างที่โรคอยู่ในเมือง
  const spreading = epidemicToday(ctx);
  if (spreading.length) {
    for (const l of spreading) out.push({ type: 'log', kind: 'history', ...l });
    const mourning = (atHome || player?.robe) && S.meta.epidemic ? kinDeathEvent(ctx, S.meta.epidemic) : null;
    if (mourning) out.push({ type: 'event', prepared: mourning });
    settleDeathsToday();
  }

  // รายปี (1 ม.ค. — ปีเดียวกับ พ.ศ. ที่ใช้ระบุเหตุการณ์ประวัติศาสตร์)
  if (doy === 0) {
    const shocks = applyHistoricalShocks(ctx, year);
    const events = [...historyOn(ctx, year, 0), ...fictionEventsOfYear(ctx, year)];
    for (const line of shocks) {
      const ev = events.find((e) => line === historyHeadline(ctx, e));
      if (ev) history(line, [ev.tag, `historykind:${ev.kind}`]);
      else out.push({ type: 'log', kind: 'history', line });
    }
    moveHouses();
    // ตายในปีที่ผ่านมา (เด็ก ไข้ทรพิษ ป่วย ชรา) — ก่อนการเกิด/แต่งงาน/พบคนใหม่ของปีนี้ ไม่ให้ event ผูกกับคนที่จะตาย
    for (const line of mortalityYearTick(ctx)) out.push({ type: 'log', kind: 'death', line });
    for (const line of kinYearTick(ctx)) out.push({ type: 'log', kind: 'household', line });
    for (const line of originYearTick(ctx)) out.push({ type: 'log', kind: 'family', line });
    for (const line of kinSkillsYearTick(ctx)) out.push({ type: 'log', kind: 'family', line });
    for (const line of raisingYearTick(ctx)) out.push({ type: 'log', kind: 'family', line });
    for (const line of kinMonkYearTick(ctx)) out.push({ type: 'log', kind: 'family', line });
    for (const line of skillsYearTick(ctx)) out.push({ type: 'log', kind: 'household', line });
    // เรื่องในเรือนที่ต้องอยู่บ้านถึงจะเลือกได้ — ไม่อยู่เรือนก็ข้ามไป (whereabouts)
    const home = (make: () => PreparedEvent | null) => (atHome ? make() : null);
    const frail = home(() => hardToRaiseEvent(ctx));
    if (frail) out.push({ type: 'event', prepared: frail });
    const feud = home(() => feudEvent(ctx));
    if (feud) out.push({ type: 'event', prepared: feud });
    const dark = player ? home(() => darkYearEvent(ctx, player)) : null;
    if (dark) out.push({ type: 'event', prepared: dark });
    if (S.meta.childIllness) {
      const kid = S.characters[S.meta.childIllness];
      delete S.meta.childIllness;
      if (kid && isAlive(kid)) {
        if (player && isAlive(player) && atHome) out.push({ type: 'event', prepared: prepareEvent(ctx, 'family.child_grave_illness', { actor: player.id, child: kid.id }) });
        else {
          // ผู้เล่นตายรอบทอยเดียวกัน หรือไปทัพอยู่ → ไม่ได้เลือกรักษาเอง ทอยด้วยค่าเฉลี่ยของตัวเลือกแทน (งานศพ/มรดกจัดใน settleDeathsToday ด้านล่าง)
          const line = unattendedChildIllness(ctx, kid);
          if (line) out.push({ type: 'log', kind: 'death', line });
        }
      }
    }
    if (S.meta.graveIllness) {
      delete S.meta.graveIllness;
      if (player && isAlive(player)) out.push({ type: 'event', prepared: prepareEvent(ctx, 'body.grave_illness', { actor: player.id }) });
    }
    endSlaveEstate(ctx);
    for (const line of surnameYearTick(ctx)) out.push({ type: 'log', kind: 'family', line });
    if (atHome) for (const line of goodsYearTick(ctx)) out.push({ type: 'log', kind: 'household', line });
    for (const line of houseYearTick(ctx)) out.push({ type: 'log', kind: 'household', line });
    const myHome = player?.householdId ? S.households[player.householdId] : undefined;
    if (myHome) for (const line of newStyleLines(ctx, myHome)) out.push({ type: 'log', kind: 'household', line });
    for (const hh of Object.values(S.households)) {
      const logs = [...householdYearTick(ctx, hh.id), ...servantsYearTick(ctx, hh.id)];
      if (player && hh.memberIds.includes(player.id)) for (const line of logs) out.push({ type: 'log', kind: 'household', line });
    }
    // หลังบ่าวไพร่ของปีนี้เข้าออกแล้ว — บทบอกว่าเรือนเหลือคนเดียวหรือไม่
    const adopt = player ? home(() => adoptionEvent(ctx, player)) : null;
    if (adopt) out.push({ type: 'event', prepared: adopt });
    for (const line of lifeMilestones(ctx, (child, spouse) => {
      // ลูกออกเรือน: ผู้เล่นได้เห็นหน้าลูกเขย/สะใภ้และตัดสินใจ (หนึ่งคนต่อปี คนอื่นแต่งตามปกติ)
      if (!player || !isAlive(player) || !atHome || out.some((o) => o.type === 'event' && o.prepared.def.id === 'family.child_wedding')) return false;
      out.push({ type: 'event', prepared: prepareEvent(ctx, 'family.child_wedding', { actor: player.id, child: child.id, spouse: spouse.id }) });
      const kin = kinGather(ctx, player, 'งานแต่ง');
      if (kin) out.push({ type: 'log', kind: 'family', line: kin });
      return true;
    })) out.push({ type: 'log', kind: 'family', line });
    const inEvents = out.flatMap((o) => (o.type === 'event' ? Object.values(o.prepared.instance.bindings) : []));
    for (const line of meetPeople(ctx, inEvents)) out.push({ type: 'log', kind: 'people', line });
    // ราชการ: ถวายตัว รายได้ตามตำแหน่ง เลื่อนยศ/ถูกลงโทษ
    const kin = sonCareerYearTick(ctx);
    for (const line of kin.lines) out.push({ type: 'log', kind: 'career', line });
    if (atHome) for (const n of kin.events) out.push({ type: 'event', prepared: prepareEvent(ctx, n.event, n.bindings, n.vars) });
    const career = careerYearTick(ctx);
    for (const line of career.lines) out.push({ type: 'log', kind: 'career', line });
    // ไปทัพอยู่: ถวายตัว/ฝากตัว/เข้าเฝ้ารับยศรอปีหน้า (careerYearTick ทอยใหม่ทุกปี)
    for (const req of !atHome ? [] : career.events) out.push({ type: 'event', prepared: prepareEvent(ctx, req.event, req.bindings) });
    // ผู้เล่นหญิง: ราชการของผัว (homelife.ts)
    const husband = atHome ? husbandYearTick(ctx) : { lines: [], event: null };
    for (const line of husband.lines) out.push({ type: 'log', kind: 'career', line });
    if (husband.event) out.push({ type: 'event', prepared: husband.event });
    const fame = kinPrestigeYearTick(ctx);
    if (fame) out.push({ type: 'log', kind: 'career', line: fame });
    // ญาติใกล้ชิดของผู้เล่นตายปีนี้ → งานศพ (คนที่ใกล้ที่สุด)
    const mourning = player?.temple?.stay && inRobe(player) && !isMonk(player) ? noviceMourning(ctx, player, kinDeathEvent(ctx)) : home(() => kinDeathEvent(ctx));
    if (mourning) {
      out.push({ type: 'event', prepared: mourning });
      const kin = player && kinGather(ctx, player, 'งานศพ');
      if (kin) out.push({ type: 'log', kind: 'family', line: kin });
    }
    settleDeathsToday();
  }

  // เรื่องในเรือนปีละครั้งที่กระจายไว้คนละวัน (YEARLY_HOME_EVENTS)
  if (doy === RAINS_DAY) for (const line of rainsTick(ctx)) out.push({ type: 'log', kind: 'household', line });
  if (player && isAlive(player) && atHome) {
    for (const y of YEARLY_HOME_EVENTS) {
      const prepared = y.day === doy ? y.make(ctx) : null;
      if (prepared) out.push({ type: 'event', prepared });
    }
  }

  // บวชหนึ่งพรรษา: วันเข้าวัด ฉากในวัด วันออกพรรษา (vassa.ts)
  const rains = vassaToday(ctx);
  for (const line of rains.lines) out.push({ type: 'log', kind: 'family', line });
  // คืนก่อนบวชเป็นเรื่องสุดท้ายของวัน — ตอบแล้วเข้าวัดทันที เรื่องที่เรือนของวันเดียวกันต้องถามก่อน
  const eve = rains.event?.def.id === 'vassa.eve' ? rains.event : null;
  if (rains.event && !eve) out.push({ type: 'event', prepared: rains.event });

  // อยู่วัดยาว: นับพรรษา ฉากในวัด และเช้าหลังสึก (cloister.ts)
  const cloister = cloisterToday(ctx);
  for (const line of cloister.lines) out.push({ type: 'log', kind: 'family', line });
  if (cloister.event) out.push({ type: 'event', prepared: cloister.event });

  // เณรและธุระเรียน (study.ts)
  const study = studyToday(ctx);
  for (const line of study.lines) out.push({ type: 'log', kind: 'family', line });
  if (study.event) out.push({ type: 'event', prepared: study.event });

  // วันแต่งที่ผู้ใหญ่สองบ้านนัดไว้ (promise.ts)
  const promised = promiseToday(ctx, atHome);
  for (const line of promised.lines) out.push({ type: 'log', kind: 'family', line });
  if (promised.ask) out.push({ type: 'event', prepared: promiseDayEvent(ctx, promised.ask) });

  // event ตามปฏิทินประวัติศาสตร์ (ศึกพม่า 2308–2310 ฯลฯ — rules.json historyEvents)
  for (const line of draftToday(ctx)) out.push({ type: 'log', kind: 'career', line });
  for (const line of campaignResolutionsToday(ctx)) out.push({ type: 'log', kind: 'history', line });
  for (const line of historyNewsToday(ctx)) out.push({ type: 'log', kind: 'history', line });
  for (const prepared of historyEventsToday(ctx)) out.push({ type: 'event', prepared });
  // งานบุญ/งานประจำปี: วันพระ งานวัด ลอยโคม รดน้ำพ่อแม่ — ที่ทำจนเป็นนิสัยแล้วเลือกให้เอง
  // ขบวนเรือหลวงเดือน 12 (barge.ts) — ผ่านทางเดียวกับงานบุญ: festival.barge_watch ทำจนเป็นนิสัยแล้วเลือกให้เอง
  // ลงหุ้นสำเภา ร.2–3 (junk.ts): ชวนต้นปี รู้ผลต้นปีถัดไป
  const junk = junkToday(ctx);
  for (const line of junk.lines) out.push({ type: 'log', kind: 'household', line });
  const barge = bargeToday(ctx);
  for (const line of barge.lines) out.push({ type: 'log', kind: 'family', line });
  /** ทำตามเคยได้ → ลงบันทึกแทนการถาม · told = บทที่เล่าไปแล้วก่อนเตรียมเรื่องนี้ (ปีที่ไม่ถาม ผู้เล่นไม่เห็นบท จึงไม่นับว่าเล่า) */
  const ask = (prepared: PreparedEvent, told: typeof S.meta.told) => {
    const habit = habitOption(ctx, player!, prepared);
    const auto = habit ? { optionId: habit, usual: true } : routineOption(ctx, player!, prepared);
    if (!auto) {
      out.push({ type: 'event', prepared });
      return;
    }
    if (told) S.meta.told = told;
    else delete S.meta.told;
    const report = chooseOption(ctx, prepared, auto.optionId, { auto: true });
    out.push({ type: 'habit', prepared, report, usual: auto.usual });
    const next = prepareFollowUp(ctx, prepared, report);
    if (next) out.push({ type: 'event', prepared: next });
  };
  const toldNow = () => S.meta.told && { ...S.meta.told };
  // ดูที่อยู่อีกครั้ง: เด็กที่เข้าเป็นเณรเมื่อเช้าวันนี้ไม่ได้ไปงานวัดอย่างคนอยู่เรือน
  for (const req of [...(player && atHome && whereabouts(ctx, player) === 'home' ? tickFestivals(ctx, awayLabor(ctx, player)) : []), ...barge.events]) {
    const told = toldNow();
    ask(prepareEvent(ctx, req.event, req.bindings, req.vars), told);
  }
  for (const prepared of junk.events) ask(prepared, junk.told);

  // เหตุการณ์ของผู้เล่น
  // ในทัพไม่มีเรื่องสุ่มเลย (ข้ามก่อนทอย ลำดับสุ่มเหมือนก่อนมี whereabouts) · ที่อื่นกรองตาม trigger.at ใน pickEvent
  if (isAlive(player) && where !== 'army' && ctx.rng.chance(B.world.eventsPerYear / DAYS_PER_YEAR)) {
    const told = toldNow();
    const prepared = pickEvent(ctx, player);
    if (prepared) ask(prepared, told);
  }
  if (eve) out.push({ type: 'event', prepared: eve });
  if (player && !isAlive(player)) out.push({ type: 'playerDied' });
  return out;
}

/**
 * ผู้เล่นชายที่ยังไม่แต่งงานและยังไม่บวช ในช่วงอายุบวช → ผู้ใหญ่เอ่ยเรื่องบวช (lore: ritual.ordination)
 * ปีสุดท้ายของช่วงถามแน่ — ปฏิเสธได้ แต่พ่อแม่ผิดหวัง
 */
function ordinationEvent(ctx: Ctx): PreparedEvent | null {
  const O = ctx.content.balance.ordination;
  const player = ctx.state.characters[ctx.state.meta.playerCharacterId];
  if (!isAlive(player) || player.ordainedYear !== undefined || livingSpouse(ctx, player) || player.betrothal || askRobeProblem(ctx, player) !== '') return null;
  const age = ageOf(ctx, player);
  if (age < O.age[0] || age > O.age[1] || (age < O.age[1] && !ctx.rng.chance(O.playerChance))) return null;
  const parents = livingParents(ctx, player);
  const elder = parents.find((p) => p.householdId === player.householdId) ?? parents[0];
  return prepareEvent(ctx, 'ritual.ordination', { actor: player.id, ...(elder ? { elder: elder.id } : {}) });
}

/**
 * เด็กเกิดในสายผู้เล่น → event ตั้งชื่อ
 *  - ลูกของผู้เล่น: ผู้เล่นเลือกว่าจะตั้งเอง ให้คู่ครอง/พระ/พ่อแม่ตั้ง
 *  - หลาน (ลูกของลูกผู้เล่น): ถามหลานคนแรกเสมอ คนต่อไปบางครั้ง เฉพาะเมื่อตอนนั้นไม่มีหลานคนอื่นเหลืออยู่
 *    หรือเกิดในปีที่เพิ่งเสียคนใกล้ตัวไป — นอกนั้นพ่อแม่ตั้งเอง ลงบันทึกบรรทัดเดียว (เคยถามเกมละ 30 กว่าครั้ง)
 */
export function namingEvent(ctx: Ctx, kid: Character, parent: Character, spouse: Character): PreparedEvent | null {
  const player = ctx.state.characters[ctx.state.meta.playerCharacterId];
  if (!player || !isAlive(player)) return null;
  if (parent.id === player.id || spouse.id === player.id) {
    const elder = resolveRole(ctx, player, 'parent');
    const other = parent.id === player.id ? spouse : parent;
    return prepareEvent(ctx, 'family.newborn', {
      actor: player.id, child: kid.id,
      ...(isAlive(other) ? { spouse: other.id } : {}),
      ...(elder ? { elder: elder.id } : {}),
    });
  }
  const isPlayersChild = livingChildren(ctx, player).some((c) => c.id === parent.id);
  if (!isPlayersChild) return null;
  const drawn = ctx.rng.chance(ctx.content.balance.world.grandchildNamingChance);
  const first = offspringCount(ctx, player, 'grandchild') <= 1;
  const gone = first ? undefined : mournedLately(ctx, player);
  const only = !livingChildren(ctx, player).some((c) => livingChildren(ctx, c).some((g) => g.id !== kid.id));
  if (!first && !(drawn && (gone || only))) return null;
  return prepareEvent(ctx, 'family.grandchild_naming', { actor: player.id, parent: parent.id, child: kid.id },
    gone ? {
      tell: (parent.householdId !== null && parent.householdId === player.householdId ? 'after_death' : 'after_death_away') as TagId,
      gone: `${kinWord(ctx, player, gone)}(${gone.name})` as TagId,
    } : {});
}

/** คำเรียกญาติที่ตายแล้ว ใช้คู่กับชื่อในวงเล็บ แบบเดียวกับ eventVars */
function kinWord(ctx: Ctx, me: Character, dead: Character): string {
  const { tie } = kinTie(ctx, me, dead)!;
  return tie === 'kin:parent' ? (dead.sex === 'm' ? 'พ่อ' : 'แม่') : ctx.content.tags[tie]!.label.th;
}

/** คนใกล้ตัว (คู่ครอง ลูก พ่อแม่) ที่ตายในหนึ่งปีนี้ — คนล่าสุด */
function mournedLately(ctx: Ctx, me: Character): Character | undefined {
  const day = ctx.state.meta.day;
  return Object.values(ctx.state.characters)
    .filter((c) => c.deathDay !== null && day - c.deathDay < 365 && c.deathCause !== CAPTIVE_TAG && ['spouse', 'child', 'parent'].includes(tieClass(ctx, me, c) ?? ''))
    .sort((a, b) => b.deathDay! - a.deathDay!)[0];
}

/** ข่าวตั้งครรภ์ลงบันทึกเฉพาะคนใกล้: ตัวเอง เมีย คนร่วมเรือน ลูกและคู่ของลูก — ญาติห่างรู้ตอนคลอด */
function closeToPlayer(ctx: Ctx, mother: Character, partner: Character): boolean {
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId];
  if (!isAlive(me)) return true;
  if ([mother.id, partner.id].includes(me.id) || (mother.householdId !== null && mother.householdId === me.householdId)) return true;
  return [mother, partner].some((c) => tieClass(ctx, me, c) === 'child');
}

/** สุ่ม event ที่ trigger ผ่าน + ผูก role ได้ครบ + พ้น cooldown */
function pickEvent(ctx: Ctx, actor: Character): PreparedEvent | null {
  const age = ageOf(ctx, actor);
  const where = whereabouts(ctx, actor);
  const day = ctx.state.meta.day;
  const siege = besieged(ctx, actor);
  // คนในราชการที่ยังไม่เคยพบ → สร้างหลังสุ่มได้ event นั้นแล้ว (ไม่สร้างคนทิ้งไว้ทุกครั้งที่ไล่หา)
  const bound: Array<{ def: GameEventDef; bindings: Record<string, Character['id']>; meet: Array<[string, 'rival' | 'patron']> }> = [];
  for (const def of Object.values(ctx.content.events)) {
    const t = def.trigger;
    if (t.ageRange && (age < t.ageRange[0] || age > t.ageRange[1])) continue;
    if (t.estates && !t.estates.includes(actor.social.estate)) continue;
    if (siege && t.siege === false) continue; // เรื่องที่ต้องมีคนต่างบาง ตลาด หรือเรือเข้าออก
    if (!allowedAt(def, where)) continue; // ที่อยู่ตอนนี้ (whereabouts.ts): เณรได้เฉพาะเรื่องที่วัด · อยู่เรือนไม่เจอเรื่องที่วัด
    if (t.office) {
      const rank = officeRank(ctx, actor);
      if (rank === undefined || rank < (t.office.minRank ?? 0) || rank > (t.office.maxRank ?? Infinity)) continue;
      if (t.office.dept && deptOf(ctx, actor).id !== t.office.dept) continue;
    }
    if (t.cooldownDays) {
      const recent = Object.values(ctx.state.eventLog).some(
        (e) => e.defId === def.id && e.bindings.actor === actor.id && day - e.day < t.cooldownDays!,
      );
      if (recent) continue;
    }
    const bindings: Record<string, Character['id']> = { actor: actor.id };
    const meet: Array<[string, 'rival' | 'patron']> = [];
    const ageOk = (ch: Character, range: [number, number] | undefined) =>
      !range || (ageOf(ctx, ch) >= range[0] && ageOf(ctx, ch) <= range[1]);
    let ok = ageOk(actor, def.roles.actor?.ageRange);
    for (const [role, f] of Object.entries(def.roles)) {
      if (!ok) break;
      if (role === 'actor') continue;
      const who = resolveRole(ctx, actor, f.relationToActor);
      if (!who && (f.relationToActor === 'rival' || f.relationToActor === 'patron')) {
        meet.push([role, f.relationToActor]);
        continue;
      }
      if (!who || !ageOk(who, f.ageRange)) {
        ok = false;
        break;
      }
      bindings[role] = who.id;
    }
    if (ok && requirementsMet(ctx, def, actor, bindings)) bound.push({ def, bindings, meet });
  }
  // เรื่องที่เพิ่งเกิดกับคนนี้ (ในบันทึก ~10 ปี) มีโอกาสน้อยลงทีละครั้ง
  const recent = new Map<string, number>();
  for (const e of Object.values(ctx.state.eventLog)) {
    if (e.bindings.actor === actor.id) recent.set(e.defId, (recent.get(e.defId) ?? 0) + 1);
  }
  // สุ่มตามน้ำหนักเดิม แล้วเรื่องที่เคยเกิดมีโอกาสถูกข้าม (ไม่มีเรื่องอื่นให้ขึ้นแทน = ปีนั้นเงียบไป ดีกว่าเรื่องเดิมซ้ำ)
  const pick = ctx.rng.weighted(bound, (b) => b.def.trigger.weight);
  if (!pick || !ctx.rng.chance(ctx.content.balance.world.repeatDamp ** (recent.get(pick.def.id) ?? 0))) return null;
  for (const [role, kind] of pick.meet) pick.bindings[role] = newCourtier(ctx, actor, kind).id;
  return prepareEvent(ctx, pick.def.id, pick.bindings);
}

function resolveRole(ctx: Ctx, actor: Character, rel: string | undefined): Character | undefined {
  // ย้ายไปอยู่ใกล้บ้านคนที่หมายปอง → เรื่องในเรือนกับพ่อแม่/คนเลี้ยงไม่เกิด
  //  อยู่วัดยกเว้น: พ่อแม่/คนเลี้ยงยังไปหาที่วัด ส่งอาหารทุกวัน (lore ritual.novice_schooling_1680s)
  if ((rel === 'caregiver' || rel === 'parent') && awayLabor(ctx, actor) >= 1 && whereabouts(ctx, actor) !== 'temple') return undefined;
  if (rel === 'caregiver') return actor.caregiverIds.map((id) => ctx.state.characters[id]).find(isAlive);
  if (rel === 'rival' || rel === 'patron') return findCourtier(ctx, actor, rel);
  if (rel === 'elder_acquaintance') {
    const elders = knownLocals(ctx, actor).filter((c) => ageOf(ctx, c) >= 50 && familiarity(ctx, actor.id, c.id) >= 0.3);
    return ctx.rng.pick(elders);
  }
  if (rel === 'parent') {
    const node = ctx.state.familyNodes[actor.familyNodeId];
    return [node?.fatherId, node?.motherId]
      .map((n) => (n ? ctx.state.familyNodes[n]?.characterId : null))
      .map((id) => (id ? ctx.state.characters[id] : undefined))
      .find(isAlive);
  }
  return undefined;
}

/**
 * Placeholder จนกว่าจะมี event สู่ขอ/แต่งงาน/คลอดใน content — รันปีละครั้ง
 *
 * ที่อยู่หลังแต่งงาน (lore: kinship.uxorilocal_then_neolocal_1680s, kinship.marriage_law_three_seals,
 * kinship.residence_mixed_census, kinship.youngest_daughter_house):
 *  - ลูกสาวในตระกูลแต่งงาน → เขยคนนอกย้ายมาอยู่เรือนพ่อแม่ฝ่ายหญิง
 *  - ลูกชายในตระกูลแต่งงาน → ส่วนใหญ่ไปอยู่กับครอบครัวภรรยา (นอกฉาก = ตั้งเรือนใหม่), บางส่วนพาภรรยามาอยู่บ้านพ่อแม่
 *  - ครบ stayYears คู่ที่อยู่บ้านพ่อแม่แยกเรือนออกไป ยกเว้นลูกที่อยู่ดูแลพ่อแม่ (ลูกสาวคนสุดท้อง)
 */
export function lifeMilestones(
  ctx: Ctx,
  /** ลูกของผู้เล่นถึงคราวออกเรือน — คืน true ถ้าจะให้ผู้เล่นตัดสินใจเอง (event จัดการแต่งให้) */
  onChildWedding?: (child: Character, spouse: Character) => boolean,
): string[] {
  const W = ctx.content.balance.world;
  const day = ctx.state.meta.day;
  const year = yearOf(ctx, day);
  const out: string[] = branchYearTick(ctx, (id) => placeName(ctx, id));
  for (const ch of Object.values(ctx.state.characters)) {
    // คนในตระกูลเท่านั้น — คู่ครองคนนอกตามคู่ของตัวเอง
    if (!isAlive(ch) || !ch.dynastyId) continue;
    const age = ageOf(ctx, ch);
    const spouse = livingSpouse(ctx, ch);

    // เป็นเณรเรียนหนังสือที่วัด (lore: ritual.novice_schooling_1680s) → อ่านออกเขียนได้ จดตำนานลงสมุดข่อยได้ตอนสืบทอด
    //  อยู่วัด noviceYears ปีแล้วสึก — ระหว่างนั้นไม่อยู่เรือน (isNovice): งดงานบ้าน เทศกาล ไปเที่ยว เรื่องสุ่มในบ้าน และไม่ตามผู้ใหญ่ไปงาน
    //  เณรโกนหัว → นับว่าพ้นการไว้จุกแล้ว ไม่มีพิธีโกนจุกตามมา
    if (ch.noviceUntilYear !== undefined && year >= ch.noviceUntilYear) {
      delete ch.noviceUntilYear;
      ch.wasNovice = true;
      out.push(`${ch.name}สึกจากเณรกลับมาอยู่เรือน`);
    }
    if (ch.sex === 'm' && age === W.noviceAge && !ch.raising && !ch.wasNovice && !asksBeforeNovice(ctx, ch) && ctx.rng.chance(W.noviceChance)) {
      ch.skills['literacy'] = Math.max(ch.skills['literacy'] ?? 0, W.noviceLiteracy);
      ch.noviceUntilYear = year + W.noviceYears;
      ch.wasNovice = true;
      ch.topknotCutYear ??= year;
      out.push(`${ch.name}โกนหัวไปเป็นเณรเรียนหนังสือที่วัด`);
    }
    // บวชเรียนหนึ่งพรรษา (lore: ritual.ordination) — พ่อแม่ได้บุญ; ผู้เล่นตัดสินใจเองผ่าน ordinationEvent
    const O = ctx.content.balance.ordination;
    if (ch.sex === 'm' && !spouse && ch.ordainedYear === undefined && age === O.npcAge
      && ch.id !== ctx.state.meta.playerCharacterId && ctx.rng.chance(O.npcChance)) {
      ch.ordainedYear = year;
      ch.skills['literacy'] = Math.max(ch.skills['literacy'] ?? 0, O.literacy);
      ch.merit += 2;
      for (const p of livingParents(ctx, ch)) p.merit += 2;
      out.push(`${ch.name}บวชเรียนหนึ่งพรรษา`);
    }

    const neverMarried = (ctx.state.familyNodes[ch.familyNodeId]?.spouseIds.length ?? 0) === 0;
    // ผู้เล่นไม่ถูกจับแต่ง — เกี้ยวเอง หรือรับ/ปฏิเสธคู่ที่ผู้ใหญ่ทาบทาม (arrangedMatchEvent)
    if (neverMarried && !ch.promise && !isMonk(ch) && ch.id !== ctx.state.meta.playerCharacterId && marriesThisYear(ctx, ch.sex, age)) {
      const line = marryOut(ctx, ch, year, onChildWedding);
      if (line) out.push(line);
    }

    // มีบุตร — นับจากฝั่งคนในตระกูลเพื่อไม่ให้นับซ้ำ; ผู้ชายที่มีเมียน้อยมีลูกกับเมียแต่ละคน
    const mothers = ch.sex === 'f' ? (spouse ? [ch] : []) : livingWives(ctx, ch);
    // ตั้งครรภ์ปีนี้ → คลอดเมื่อครบกำหนด (deliverBirths ทุกวัน) — ระหว่างนั้นภาพตัวละครเป็นหญิงมีครรภ์
    for (const mother of mothers) {
      const partner = ch.sex === 'f' ? spouse! : mother;
      // ผัวอยู่ในทัพวันทอย (ไปเองหรือถูกส่งไปแทน) — ปีนั้นไม่ตั้งครรภ์ (ทอยปีละครั้ง จึงเสียโอกาสทั้งปี)
      const husband = ch.sex === 'm' ? ch : partner;
      // ทอยก่อนแล้วค่อยดูว่าผัวอยู่ไหม — ลำดับสุ่มเท่าเดิม ผลต่างจากเดิมแค่ปีที่ผัวไปทัพ
      if (ch.marriedDay === undefined || mother.pregnancy || !conceives(ctx, ch, mother, year) || withArmy(ctx, husband)) continue;
      const due = day + Math.round(ctx.rng.range(W.births.dueDays[0], W.births.dueDays[1]));
      // นับย้อนแล้วตรงกับตอนผัวอยู่วัดในพรรษา → เลื่อนไปนับจากวันที่เขากลับเรือน
      const back = rainsAway(ctx, husband, due - CARRY_DAYS);
      const dueDay = back === undefined ? due : back + CARRY_DAYS;
      mother.pregnancy = { memberId: ch.id, partnerId: partner.id, dueDay };
      mother.pregnantUntilDay = dueDay;
      if (closeToPlayer(ctx, mother, partner)) out.push(`${mother.name}ตั้งครรภ์`);
    }
  }
  return out;
}

/** อุ้มท้องราวเก้าเดือน */
const CARRY_DAYS = 270;

/** คลอดลูกที่ครบกำหนดวันนี้ — แม่ตายก่อนกำหนด ลูกก็ไม่ได้เกิด */
export function deliverBirths(
  ctx: Ctx, onBirth?: (kid: Character, parent: Character, spouse: Character) => boolean,
): string[] {
  const W = ctx.content.balance.world;
  const day = ctx.state.meta.day;
  const year = yearOf(ctx, day);
  const out: string[] = [];
  for (const mother of Object.values(ctx.state.characters)) {
    const pg = mother.pregnancy;
    if (!pg || day < pg.dueDay) continue;
    delete mother.pregnancy;
    delete mother.pregnantUntilDay;
    const ch = ctx.state.characters[pg.memberId];
    const partner = ctx.state.characters[pg.partnerId];
    if (!isAlive(mother) || !ch || !partner) continue;
    const father = mother === ch ? partner : ch;
    const sex = ctx.rng.chance(0.5) ? 'm' : 'f';
    // ชื่อผู้เล่นห้ามซ้ำเสมอ — เรื่องทั้งเกมเล่าผ่านคนนี้
    const kid = spawnCharacter(ctx, {
      name: pickName(ctx, sex, ch.social.estate, newbornAvoid(ctx, ch, partner), namesInUse(ctx, ch.dynastyId, year)),
      sex, birthYear: year, estate: ch.social.estate, father, mother,
      ...(mother.wifeRank === 'minor' ? { parentage: (mother.social.estate === 'that' ? 'slave_wife' : 'minor_wife') as 'slave_wife' | 'minor_wife' } : {}),
    });
    kid.birthDay = day;
    tallyYear(ctx, 'born');
    // ทาสหญิงที่มีบุตรกับนาย พ้นจากความเป็นทาส (lore: social.slavery_as_strategy)
    if (mother.social.estate === 'that' && father.social.estate !== 'that') {
      mother.social.estate = 'phrai_som';
      out.push(`${mother.name}พ้นจากความเป็นทาส เพราะมีบุตรกับนาย`);
    }
    // แม่ตายตอนคลอด (lore: health.childbirth_deaths) — ก่อน event ตั้งชื่อ จะได้ไม่ให้แม่ที่ตายแล้วตั้งชื่อ
    const motherDied = !isGraced(ctx, mother) && ctx.rng.chance(Math.min(1, W.childbirthDeathRisk * frailty(ctx, mother)));
    if (motherDied) markDead(ctx, mother, 'situation:childbirth');
    // ผู้เล่นจะตั้งชื่อเอง → ยังไม่บอกชื่อชั่วคราวใน log (พ่อ/แม่ฝั่งตระกูลตายไปก่อนคลอด → ไม่ถาม)
    const naming = isAlive(ch) ? onBirth?.(kid, ch, partner) ?? false : false;
    out.push(naming ? `${ch.name}มีบุตร${sex === 'm' ? 'ชาย' : 'หญิง'}` : `${ch.name}มีบุตร: ${kid.name}`);
    if (motherDied && mother.id !== ctx.state.meta.playerCharacterId) {
      out.push(`${mother.name}ตายตอนคลอด`);
      // ตายกลางปี — แบ่งมรดกและออกจากเรือนเลย (คนที่ตายวันขึ้นปีใหม่ รอบประจำปีจัดการให้)
      if (dayOfYear(ctx, day) !== 0) {
        const r = settleDeath(ctx, mother);
        if (r.heirIds.includes(ctx.state.meta.playerCharacterId)) out.push(...r.lines);
      }
    }
  }
  return out;
}

/**
 * ปีนี้มีลูกไหม (lore: health.population_stationary): แต่งมาแล้วอย่างน้อยปีหนึ่ง แม่ยังไม่เกิน maxMotherAge
 * และลูกคนก่อนของแม่คนนี้เกินกำหนดหย่านม (minGapYears) แล้ว — เมียน้อยนับวันแต่งของตัวเอง
 */
function conceives(ctx: Ctx, ch: Character, mother: Character, year: number): boolean {
  const B = ctx.content.balance.world.births;
  const since = mother.marriedDay ?? must(ch.marriedDay, 'marriedDay');
  // คู่ที่แต่งกันตั้งแต่ก่อนอายุครบ 18 ในเซฟเก่ายังเป็นผัวเมียกัน แต่ไม่ตั้งครรภ์จนกว่าจะครบวัยทั้งสองคน
  if (!grown(ctx, mother, mother === ch ? must(livingSpouse(ctx, ch), 'husband') : ch)) return false;
  if (yearsBetween(ctx, since) < 1 || ageOf(ctx, mother) > B.maxMotherAge) return false;
  const nodes = ctx.state.familyNodes;
  const last = Math.max(-Infinity, ...(nodes[mother.familyNodeId]?.childIds ?? []).map((id) => nodes[id]?.birthYear ?? -Infinity));
  // ผัวมาค้างด้วยบ่อย (เมนูตัวละคร) → ปีนี้มีลูกง่ายขึ้น
  const favored = (mother.favoredUntil ?? -1) >= ctx.state.meta.day ? ctx.content.balance.interactions.favoredBirthFactor : 1;
  // ความดกของคู่นี้ (ซ่อน) — หารค่าเฉลี่ยของตัวคูณ อัตราเกิดรวมจึงเท่าเดิม (ค่าเฉลี่ยของคู่กระจาย √½)
  const k = ctx.content.balance.constitution.fecundPerSD;
  const other = mother === ch ? livingSpouse(ctx, ch) : ch;
  const fecund = Math.exp(k * (((mother.fecundity ?? 0) + (other?.fecundity ?? 0)) / 2) - (k * k) / 4);
  return year - last >= B.minGapYears && ctx.rng.chance(Math.min(0.95, B.yearlyChance * favored * fecund));
}

function marryOut(ctx: Ctx, ch: Character, year: number, onChildWedding?: (child: Character, spouse: Character) => boolean): string {
  const spouseSex = ch.sex === 'm' ? 'f' : 'm';
  const spouseAge = spouseAgeFor(ctx, spouseSex, ageOf(ctx, ch));
  // ลูกของผู้เล่น: ผู้ใหญ่อีกบ้านมาทาบทาม ผู้เล่นได้เห็นหน้าและตัดสินใจ (คนนอกที่ไม่ได้แต่ง ระบบคนรู้จักลบทิ้งเอง)
  const player = ctx.state.characters[ctx.state.meta.playerCharacterId];
  if (onChildWedding && isAlive(player) && livingParents(ctx, ch).some((p) => p.id === player.id)) {
    const trade = ctx.rng.weighted(ctx.content.trades.filter((t) => t.estate === ch.social.estate), (t) => t.weight);
    const match = spawnLocal(ctx, ch, { sex: spouseSex, age: spouseAge, distance: ctx.rng.chance(ctx.content.balance.travel.awayInLawChance) ? 'far' : 'town', single: true, avoid: inLawNames(ctx, ch), ...(trade ? { trade } : {}) });
    // ผู้เล่นได้เห็นหน้าแล้ว — ไม่งั้นรอบคนรู้จักปีเดียวกันลบทิ้งก่อน event ขึ้น
    setRelation(ctx, player.id, match.id, 'acquaintance', 0.05);
    if (onChildWedding(ch, match)) return '';
    forgetLocal(ctx, match);
  }
  const spouse = spawnCharacter(ctx, {
    name: pickName(ctx, spouseSex, ch.social.estate, inLawNames(ctx, ch), namesInUse(ctx, ch.dynastyId, year)),
    sex: spouseSex, birthYear: year - spouseAge, estate: ch.social.estate, dynastyId: null, householdId: null,
  });
  // สินสอด: ลูกชายในตระกูลจ่ายออก (ตัวเองหรือพ่อแม่) ลูกสาวได้เข้าเรือนพ่อแม่ — อีกฝ่ายอยู่นอกฉาก
  const sinsot = settleNpcSinsot(ctx, ch, spouse);
  return `${wed(ctx, ch, spouse)}${sinsot ? ` (สินสอด ${sinsot} ตำลึง)` : ''}`;
}
