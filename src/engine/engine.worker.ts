import { buildContentDB } from '../content';
import { formatLunar, formatSolar } from '../core/calendar';
import { ageOf, makeCtx, commitRng, isAlive, lunarOf, must, solarOf, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { CharacterId, ContentDB } from '../core/types';
import { chooseOption, prepareFollowUp, restoreEvent, snapshotEvent, type PreparedEvent } from '../systems/events';
import { dropMatches, findMatches, minorWifeProposal } from '../systems/matchmaking';
import { familyCommand } from '../systems/branching';
import { homeAct, setHouseCare } from '../systems/house';
import { startStyle } from '../systems/houseStyle';
import { buyHouseholdLand, buyHouseholdSlave, canManage, expandHousehold, freeHouseholdSlave } from '../systems/servants';
import { setSkillFocus, unlockDynastyLegacy, unlockPerk } from '../systems/skills';
import { findSlaveConcubines, performInteraction, SELF, takeSlaveConcubine, type InteractionId } from '../systems/interactions';
import { cleanName, emptyState, pickName, rememberCustomName } from '../systems/factory';
import { dropGoal, setOccupation, startGoal } from '../systems/livelihood';
import { newAchievements } from '../systems/achievements';
import { heirCandidates, performHandover } from '../systems/handover';
import { LOOKS } from '../systems/looks';
import { openingLines } from '../systems/origin';
import { bootstrapScenario, END_YEAR, START_YEAR } from '../systems/scenario';
import { describeTrait } from '../systems/traits';
import { advanceDay } from '../systems/world';
import { settlePlayerDeath } from './death';
import { bahtNow, moneyWords } from './money';
import { deleteSlot, listSlots, loadState, saveState } from './persistence';
import { pushLines, yearHead } from './lines';
import type { ClockState, Command, EndReason, LogLine, Push, ReplyData, Request, WorkerMessage } from './protocol';
import { abandonIntent, startIntent } from '../systems/intent';
import {
  achievementsView, dynastyView, deathNotice, endingView, eventView, HEIR_CHOICE_ID, heirChoiceView, inspectView, intentPlanView, knownView, habitLines, outcomeLine, playerView, choiceSnapshot, choiceResult, matchView, interactionView,
  treeView,
  type TextTable,
} from './views';

// ============================================================================
// Simulation Worker — เจ้าของ GameState แต่เพียงผู้เดียว
// Main thread ไม่เคยถือ state: ส่ง Command มา ได้ view model กลับไป
// ทุกอย่างรันในเบราว์เซอร์ผู้เล่น → hosting เป็นแค่ static files บน CDN
// ============================================================================

/** ทุกข้อความออกจากที่นี่ที่เดียว — ตั้งแต่ พ.ศ. 2441 เงินแสดงเป็นบาท (money.ts) */
const post = (m: WorkerMessage) => self.postMessage(ctx && bahtNow(ctx) ? moneyWords(m) : m);
const push = (p: Push) => post({ kind: 'push', push: p });

let content: ContentDB | null = null;
let text: TextTable = {};
let ctx: Ctx | null = null;
const pending = new Map<string, PreparedEvent>(); // เซฟเป็น snapshot ไปกับทุกเซฟ → โหลดแล้วต้องตัดสินใจ event เดิมต่อ
let sessionLock: Promise<void> | null = null;

const CONTENT_FILES = ['tags', 'anatomy', 'traitKinds', 'events', 'rules', 'intents', 'offices', 'chores', 'balance', 'names', 'places', 'text.th'] as const;

const contentReady = (async () => {
  const base = `${import.meta.env?.BASE_URL ?? ''}content/`; // ไม่มี env ตอนรันใน node (worker.test.ts)
  const [tags, anatomy, traitKinds, events, rules, intents, offices, chores, balance, names, places, th] = await Promise.all(
    CONTENT_FILES.map((f) => fetch(`${base}${f}.json`).then((r) => {
      if (!r.ok) throw new Error(`โหลด content ${f} ไม่ได้ (${r.status})`);
      return r.json();
    })),
  );
  content = buildContentDB({ tags, anatomy, traitKinds, events, rules, intents, offices, chores, balance, names, places });
  text = th;
  push({ type: 'ready' });
})();
// โหลด content ไม่ได้ → แจ้ง UI ทันที (ไม่งั้นสถานะค้าง "กำลังโหลด…") — ทุก command จะ reject ด้วย error เดียวกัน
contentReady.catch((err: unknown) =>
  push({ type: 'error', message: `เริ่มเกมไม่ได้: ${err instanceof Error ? err.message : String(err)}` }),
);

const need = (): Ctx => must(ctx, 'ยังไม่ได้เริ่มเกม');

/** กันเปิดเกมซ้อน 2 แท็บแล้วเขียน IndexedDB ทับกัน — ถือ Web Lock ไว้ตลอดอายุ worker */
function acquireSessionLock(): Promise<void> {
  if (!('locks' in navigator)) return Promise.resolve();
  sessionLock ??= new Promise<void>((resolve, reject) => {
    void navigator.locks.request('dynasty-sim:session', { ifAvailable: true }, (lock) => {
      if (!lock) {
        sessionLock = null;
        reject(new Error('เกมเปิดอยู่ในแท็บอื่น'));
        return;
      }
      resolve();
      return new Promise<void>(() => {}); // ไม่ปล่อย lock จนกว่า worker จะถูกปิด
    });
  });
  return sessionLock;
}

async function save(slot: string) {
  const c = need();
  commitRng(c);
  const player = c.state.characters[c.state.meta.playerCharacterId];
  return saveState(slot, { state: c.state, pending: [...pending.values()].map(snapshotEvent) }, {
    year: yearOf(c, c.state.meta.day),
    playerName: player?.name ?? '-',
    ...(player ? { playerAge: ageOf(c, player) } : {}),
    dynastyName: c.state.dynasties[c.state.meta.playerDynastyId]?.name ?? '-',
  });
}

// ============================================================================
// นาฬิกาเกม — เวลาเดินเองต่อเนื่อง ผู้เล่นหยุด/เล่น/ปรับความเร็วได้ (แบบเกมกลยุทธ์เรียลไทม์มีหยุด)
//   ทุก tick เดิน SPEED_DAYS_PER_SEC[speed] / TICKS_PER_SEC วัน (สะสมเศษไว้ tick ถัดไป)
//   มี event → หยุดเอง และเดินต่อให้เองเมื่อตัดสินใจครบทุก event
// ============================================================================

/** วันในเกมต่อวินาทีจริง ที่ความเร็ว 1–5 (ปีละ 360 วัน: ความเร็ว 3 ≈ 18 วินาทีต่อปี) */
const SPEED_DAYS_PER_SEC = [0, 3, 8, 20, 60, 180];
const MAX_SPEED = SPEED_DAYS_PER_SEC.length - 1;
const TICKS_PER_SEC = 10;
const AUTOSAVE_EVERY_MS = 30_000;

let speed = 2;
let playing = false;
let endReason: EndReason | null = null; // เกมจบแล้ว — ถึงปีจบของเรื่อง หรือตระกูลสิ้นสาย
let resumeAfterEvent = false;
/** รายชื่อจากปุ่มหาคู่ที่ยังเปิดอยู่ — ปิดแล้วคนที่ไม่ได้เลือกห่างหายไป */
let matchIds: CharacterId[] = [];
let clockLoop: Promise<void> | null = null;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function clockState(): ClockState {
  return { playing, speed, maxSpeed: MAX_SPEED, ended: endReason !== null, resumeAfter: resumeAfterEvent, ...(endReason ? { endReason } : {}) };
}
const pushClock = () => push({ type: 'clock', clock: clockState() });

/** วันที่เรื่องจบ (1 ม.ค. ของปีจบ) — วันนั้นยังเดินรอบประจำปีครบ แล้วจึงหยุด */
/** กดเล่นต่อหลังปีจบ: ต่อให้อีกกี่ปี (ถึงปีนั้นจะมีหน้าจบอีกครั้งให้เลือกต่อ) */
const CONTINUE_YEARS = 200;
const endDayOf = (c: Ctx) => yearStart(c, c.state.meta.endYear ?? END_YEAR);

/** ผู้เล่นตายแล้วแต่ยังไม่ได้เลือกผู้สืบ (เซฟไว้ระหว่างเลือกก็โหลดกลับมาที่จุดนี้) */
const awaitingHeir = (c: Ctx) => !isAlive(c.state.characters[c.state.meta.playerCharacterId]);

/** เกมจบหรือยัง — คิดจาก state ล้วน ใช้ตอนโหลดเซฟ */
function endOf(c: Ctx): EndReason | null {
  const player = c.state.characters[c.state.meta.playerCharacterId];
  if (!player || (!isAlive(player) && !heirCandidates(c, player).length)) return 'extinct';
  return c.state.meta.day >= endDayOf(c) ? 'era' : null;
}

/** ผู้เล่นตายนอกลูปเวลา (ผลพลาดของตัวเลือกเสี่ยงใน event) — แจ้งการตายและส่งต่อผู้สืบเหมือนตายตามวัย */
/** ตัวละครผู้เล่นที่แจ้งการตายไปแล้ว — กันแจ้งซ้ำตอน resume (ตายตามวัยในลูปเวลาแจ้งไปแล้วตอน step) */
let deathNotifiedFor: string | null = null;

/** คืน true เมื่อเพิ่งแจ้งการตาย — เวลาต้องรอจนผู้เล่นปิดหน้าแจ้ง (UI ส่ง resume) แม้มีผู้สืบคนเดียวและส่งต่อไปแล้ว */
function settleDeathNow(c: Ctx): boolean {
  if (!awaitingHeir(c) || endReason) return false;
  if (deathNotifiedFor === c.state.meta.playerCharacterId) return false;
  deathNotifiedFor = c.state.meta.playerCharacterId;
  if (settlePlayerDeath(c, [], push) === 'extinct') {
    playing = false;
    endReason = 'extinct';
  }
  pushClock();
  return true;
}

/** ความสำเร็จที่เพิ่งปลด — ตรวจเดือนละครั้งและหลังตัดสินใจ */
function announceAchievements(c: Ctx): void {
  const items = newAchievements(c).map(({ id, name, desc }) => ({ id, name, desc }));
  if (items.length) push({ type: 'achievement', items });
}

/** เดินทีละวัน n วัน — หยุดก่อนครบถ้ามี event, ต้องเลือกผู้สืบ, สิ้นสาย หรือถึงปีจบ */
function step(c: Ctx, days: number, lines: LogLine[]): 'done' | 'event' | 'heir' | 'gameOver' | 'end' {
  for (let i = 0; i < days; i++) {
    if (c.state.meta.day >= endDayOf(c)) return 'end';
    let stop: 'done' | 'event' | 'heir' = 'done';
    const was = yearOf(c, c.state.meta.day);
    const sigs = advanceDay(c);
    // ก่อนส่งต่อผู้สืบด้านล่าง — อายุสิ้นปีเก่าเป็นของคนเก่า
    if (yearOf(c, c.state.meta.day) !== was) push({ type: 'yearEnd', head: yearHead(c, was) });
    for (const sig of sigs) {
      const year = yearOf(c, c.state.meta.day);
      if (sig.type === 'log') lines.push({ kind: sig.kind, text: sig.line, year, ...(sig.art ? { artTags: sig.art } : {}) });
      else if (sig.type === 'habit') {
        const [head = '', ...more] = habitLines(c, sig.prepared, sig.report, text, sig.usual);
        lines.push({ kind: 'choice', text: head, year, routine: true, ...(more.length ? { more } : {}) });
      } else if (sig.type === 'event') {
        pending.set(sig.prepared.instance.id, sig.prepared);
        stop = 'event';
      } else {
        deathNotifiedFor = c.state.meta.playerCharacterId;
        if (settlePlayerDeath(c, lines, push) === 'extinct') return 'gameOver';
        stop = 'heir'; // หยุดเวลารอผู้เล่นอ่านหน้าแจ้งการตาย — ปิดแล้วส่ง resume
      }
    }
    if (c.state.meta.day % 30 === 0) announceAchievements(c);
    if (stop !== 'done') return stop;
  }
  return 'done';
}

/** ผู้สืบที่ต้องเลือก (ถ้ามี) มาก่อน event อื่น */
function pendingViews(c: Ctx) {
  const heir = heirChoiceView(c, text);
  return [...(heir ? [heir] : []), ...[...pending.values()].map((p) => eventView(c, p, text))];
}

function pushProgress(c: Ctx) {
  const day = c.state.meta.day;
  push({ type: 'progress', day, head: yearHead(c, yearOf(c, day)), solar: formatSolar(solarOf(c, day)), lunar: formatLunar(lunarOf(c, day)) });
}

async function runClock(c: Ctx): Promise<void> {
  let carry = 0;
  let lastSave = Date.now();
  let stoppedForEvent = false;
  const lines: LogLine[] = [];
  try {
    while (playing && ctx === c) {
      carry += SPEED_DAYS_PER_SEC[speed]! / TICKS_PER_SEC;
      const days = Math.floor(carry);
      carry -= days;
      const stop = days ? step(c, days, lines) : 'done';
      pushLines(c, lines, push);
      pushProgress(c);
      if (stop === 'event' || stop === 'heir') {
        playing = false;
        resumeAfterEvent = true;
        stoppedForEvent = true;
      } else if (stop === 'gameOver' || stop === 'end') {
        playing = false;
        endReason = stop === 'end' ? 'era' : 'extinct';
      }
      if (playing && Date.now() - lastSave > AUTOSAVE_EVERY_MS) {
        await save('autosave');
        lastSave = Date.now();
      }
      if (playing) await sleep(1000 / TICKS_PER_SEC);
    }
  } finally {
    pushClock();
    try {
      // ตระกูลสิ้นสาย → ไม่เขียนทับ autosave ด้วย state ที่เล่นต่อไม่ได้ (autosave ยังเป็นจุดก่อนตาย)
      // ถึงปีจบ → เซฟได้ (โหลดแล้วเปิดหน้าสรุปและผังตระกูลดูได้)
      if (endReason !== 'extinct' && ctx === c) await save('autosave');
    } finally {
      // ส่ง event หลังเซฟเสร็จ — saveState รอเปิด IndexedDB ก่อนเขียน ถ้า UI เปิดปุ่มตัวเลือกก่อน choose แทรกได้
      // เซฟจะได้ state หลังเลือกแต่ pending ก่อนเลือก → โหลดแล้วเลือก event เดิมซ้ำ
      if (stoppedForEvent && ctx === c) for (const event of pendingViews(c)) push({ type: 'pendingEvent', event });
    }
  }
}

function play(): ClockState {
  const c = need();
  if (endReason) throw new Error(endReason === 'era' ? 'เรื่องจบแล้ว' : 'ตระกูลสิ้นสายแล้ว');
  if (awaitingHeir(c)) throw new Error('ต้องเลือกผู้สืบตระกูลก่อน');
  if (pending.size) throw new Error('มีเหตุการณ์รอการตัดสินใจ');
  resumeAfterEvent = false;
  if (!playing) {
    playing = true;
    clockLoop = runClock(c).finally(() => (clockLoop = null));
  }
  pushClock();
  return clockState();
}

/** หยุดเวลาและรอ tick ที่กำลังเดินจบ — ใช้ก่อนแทนที่ ctx (เริ่มใหม่/โหลด) */
async function stopClock(): Promise<void> {
  playing = false;
  resumeAfterEvent = false;
  await clockLoop;
}

async function handle(cmd: Command): Promise<unknown> {
  await contentReady;
  switch (cmd.type) {
    case 'newGame': {
      await acquireSessionLock();
      await stopClock();
      endReason = null;
      const heroName = cmd.heroName === undefined ? undefined : cleanName(cmd.heroName);
      if (heroName === null) throw new Error('ชื่อต้องเป็นอักษรไทย 1–20 ตัว ไม่มีช่องว่าง');
      if (cmd.look !== undefined && !(Number.isInteger(cmd.look) && cmd.look >= 0 && cmd.look < LOOKS)) throw new Error('ไม่มีแบบหน้านี้');
      ctx = makeCtx(emptyState(cmd.seed), must(content, 'content'));
      const hero = bootstrapScenario(ctx, heroName, cmd.look);
      if (heroName) rememberCustomName(ctx, heroName, hero.sex);
      pending.clear();
      deathNotifiedFor = null;
      return playerView(ctx, text);
    }
    case 'load': {
      await acquireSessionLock();
      await stopClock();
      const saved = must(await loadState(cmd.slot), `ไม่พบเซฟ ${cmd.slot}`);
      const c = makeCtx(saved.state, must(content, 'content'));
      ctx = c;
      endReason = endOf(c);
      if (!endReason && awaitingHeir(c)) {
        const dead = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
        if (heirCandidates(c, dead).length === 1) performHandover(c, dead.id);
      }
      pending.clear();
      deathNotifiedFor = null;
      for (const s of saved.pending) {
        const p = restoreEvent(c, s);
        if (p) pending.set(p.instance.id, p);
      }
      return playerView(c, text);
    }
    case 'viewPending':
      return (endReason === 'extinct' ? [] : pendingViews(need())) satisfies ReplyData['viewPending'];
    case 'suggestName':
      // ชื่อตัวเอกที่เสนอให้ตอนเริ่มเกมใหม่ — สุ่มจากคลังชื่อ (ไม่ซ้ำพ่อแม่ในฉาก); ผู้เล่นแก้เองได้
      return pickName(makeCtx(emptyState(Math.floor(Math.random() * 2 ** 31)), must(content, 'content')), 'm', 'noble', new Set(['หมื่นอิน', 'แย้ม'])) satisfies ReplyData['suggestName'];
    case 'viewEnding': {
      const c = need();
      const dyn = c.state.dynasties[c.state.meta.playerDynastyId];
      const view = endingView(c, must(endReason, 'เกมยังไม่จบ'), dyn?.headHistory?.[0]?.fromYear ?? START_YEAR);
      if (endReason === 'era' && c.content.fiction) view.continueTo = (c.state.meta.endYear ?? END_YEAR) + CONTINUE_YEARS;
      return view satisfies ReplyData['viewEnding'];
    }
    case 'viewAchievements':
      return achievementsView(ctx);
    case 'continueEra': {
      const c = need();
      if (endReason !== 'era') throw new Error('เรื่องยังไม่ถึงปีจบ');
      if (!c.content.fiction) throw new Error('เนื้อหานี้ไม่มีโหมดเล่นต่อ');
      c.state.meta.endYear = (c.state.meta.endYear ?? END_YEAR) + CONTINUE_YEARS;
      endReason = null;
      await save('autosave');
      pushClock();
      return clockState();
    }
    case 'save':
      return save(cmd.slot);
    case 'listSaves':
      return listSlots();
    case 'deleteSave':
      await deleteSlot(cmd.slot);
      return null;
    case 'play':
      return play();
    case 'pause':
      await stopClock();
      return clockState();
    case 'setSpeed':
      speed = Math.max(1, Math.min(MAX_SPEED, Math.round(cmd.speed)));
      pushClock();
      return clockState();
    case 'choose': {
      const c = need();
      if (cmd.instanceId === HEIR_CHOICE_ID) {
        const dead = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
        if (!awaitingHeir(c)) throw new Error('ไม่ได้รอเลือกผู้สืบตระกูล');
        if (!heirCandidates(c, dead).some((h) => h.ch.id === cmd.optionId)) throw new Error('คนนี้สืบตระกูลไม่ได้');
        const r = performHandover(c, dead.id, cmd.optionId as CharacterId);
        push({ type: 'handover', deceased: r.deceased, heir: r.heir, lines: r.log });
        await save('autosave');
        if (!pending.size && resumeAfterEvent) play();
        return { lines: [] } satisfies ReplyData['choose'];
      }
      const p = must(pending.get(cmd.instanceId), 'event นี้ไม่ได้รออยู่');
      const before = (p.begun as ReturnType<typeof choiceSnapshot> | undefined) ?? choiceSnapshot(c, p);
      const rep = chooseOption(c, p, cmd.optionId, { name: cmd.name });
      const result = choiceResult(c, p, before, rep, text);
      pending.delete(cmd.instanceId);
      // บทสนทนาไปต่อ: จังหวะใหม่ใช้ instance เดิม · ผลสรุปครั้งเดียวตอนจบ เทียบกับก่อนเริ่มคุย
      p.begun = before;
      const lines = rep.trauma.flatMap((t) =>
        t.branches.map((b) => `ฝังใจ: ${describeTrait(c, must(c.state.traits[b.traitId], 'trait'))}`),
      );
      if (rep.wounds.length) lines.unshift(`บาดเจ็บ ${rep.wounds.length} แห่ง`);
      if (rep.outcome?.textKey) lines.unshift(outcomeLine(c, p, rep.outcome.textKey, text));
      if (rep.strained) lines.unshift('ฝืนใจทำ — หนักใจขึ้น');
      if (rep.named) lines.push(`ตั้งชื่อว่า "${rep.named.name}"`);
      lines.push(...rep.notes);
      // ตัวเลือกพาไป event ถัดไปทันที (ช่วยงานครัว → มีดบาด) — UI ถาม viewPending ต่อ
      const next = prepareFollowUp(c, p, rep);
      if (next) pending.set(next.instance.id, next);
      // เซฟทันทีหลังเลือก — ปิดแท็บก่อนเดินเวลาแล้วโหลด จะไม่เจอ event เดิมซ้ำ
      // (DB เปิดค้างไว้แล้วจาก autosave ตอนหยุดเพื่อ event จึงไม่มี choose อื่นแทรกระหว่างเซฟ)
      await save('autosave');
      if (next && rep.talk) return { lines, next: eventView(c, next, text) } satisfies ReplyData['choose'];
      announceAchievements(c);
      const died = !result.stop && settleDeathNow(c); // ไม่มีหน้าผลให้อ่าน → แจ้งการตายทันที
      // หยุดเพราะ event → ตัดสินใจครบแล้วเดินต่อเอง (มีหน้าผล → รอผู้เล่นปิดก่อน แล้ว UI ส่ง resume)
      if (!result.stop && !died && !pending.size && !awaitingHeir(c) && resumeAfterEvent) play();
      return { lines, result } satisfies ReplyData['choose'];
    }
    case 'setResume':
      resumeAfterEvent = cmd.on;
      return clockState();
    case 'resume': {
      const c = need();
      const died = settleDeathNow(c); // ผู้เล่นตายเพราะผลของตัวเลือกเสี่ยง — อ่านหน้าผลแล้วจึงแจ้งการตาย
      if (!died && !pending.size && !awaitingHeir(c) && resumeAfterEvent) play();
      return clockState();
    }
    case 'viewPlayer':
      return playerView(need(), text);
    case 'viewDynasty':
      return dynastyView(need(), text);
    case 'viewTree':
      return treeView(need());
    case 'viewCharacter':
      return inspectView(need(), cmd.nodeId, text);
    case 'viewOpening':
      return openingLines(need());
    case 'viewKnown':
      return knownView(need(), text);
    case 'planIntent':
      return intentPlanView(need(), text, cmd.targetId, cmd.kind);
    case 'startIntent': {
      const c = need();
      const player = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      const target = must(c.state.characters[cmd.targetId as typeof player.id], 'คนนี้');
      return { lines: startIntent(c, cmd.kind, player, target, cmd.approach) } satisfies ReplyData['startIntent'];
    }
    case 'findMatches': {
      const c = need();
      const me = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      dropMatches(c, me, matchIds);
      const found = findMatches(c, me);
      matchIds = found.people.map((p) => p.id);
      return matchView(c, found.mode, found.people);
    }
    case 'dropMatches': {
      const c = need();
      dropMatches(c, must(c.state.characters[c.state.meta.playerCharacterId], 'player'), matchIds, cmd.keepId as CharacterId | undefined);
      matchIds = [];
      return null;
    }
    case 'proposeMinorWife': {
      const c = need();
      const me = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      const p = minorWifeProposal(c, me, must(c.state.characters[cmd.targetId as CharacterId], 'คนนี้'));
      dropMatches(c, me, matchIds, cmd.targetId as CharacterId);
      matchIds = [];
      pending.set(p.instance.id, p);
      return pendingViews(c);
    }
    case 'viewInteractions':
      return interactionView(need(), cmd.targetId, text);
    case 'interact': {
      const c = need();
      const me = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      const r = performInteraction(c, me, cmd.targetId === SELF ? me : must(c.state.characters[cmd.targetId as CharacterId], 'คนนี้'), cmd.action as InteractionId, cmd.arg);
      if ('plan' in r) return { lines: [], plan: r.plan };
      if ('event' in r) {
        pending.set(r.event.instance.id, r.event);
        return { lines: r.lines ?? [], events: pendingViews(c) };
      }
      return { lines: r.lines, ...(r.page ? { page: r.page } : {}) };
    }
    case 'findSlaveConcubines': {
      const c = need();
      const me = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      dropMatches(c, me, matchIds);
      const people = findSlaveConcubines(c, me);
      matchIds = people.map((p) => p.id);
      return matchView(c, 'slave_wife', people);
    }
    case 'takeSlaveConcubine': {
      const c = need();
      const me = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      const target = cmd.targetId ? must(c.state.characters[cmd.targetId as CharacterId], 'คนนี้') : undefined;
      const lines = takeSlaveConcubine(c, me, target);
      dropMatches(c, me, matchIds, target?.id);
      matchIds = [];
      return { lines };
    }
    case 'setCare': {
      const c = need();
      const me = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      const hh = canManage(c, me);
      if (!hh) throw new Error('ไม่ได้เป็นหัวเรือนหรือแม่เรือน');
      hh.care = cmd.care;
      return playerView(c, text);
    }
    case 'setSlaveTask': {
      const c = need();
      const me = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      const hh = canManage(c, me);
      if (!hh) throw new Error('ไม่ได้เป็นหัวเรือนหรือแม่เรือน');
      hh.slaveTask = cmd.task;
      return playerView(c, text);
    }
    case 'expandHouse': {
      const c = need();
      const me = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      const line = expandHousehold(c, me);
      return { line, player: playerView(c, text) } satisfies ReplyData['expandHouse'];
    }
    case 'setHouseCare': {
      const c = need();
      const me = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      setHouseCare(c, me, cmd.care);
      return playerView(c, text);
    }
    case 'home': {
      const c = need();
      const me = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      const line = homeAct(c, me, cmd.action);
      return { line, player: playerView(c, text) } satisfies ReplyData['home'];
    }
    case 'buildStyle': {
      const c = need();
      const me = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      const line = startStyle(c, me, cmd.style);
      return { line, player: playerView(c, text) } satisfies ReplyData['buildStyle'];
    }
    case 'family': {
      const c = need();
      const me = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      const line = familyCommand(c, me, cmd);
      return { line, player: playerView(c, text) } satisfies ReplyData['family'];
    }
    case 'buyLand': {
      const c = need();
      const me = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      const line = buyHouseholdLand(c, me);
      return { line, player: playerView(c, text) } satisfies ReplyData['buyLand'];
    }
    case 'setOccupation':
    case 'startGoal':
    case 'dropGoal': {
      const c = need();
      const me = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      const line = cmd.type === 'setOccupation' ? setOccupation(c, me, cmd.occupation) : cmd.type === 'startGoal' ? startGoal(c, me, cmd.goal) : dropGoal(c, me);
      return { line, player: playerView(c, text) } satisfies ReplyData['startGoal'];
    }
    case 'buySlave': {
      const c = need();
      const me = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      const line = buyHouseholdSlave(c, me);
      return { line, player: playerView(c, text) } satisfies ReplyData['buySlave'];
    }
    case 'freeSlave': {
      const c = need();
      const me = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      const line = freeHouseholdSlave(c, me);
      return { line, player: playerView(c, text) } satisfies ReplyData['freeSlave'];
    }
    case 'setFocus': {
      const c = need();
      const me = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      const line = setSkillFocus(c, me, cmd.focus);
      return { line, player: playerView(c, text) } satisfies ReplyData['setFocus'];
    }
    case 'unlockPerk': {
      const c = need();
      const me = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      const line = unlockPerk(me, cmd.perkId);
      return { line, player: playerView(c, text) } satisfies ReplyData['unlockPerk'];
    }
    case 'unlockLegacy': {
      const c = need();
      const me = must(c.state.characters[c.state.meta.playerCharacterId], 'player');
      const line = unlockDynastyLegacy(c, me, cmd.trackId);
      return { line, dynasty: dynastyView(c, text), player: playerView(c, text) } satisfies ReplyData['unlockLegacy'];
    }
    case 'abandonIntent': {
      const c = need();
      return { lines: abandonIntent(c, must(c.state.characters[c.state.meta.playerCharacterId], 'player')) } satisfies ReplyData['abandonIntent'];
    }
  }
}

self.onmessage = async (e: MessageEvent<Request>) => {
  const { id, cmd } = e.data;
  try {
    post({ kind: 'reply', reply: { id, ok: true, data: await handle(cmd) } });
  } catch (err) {
    post({ kind: 'reply', reply: { id, ok: false, error: err instanceof Error ? err.message : String(err) } });
  }
};
