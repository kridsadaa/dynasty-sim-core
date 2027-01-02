// npm run sim:competent [เกม] [competent|plain|random] [เลื่อน seed] — ผู้เล่นอัตโนมัติที่ "เล่นเป็น": ฝึกวิชา เรียนวิชาที่ช่วยให้อายุยืนก่อน ปลดมรดกตระกูล ซื้อที่นา ขยายเรือน หาคู่ (PLAN ข้อ 18b ขั้น 1)
// balanceCheck และ simpolicy เลือกแค่ตัวเลือกของ event จึงมองไม่เห็นสมดุลของคนเล่นดี — ช่วงที่ยอมรับอยู่ใน src/simcompetent.test.ts
// ทุกการสุ่มมาจาก rng ของเกม seed เดียวกันจึงได้ผลเดิมเสมอ
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { buildContentDB } from './content';
import { ageOf, dayOfYear, isAlive, makeCtx, yearOf, yearStart, type Ctx } from './core/ctx';
import type { Character, ContentDB, GameEventDef, Household, LegacyTrackId, SkillTrackId } from './core/types';
import { chooseOption, prepareFollowUp, replyTo, type PreparedEvent } from './systems/events';
import { emptyState } from './systems/factory';
import { heirCandidates, performHandover } from './systems/handover';
import { planIntent, startIntent, targetProblem } from './systems/intent';
import { interactionsFor, performInteraction, type InteractionId } from './systems/interactions';
import { occupationOf, occupationProblem, setOccupation, workTrades, yearlyIncome } from './systems/livelihood';
import { myYoung } from './systems/raising';
import { purse } from './systems/marriage';
import { dropMatches, findMatches, matchProblem } from './systems/matchmaking';
import { hasPerk, openPerks, perkById, perkState, SKILL_TRACKS } from './systems/perks';
import { bootstrapScenario } from './systems/scenario';
import { growProblem, homeAct, homeProblem } from './systems/house';
import { eyesOn, startStyle, styleCost, styleProblem, stylesFor } from './systems/houseStyle';
import { buyHouseholdLand, canManage, expandHouseCost, expandHousehold, houseCapacity, houseMembersCount, landCap, landCost, landOf, nextPlotYield } from './systems/servants';
import { FOCUS_AGE, LEGACY_TRACKS, legacyCost, legacyLevel, setSkillFocus, unlockDynastyLegacy, unlockPerk } from './systems/skills';
import { buildCost, buildFor, buildProblem, keeperOf, staysWhy, unitsOf } from './systems/branching';
import { canProgress, pointPrice, skillPoints } from './systems/skillxp';
import { isHeavy } from './systems/stress';
import { adultsAtHome } from './systems/troubles';
import { livingWives } from './systems/wives';
import { advanceDay } from './systems/world';

export function loadContent(): ContentDB {
  const load = (f: string) => JSON.parse(readFileSync(join(process.cwd(), 'public', 'content', `${f}.json`), 'utf8'));
  return buildContentDB({
    names: load('names'), tags: load('tags'), anatomy: load('anatomy'), traitKinds: load('traitKinds'), events: load('events'),
    rules: load('rules'), intents: load('intents'), offices: load('offices'), chores: load('chores'), balance: load('balance'), places: load('places'),
  });
}

/** เรื่องที่รู้แน่ว่าทางไหนดี — นอกนั้นชั่งผลของตัวเลือกด้วย worth() */
const CHOICE: Record<string, string> = {
  'war.prepare': 'bury_most', 'war.decide_leave': 'east_all', 'war.levy': 'pay', 'war.siege_begins': 'home', 'war.rice_gone': 'surrender',
  'war.news_tenasserim': 'store', 'plague.news': 'flee', 'plague.flee_where': 'go:ayutthaya', 'health.inoculation': 'inoculate',
  'feud.revenge': 'move', 'body.grave_illness': 'physician', 'family.child_grave_illness': 'physician', 'scheme.assassin': 'cancel',
  'ritual.late_ordination': 'stay', 'monk.leave': 'disrobe', 'marriage.wedding': 'wed', 'marriage.wedding_f': 'wed',
  'intent.court.accepted': 'propose', 'intent.court.accepted_formal': 'betroth', 'family.arranged_match': 'accept',
  'career.present_page': 'go', 'career.petition': 'treasury', 'career.assign_department': 'treasury', 'career.recall': 'serve',
  'career.promotion': 'accept', 'career.old_age': 'stay', 'career.retire': 'retire', 'career.punished': 'gift',
  'marriage.minor_wife': 'decline', 'family.adopt_child': 'take', 'family.child_wedding': 'bless', 'trade.junk_offer': 'decline',
  'marriage.divorce': 'reconcile', 'slavewife.beg': 'mend', 'slavewife.fled': 'let_go', 'visit.capital': 'stay', 'slaves2448.abolition': 'free',
  'house.repair': 'hire', 'house.resettle': 'board', 'house.resettle_heard': 'board', 'goods.sewing': 'work',
  'novice.send': 'near', 'novice.send_child': 'near', 'novice.stay': 'leave', 'novice.grown': 'leave', 'leave.scholar': 'scholar',
  'vassa.end': 'leave', 'raise.tired': 'goOn', 'raise.promise_day': 'wed', 'raise.palace_return': 'quiet',
};
for (const y of [2328, 2330, 2336, 2352, 2369, 2376, 2384]) for (const who of ['', '_f', '_old']) CHOICE[`war${y}.levy${who}`] = 'pay';

/** คนตั้งใจบวช: ตัวเลือกที่เลือกเสมอ เรียงตามที่อยากได้ */
const DEVOUT: Record<string, string[]> = {
  'ritual.ordination': ['grand', 'quiet'], 'ordain.wish': ['quiet', 'grand', 'bare'], 'ordain.wife': ['ask', 'keep', 'keep_grand', 'bare', 'life_give', 'life_split', 'life_go'],
  'vassa.eve': ['mother', 'father', 'wife', 'foe', 'sleep'], 'vassa.end': ['leave'], 'ritual.late_ordination': ['ordain', 'wife'], 'temple.exam_dodge': ['exam'], 'end.last_teaching': ['pupils'], 'monk.leave': ['stay'], 'temple2308.go': ['east', 'stay'],
  'novice.send': ['city', 'near'], 'novice.stay': ['stay'], 'novice.grown': ['leave'], 'novice.food': ['share', 'fine'], 'pali.first_book': ['slow'], 'pali.call': ['sit'],
  'career.present_page': ['stay'], 'career.petition': ['stay'], 'career.recall': ['stay'],
};

type Effects = GameEventDef['options'][number]['effects'];
/** น้ำหนักของผลแต่ละอย่างในสายตาคนเล่นเป็น (ค่าของนโยบายนี้ ไม่ใช่ของเกม) */
function worth(effects: Effects | undefined): number {
  let sum = 0;
  for (const raw of effects ?? []) {
    const e = raw as { op: string; role?: string; delta?: unknown; affection?: number; awe?: number };
    const d = typeof e.delta === 'number' ? e.delta : 0;
    const self = e.role === 'actor' || !e.role;
    switch (e.op) {
      case 'kill': sum -= self ? 200 : 60; break;
      case 'wound': sum -= 4; break;
      case 'ill': sum -= 8; break;
      case 'stress': sum -= (self ? 25 : 5) * d; break;
      case 'wealth': sum += 0.15 * d; break;
      case 'merit': case 'skill': sum += 0.2 * d; break;
      case 'train': sum += 0.15 * d; break;
      case 'prestige': sum += 2.5 * d; break;
      case 'favor': sum += 8 * d; break;
      case 'bond': sum += 4 * ((e.affection ?? 0) - (e.awe ?? 0)); break;
      case 'feud': case 'forfeit': case 'divorce': sum -= 15; break;
      case 'ordain': sum += 1; break;
      case 'robe': if (['wish', 'begin'].includes((raw as { action: string }).action)) sum += 1; break;
    }
  }
  return sum;
}

/** คนเล่นเป็นชอบคุยต่อมากกว่าตัดบท เมื่อผลอย่างอื่นพอกัน */
const CURIOUS = 1;

function pick(ctx: Ctx, p: PreparedEvent) {
  const open = p.options.filter((o) => !p.locked.has(o.id));
  const known = open.find((o) => o.id === CHOICE[p.def.id]);
  if (known) return known;
  const score = (o: (typeof open)[number]) => {
    const r = o.risk?.base ?? 0;
    const reply = worth(replyTo(ctx, p, o)?.effects) + (o.talk !== undefined ? CURIOUS : 0);
    return reply + (1 - r) * worth(o.effects) + r * (worth(o.risk?.fail?.effects) - 1);
  };
  return [...open].sort((a, b) => score(b) - score(a))[0];
}

/** วิชาที่ช่วยให้อายุยืนมาก่อน ตามทางในผัง (ตำรายาก่อน เพราะ "รู้ยารู้แผล" ต้องใช้) แล้วจึงฝึกสายที่แต้มถัดไปถูกที่สุด */
const LONG_LIFE: Array<[SkillTrackId, string]> = [
  ['learning', 'learning_1'], ['learning', 'learning_2'],
  ['martial', 'martial_1'], ['martial', 'martial_2'], ['martial', 'martial_guard'], ['martial', 'martial_medic'], ['martial', 'martial_4'],
];

function train(ctx: Ctx, me: Character): void {
  if (ageOf(ctx, me) < FOCUS_AGE) return;
  // แต้มที่มีใช้ทันที: วิชาอายุยืนก่อน ไม่งั้นวิชาแรกที่เปิด (สายที่ไม่ได้ฝึกก็ได้แต้มจากการกระทำ)
  for (const t of SKILL_TRACKS) {
    while (skillPoints(me, t.id) > 0) {
      const open = LONG_LIFE.find(([track, id]) => track === t.id && perkState(me, perkById(id)!) === 'open')?.[1] ?? openPerks(me, t)[0]?.id;
      if (!open) break;
      unlockPerk(me, open);
    }
  }
  const next = LONG_LIFE.find(([, id]) => !hasPerk(me, id))?.[0]
    ?? SKILL_TRACKS.filter((t) => canProgress(me, t.id)).sort((a, b) => pointPrice(ctx, me, a.id) - pointPrice(ctx, me, b.id))[0]?.id;
  if (next && me.focus !== next) setSkillFocus(ctx, me, next);
}

function claimLegacy(ctx: Ctx, me: Character): void {
  const dyn = me.dynastyId ? ctx.state.dynasties[me.dynastyId] : undefined;
  if (!dyn || dyn.headNodeId !== me.familyNodeId || dyn.prestige < legacyCost(dyn)) return;
  const at = (t: LegacyTrackId) => legacyLevel(ctx, me, t);
  const next = at('kin') < 2 ? 'kin' : at('warrior') < 4 ? 'warrior' : LEGACY_TRACKS.find((t) => at(t.id) < t.steps.length)?.id;
  if (next) unlockDynastyLegacy(ctx, me, next);
}

/** sim:competent แบบไม่พยายามขยายกลับให้เท่าเดิม — แยกผลของกฎออกจากผลของบอต */
const REGAIN = process.env.BOT_NO_REGAIN !== '1';
/** เรือนใหญ่สุดที่ตระกูลเคยอยู่ในเกมนี้ — คนเล่นเป็นอยากได้คืนก่อนซื้อที่นาเพิ่ม (วัดเป้า "กลับถึงขั้นเดิม" ใน design ค3) */
const biggest = new WeakMap<Ctx['state'], number>();

/** sim:competent แบบอยู่เรือนไทยตลอด — แยกผลของกฎออกจากผลของบอต */
const RESTYLE = process.env.BOT_NO_STYLE !== '1';
/** ปลูกเรือนแบบอื่นอย่างคนเล่นเป็น: คนค้าขายที่นาน้อยเอาหน้าร้าน คนมีเงินเหลือสามเท่าเอาปั้นหยาหรือตึก เรือนที่สุดแบบแล้วคนแน่นก็ย้าย · มีคนในเรือนไม่ชอบก็ไม่ปลูก */
function restyle(ctx: Ctx, me: Character, hh: Household): boolean {
  const now = hh.house?.style ?? 'thai';
  const money = purse(ctx, me);
  const full = houseMembersCount(ctx, hh) >= houseCapacity(ctx, hh);
  if (!RESTYLE || hh.building || (now !== 'thai' && !full)) return false;
  const trades = hh.memberIds.some((id) => occupationOf(ctx, ctx.state.characters[id]!)?.work.rice === 'trades') && landOf(ctx, hh) <= 2 && !me.office;
  const want = stylesFor(ctx, hh).filter((s) => {
    const front = s === 'raft' || s === 'shop';
    if (styleProblem(ctx, me, s) || (front ? !trades || full || (hh.tier ?? 1) > 2 : money < 3 * styleCost(ctx, hh, s))) return false;
    return s !== 'thai' && money > styleCost(ctx, hh, s) + 40 && !eyesOn(ctx, hh, s, me).some((e) => e.v < 0 && e.who.householdId === hh.id);
  });
  const pick = (['brick', 'panya', 'shop', 'raft'] as const).find((s) => want.includes(s));
  if (pick) startStyle(ctx, me, pick);
  return !!pick;
}

function runHousehold(ctx: Ctx, me: Character, policy: Policy): void {
  const home = me.householdId ? ctx.state.households[me.householdId] : undefined;
  if (home) biggest.set(ctx.state, Math.max(biggest.get(ctx.state) ?? 1, home.tier ?? 1, home.lostHouse?.tier ?? 1));
  const hh = canManage(ctx, me);
  if (hh) {
    hh.care = 'generous';
    const money = purse(ctx, me);
    const expand = expandHouseCost(ctx, hh);
    const full = landOf(ctx, hh) >= landCap(hh);
    if ((!hh.lostHouse || hh.resettle) && homeProblem(ctx, me, 'board') === undefined) homeAct(ctx, me, 'board');
    else if (expand !== null && !growProblem(ctx, hh) && money > expand + 40 && ((REGAIN && (hh.tier ?? 1) < biggest.get(ctx.state)!) || full || houseMembersCount(ctx, hh) >= houseCapacity(ctx, hh) - 1)) expandHousehold(ctx, me);
    else if (restyle(ctx, me, hh)) { /* ปลูกแล้ว ปีนี้ไม่ซื้อที่นา */ }
    else if (!full && money > landCost(ctx, hh) + 30 && (policy === 'plain' || landCost(ctx, hh) <= PAYBACK_YEARS * nextPlotYield(ctx, hh))) buyHouseholdLand(ctx, me);
  }
  if (!me.office && me.social.estate !== 'monk') {
    const best = workTrades(ctx).filter((t) => !occupationProblem(ctx, me, t)).sort((a, b) => yearlyIncome(ctx, me, b) - yearlyIncome(ctx, me, a))[0];
    if (best && me.occupation !== best.id) setOccupation(ctx, me, best.id);
  }
}

/** ปลูกเรือนให้ครอบครัวที่จะแยกปีหน้าเมื่อเงินเหลือหลายเท่าของราคา — อ่านจากค่าที่หน้าเรือนบอก */
function runFamilies(ctx: Ctx, me: Character): void {
  const hh = canManage(ctx, me);
  if (!hh || NO_BUILD) return;
  const next = yearStart(ctx, yearOf(ctx, ctx.state.meta.day) + 1);
  const keeper = keeperOf(ctx, hh);
  for (const u of unitsOf(ctx, hh)) {
    const why = staysWhy(ctx, hh, u, keeper);
    if (!u.couple || (why && !(why === 'new' && u.root.moveOutDay! <= next))) continue;
    const money = purse(ctx, me);
    const tier = [3, 2, 1].find((t) => money > (3 + t) * buildCost(ctx, me, t));
    const land = money > 300 && landOf(ctx, hh) >= 5 ? 1 : 0;
    if (tier && !buildProblem(ctx, me, hh, u, tier, land)) return void buildFor(ctx, me, hh, u, tier, land);
  }
}
/** sim:competent แบบไม่ใช้ปุ่มปลูกเรือน — แยกผลของกฎออกจากผลของบอต (PLAN 18b ขั้น 4) */
const NO_BUILD = process.env.BOT_NO_BUILD === '1';

/** วางทางให้ลูกหลานจากปุ่มที่หน้าต่างแสดง (PLAN 18b ขั้น 5) — BOT_NO_RAISE=1 ไม่ใช้เลย · BOT_RAISE=teach,office,promise,palace เลือกบางเรื่อง */
const RAISE = process.env.BOT_NO_RAISE === '1' ? [] : (process.env.BOT_RAISE ?? 'teach,office,promise,palace').split(',');
function raiseYoung(ctx: Ctx, me: Character): void {
  if (!RAISE.length) return;
  for (const c of myYoung(ctx, me)) {
    if (ageOf(ctx, c) < 7 || ageOf(ctx, c) > 35 || c.raising) continue;
    const open = interactionsFor(ctx, me, c).filter((a) => !a.problem && !a.opens);
    const money = purse(ctx, me);
    const by = (id: InteractionId) => open.filter((a) => a.id === id);
    const act = (a: { id: InteractionId; arg?: string } | undefined) => { if (a) performInteraction(ctx, me, c, a.id, a.arg); return !!a; };
    if (RAISE.includes('office') && act(by('raise_office').filter((a) => money > 5 * Number(a.arg!.split(':')[1])).at(-1))) continue;
    if (RAISE.includes('promise') && money > 60 && !c.promise && act(by('raise_promise')[0] ?? by('raise_search')[0])) continue;
    if (RAISE.includes('palace') && money > 100 && act(by('raise_palace')[0])) continue;
    if (!RAISE.includes('teach')) continue;
    if (money > 20 && act(by('raise_temple')[0])) continue;
    // วิชาที่จบแล้วสูงที่สุด ตามที่ปุ่มบอก
    const to = (a: { hint?: string }) => Number(/เป็นราว (\d+)/.exec(a.hint ?? '')?.[1] ?? 0);
    if (money > 20 && act(by('raise_skill').sort((a, b) => to(b) - to(a))[0])) continue;
    act(by('raise_habit')[0]);
  }
}

/** หน้าเรือนบอกราคาและผลต่อปีก่อนซื้อ — บอตซื้อเมื่อคืนทุนภายในเท่านี้ */
const PAYBACK_YEARS = 12;

/** คลายใจของตัวเองและคนในเรือนที่ถึงขั้นใจหนัก ใช้เงินไม่เกินหนึ่งในสี่ของที่มี — plain ไม่ทำ (ใช้แยกผลของกฎออกจากผลของบอต) */
function easeHearts(ctx: Ctx, me: Character): void {
  const free = (target: Character, id: InteractionId) => interactionsFor(ctx, me, target).some((a) => a.id === id && !a.problem);
  const R = ctx.content.balance.stress.relief;
  const spare = (cost: number) => purse(ctx, me) >= 4 * cost;
  if (isHeavy(me)) {
    const act = spare(R.templeCost) && free(me, 'temple') ? 'temple' : spare(R.restCost) && free(me, 'rest') ? 'rest' : null;
    if (act) performInteraction(ctx, me, me, act);
  }
  for (const c of adultsAtHome(ctx, me).filter(isHeavy)) {
    const act = spare(R.respiteCost) && free(c, 'respite') ? 'respite' : !isHeavy(me) && free(c, 'comfort') ? 'comfort' : null;
    if (act) performInteraction(ctx, me, c, act);
  }
}

function findSpouse(ctx: Ctx, me: Character): void {
  const m = matchProblem(ctx, me);
  if ('problem' in m || m.mode !== 'court' || ageOf(ctx, me) >= 60) return;
  const { people } = findMatches(ctx, me);
  const best = people.filter((t) => !targetProblem(ctx, ctx.content.intents.court!, me, t))
    .flatMap((t) => planIntent(ctx, 'court', me, t).filter((p) => !p.unavailable).map((p) => ({ t, p })))
    .sort((a, b) => b.p.odds - a.p.odds)[0];
  if (best) startIntent(ctx, 'court', me, best.t, best.p.def.id);
  dropMatches(ctx, me, people.map((p) => p.id), best?.t.id);
}

export interface CompetentLife { from: number; age: number; perks: number; alive: boolean }
export interface AgeSample { age: number; money: number; perks: number; stress: number; merit: number; land: number; house: number }
/** ความหนักใจทุก 1 ม.ค.: จำนวนคน-ปีต่อช่วง 0.05 (ผู้เล่น / ผู้ใหญ่อื่นในเรือนผู้เล่น) */
export interface MindCount { me: number[]; kin: number[] }
/**
 * plain = เล่นเป็นแบบก่อน 0.16.0 (ไม่รู้จักทางคลายใจ) · random = เลือกตัวเลือกของ event แบบสุ่มและไม่ทำอย่างอื่น
 * ordain = คนตั้งใจบวช: สุ่มเหมือน random แต่รับบวชทุกครั้ง ขอบวชเองถ้าเมนูให้ขอ ไม่ขอสึก และไม่เข้ารับราชการ (simmonk.ts)
 */
export type Policy = 'competent' | 'plain' | 'random' | 'ordain';
export interface CompetentGame { lives: CompetentLife[]; samples: AgeSample[]; extinct: boolean; mind: MindCount; events: Record<string, number>; young: YoungCount }
/** ลูกหลานของผู้เล่น: วิชาที่เก่งที่สุดตอนอายุ 18 · ของผู้สืบตอนรับช่วง · ลูกชายอายุ 30 ที่รับราชการ */
export interface YoungCount { at18: number[]; heir: number[]; sons30: number; serving30: number }
const SAMPLE_AGES = [20, 60, 80];
/** ผู้เล่นจำลองที่ไม่ทำอะไรเองนอกจากตอบเรื่องที่ถูกถาม */
const HAPHAZARD = new Set<Policy>(['random', 'ordain']);

/** เล่นหนึ่งเกมจนจบเรื่องหรือสิ้นสาย */
/** ดูเกมระหว่างเล่นโดยไม่เปลี่ยนอะไร (simrepeat.ts) */
export interface Watch { event?: (ctx: Ctx, p: PreparedEvent) => void; signal?: (ctx: Ctx, s: ReturnType<typeof advanceDay>[number]) => void; year?: (ctx: Ctx) => void; day?: (ctx: Ctx) => void; end?: (ctx: Ctx) => void }

export function playCompetent(content: ContentDB, seed: number, policy: Policy = 'competent', watch: Watch = {}): CompetentGame {
  const ctx = makeCtx(emptyState(seed * 7919), content);
  bootstrapScenario(ctx);
  const S = ctx.state;
  const player = () => S.characters[S.meta.playerCharacterId]!;
  const end = yearStart(ctx, S.meta.endYear!);
  const lives: CompetentLife[] = [];
  const samples: AgeSample[] = [];
  const mind: MindCount = { me: Array(21).fill(0), kin: Array(21).fill(0) };
  const events: Record<string, number> = {};
  const young: YoungCount = { at18: [], heir: [], sons30: 0, serving30: 0 };
  const best = (c: Character) => Math.max(0, ...Object.values(c.skills));
  let from = ageOf(ctx, player());
  const resolve = (start: PreparedEvent) => {
    for (let p: PreparedEvent | null = start; p; ) {
      if (!p.instance.node) events[p.def.id] = (events[p.def.id] ?? 0) + 1;
      watch.event?.(ctx, p);
      const open = p.options.filter((x) => !p!.locked.has(x.id));
      // เลย 50 แล้วคนตั้งใจบวชบอกเมียว่าจะไม่สึก
      const ways = p.def.id === 'ordain.wife' && ageOf(ctx, p.actor) >= 50 ? ['life', ...DEVOUT[p.def.id]!] : DEVOUT[p.def.id];
      const wish = policy === 'ordain' ? ways?.map((id) => open.find((x) => x.id === id)).find((x) => x) : undefined;
      const o = wish ?? (HAPHAZARD.has(policy) ? ctx.rng.pick(open) : pick(ctx, p));
      if (!o) break;
      p = prepareFollowUp(ctx, p, chooseOption(ctx, p, o.id));
    }
  };
  while (S.meta.day < end) {
    const me = player();
    if (!HAPHAZARD.has(policy) && isAlive(me) && S.meta.day % 30 === 5) {
      train(ctx, me);
      claimLegacy(ctx, me);
      if (ageOf(ctx, me) >= 16) {
        runHousehold(ctx, me, policy);
        if (policy === 'competent') runFamilies(ctx, me);
        findSpouse(ctx, me);
        if (policy === 'competent') easeHearts(ctx, me);
        if (policy === 'competent') raiseYoung(ctx, me);
        if (me.sex === 'm') for (const w of livingWives(ctx, me)) {
          if (interactionsFor(ctx, me, w).some((a) => a.id === 'visit' && !a.problem)) performInteraction(ctx, me, w, 'visit');
        }
      }
    }
    // คนตั้งใจบวชขอบวชเองจากเมนูเมื่อขอได้ (บวชแล้วสึก แล้วกลับไปบวชอีก จนถึงวัยที่ถูกถามเรื่องบวชไม่สึก)
    if (policy === 'ordain' && isAlive(me) && S.meta.day % 30 === 5 && interactionsFor(ctx, me, me).some((a) => a.id === 'ordain' && !a.problem)) {
      const asked = performInteraction(ctx, me, me, 'ordain');
      if ('event' in asked && asked.event) resolve(asked.event);
    }
    for (const sig of advanceDay(ctx)) {
      watch.signal?.(ctx, sig);
      if (sig.type === 'event') resolve(sig.prepared);
      else if (sig.type === 'playerDied') {
        const dead = player();
        lives.push({ from, age: ageOf(ctx, dead, dead.deathDay ?? S.meta.day), perks: dead.perks?.length ?? 0, alive: false });
        if (!heirCandidates(ctx, dead).length) {
          watch.end?.(ctx);
          return { lives, samples, extinct: true, mind, events, young };
        }
        performHandover(ctx, dead.id);
        from = ageOf(ctx, player());
        young.heir.push(best(player()));
      }
    }
    const now = player();
    watch.day?.(ctx);
    if (dayOfYear(ctx, S.meta.day) === 0 && isAlive(now)) {
      watch.year?.(ctx);
      for (const c of myYoung(ctx, now)) {
        const age = ageOf(ctx, c);
        if (age === 18) young.at18.push(best(c));
        if (age === 30 && c.sex === 'm') { young.sons30++; if (c.office) young.serving30++; }
      }
      const hh = now.householdId ? S.households[now.householdId] : undefined;
      if (ageOf(ctx, now) >= 15) mind.me[Math.floor(now.stress * 20)]!++;
      for (const id of hh?.memberIds ?? []) {
        const k = S.characters[id];
        if (k !== now && isAlive(k) && ageOf(ctx, k) >= 15) mind.kin[Math.floor(k.stress * 20)]!++;
      }
      if (SAMPLE_AGES.includes(ageOf(ctx, now))) samples.push({
        age: ageOf(ctx, now), money: now.social.wealth, perks: now.perks?.length ?? 0, stress: now.stress, merit: now.merit,
        land: hh ? landOf(ctx, hh) : 0, house: hh ? houseMembersCount(ctx, hh) : 0,
      });
    }
  }
  watch.end?.(ctx);
  const last = player();
  // ตายจากตัวเลือกในวันสุดท้ายของเรื่อง: ไม่มี playerDied รอบหน้า ใช้วันตายจริง
  lives.push({ from, age: ageOf(ctx, last, last.deathDay ?? S.meta.day), perks: last.perks?.length ?? 0, alive: isAlive(last) });
  return { lives, samples, extinct: false, mind, events, young };
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? NaN;

export interface CompetentSummary { games: number; adults: number; maxAge: number; medianDeath: number; reach: (age: number) => number; perksAt: (age: number) => number; moneyAt: (age: number) => number; mindShare: (who: 'me' | 'kin', from: number) => number; maxPerks: number; lines: string[] }
export function summarize(games: CompetentGame[]): CompetentSummary {
  const adults = games.flatMap((g) => g.lives).filter((l) => l.age >= 15);
  const maxAge = Math.max(...adults.map((l) => l.age));
  // Kaplan–Meier จากอายุ 15: ผู้สืบที่รับช่วงตอนแก่เข้ามานับเมื่อเริ่มเล่น คนที่ยังอยู่ตอนจบเรื่องออกจากการนับโดยไม่ถือว่าตาย
  const reach = (age: number) => {
    let s = 1;
    for (let a = 15; a < age; a++) {
      const atRisk = adults.filter((l) => l.from <= a && (l.alive ? l.age > a : l.age >= a)).length;
      if (atRisk) s *= 1 - adults.filter((l) => !l.alive && l.from <= a && l.age === a).length / atRisk;
    }
    return s;
  };
  const medianDeath = median(adults.filter((l) => !l.alive).map((l) => l.age));
  const perksAt = (age: number) => median(games.flatMap((g) => g.samples).filter((s) => s.age === age).map((s) => s.perks));
  const moneyAt = (age: number) => median(games.flatMap((g) => g.samples).filter((s) => s.age === age).map((s) => s.money));
  const mindShare = (who: 'me' | 'kin', from: number) => {
    const c = games.reduce((sum, g) => sum.map((n, i) => n + g.mind[who][i]!), Array<number>(21).fill(0));
    return c.slice(Math.round(from * 20)).reduce((a, b) => a + b, 0) / c.reduce((a, b) => a + b, 0);
  };
  const maxPerks = Math.max(...adults.map((l) => l.perks));
  const learnable = SKILL_TRACKS.reduce((n, t) => n + t.perks.length - t.perks.filter((p) => p.excludes).length / 2, 0);
  const pct = (x: number) => `${(100 * x).toFixed(2)}%`;
  const lines = [
    `ผู้เล่นที่เล่นเป็น ${games.length} เกม (ผู้ใหญ่ ${adults.length} ชีวิต · สิ้นสาย ${games.filter((g) => g.extinct).length}): อายุตายมัธยฐาน ${medianDeath} สูงสุด ${maxAge} · จาก 15 ถึง 100 ${pct(reach(100))} ถึง 110 ${pct(reach(110))} ถึง 120 ${pct(reach(120))}`,
    ...SAMPLE_AGES.map((age) => {
      const at = games.flatMap((g) => g.samples).filter((s) => s.age === age);
      return `อายุ ${age} (${at.length} คน): เงินส่วนตัวมัธยฐาน ${Math.round(median(at.map((s) => s.money)))} ตำลึง · วิชามัธยฐาน ${perksAt(age)} · ที่นา ${median(at.map((s) => s.land))} · บุญ ${Math.round(median(at.map((s) => s.merit)))}`;
    }),
    ...(['me', 'kin'] as const).map((k) => {
      const all = games.reduce((n, g) => n + g.mind[k].reduce((a, b) => a + b, 0), 0);
      const from = (x: number) => pct(mindShare(k, x));
      return `ความหนักใจ${k === 'me' ? 'ของผู้เล่น' : 'ของผู้ใหญ่อื่นในเรือน'} (${all} คน-ปี): ถึง 0.2 ${from(0.2)} · ถึง 0.45 ${from(0.45)} · ถึง 0.7 ${from(0.7)}`;
    }),
    `ลูกหลาน: เก่งที่สุดตอน 18 มัธยฐาน ${median(games.flatMap((g) => g.young.at18))} · ผู้สืบตอนรับช่วง ${median(games.flatMap((g) => g.young.heir))} · ลูกชายอายุ 30 รับราชการ ${pct(games.reduce((n, g) => n + g.young.serving30, 0) / Math.max(1, games.reduce((n, g) => n + g.young.sons30, 0)))} จาก ${games.reduce((n, g) => n + g.young.sons30, 0)} คน`,
    `วิชาต่อชีวิต: มัธยฐาน ${median(adults.map((l) => l.perks))} มากที่สุด ${maxPerks} จากที่เรียนได้ ${learnable}`,
  ];
  return { games: games.length, adults: adults.length, maxAge, medianDeath, reach, perksAt, moneyAt, mindShare, maxPerks, lines };
}

/** เล่น seed offset+1..offset+games แยกโปรเซส (เกมละราว 3 วินาที) — ผลเรียงตาม seed เท่าเดิมไม่ว่าแบ่งกี่โปรเซส */
export async function runCompetent(games: number, policy: Policy = 'competent', offset = 0, processes = Number(process.env.SIM_PROCS) || Math.min(8, Math.max(1, availableParallelism() - 2))): Promise<CompetentGame[]> {
  const parts = await Promise.all(Array.from({ length: Math.min(games, processes) }, async (_, i) => {
    const { stdout } = await promisify(execFile)(process.execPath,
      [...process.execArgv.filter((a) => !a.startsWith('--test')), fileURLToPath(import.meta.url), String(games), 'part', String(i), String(processes), policy, String(offset)], { maxBuffer: 1 << 26 });
    return JSON.parse(stdout) as CompetentGame[];
  }));
  return Array.from({ length: games }, (_, g) => parts[g % processes]![Math.floor(g / processes)]!);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const games = Number(process.argv[2] ?? 60);
  if (process.argv[3] === 'part') {
    const content = loadContent();
    const out: CompetentGame[] = [];
    for (let g = Number(process.argv[4]); g < games; g += Number(process.argv[5])) out.push(playCompetent(content, g + 1 + Number(process.argv[7]), process.argv[6] as Policy));
    process.stdout.write(JSON.stringify(out));
  } else {
    const policy = (process.argv[3] ?? 'competent') as Policy;
    void runCompetent(games, policy, Number(process.argv[4] ?? 0)).then((r) => {
      console.log(policy, summarize(r).lines.join('\n'));
      if (process.env.EVENTS) console.log(JSON.stringify(r.reduce((m, g) => { for (const [k, n] of Object.entries(g.events)) m[k] = (m[k] ?? 0) + n; return m; }, {} as Record<string, number>)));
    });
  }
}
