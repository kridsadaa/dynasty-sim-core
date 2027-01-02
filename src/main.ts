import { EngineClient, requestPersistentStorage } from './engine/client';
import type {
  AchievementView, CharacterView, Command, LivelihoodView, ChoiceResult, ChronicleCard, ClockState, DeathNotice, DynastyView, FameLine, HouseholdView, InteractionView, MatchView, EndingView, EventView, InspectView, IntentPlanView, KnownPersonView, LogKind, SaveSlotInfo,
  SkillsView, SkillTrackView, StatusBadge, TreeView, VitalRow,
  Push,
} from './engine/protocol';
import { inBaht, usesBaht } from './engine/money';
import { drawCard, saveCard, shareCard } from './card';
import { pickArt, portraitArtTags, type ArtManifest, type ArtStyle } from './art/select';
import { canPromptInstall, goodTimeToSuggest, initPwa, installOffered, isIOS, promptInstall } from './pwa';
import { APP_VERSION, BUILD_DATE, CHANGELOG, CREATOR, GIT_HASH, REPO_URL, releaseNotes, thaiDate, type ChangelogEntry } from './release';
import { $, button, el, errorText, prefs } from './ui/dom';
import { changePieces, eventWindow, GUARD_MS, nameWindow, optionForKey, resultWindow, speedKey, summaryToast, type EventHost } from './ui/event';
import { achItem, achRow, achToast } from './ui/achieve';
import { eraBarEl, renderDates } from './ui/era';
import { eraMedal, eventMedal, medal, medalHead } from './ui/medal';
import { buildMenus, menuPage, pagesShown, realmIcon, realmShort, sizeOf, type Page } from './ui/menu';
import { doable, doList, MAX_ITEMS, snoozed, type DoId, type Snoozed } from './ui/actions';
import { termList, termRow } from './ui/glossary';
import { facePicker, endTip, resetTips, startPage, tipBox, tipSeen, whenText } from './ui/start';
import { GROUPS, makeLog, type LogGroup, type Story } from './ui/log';
import { interactionBody, type InteractionAct } from './ui/interact';
import { homeFaces, peopleGroups, type GroupId, type PeopleHost } from './ui/people';
import { icon, type IconId } from './ui/icons';
import { changeOf, changeText, remember, settle, shortWord, type VitalsMemory } from './ui/vitals';
import { loadNarration, stopNarration } from './narration';

// UI บาง ๆ: ไม่มี game logic, ไม่มี state ของเกม — ทุกอย่างถามจาก Worker

const engine = new EngineClient();

void loadNarration();
// คลังภาพ (public/art/manifest.json จาก npm run art:ingest) — โหลดไม่ได้ก็เล่นได้ตามปกติ แค่ไม่มีภาพ
let artManifest: ArtManifest | null = null;
const artLoaded: Promise<void> = fetch('art/manifest.json').then((r) => (r.ok ? r.json() : null)).then((m: ArtManifest | null) => void (artManifest = m)).catch(() => {});
function artFigure(style: ArtStyle, tags: readonly string[] | undefined, seed?: string): HTMLElement[] {
  const a = tags ? pickArt(artManifest, style, tags, seed) : null;
  if (!a) return [];
  const img = el('img') as HTMLImageElement;
  Object.assign(img, { src: a.file, alt: a.alt, width: a.width, height: a.height, decoding: 'async' });
  const fig = el('figure', undefined, `art ${style}`);
  fig.dataset.art = a.id;
  fig.append(img);
  return [fig];
}
const log = $('log');
const status = $('status');
let hasGame = false;
let clock: ClockState = { playing: false, speed: 2, maxSpeed: 5, ended: false, resumeAfter: false };

// ---------------- หน้าและการจัดจอ (ui/menu.ts · ขนาดจอและที่อยู่ของแต่ละส่วนตาม docs/design-ui-overhaul.md ข้อ 2) ----------------
const PAGES: Page[] = ['log', 'player', 'known', 'house', 'skills', 'legacy', 'tree', 'saves', 'realm', 'more'];
let tab: Page = 'saves';
let size = sizeOf(window.innerWidth);
const menus = buildMenus($('menu'), $('tabs'), (page) => showTab(page));

function showTab(next: Page) {
  if (!$('sheet').hidden) {
    inspectBack = null; // ไปหน้าอื่น โฟกัสอยู่ที่เมนูที่กด ไม่ย้อนไปแถวของหน้าเดิม
    closeInspect();
  }
  tab = next;
  showPages();
  logView.restore();
}

function showPages() {
  const next = tab;
  const open = pagesShown(next, size);
  for (const p of PAGES) $(`tab-${p}`).hidden = !open.includes(p);
  menus.current(next === 'player' && !open.includes('player') ? 'log' : next);
  if (open.includes('tree') && hasGame) void refreshTree();
  if (open.includes('saves')) void refreshSlots();
  if (open.includes('realm')) drawRealm();
}

/** ย้ายส่วนที่อยู่คนละที่ตามขนาดจอ — ใช้ชิ้นเดิม ไม่สร้างซ้ำ โฟกัสและสถานะเปิดปิดจึงอยู่ครบ */
function placeParts() {
  const phone = size === 'phone';
  const wide = size === 'wide' || size === 'duo';
  document.body.dataset.size = size;
  if (phone) $('dock').prepend($('clock'));
  else document.querySelector('header')!.append($('clock'));
  if (wide) $('sideNow').append($('nowBox'));
  else document.querySelector('.workspace')!.prepend($('nowBox'));
  $('player').replaceChildren(...(phone ? [] : [playerHead, vitalList, ...(wide ? [playerRest] : [moreMe])]));
  $('mePage').replaceChildren(...(phone ? [selfArt, playerHead, vitalList, playerRest] : wide ? [] : [selfArt, playerRest]));
}

/** บอก CSS ว่าหน้าต่างต้องเว้นด้านบนและด้านซ้ายเท่าไร — หน้าต่างไม่ทับแถบบน แถบสภาพ และแผงตัวเรา */
function fitWindows() {
  const top = [document.querySelector('header')!, $('strip')].map((e) => e.getBoundingClientRect().bottom);
  const side = size === 'phone' || !hasGame ? 0 : $('player').getBoundingClientRect().right;
  document.documentElement.style.setProperty('--head', `${Math.round(Math.max(0, ...top))}px`);
  document.documentElement.style.setProperty('--side', `${Math.round(side)}px`);
}

/** เปิดปิดหน้าประวัติคนผ่านที่นี่ที่เดียว — ลืมปลดที่บังไว้แล้วกดอะไรไม่ได้ทั้งจอ */
function setSheet(open: boolean) {
  $('sheet').hidden = !open;
  coverUnder();
}
/** ปุ่มที่อยู่ใต้หน้าประวัติคนต้องกดด้วยแป้นพิมพ์ไม่ได้ — มือถือบังทั้งจอ จอใหญ่บังกลางกับขวา */
function coverUnder() {
  const open = !$('sheet').hidden;
  const phone = size === 'phone';
  for (const e of document.querySelectorAll<HTMLElement>('.workspace, aside')) e.inert = open;
  for (const e of [document.querySelector('header')!, $('strip'), $('dock')]) e.inert = open && phone;
}
window.addEventListener('resize', () => {
  const now = sizeOf(window.innerWidth);
  if (now !== size) {
    // เปลี่ยนการจัดวางโดยไม่ปิดหน้าที่เปิดอยู่ และโฟกัสยังอยู่ที่ปุ่มเดิม
    const at = document.activeElement;
    size = now;
    placeParts();
    if (latestPlayer) renderPlayer(latestPlayer);
    showPages();
    coverUnder();
    if (at instanceof HTMLElement && at.isConnected) at.focus({ preventScroll: true });
  }
  logView.restore();
  fitWindows();
});

/** ข้อความสั้นที่มุมจอ: ข้อผิดพลาดและผลของคำสั่งที่ไม่มีหน้าต่างของตัวเอง */
function say(text: string, bad = false) {
  for (const t of document.querySelectorAll('.toast.say')) if (t.textContent === text) t.remove();
  const t = el('div', text, `toast say${bad ? ' err' : ''}`);
  t.addEventListener('animationend', () => t.remove());
  $('toasts').append(t);
}
const fail = (e: unknown) => say(errorText(e), true);

function statusPills(badges: readonly StatusBadge[] | undefined): HTMLElement[] {
  if (!badges?.length) return [];
  const wrap = el('div', undefined, 'statuses');
  for (const s of badges) wrap.append(el('span', s.label, `pill ${s.tone}`));
  return [wrap];
}

for (const [head, id] of [['meHead', 'page.me'], ['slotsHead', 'page.save']] as const) {
  $(head).classList.add('medal-head');
  $(head).prepend(medal(id));
}

$('treeInfo').before(medal('page.tree'));

// ---------------- บันทึก (ui/log.ts) ----------------
const savedGroup = prefs.get<LogGroup>('logGroup', 'all');
const logView = makeLog(log, $('filters'), {
  group: GROUPS.some((g) => g.id === savedGroup) ? savedGroup : 'all',
  onGroup: (g) => prefs.set('logGroup', g),
  art: (tags) => artFigure('chronicle', tags),
  face: faceOf,
  open: (id) => void inspect(id),
});
/** บรรทัดเดียวจากคำสั่งที่ไม่ใช่เหตุการณ์ (ซื้อที่นา เลือกอาชีพ) */
const write = (text: string, kind: LogKind | 'system') => logView.add({ type: 'line', kind, text });
/** การตัดสินใจหนึ่งครั้ง = กล่องเดียว */
const tell = (story: Story, kind: LogKind = 'choice') => logView.add({ type: 'story', kind, story });

// ---------------- นาฬิกา: เวลาเดินเองใน worker, UI แค่สั่งเดิน/หยุด/ปรับความเร็ว ----------------
const modalOpen = () => !$('backdrop').hidden;

/** "หยุดหลังเลือก" บนหัวหน้าต่างเหตุการณ์ — คำสั่งเดียวกับปุ่มเดินเวลาตอนมีหน้าต่างเปิด */
const holdBtn = button('', () => void togglePlay(), 'hold');

function renderClock() {
  holdBtn.replaceChildren(icon(clock.resumeAfter ? 'play' : 'pause'), el('span', 'หยุดหลังเลือก'), el('small', clock.resumeAfter ? 'ปิด' : 'เปิด'));
  holdBtn.setAttribute('aria-pressed', String(!clock.resumeAfter));
  holdBtn.title = clock.resumeAfter ? 'ปิดหน้าต่างแล้วเวลาเดินต่อ (กด Space เพื่อสลับ)' : 'ปิดหน้าต่างแล้วเวลาหยุดรอ (กด Space เพื่อสลับ)';
  const play = $<HTMLButtonElement>('play');
  // มีหน้าต่าง event: เวลาหยุดรออยู่แล้ว ปุ่มนี้สั่งว่าตัดสินใจเสร็จแล้วจะให้เดินต่อเองหรือหยุดค้างไว้
  const waiting = modalOpen() && !clock.playing;
  const running = clock.playing || (waiting && clock.resumeAfter);
  // ระหว่างมีหน้าต่าง ปุ่มนี้คือสวิตช์เดียวกับ "หยุดหลังเลือก" บนหัวหน้าต่าง สีและคำจึงต้องไปทางเดียวกัน
  const inScene = waiting && ('ev' in scene || 'next' in scene);
  const doing = inScene || (running && waiting) ? 'หยุดหลังเลือก' : clock.ended ? 'จบแล้ว' : running ? 'หยุด' : 'เดินเวลา';
  play.replaceChildren(icon(inScene || running ? 'pause' : 'play'), el('span', doing));
  play.classList.toggle('playing', inScene ? !clock.resumeAfter : running);
  if (inScene) play.setAttribute('aria-pressed', String(!clock.resumeAfter));
  else play.removeAttribute('aria-pressed');
  play.disabled = !hasGame || clock.ended;
  if (clock.playing) endClockTip();
  play.classList.toggle('callout', $('coach').childElementCount > 0);
  $<HTMLButtonElement>('slower').disabled = !hasGame || clock.speed <= 1;
  $<HTMLButtonElement>('faster').disabled = !hasGame || clock.speed >= clock.maxSpeed;
  $<HTMLButtonElement>('saveBtn').disabled = !hasGame;
  $('speed').replaceChildren(...Array.from({ length: clock.maxSpeed }, (_, i) => el('i', undefined, i < clock.speed ? 'on' : '')));
  $('speed').setAttribute('aria-label', `ความเร็ว ${clock.speed} จาก ${clock.maxSpeed}`);
  $('speed').title = `ความเร็ว ${clock.speed}/${clock.maxSpeed}`;
  status.textContent = clock.ended ? (clock.endReason === 'era' ? 'จบเรื่อง' : 'ตระกูลสิ้นสาย')
    : modalOpen() ? 'รอการตัดสินใจ' : clock.playing || !hasGame ? '' : 'หยุดเวลา';
  document.body.classList.toggle('busy', modalOpen());
}

/** คำแนะนำจอแรก: กดเดินเวลา — หายเมื่อกดเดินหรือกดเข้าใจแล้ว */
function endClockTip() {
  if (!$('coach').childElementCount) return;
  $('coach').replaceChildren();
  endTip('clock');
  renderReadyBar();
}
function showClockTip() {
  $('coach').replaceChildren(...(tipSeen('clock') ? [] : [tipBox('clock', () => { endClockTip(); renderClock(); $('play').focus(); })]));
}

async function clockCmd(cmd: { type: 'play' } | { type: 'pause' } | { type: 'setSpeed'; speed: number }) {
  let error: string | null = null;
  try {
    clock = await engine.request(cmd);
  } catch (e) {
    error = errorText(e);
  }
  renderClock();
  if (!error) return;
  say(error, true);
  if (!modalOpen()) await showPending(); // เดินไม่ได้เพราะมี event ค้างที่ไม่ได้แสดง → แสดงให้เลือก
}
const togglePlay = async () => {
  if (modalOpen() && !clock.playing) {
    clock = await engine.request({ type: 'setResume', on: !clock.resumeAfter });
    renderClock();
    return;
  }
  return clockCmd(clock.playing ? { type: 'pause' } : { type: 'play' });
};
const changeSpeed = (d: number) => clockCmd({ type: 'setSpeed', speed: clock.speed + d });

// อัปเดตแผงตัวละคร/ตระกูลระหว่างเวลาเดิน — ไม่ถี่กว่า REFRESH_MS
const REFRESH_MS = 700;
let lastRefresh = 0;
function refreshSoon() {
  if (Date.now() - lastRefresh < REFRESH_MS) return;
  lastRefresh = Date.now();
  void refresh().catch(() => {});
}

/** อาชีพนอกราชการ ราคาข้าว และเป้าหมายหลายปี */
function livelihoodBox(l: LivelihoodView): HTMLElement {
  const box = el('div', undefined, 'house-box');
  const run = (cmd: Extract<Command, { type: 'setOccupation' | 'startGoal' | 'dropGoal' }>) => async () => {
    try {
      const r = await engine.request(cmd);
      write(r.line, 'choice');
      renderPlayer(r.player);
    } catch (e) {
      fail(e);
    }
  };
  box.append(el('h2', 'อาชีพ'), el('div', l.current ?? 'ยังไม่ได้ทำอาชีพอะไร', 'lifestyle'), el('div', `ปีนี้${l.rice}`, 'muted'));
  for (const o of l.occupations) {
    box.append(choice(o.on ? `เลิกเป็น${o.label}` : `ทำงานเป็น${o.label}`, o.hint, o.on ? undefined : o.problem, run({ type: 'setOccupation', occupation: o.on ? null : o.id }), o.on));
  }
  const goals = el('h2', 'เป้าหมายชีวิต');
  goals.id = 'goals';
  box.append(goals);
  if (l.goal) {
    const g = l.goal;
    const bar = el('progress') as HTMLProgressElement;
    Object.assign(bar, { max: 100, value: g.progress });
    bar.setAttribute('aria-label', `ผ่านไป ${g.progress}%`);
    box.append(el('strong', g.title), bar, el('div', `รู้ผล${g.yearsLeft} · โอกาสสำเร็จราว ${g.odds}%`, 'muted'),
      button('เลิกเป้าหมายนี้', () => { if (confirm(`เลิก${g.title}? เงินที่จ่ายไปแล้วไม่ได้คืน`)) void run({ type: 'dropGoal' })(); }));
  }
  for (const g of l.goals) box.append(choice(g.label, g.hint, g.problem, run({ type: 'startGoal', goal: g.id })));
  return box;
}

/** ปุ่มงานหนึ่งแถว: ผลหรือเหตุที่ทำไม่ได้อยู่ข้างปุ่ม */
function choice(label: string, hint: string, problem: string | undefined, onclick: () => void, on = false): HTMLElement {
  const row = el('div', undefined, 'work-row');
  const b = button(label, onclick, on ? 'on' : undefined);
  b.disabled = !!problem;
  row.append(b, el('span', problem ?? hint, 'muted'));
  return row;
}

/** สภาพเรือน การดูแลประจำปี และงานใหญ่ */
function homeStateBox({ state: s, eyes, tierName, tierDesc }: HouseholdView): HTMLElement {
  const box = el('div', undefined, 'house-box');
  box.append(el('h2', 'ตัวเรือน'), ...statusPills([{ label: s.label, tone: s.tone }]), el('div', s.text, 'lifestyle'), ...s.notes.map((n) => el('div', n, 'muted')), ...eyes.map((n) => el('div', n, 'muted')));
  if (s.care) {
    const row = el('div', undefined, 'care');
    row.append(el('span', 'ดูแลเรือน:', 'muted'));
    for (const o of s.care.options) {
      const b = button(o.label, async () => {
        try {
          renderPlayer(await engine.request({ type: 'setHouseCare', care: o.id }));
        } catch (e) {
          fail(e);
        }
      }, o.id === s.care.current ? 'on' : undefined);
      b.title = coin(o.note);
      b.setAttribute('aria-pressed', String(o.id === s.care.current));
      row.append(b);
    }
    // บอกผลของทั้งสามทางก่อนเลือก จอสัมผัสไม่มีคำอธิบายลอย
    box.append(row, ...s.care.options.map((o) => el('div', coin(`${o.label}: ${o.note}`), o.id === s.care!.current ? undefined : 'muted')));
  }
  for (const a of s.acts) box.append(choice(coin(a.label), a.hint, a.problem, async () => {
    try {
      const r = await engine.request({ type: 'home', action: a.id });
      write(r.line, 'household');
      renderPlayer(r.player);
    } catch (e) {
      fail(e);
    }
  }));
  box.append(...termRow([tierName, tierDesc, s.text, ...s.notes].join(' ')));
  return box;
}

/** ปลูกเรือนแบบอื่นแทนหลังเดิม — ข้อดีข้อเสียและคนที่คงไม่ชอบขึ้นครบก่อนกด */
function stylesBox(h: HouseholdView): HTMLElement {
  const box = el('div', undefined, 'house-box');
  box.append(el('h2', 'ปลูกเรือนแบบอื่น'), el('div', `${h.hut ? '' : `ปลูกใหม่ทั้งหลังแล้วขาย${h.tierName}ไป `}ระหว่างรอช่าง${h.buildSqueeze ? 'เรือนจุคนได้น้อยลง ' : ''}คนในเรือนเหนื่อยกับงานช่างและขนย้าย${h.hut || h.state.tone === 'bad' ? '' : ' · อยู่อย่างเดิมต่อไปก็ไม่เสียอะไร'}`, 'muted'));
  for (const s of h.styles) {
    box.append(choice(coin(`${s.name} (${s.cost} ตำลึง)`), s.hint, s.problem, async () => {
      if (!confirm(coin(`ปลูก${s.name} จ่าย ${s.cost} ตำลึง?`))) return;
      try {
        const r = await engine.request({ type: 'buildStyle', style: s.id });
        write(r.line, 'household');
        renderPlayer(r.player);
      } catch (e) {
        fail(e);
      }
    }));
    if (s.problem) box.append(el('div', s.hint, 'muted'));
    box.append(...statusPills(s.notes.map((n) => ({ label: n.text, tone: n.tone }))));
  }
  return box;
}

function renderHouse(h: HouseholdView | undefined) {
  const box = $('house');
  if (!h) {
    box.replaceChildren(medalHead('page.house', 'เรือน'), el('div', 'ไม่ได้สังกัดเรือน', 'muted'));
    return;
  }
  box.replaceChildren(medalHead('page.house', `${h.title} — ${h.tierName}`));
  box.append(...artFigure('reality', [h.art]));
  box.append(el('div', h.tierDesc, 'muted'));
  if (h.crowded) {
    box.append(...statusPills([{ label: `เรือนคับแคบ (${h.members}/${h.capacity} คน)`, tone: 'bad' }]));
  } else {
    box.append(...statusPills([{ label: `คนในเรือน ${h.members}/${h.capacity} คน`, tone: h.members >= h.capacity ? 'warn' : 'info' }]));
  }

  const summaryBox = el('div', undefined, 'house-box');
  summaryBox.style.marginTop = '8px';
  for (const l of h.lines) summaryBox.append(el('div', l, 'lifestyle'));
  summaryBox.append(...termRow(h.lines.join(' ')));
  box.append(summaryBox);

  box.append(homeStateBox(h));

  // ขยายเรือน & ซื้อที่นา
  const estateActs = el('div', undefined, 'house-box');
  estateActs.append(el('h2', 'ขยับขยายเรือนและไร่นา'));
  if (!h.canManage) {
    estateActs.append(el('div', 'ต้องเป็นหัวเรือนหรือแม่เรือนจึงจะสั่งขยายเรือนและจัดการทรัพย์สินในเรือนได้', 'muted'));
  }
  const actRow = el('div', undefined, 'care');
  if (h.expand) {
    const exp = h.expand;
    const b = button(coin(`ปลูกขยายเป็น${exp.nextName} (จุ ${exp.nextCapacity} คน · ${exp.cost} ตำลึง)`), async () => {
      try {
        const r = await engine.request({ type: 'expandHouse' });
        write(r.line, 'household');
        renderPlayer(r.player);
      } catch (e) {
        fail(e);
      }
    });
    b.disabled = !exp.canAfford;
    actRow.append(b);
  } else {
    actRow.append(el('span', h.full ?? 'ขยายเรือนถึงขั้นสูงสุดแล้ว', 'muted'));
  }
  if (h.buyLand) {
    const bl = h.buyLand;
    const b = button(coin(`ซื้อที่นาและสวนเพิ่ม (${bl.cost} ตำลึง · ได้เพิ่มปีละราว ${bl.yearly.toFixed(1)} ตำลึง)`), async () => {
      try {
        const r = await engine.request({ type: 'buyLand' });
        write(r.line, 'household');
        renderPlayer(r.player);
      } catch (e) {
        fail(e);
      }
    });
    b.disabled = !bl.canAfford;
    actRow.append(b);
  }
  estateActs.append(actRow);
  if (h.canManage && h.expand?.problem) estateActs.append(el('div', `ขยายเรือนตอนนี้ไม่ได้: ${h.expand.problem}`, 'muted'));
  if (h.buyLand?.shared) estateActs.append(el('div', h.buyLand.shared, 'muted'));
  box.append(estateActs);

  if (h.styles.length) box.append(stylesBox(h));

  box.append(...familySections(h));

  // จัดการบ่าวไพร่และทาสในเรือน
  const servantBox = el('div', undefined, 'house-box');
  servantBox.append(el('h2', 'บ่าวไพร่และทาสในเรือน'));
  const servantRow = el('div', undefined, 'care');
  if (h.slaveActions) {
    const sa = h.slaveActions;
    const buyBtn = button(coin(`ไถ่ทาสเข้าเรือนเพิ่ม (${sa.buyCost} ตำลึง)`), async () => {
      try {
        const r = await engine.request({ type: 'buySlave' });
        write(r.line, 'household');
        renderPlayer(r.player);
      } catch (e) {
        fail(e);
      }
    });
    buyBtn.disabled = !sa.canBuy;
    servantRow.append(buyBtn);

    if (sa.canFree) {
      const freeBtn = button('ปล่อยทาสเป็นไท 1 คน (ได้บุญ)', async () => {
        if (!confirm('ปล่อยทาสในเรือนให้พ้นจากความเป็นทาส 1 คน?')) return;
        try {
          const r = await engine.request({ type: 'freeSlave' });
          write(r.line, 'household');
          renderPlayer(r.player);
        } catch (e) {
          fail(e);
        }
      });
      servantRow.append(freeBtn);
    }
  }
  if (h.slaveConcubine) {
    servantRow.append(button('รับทาสหญิงในเรือนเป็นเมียน้อย', () => void openMatches('findSlaveConcubines')));
  }
  if (servantRow.childNodes.length) servantBox.append(servantRow);

  if (h.slaveTask) {
    const tRow = el('div', undefined, 'care');
    tRow.append(el('span', 'หน้าที่ทาส:', 'muted'));
    for (const o of h.slaveTask.options) {
      const b = button(o.label, async () => {
        try {
          renderPlayer(await engine.request({ type: 'setSlaveTask', task: o.id }));
        } catch (e) {
          fail(e);
        }
      }, o.id === h.slaveTask.current ? 'on' : undefined);
      b.title = o.note;
      b.setAttribute('aria-pressed', String(o.id === h.slaveTask.current));
      tRow.append(b);
    }
    servantBox.append(tRow);
    servantBox.append(el('div', h.slaveTask.options.find((o) => o.id === h.slaveTask!.current)!.note, 'muted'));
  }

  if (h.care) {
    const row = el('div', undefined, 'care');
    row.append(el('span', 'เลี้ยงดูทาส:', 'muted'));
    for (const o of h.care.options) {
      const b = button(o.label, async () => {
        try {
          renderPlayer(await engine.request({ type: 'setCare', care: o.id }));
        } catch (e) {
          fail(e);
        }
      }, o.id === h.care.current ? 'on' : undefined);
      b.title = o.note;
      b.setAttribute('aria-pressed', String(o.id === h.care.current));
      row.append(b);
    }
    servantBox.append(row);
    servantBox.append(el('div', h.care.options.find((o) => o.id === h.care!.current)!.note, 'muted'));
  }
  if (servantBox.childNodes.length > 1) box.append(servantBox); // หลังเลิกทาสไม่มีอะไรให้จัดการ
}

type FamilyCommand = Extract<Command, { type: 'family' }>;
async function familyAct(cmd: FamilyCommand): Promise<void> {
  const r = await engine.request(cmd);
  write(r.line, 'household');
  renderPlayer(r.player);
}

/** ครอบครัวในเรือน และเรือนญาติที่แยกออกไปแล้ว */
function familySections(h: HouseholdView): HTMLElement[] {
  const out: HTMLElement[] = [];
  const go = (cmd: FamilyCommand) => async () => {
    try {
      await familyAct(cmd);
    } catch (e) {
      fail(e);
    }
  };
  const card = (name: string, note: string, worried?: string) => {
    const row = el('div', undefined, 'fam');
    const text = el('div', undefined, 'fam-text');
    text.append(el('b', name), el('div', note, 'muted'));
    if (worried) text.append(el('div', worried, 'fam-worry'));
    row.append(text);
    return row;
  };
  /** รายการยาวพับส่วนที่เกินไว้ */
  const list = (box: HTMLElement, rows: HTMLElement[], more: string) => {
    box.append(...rows.slice(0, 5));
    if (rows.length <= 5) return;
    const d = el('details') as HTMLDetailsElement;
    d.open = openLists.has(more);
    d.ontoggle = () => (d.open ? openLists.add(more) : openLists.delete(more));
    d.append(el('summary', `${more}อีก ${rows.length - 5}`), ...rows.slice(5));
    box.append(d);
  };
  if (h.elders.length) {
    const box = el('div', undefined, 'house-box');
    box.id = 'elders';
    box.append(el('h2', 'ญาติสูงวัยที่ไม่มีคนดูแล'));
    for (const r of h.elders) {
      const row = el('div', undefined, 'fam');
      row.append(el('div', r.text, 'fam-text'));
      for (const o of r.options) {
        const cell = el('div', undefined, 'fam-care');
        cell.append(button(o.label, async () => {
          if (confirm(`${o.label}? ${o.hint}${o.warn ? `\n\n${o.warn}` : ''}`)) await go({ type: 'family', act: 'care', id: r.id, who: o.who })();
        }, 'fam-act'), el('div', o.hint, 'muted'));
        if (o.warn) cell.append(el('div', o.warn, 'fam-worry'));
        row.append(cell);
      }
      box.append(row);
    }
    out.push(box);
  }
  if (h.families.length || h.crowd || h.leave) {
    const box = el('div', undefined, 'house-box');
    box.append(el('h2', 'ครอบครัวในเรือน'));
    if (h.crowd) box.append(el('p', h.crowd, 'fam-worry'));
    list(box, h.families.map((f) => {
      const row = card(`${f.name} (${f.count} คน)`, f.note, f.worried);
      if (f.actions.length || f.build) {
        const b = button('จัดการ', () => void openFamily(f.id), 'fam-act');
        b.setAttribute('aria-label', `จัดการครอบครัวของ${f.name}`);
        row.append(b);
      }
      return row;
    }), 'ครอบครัว');
    if (h.leave) {
      const b = button('พาครอบครัวแยกไปตั้งเรือนของเรา', async () => {
        if (confirm(`แยกออกไปตั้งเรือนของตัวเอง? ${h.leave!.hint}${h.leave!.warn ? `\n\n${h.leave!.warn}` : ''}`)) await go({ type: 'family', act: 'leave' })();
      }, 'fam-act');
      b.disabled = !!h.leave.problem;
      box.append(b, el('div', h.leave.problem ? `ทำไม่ได้: ${h.leave.problem}` : h.leave.hint, 'muted'));
      if (h.leave.warn) box.append(el('div', h.leave.warn, 'fam-worry'));
    }
    out.push(box);
  }
  if (h.branches.length || h.lostBranches.length) {
    const box = el('div', undefined, 'house-box');
    box.append(el('h2', `เรือนญาติที่แยกออกไป (${h.branches.length})`));
    list(box, h.branches.map((b) => {
      const row = card(b.name, b.note);
      const acts = el('div', undefined, 'fam-acts');
      for (const [act, label, x] of [['visit', 'ไปเยี่ยม', b.visit], ['help', 'ขอแรงเงิน', b.help]] as const) {
        const cell = el('div');
        const btn = button(label, go({ type: 'family', act, id: b.id }), 'fam-act');
        btn.disabled = !!x.problem;
        btn.setAttribute('aria-label', `${label} ${b.name}`);
        cell.append(btn, el('div', x.problem ?? coin(x.hint), 'muted'));
        acts.append(cell);
      }
      row.append(acts);
      return row;
    }), 'เรือน');
    if (h.lostBranches.length) box.append(el('div', `ไม่ได้ติดต่อกันแล้ว: ${h.lostBranches.slice(-5).join(' · ')}${h.lostBranches.length > 5 ? ` และก่อนหน้านั้นอีก ${h.lostBranches.length - 5} เรือน` : ''}`, 'muted'));
    out.push(box);
  }
  return out;
}
const openLists = new Set<string>();

/** หน้าต่างจัดการครอบครัวหนึ่ง: ปลูกเรือนให้ (ขนาดและที่นา) ขอให้อยู่ต่อ ให้ไปเอง ให้อยู่ดูแล — หยุดเวลาไว้ระหว่างเลือก */
async function openFamily(id: string) {
  if (modalOpen()) return;
  const wasPlaying = clock.playing;
  if (wasPlaying) await clockCmd({ type: 'pause' });
  if (modalOpen()) return;
  const resume = () => {
    if (wasPlaying && !modalOpen()) void clockCmd({ type: 'play' });
  };
  const f = latestPlayer?.household?.families.find((x) => x.id === id);
  if (!f) return resume();
  let land = 0;
  const option = (label: string, hint: string, problem: string | undefined, cmd: () => FamilyCommand, sure?: () => string) => {
    const b = el('button', undefined, 'opt') as HTMLButtonElement;
    b.append(el('strong', label), el('span', problem ? `ทำไม่ได้: ${problem}` : coin(hint), 'note'));
    b.disabled = !!problem;
    b.onclick = async () => {
      if (sure && !confirm(sure())) return;
      try {
        await familyAct(cmd());
        closeModal();
        resume();
      } catch (e) {
        modal.append(el('p', errorText(e), 'error'));
      }
    };
    return b;
  };
  const parts: HTMLElement[] = [el('h2', `ครอบครัวของ${f.name}`), el('p', `${f.count} คน · ${f.note}`, 'muted'), el('p', `ไปด้วยกัน: ${f.people}`)];
  if (f.build) {
    const g = f.build;
    parts.push(el('h3', 'ปลูกเรือนให้แยกไปอยู่ใกล้กัน'));
    if (g.landMax) {
      const row = el('div', undefined, 'care fam-land');
      row.append(el('span', 'แบ่งที่นาให้'));
      const buttons = Array.from({ length: g.landMax + 1 }, (_, n) => {
        const b = button(n ? `${n} แปลง` : 'ไม่แบ่ง', () => {
          land = n;
          buttons.forEach((x, i) => {
            x.classList.toggle('on', i === n);
            x.setAttribute('aria-pressed', String(i === n));
          });
        }, n ? undefined : 'on');
        b.setAttribute('aria-pressed', String(!n));
        return b;
      });
      row.append(...buttons);
      parts.push(row);
    }
    parts.push(el('p', g.landNote, 'muted'), ...g.sizes.map((s) => option(coin(`${s.name} (${s.cost} ตำลึง)`), s.hint, s.problem, () => ({ type: 'family', act: 'build', id, tier: s.tier, land }),
      () => coin(`ปลูก${s.name}ให้${f.name}? ใช้เงิน ${s.cost} ตำลึง${land ? ` แบ่งที่นาให้ ${land} แปลง` : ''}\n\nย้ายไป ${f.count} คน: ${f.people}`))));
  }
  parts.push(el('h3', 'ทางอื่น'), ...f.actions.map((a) => option(a.label, a.hint, a.problem, () => ({ type: 'family', act: a.id, id }),
    a.id === 'send' ? () => `ให้${f.name}ไปตั้งเรือนเอง? ${a.hint}\n\nย้ายไป ${f.count} คน: ${f.people}` : undefined)));
  const row = el('div', undefined, 'row');
  row.append(leave('ปิด', () => {
    closeModal();
    resume();
  }));
  openModal(...parts, row);
}

let latestSkills: SkillsView | null = null;
/** หน่วยเงินของข้อความที่หน้าจอประกอบเอง — ข้อความจาก worker แปลงมาแล้ว (engine/money.ts) */
let bahtUi = false;
const coin = (text: string) => (bahtUi ? inBaht(text) : text);
let latestDynasty: DynastyView | null = null;

/** ขั้นหนึ่งในผังราก (วิชาหรือมรดกตระกูล) */
interface RootNode { id: string; tier: number; name: string; desc: string; unlocked: boolean; next: boolean; ready: boolean; art: string }
interface RootTrack { id: string; name: string; note: string; active: boolean; nodes: RootNode[] }
const pickedNode: { skills?: string; legacy?: string } = {};
const shownRoots: { skills?: string; legacy?: string } = {};
const ROOT_TOP = 92; // ใต้โคนต้นและชื่อสาย (จอแคบชื่อสายตกได้ถึง 4 บรรทัด)
const ROOT_STEP = 112;

/** วงกลมภาพหนึ่งวิชา/หนึ่งขั้นในผัง */
function rootNode(n: Pick<RootNode, 'name' | 'tier' | 'unlocked' | 'next' | 'ready' | 'art'>, p: { x: number; y: number }, picked: boolean, say: string, pick: () => void): HTMLButtonElement {
  const b = button('', pick, `root-node${n.unlocked ? ' unlocked' : n.next ? ' next' : ''}${n.ready ? ' ready' : ''}${picked ? ' picked' : ''}`);
  b.style.left = `${p.x}%`;
  b.style.top = `${p.y}px`;
  b.setAttribute('aria-pressed', String(picked));
  b.setAttribute('aria-label', `${say} ${n.name}${n.unlocked ? ' ได้แล้ว' : n.ready ? ' ปลดล็อกได้' : ''}`);
  const face = el('span', undefined, 'face');
  const a = pickArt(artManifest, 'reality', [n.art]);
  if (a) {
    const img = el('img') as HTMLImageElement;
    Object.assign(img, { src: a.file, alt: '', loading: 'lazy', decoding: 'async' });
    face.append(img);
  } else face.textContent = String(n.tier);
  b.append(face, el('span', n.name, 'label'));
  if (n.unlocked || n.ready) b.append(el('span', n.unlocked ? '✓' : '★', 'mark'));
  return b;
}

/** ผังรากไม้: โคนต้นอยู่บน แต่ละสายเป็นรากหนึ่งเส้น ขั้นที่ได้แล้วรากเป็นสีเข้ม แตะรูปเพื่ออ่านและปลดล็อก */
function rootTree(kind: 'skills' | 'legacy', crown: string, tracks: RootTrack[], detail: (t: RootTrack, n: RootNode) => HTMLElement[]): HTMLElement[] {
  const all = tracks.flatMap((t) => t.nodes.map((n) => ({ t, n })));
  const picked = all.find((x) => x.n.id === pickedNode[kind])
    ?? all.find((x) => x.n.ready) ?? all.find((x) => x.t.active && x.n.next) ?? all.find((x) => x.n.next) ?? all[0];
  if (!picked) return [];
  const rows = Math.max(...tracks.map((t) => t.nodes.length));
  const height = ROOT_TOP + 36 + rows * ROOT_STEP;
  const tree = el('div', undefined, 'roots');
  tree.style.height = `${height}px`;
  tree.style.setProperty('--cols', String(tracks.length));
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 100 ${height}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const at = (ti: number, ni: number) => ({
    x: ((ti + 0.5) / tracks.length) * 100 + (ni % 2 ? 1.4 : -1.4),
    y: ROOT_TOP + 62 + ni * ROOT_STEP,
  });
  const root = (x1: number, y1: number, x2: number, y2: number, on: boolean, width: number) => {
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', `M${x1} ${y1} C${x1} ${(y1 + y2) / 2}, ${x2} ${(y1 + y2) / 2}, ${x2} ${y2}`);
    path.setAttribute('class', on ? 'on' : '');
    path.setAttribute('stroke-width', String(width));
    svg.append(path);
  };
  const cap = el('div', crown, 'crown');
  tree.append(svg, cap);
  tracks.forEach((t, ti) => {
    const head = el('div', t.name, `root-name${t.active ? ' active' : ''}`);
    head.style.left = `${((ti + 0.5) / tracks.length) * 100}%`;
    tree.append(head);
    t.nodes.forEach((n, ni) => {
      const p = at(ti, ni);
      const from = ni ? at(ti, ni - 1) : { x: 50, y: 30 };
      root(from.x, from.y, p.x, p.y, n.unlocked, 7 - ni);
      tree.append(rootNode(n, p, n === picked.n, `${t.name} ขั้น ${n.tier}`, () => { pickedNode[kind] = n.id; redraw(kind); }));
    });
  });
  const card = el('div', undefined, `root-detail${pickedNode[kind] ? ' picked' : ''}`);
  const { t, n } = picked;
  card.append(el('strong', `${n.name}`), el('div', `${t.name} · ขั้น ${n.tier}${n.unlocked ? ' · ได้แล้ว' : ''}`, 'muted'), el('div', n.desc), ...detail(t, n));
  return [card, tree];
}

/** วาดผังใหม่เฉพาะเมื่อข้อมูลเปลี่ยน — เวลาเดินอยู่ก็ยังแตะรูปได้ ไม่ถูกสร้างทับ */
function redraw(kind: 'skills' | 'legacy') {
  shownRoots[kind] = undefined;
  renderSkillsAndLegacies();
}

const act = async (run: () => Promise<void>) => {
  try {
    await run();
  } catch (e) {
    fail(e);
  }
};

/** แท็บสายวิชาที่เปิดอยู่ (ไม่ได้เลือก = สายที่เรียนได้แล้ว → สายที่ฝึกอยู่ → สายแรก) */
let skillTab: SkillTrackView['id'] | undefined;
const openSkillTab = (id?: SkillTrackView['id'], perk?: string) => {
  skillTab = id;
  pickedNode.skills = perk;
  redraw('skills');
};

function skillPanel(s: SkillsView): HTMLElement[] {
  const tr = s.tracks.find((t) => t.id === skillTab) ?? s.tracks.find((t) => t.canUnlock) ?? s.tracks.find((t) => t.focused) ?? s.tracks[0]!;
  const tabs = el('div', undefined, 'skill-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'สายวิชา');
  for (const t of s.tracks) {
    const b = button('', () => openSkillTab(t.id), `${t === tr ? 'on' : ''}${t.canUnlock ? ' ready' : ''}`);
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(t === tr));
    const owned = t.perks.filter((p) => p.state === 'owned').length;
    b.append(el('span', `${t.name}${t.canUnlock ? ' ★' : ''}`), el('small', `${t.focused ? 'กำลังฝึก · ' : ''}ได้ ${owned}/${t.perks.length}${t.points ? ` · มี ${t.points} แต้ม` : ''}`));
    tabs.append(b);
  }

  // การฝึกของสายนี้
  const train = el('div', undefined, 'skill-train');
  const bar = el('progress') as HTMLProgressElement;
  Object.assign(bar, { max: tr.price, value: tr.canTrain ? tr.xp : tr.price });
  bar.setAttribute('aria-label', `ความชำนาญสาย${tr.name}`);
  const focus = button(tr.focused ? 'กำลังฝึกสายนี้ (กดเพื่อหยุด)' : 'ฝึกสายนี้', () => void act(async () => {
    skillTab = tr.id;
    const r = await engine.request({ type: 'setFocus', focus: tr.focused ? null : tr.id });
    write(r.line, 'choice');
    renderPlayer(r.player);
  }), tr.focused ? 'small on' : s.idle && tr.canTrain ? 'small ready' : 'small');
  focus.disabled = !s.canFocus;
  const progress = tr.canTrain ? `ความชำนาญ ${tr.xp}/${tr.price} ครบแล้วได้อีก 1 แต้ม`
    : tr.points ? 'แต้มพอเรียนวิชาที่เหลือในสายนี้ครบแล้ว' : 'เรียนครบทุกวิชาที่เลือกได้ในสายนี้แล้ว';
  const stored = !tr.points ? 'ยังไม่มีแต้มวิชาเก็บไว้'
    : `มีแต้มวิชาเก็บไว้ ${tr.points} แต้ม ${tr.canUnlock ? 'ใช้เรียนวิชาที่มี ★ ได้เลย' : 'รอวิชาที่ต้องได้จากสายอื่นก่อน'}`;
  const row = el('div', undefined, 'row');
  row.append(el('span', progress, 'muted'), focus);
  train.append(el('div', `ฝึกโดย${tr.focusLabel}`), ...(tr.guide ? [el('div', tr.guide)] : []), bar, row, el('div', stored, tr.canUnlock ? 'points on' : 'points'));

  // ผัง
  type P = SkillTrackView['perks'][number];
  const byId = new Map(tr.perks.map((p) => [p.id, p]));
  const ready = (p: P) => p.state === 'open' && tr.canUnlock;
  const picked = byId.get(pickedNode.skills ?? '') ?? tr.perks.find((p) => p.state === 'open') ?? tr.perks.find((p) => p.state === 'locked') ?? tr.perks[0]!;
  const height = 48 + Math.max(...tr.perks.map((p) => p.tier)) * ROOT_STEP;
  const tree = el('div', undefined, 'roots skill-tree');
  tree.style.height = `${height}px`;
  tree.style.setProperty('--cols', '3');
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 100 ${height}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  tree.append(svg);
  const at = (p: P) => ({ x: ((p.col + 0.5) / 3) * 100, y: 40 + (p.tier - 1) * ROOT_STEP });
  // เส้นที่เดินผ่านแล้ววาดทีหลัง จะได้ทับเส้นจาง
  const edges = tr.perks.flatMap((p) => p.needs.map((id) => ({ from: byId.get(id)!, to: p })));
  const lit = (e: (typeof edges)[number]) => e.from.state === 'owned' && e.to.state === 'owned';
  for (const e of [...edges].sort((a, b) => Number(lit(a)) - Number(lit(b)))) {
    const a = at(e.from), b = at(e.to), mid = (a.y + b.y) / 2 + 22;
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', `M${a.x} ${a.y} C${a.x} ${mid}, ${b.x} ${mid}, ${b.x} ${b.y}`);
    path.setAttribute('class', `${lit(e) ? 'on' : e.from.state === 'owned' && e.to.state === 'open' ? 'way' : ''}${e.to.state === 'closed' ? ' closed' : ''}`);
    path.setAttribute('stroke-width', lit(e) ? '5' : '3');
    svg.append(path);
  }
  for (const p of tr.perks) {
    const b = rootNode({ ...p, unlocked: p.state === 'owned', next: p.state === 'open', ready: ready(p), art: `skill:${p.id}` }, at(p), p === picked,
      `${tr.name} แถว ${p.tier}`, () => openSkillTab(tr.id, p.id));
    if (p.excludes) b.classList.add('fork');
    if (p.state === 'closed') b.classList.add('closed');
    if (p.also && !p.also.owned && p.state !== 'owned') b.append(el('span', '＋', 'mark also'));
    tree.append(b);
  }

  // รายละเอียดของวิชาที่แตะ
  const card = el('div', undefined, `root-detail${pickedNode.skills ? ' picked' : ''}`);
  const names = picked.needs.map((id) => `"${byId.get(id)!.name}"`);
  const need: HTMLElement[] = [];
  if (picked.state === 'locked' && !picked.needs.some((id) => byId.get(id)!.state === 'owned')) need.push(el('div', `ต้องได้ ${names.join(' หรือ ')} ก่อน`, 'muted'));
  if (picked.also && picked.state !== 'owned') need.push(el('div', `วิชาร่วม: ต้องได้ "${picked.also.name}" จากสาย${picked.also.track}ด้วย${picked.also.owned ? ' (ได้แล้ว)' : ''}`, 'muted'));
  const other = picked.excludes ? byId.get(picked.excludes)?.name : undefined;
  if (other && picked.state !== 'owned') need.push(el('div', picked.state === 'closed' ? `เลือกเรียน "${other}" ไปแล้ว จึงเรียนวิชานี้ไม่ได้` : `ทางแยก: เรียนวิชานี้แล้วจะเรียน "${other}" ไม่ได้อีก`, 'fork-note'));
  card.append(el('strong', picked.name), el('div', { owned: 'ได้แล้ว', open: ready(picked) ? 'เรียนได้เลย' : 'เปิดให้เรียนแล้ว รอแต้มวิชา', locked: 'ยังเรียนไม่ได้', closed: 'ปิดแล้ว' }[picked.state], 'muted'), el('div', picked.desc), ...need);
  if (ready(picked)) {
    const go = el('div', undefined, 'row');
    go.append(button(`เรียน: ${picked.name}`, () => void act(async () => {
      const r = await engine.request({ type: 'unlockPerk', perkId: picked.id });
      skillTab = tr.id;
      pickedNode.skills = undefined;
      write(r.line, 'choice');
      renderPlayer(r.player);
    }), 'small ready'));
    card.append(go);
  }
  return [
    medalHead('page.skill', 'วิชาและความชำนาญ'),
    el('div', !s.canFocus
      ? 'ยังตั้งใจฝึกวิชาไม่ได้ (ต้องอายุ 12 ปีขึ้นไปและไม่ได้อยู่ในสมณเพศ)'
      : coin(`ฝึกได้ทีละสาย ค่าครูเดือนละ ${s.monthlyCost} ตำลึง · แต้มเก็บไว้ใช้ทีหลังได้ แต้มถัดไปในสายเดิมแพงขึ้น · ทำเรื่องที่ตรงสายอื่นก็ได้ความชำนาญบ้าง`), 'muted'),
    tabs, train, card, tree,
    el('div', 'กรอบสี่เหลี่ยม = ทางแยก เลือกได้ทางเดียว · ＋ = ต้องได้วิชาจากสายอื่นด้วย', 'muted skill-key'),
  ];
}

// ---------------- "ทำได้ตอนนี้" (ui/actions.ts) ----------------
let latestWho = { id: '', year: 0 };
const focusNow = () => ($('readyBar').querySelector('button') ?? log).focus({ preventScroll: true });
function renderReadyBar() {
  if (!latestPlayer) return;
  // focusSnooze = ที่เลื่อนไว้จากรุ่นก่อน มีแต่เรื่องสายฝึก
  const oldSnooze = prefs.get<Snoozed['train'] | null>('focusSnooze', null);
  const off: Snoozed = { ...(oldSnooze ? { train: oldSnooze } : {}), ...prefs.get<Snoozed | null>('nowSnooze', null) };
  const over = clock.ended || !latestPlayer.vitals.length; // จบเรื่องหรือสิ้นชีวิตแล้ว ทำอะไรไม่ได้
  const items = over ? [] : doable({ player: latestPlayer, dynasty: latestDynasty, known }).filter((i) => !snoozed(off, i.id, latestWho));
  const has = (id: DoId) => (items.some((i) => i.id === id) ? 1 : 0);
  menus.badges({ skills: (has('perk') && (latestSkills?.tracks.filter((t) => t.canUnlock).length ?? 0)) + has('train'), legacy: has('legacy') });
  const next = over ? null : latestPlayer.next;
  const shown = items.slice(0, MAX_ITEMS);
  const empty = !shown.length && !next;
  $('nowBox').hidden = empty;
  $('sideNow').hidden = empty;
  $('nowTip').replaceChildren(...(shown.length && !$('coach').childElementCount && !tipSeen('now') ? [tipBox('now', () => { renderReadyBar(); focusNow(); })] : []));
  const bar = $('readyBar');
  const key = JSON.stringify([shown, next, bahtUi]);
  if (bar.dataset.key === key) return; // ข้อความเดิม — ไม่สร้างใหม่ (role=status จะได้ไม่อ่านซ้ำ)
  bar.dataset.key = key;
  bar.replaceChildren(...doList(shown, next, {
    coin,
    go: (i) => {
      if (i.page === 'skills') openSkillTab();
      if (i.page === 'legacy') {
        pickedNode.legacy = undefined;
        redraw('legacy');
      }
      showTab(i.page);
      // พาไปถึงที่ทำได้เลย ไม่ใช่แค่ต้นหน้า
      if (i.id === 'care') document.getElementById('elders')?.scrollIntoView({ block: 'start' });
      if (i.id === 'aim') {
        const at = i.page === 'house' ? $('goals') : $('known').querySelector<HTMLDetailsElement>('.g-others');
        if (at instanceof HTMLDetailsElement) at.open = true;
        at?.scrollIntoView({ block: 'start' });
      }
    },
    later: (id) => {
      prefs.set('nowSnooze', { ...prefs.get<Snoozed | null>('nowSnooze', null), [id]: latestWho });
      renderReadyBar();
      focusNow();
    },
  }));
}

function renderSkillsAndLegacies() {
  renderReadyBar();
  const s = latestSkills;
  const sKey = JSON.stringify([s, pickedNode.skills, skillTab, !!artManifest]);
  if (s && shownRoots.skills !== sKey) {
    shownRoots.skills = sKey;
    $('skills').replaceChildren(...skillPanel(s));
  }
  const d = latestDynasty;
  const dKey = JSON.stringify([d?.name, d?.prestige, d?.fame, d?.isHead, d?.nextLegacyCost, d?.legacies, pickedNode.legacy, !!artManifest]);
  if (d && shownRoots.legacy !== dKey) {
    shownRoots.legacy = dKey;
    const tracks = d.legacies.map((tr): RootTrack => ({
      id: tr.id, name: tr.name.replace(/\s*\(.*\)$/, ''), note: tr.desc, active: tr.level > 0,
      nodes: tr.steps.map((x) => ({
        ...x, id: `${tr.id}_${x.tier}`, next: x.tier === tr.level + 1, ready: x.tier === tr.level + 1 && tr.canUnlock, art: `legacy:${tr.id}_${x.tier}`,
      })),
    }));
    $('legacy').replaceChildren(
      medalHead('page.legacy', `มรดกตระกูล${d.name}`),
      fameRow(d, ` · ขั้นถัดไปใช้ ${d.nextLegacyCost} · มรดกติดตัวลูกหลานทุกรุ่น${d.isHead ? '' : ' · เฉพาะผู้นำตระกูลจารึกได้'}`, 'muted', 'บารมีตระกูล'),
      ...rootTree('legacy', d.name, tracks, (t, n) => {
        const out: HTMLElement[] = [el('div', t.note, 'muted')];
        if (n.ready) {
          const row = el('div', undefined, 'row');
          row.append(button(`จารึก: ${n.name} (ใช้บารมี ${d.nextLegacyCost})`, () => void act(async () => {
            const r = await engine.request({ type: 'unlockLegacy', trackId: t.id as DynastyView['legacies'][number]['id'] });
            pickedNode.legacy = undefined;
            write(r.line, 'inherit');
            renderDynasty(r.dynasty);
            renderPlayer(r.player);
          }), 'small ready'));
          out.push(row);
        } else if (!n.unlocked) {
          out.push(el('div', !n.next ? 'ต้องได้ขั้นก่อนหน้าก่อน'
            : !d.isHead ? 'รอผู้นำตระกูลเป็นคนจารึก' : `ขาดบารมีอีก ${Math.max(0, Math.round((d.nextLegacyCost - d.prestige) * 10) / 10)}`, 'muted'));
        }
        return out;
      }),
    );
  }
}

/** วาดส่วนหนึ่งของแผงใหม่โดยไม่ทำให้ปุ่มที่ผู้เล่นโฟกัสอยู่หลุด (เวลาเดินแล้วแผงวาดใหม่ทุก 0.7 วินาที) */
/** จำที่โฟกัสไว้ก่อนเปิดหน้าต่าง: ปุ่มเดิมถูกวาดใหม่ระหว่างนั้น → หาปุ่มชื่อเดิมของคนเดิมในแผงเดิม */
function holdPlace(at: Element | null): (() => void) | null {
  if (!(at instanceof HTMLElement) || at === document.body) return null;
  const box = at.closest<HTMLElement>('[id]');
  const owner = (b: HTMLElement) => b.closest<HTMLElement>('[data-key]')?.dataset.key;
  const [text, key] = [at.textContent, owner(at)];
  return () => {
    const same = at.isConnected ? at : [...(box?.querySelectorAll<HTMLElement>('button, summary, [tabindex]') ?? [])].find((b) => b.textContent === text && owner(b) === key);
    same?.focus({ preventScroll: true });
    if (!same || document.activeElement !== same) $('play').focus({ preventScroll: true }); // ปุ่มเดิมไม่อยู่แล้ว
  };
}

function keepFocus(box: HTMLElement, draw: () => void) {
  const at = document.activeElement;
  const held = at instanceof HTMLElement && at !== box && box.contains(at) ? at : null;
  const same = () => [...box.querySelectorAll<HTMLElement>('button, summary, input, select, [tabindex]')];
  // ปุ่มชื่อซ้ำกันได้ (⋯ ของแต่ละคน) → ต้องเป็นของคนเดิมด้วย
  const owner = (b: HTMLElement) => b.closest<HTMLElement>('[data-key]')?.dataset.key;
  const alike = (b: HTMLElement) => b.textContent === held!.textContent && owner(b) === ownerKey;
  const ownerKey = held ? owner(held) : undefined;
  const nth = held ? same().filter(alike).indexOf(held) : -1;
  const index = held ? same().indexOf(held) : -1;
  draw();
  if (!held || box.contains(document.activeElement)) return;
  // ปุ่มที่ชื่อเดิม ไม่มีแล้วค่อยใช้ตำแหน่งเดิม
  const now = same();
  // ของคนที่ไม่อยู่ในรายการแล้ว → กลับไปปุ่มแรก ไม่ข้ามไปปุ่มของคนอื่น
  (now.filter(alike)[nth] ?? (ownerKey ? now[0] : now[index] ?? now.at(-1)))?.focus({ preventScroll: true });
}

/** วาดเฉพาะเมื่อข้อมูลของส่วนนั้นเปลี่ยน */
const drawnKeys = new WeakMap<HTMLElement, string>();
function drawIfChanged(box: HTMLElement, data: unknown, draw: () => void) {
  const key = JSON.stringify([data, bahtUi, !!artManifest]);
  if (drawnKeys.get(box) === key) return;
  drawnKeys.set(box, key);
  keepFocus(box, draw);
}

// ---------------- หกแถวสภาพ ----------------
let vitalsMemory: VitalsMemory | null = null;
const vitalList = el('ul', undefined, 'vitals');
vitalList.setAttribute('aria-label', 'สภาพของตัวละครตอนนี้');
const VITAL_ICON: Record<VitalRow['id'], IconId> = { body: 'body', mind: 'mind', money: 'money', office: 'office', family: 'family', aim: 'aim' };

/** แถวราชการของคนที่ไม่ได้รับราชการ บอกเรื่องอื่นแทน จึงไม่ใช้รูปลอมพอก */
const OFFICE_ROW_ICON: Partial<Record<string, IconId>> = { ผู้ใหญ่ที่ดูแล: 'house', อาชีพ: 'scale', ฐานะ: 'me' };

function vitalRow(li: HTMLElement, r: VitalRow, v: CharacterView) {
  const change = vitalsMemory && changeOf(vitalsMemory, r.id);
  li.className = `${r.tone}${change ? ' changed' : ''}`;
  const head = el('div', undefined, 'v-head');
  head.append(el('span', r.label, 'k'), ' ', el('span', r.word, 'v'));
  li.replaceChildren(icon(OFFICE_ROW_ICON[r.label] ?? VITAL_ICON[r.id]), head);
  if (r.pips) {
    const pips = el('span', undefined, 'pips');
    pips.setAttribute('aria-hidden', 'true'); // คำบอกระดับอยู่ข้างๆ แล้ว
    for (let i = 0; i < r.pips[1]; i++) pips.append(el('i', undefined, i < r.pips[0] ? 'on' : ''));
    li.append(pips);
  }
  if (change) {
    const line = el('div', undefined, `chg ${change.dir}`);
    line.append(icon(change.dir), el('span', changeText(change)));
    li.append(line);
  }
  if (r.detail) li.append(el('div', r.detail, 'd'));
  if (r.id === 'aim') li.append(...aimControls(v));
  if (r.ease) {
    const acts = el('div', undefined, 'acts');
    acts.append(button('หาทางคลายใจ', () => void openActions('self'), 'small'));
    li.append(acts);
  }
  if (r.id === 'family') li.append(...[homeFaces(known, peopleHost, () => showTab('known'))].flatMap((f) => f ?? []));
  // จอกลาง: รายละเอียดเต็มของกายกับใจอยู่หน้าตัวเรา แตะทั้งแถวเพื่อเปิด
  if (r.id === 'body' || r.id === 'mind') {
    const more = button('', () => showTab('player'), 'row-open');
    more.setAttribute('aria-label', `ดูเรื่อง${r.label}ทั้งหมด`);
    li.append(more);
  }
}

const canPickGoal = (v: CharacterView) => !!v.livelihood?.goals.some((g) => !g.problem);

let oddsOpen = false;
/** แถบคืบหน้าและปุ่มของแถว "กำลังตั้งใจ" */
function aimControls(v: CharacterView): HTMLElement[] {
  const progress = v.intent?.progress ?? v.livelihood?.goal?.progress;
  const out: HTMLElement[] = [];
  if (progress !== undefined) {
    const bar = el('progress') as HTMLProgressElement;
    Object.assign(bar, { max: 100, value: progress });
    bar.setAttribute('aria-label', `คืบหน้า ${progress}%`);
    out.push(bar);
  }
  const acts = el('div', undefined, 'acts');
  if (v.intent) {
    const quit = button('เลิกความตั้งใจนี้', async () => {
      const r = await engine.request({ type: 'abandonIntent' });
      for (const l of r.lines) write(l, 'choice');
      await refresh();
    }, 'small');
    if (v.intent.factors.length) {
      const why = el('details') as HTMLDetailsElement;
      why.open = oddsOpen;
      why.ontoggle = () => (oddsOpen = why.open);
      const ul = el('ul');
      for (const f of v.intent.factors) ul.append(el('li', `${f.value > 0 ? '+' : ''}${f.value}% ${f.label}`));
      why.append(el('summary', 'โอกาสนี้มาจากอะไร'), ul);
      out.push(why);
    }
    acts.append(quit);
  }
  const robe = v.vitals.find((r) => r.id === 'aim')?.robe;
  if (robe) acts.append(button(robe, () => void openActions('self'), 'small'));
  if (v.livelihood?.goal) acts.append(button('ดูเป้าหมาย', () => showTab('house'), 'small'));
  else if (!v.intent) {
    if (canPickGoal(v)) acts.append(button('เลือกเป้าหมาย', () => showTab('house'), 'small'));
    acts.append(button('ดูคนที่รู้จัก', () => showTab('known'), 'small'));
  }
  out.push(acts);
  return out;
}

function renderVitals(v: CharacterView) {
  vitalsMemory = remember(vitalsMemory, v.nodeId, v.vitals);
  vitalList.hidden = !v.vitals.length;
  while (vitalList.children.length < v.vitals.length) vitalList.append(el('li'));
  v.vitals.forEach((r, i) => {
    const li = vitalList.children[i] as HTMLElement;
    li.dataset.vit = r.id;
    const extra = r.id === 'aim' ? [v.intent, v.livelihood?.goal, canPickGoal(v)]
      : r.id === 'family' ? known.filter((p) => p.kin && p.inHousehold).map((p) => [p.name, p.tie, p.care, p.portraitTags]) : null;
    drawIfChanged(li, [r, changeOf(vitalsMemory!, r.id), extra], () => vitalRow(li, r, v));
  });
}

const playerHead = el('div', undefined, 'me-head');
const playerRest = el('div');
/** ภาพเต็มบนหน้าตัวเรา — แผงซ้ายใช้หน้าวงกลมเมื่อจอเตี้ย */
const selfArt = el('div');
const moreMe = button('ดูทั้งหมด', () => showTab('player'), 'more-me');
let latestPlayer: CharacterView | null = null;

/** แถบหน้าและสภาพ 5 อย่างบนมือถือ แตะแล้วเปิดหน้าตัวเรา */
function renderStrip(v: CharacterView) {
  const rows = v.vitals.filter((r) => r.id !== 'aim');
  const changes = rows.map((r) => changeOf(vitalsMemory!, r.id));
  drawIfChanged($('strip'), [v.portraitTags, rows, changes], () => {
    $('strip').replaceChildren(faceOf(v.portraitTags ?? []), ...rows.map((r, i) => {
      const cell = el('span', undefined, `cell ${r.tone}`);
      cell.dataset.vit = r.id;
      const top = el('span', undefined, 'sign');
      const c = changes[i];
      top.append(icon(OFFICE_ROW_ICON[r.label] ?? VITAL_ICON[r.id]), ...(c ? [icon(c.dir)] : []));
      cell.append(top, el('span', shortWord(r), 'word'));
      return cell;
    }));
    $('strip').setAttribute('aria-label', `สภาพของ${v.name}: ${rows.map((r) => `${r.label} ${r.word}`).join(' · ')} แตะเพื่อดูทั้งหมด`);
  });
}

/** ลำดับยุคที่เห็นล่าสุดในชีวิตที่เปิดอยู่ */
let eraSeen: number | null = null;
/** ปุ่มบ้านเมืองที่แถบบน และหลอดยุค (คอลัมน์ขวา หรือหน้าบ้านเมือง) */
function renderRealm(v: CharacterView) {
  const eraAt = v.eraBar.findIndex((g) => g.state === 'now');
  const era = v.eraBar[eraAt];
  // ข้ามยุคระหว่างเล่น: การ์ดในบันทึก (เปิดเซฟหรือเริ่มชีวิตใหม่ไม่นับ — ล้าง eraSeen)
  if (era?.name && eraSeen !== null && eraAt > eraSeen) tell({ title: `เข้าสู่ยุค${era.name}`, lines: [`พ.ศ. ${era.from}–${era.to}`], medal: eraMedal(eraAt) }, 'history');
  if (eraAt >= 0) eraSeen = eraAt;
  drawIfChanged($('realm'), [v.conditions, era?.name], () => {
    const [first, ...rest] = v.conditions;
    const words = el('span');
    words.append(el('b', first ? realmShort(first.label) : era ? realmShort(era.name ?? '') : 'บ้านเมือง'), el('small', rest.length ? `และอีก ${rest.length} เรื่อง` : first ? (era ? realmShort(era.name ?? '') : '') : era ? `พ.ศ. ${era.from}–${era.to}` : ''));
    $('realm').className = first?.tone ?? '';
    $('realm').replaceChildren(icon(realmIcon(first?.label)), words);
    $('realm').setAttribute('aria-label', `บ้านเมือง: ${[...v.conditions.map((c) => c.label), era?.name].filter(Boolean).join(' · ')} แตะเพื่อดูแถบยุค`);
  });
  if (size === 'wide' || size === 'duo') drawIfChanged($('sideRealm'), [v.conditions, v.eraBar, v.eraPins, v.eraNote, v.year], () => $('sideRealm').replaceChildren(...realmParts(v)));
  if (tab === 'realm') drawRealm();
}
const realmParts = (v: CharacterView): Node[] => [
  el('h2', 'บ้านเมือง'),
  ...(v.conditions.length ? statusPills(v.conditions) : [el('p', 'ตอนนี้ไม่มีศึก โรคระบาด หรือข้าวยาก', 'muted')]),
  eraBarEl(v.eraBar, v.year, v.eraPins, v.eraNote),
];
function drawRealm() {
  const v = latestPlayer;
  if (!v) return;
  drawIfChanged($('realmPage'), [v.conditions, v.eraBar, v.eraPins, v.eraNote, v.year], () => $('realmPage').replaceChildren(...realmParts(v)));
  // แยกบรรทัดวันที่ — เปลี่ยนทุกวัน แต่แถบยุคต้องอยู่นิ่งให้แตะและเลื่อนได้
  $('realmDate').textContent = `${v.solar} · ${v.lunar}`;
}

/** เรือนแบบย่อในคอลัมน์ขวา — ทั้งหมดอยู่หน้าเรือน */
function renderSideHouse(h: HouseholdView | undefined) {
  $('sideHouse').hidden = !h;
  if (!h) return;
  drawIfChanged($('sideHouse'), [h.title, h.tier, h.tierName, h.members, h.capacity, h.crowded, h.art, h.state.label, h.lines[0], h.net], () => {
    const head = el('div', undefined, 'panelhead');
    head.append(el('h2', h.title), button('จัดการเรือน', () => showTab('house'), 'small'));
    $('sideHouse').replaceChildren(head, ...artFigure('reality', [h.art]), el('div', `${h.tierName} · คนในเรือน ${h.members}/${h.capacity} · ${h.state.label}`),
      ...(h.lines[0] ? [el('div', h.lines[0], 'muted')] : []), el('div', h.net, 'muted'));
  });
}

function renderPlayer(v: CharacterView) {
  bahtUi = usesBaht(v.year);
  latestPlayer = v;
  logView.setHead(v.head);
  // ป้ายที่มีแถวสภาพบอกแล้วไม่ต้องขึ้นซ้ำ
  const pills = v.statuses.filter((s) => !s.row);
  drawIfChanged(playerHead, [v.portraitTags, v.title, v.name, v.nodeId, v.age, v.year, v.estate, !v.vitals.length], () => {
    const who = el('div');
    who.append(button(`${v.title ? v.title + ' ' : ''}${v.name}`, () => void inspect(v.nodeId), 'who'), ` อายุ ${v.age} ปี (พ.ศ. ${v.year}) · ${v.estate}`);
    if (!v.vitals.length) who.append(el('div', v.taken ? 'ถูกกวาดต้อนไปพม่า' : 'สิ้นชีวิตแล้ว', 'lifestyle'));
    playerHead.replaceChildren(...artFigure('portrait', v.portraitTags), faceOf(v.portraitTags ?? []), who);
    selfArt.replaceChildren(...artFigure('portrait', v.portraitTags));
  });
  renderVitals(v);
  renderStrip(v);
  renderRealm(v);
  renderSideHouse(v.household);
  keepFocus($('house'), () => {
    renderHouse(v.household);
    if (v.livelihood) $('house').append(livelihoodBox(v.livelihood));
  });
  latestSkills = v.skills;
  latestWho = { id: v.nodeId, year: v.year };
  renderSkillsAndLegacies();
  playerNodeId = v.nodeId;
  // ค่าที่ขยับทุกวันแต่ส่วนล่างไม่ได้แสดง ไม่ต้องทำให้วาดใหม่
  const { vitals: _v, solar: _s, lunar: _l, purse: _p, wealth: _w, intent: _i, livelihood: _j, statuses: _t, household: _h, conditions: _c, eraBar: _e, eraPins: _n, eraNote: _o, head: _d, ...shown } = v;
  drawIfChanged(playerRest, [shown, pills], () => renderPlayerRest(v, pills));
}

/** ส่วนล่างของแผง (หรือหน้าตัวเรา): ราชการ วิชา ปม แผล คู่ครอง */
function renderPlayerRest(v: CharacterView, pills: StatusBadge[]) {
  const box = playerRest;
  box.replaceChildren(...statusPills(pills));
  if (v.office) box.append(el('h2', 'ราชการ'), el('div', v.office, 'lifestyle'), ...termRow(v.office));
  const sHead = el('div', undefined, 'panelhead');
  sHead.style.marginTop = '8px';
  const perkReady = v.skills.tracks.some((t) => t.canUnlock);
  sHead.append(el('h2', 'วิชาและความชำนาญ'), button(perkReady ? 'เลือกเรียนวิชาได้' : v.skills.idle ? 'เลือกสายฝึกวิชา' : 'ฝึกวิชา', () => showTab('skills'), perkReady || v.skills.idle ? 'small ready' : 'small'));
  box.append(sHead);
  const unlockedPerks = v.skills.tracks.flatMap((t) => t.perks.filter((p) => p.state === 'owned').map((p) => p.name));
  if (unlockedPerks.length) box.append(el('div', `สำเร็จวิชา: ${unlockedPerks.join(' · ')}`, 'lifestyle'));
  const list = (title: string, items: string[]) => {
    if (!items.length) return;
    box.append(el('h2', title));
    const ul = el('ul');
    for (const i of items) ul.append(el('li', i));
    box.append(ul);
  };
  list('ปมในใจ', v.traits);
  list('ร่องรอยบนร่างกาย', [...v.scars, ...v.wounds.map((w) => `แผลสด ${w}`)]);
  list('ฝีมือ', v.craftSkills);
  list('ความสามารถทางกาย', Object.entries(v.capabilities).filter(([, x]) => x < 1).map(([k, x]) => `${k}: ${Math.round(x * 100)}%`));
  box.append(el('h2', 'วิถีชีวิต'), el('div', v.lifestyle, 'lifestyle'));
  for (const line of v.marriage) box.append(el('div', line, 'intent'));
}

// ---------------- คนที่รู้จัก (การ์ดอยู่ใน ui/people.ts) ----------------
const closedGroups = new Set<GroupId>();
let known: KnownPersonView[] = [];
const peopleHost: PeopleHost = { face: faceOf, artReady: () => !!artManifest, act: (id) => void openActions(id), open: (nodeId) => void inspect(nodeId) };

function showKnown(people: KnownPersonView[]) {
  known = people;
  drawIfChanged($('known'), people, () => {
    const head = el('div', undefined, 'panelhead');
    head.append(medalHead('page.people', people.length ? `คนที่รู้จัก (${people.length})` : 'คนที่รู้จัก'), button('หาคู่', () => void openMatches()));
    $('known').replaceChildren(head, ...peopleGroups(people, closedGroups, peopleHost));
  });
  if (latestPlayer) renderVitals(latestPlayer); // แถวครอบครัวมีหน้าคนในเรือน
  renderReadyBar();
}

/** หน้าต่างสิ่งที่ทำกับคนนี้ได้ (ui/interact.ts) — หยุดเวลาไว้ระหว่างเลือก · again = เปิดต่อหลังทำบางอย่างที่ต้องเลือกต่อ */
async function openActions(targetId: string, again?: { page: string; wasPlaying: boolean }) {
  if (modalOpen()) return;
  const wasPlaying = again?.wasPlaying ?? clock.playing;
  if (clock.playing) await clockCmd({ type: 'pause' });
  if (modalOpen()) return;
  const resume = () => {
    if (wasPlaying && !modalOpen()) void clockCmd({ type: 'play' });
  };
  let v: InteractionView;
  try {
    v = await engine.request({ type: 'viewInteractions', targetId });
  } catch (e) {
    fail(e);
    resume();
    return;
  }
  const run = async (a: InteractionAct) => {
    if (a.confirm && !confirm(a.confirm)) return;
    try {
      const r = await engine.request({ type: 'interact', targetId, action: a.id, ...(a.arg === undefined ? {} : { arg: a.arg }) });
      closeModal();
      closeInspect();
      for (const l of r.lines) write(l, 'choice');
      await refresh();
      if (r.plan) return void openPlan(targetId, r.plan, wasPlaying);
      if (r.events?.[0]) return renderEvent(r.events[0]);
      if (r.page) return void openActions(targetId, { page: r.page, wasPlaying });
      resume();
    } catch (e) {
      modal.querySelector('.error')?.remove();
      modal.append(el('p', errorText(e), 'error'));
    }
  };
  const show = (page?: string) => {
    const row = el('div', undefined, 'row');
    row.append(leave('ปิด', () => {
      closeModal();
      resume();
    }));
    openModal(...interactionBody(v, page, { run: (a) => void run(a), go: show }), row);
    modal.classList.add('acts');
    modal.scrollTop = 0;
  };
  show(again?.page);
}

/** ปุ่มหาคู่ / เลือกบ่าวในเรือนเป็นเมียบ่าว: ได้รายชื่อมาดูตัว เลือกแล้วไปเกี้ยวหรือรับเป็นเมียน้อย — หยุดเวลาไว้ระหว่างเลือก */
async function openMatches(cmdType: 'findMatches' | 'findSlaveConcubines' = 'findMatches') {
  if (modalOpen()) return;
  const wasPlaying = clock.playing;
  if (wasPlaying) await clockCmd({ type: 'pause' });
  if (modalOpen()) return;
  const resume = () => {
    if (wasPlaying && !modalOpen()) void clockCmd({ type: 'play' });
  };
  let v: MatchView;
  try {
    v = await engine.request({ type: cmdType });
  } catch (e) {
    say(cmdType === 'findMatches' ? `หาคู่ไม่ได้: ${errorText(e)}` : errorText(e), true);
    resume();
    return;
  }
  await refresh();
  const rows = v.people.map((p) => {
    const row = el('div', undefined, 'match');
    const info = el('div');
    info.append(el('strong', `${p.name} · ${p.age} ปี`), el('div', p.detail, 'muted'));
    const fig = artFigure('portrait', p.portraitTags);
    row.append(...(fig.length ? fig : [el('div')]), info);
    const pick = v.mode === 'court'
      ? button('เกี้ยว / ทาบทาม', async () => {
        await engine.request({ type: 'dropMatches', keepId: p.id });
        closeModal();
        await refresh();
        await openPlan(p.id, 'court', wasPlaying);
      })
      : v.mode === 'slave_wife'
        ? button('รับเป็นเมียบ่าว (เมียน้อย)', async () => {
          try {
            const r = await engine.request({ type: 'takeSlaveConcubine', targetId: p.id });
            closeModal();
            for (const l of r.lines) write(l, 'choice');
            await refresh();
            resume();
          } catch (e) {
            modal.append(el('p', errorText(e), 'error'));
          }
        })
        : button('รับเป็นเมียน้อย', async () => {
          try {
            const evs = await engine.request({ type: 'proposeMinorWife', targetId: p.id });
            closeModal();
            await refresh();
            if (evs[0]) renderEvent(evs[0]);
          } catch (e) {
            modal.append(el('p', errorText(e), 'error'));
          }
        });
    row.append(pick);
    return row;
  });
  const none = button('ไม่เลือกใคร', async () => {
    await engine.request({ type: 'dropMatches' }).catch(() => {});
    closeModal();
    await refresh();
    resume();
  });
  const row = el('div', undefined, 'row');
  row.append(none);
  const title = v.mode === 'slave_wife' ? 'รับบ่าวในเรือนเป็นเมีย' : 'หาคู่';
  const intro = v.mode === 'court'
    ? 'ถามผู้ใหญ่ที่รู้จักหลายบ้านว่าบ้านไหนมีลูกหลานยังไม่ออกเรือน ได้ชื่อมาดังนี้ คนที่ไม่ได้เลือกจะห่างหายไป'
    : v.mode === 'slave_wife'
      ? 'บ่าวหญิงในเรือนที่พอจะยกขึ้นเป็นเมียบ่าว (เมียน้อย) ได้มีดังนี้ หากรับมาเมียหลวงย่อมไม่พอใจหนัก'
      : 'มีคนมาบอกว่าบ้านเหล่านี้มีลูกสาวที่พ่อแม่ยอมยกให้เป็นเมียน้อยของคนมีหน้ามีตา รับมาต้องเสียเงินและเมียหลวงย่อมไม่พอใจ';
  openModal(el('h2', title), el('p', intro), ...rows, row);
}

/** หน้าเลือกวิธี: โอกาสสำเร็จ เวลาโดยประมาณ และชีวิตประจำวันที่จะเปลี่ยน — หยุดเวลาไว้ระหว่างเลือก */
async function openPlan(targetId: string, kind: string, playingBefore?: boolean) {
  if (modalOpen()) return;
  const wasPlaying = playingBefore ?? clock.playing;
  if (wasPlaying) await clockCmd({ type: 'pause' });
  // event เด้งขึ้นก่อนเวลาหยุดทัน — event มาก่อน ไม่เอาหน้าเลือกวิธีไปทับ
  if (modalOpen()) return;
  const resume = () => {
    if (wasPlaying && !modalOpen()) void clockCmd({ type: 'play' });
  };
  let plan: IntentPlanView;
  try {
    plan = await engine.request({ type: 'planIntent', targetId, kind });
  } catch (e) {
    fail(e);
    resume();
    return;
  }
  const buttons = plan.approaches.map((a) => {
    const b = el('button', undefined, 'opt approach') as HTMLButtonElement;
    b.append(el('strong', a.label));
    b.append(el('span', a.unavailable ? `ทำไม่ได้: ${a.unavailable}` : `โอกาสสำเร็จ ${a.odds}% · ราว ${a.months} เดือน`, 'note'));
    if (!a.unavailable) {
      b.append(el('span', a.lifestyle, 'note'));
      const fs = el('span', undefined, 'factors');
      a.factors.forEach((f, i) => {
        if (i) fs.append(document.createTextNode(' · '));
        fs.append(el('span', `${f.value > 0 ? '+' : ''}${f.value}% ${f.label}`, f.value > 0 ? 'up' : 'down'));
      });
      b.append(fs);
    }
    b.disabled = !!a.unavailable;
    b.onclick = async () => {
      try {
        const r = await engine.request({ type: 'startIntent', targetId, kind, approach: a.id });
        closeModal();
        tell({ title: `ตั้งใจ${plan.title}`, did: a.label, lines: r.lines });
        await refresh();
        resume();
      } catch (e) {
        modal.append(el('p', errorText(e), 'error'));
      }
    };
    return b;
  });
  const back = leave('ย้อนกลับ', () => {
    closeModal();
    resume();
  });
  const row = el('div', undefined, 'row');
  row.append(back);
  openModal(el('h2', plan.title), el('p', plan.text), ...(plan.replaces ? [el('p', plan.replaces, 'triggered')] : []), ...buttons, row);
}

/** ที่มาของบารมีตระกูล — เปิดด้วยการแตะเลขบารมี ใช้ได้ทั้งนิ้วและคีย์บอร์ด */
async function openFame(d: DynastyView) {
  if (modalOpen()) return;
  const wasPlaying = clock.playing;
  if (wasPlaying) await clockCmd({ type: 'pause' });
  if (modalOpen()) return;
  const resume = () => {
    if (wasPlaying && !modalOpen()) void clockCmd({ type: 'play' });
  };
  const f = d.fame;
  const part = (title: string, lines: FameLine[], note?: string) => {
    if (!lines.length) return [];
    const ul = el('ul', undefined, 'fame');
    for (const l of lines) {
      const li = el('li');
      li.append(el('span', l.text), el('span', l.amount, l.tone));
      ul.append(li);
    }
    return [el('h3', title), ul, ...(note ? [el('p', note, 'muted')] : [])];
  };
  const row = el('div', undefined, 'row');
  row.append(leave('ปิด', () => { closeModal(); resume(); }));
  openModal(
    el('h2', `บารมีตระกูล ${d.prestige}`),
    ...(f.year ? part(`ปีนี้ ${f.year}`, f.thisYear) : [el('p', 'ปีนี้ยังไม่ขึ้นไม่ลง')]),
    ...part('ญาติที่รับราชการอยู่', f.kin, f.kinNote),
    ...part(`รวมตั้งแต่ พ.ศ. ${f.since}`, f.sums),
    ...part('ก่อนหน้านี้', f.past),
    el('p', f.decay, 'muted'),
    row,
  );
}
const fameButton = (d: DynastyView, label = 'บารมี') => {
  const b = button(`${label} ${d.prestige}`, () => void openFame(latestDynasty ?? d), 'fame-link');
  b.setAttribute('aria-label', `${label} ${d.prestige} ดูที่มา`);
  return b;
};
/** บรรทัดที่ขึ้นต้นด้วยเลขบารมีให้แตะ */
const fameRow = (d: DynastyView, rest: string, cls?: string, label?: string) => {
  const line = el('div', undefined, cls);
  line.append(fameButton(d, label), rest);
  return line;
};

function renderDynasty(v: DynastyView) {
  latestDynasty = v;
  renderSkillsAndLegacies();
  const box = $('dynasty');
  const head = el('div', undefined, 'panelhead');
  head.append(el('h2', v.name), button('มรดกและตำนาน', () => showTab('legacy'), 'small'));
  drawIfChanged($('sideDynasty'), [v.name, v.surname, v.prestige, v.fame, v.livingMembers], () => $('sideDynasty').replaceChildren(
    head, ...(v.surname ? [el('div', `นามสกุล ${v.surname}`)] : []), fameRow(v, ` · สมาชิกที่ยังมีชีวิต ${v.livingMembers} คน`)));
  box.replaceChildren(el('h2', `ตระกูล${v.name}`));
  if (v.surname) box.append(el('div', `นามสกุล ${v.surname}`));
  box.append(fameRow(v, ` · สมาชิกที่ยังมีชีวิต ${v.livingMembers} · ผังตระกูล ${v.familyNodes} คน`));
  const unlockedLegacies = v.legacies.filter((l) => l.level > 0).map((l) => `${l.name} ขั้น ${l.level}`);
  if (unlockedLegacies.length) {
    box.append(el('div', `มรดกตระกูล: ${unlockedLegacies.join(' · ')}`, 'muted'));
  }
  if (v.taboos.length) {
    const ul = el('ul');
    for (const t of v.taboos) ul.append(el('li', t));
    box.append(el('h2', 'ข้อห้ามประจำตระกูล'), ul);
  }
  if (v.legends.length) {
    const ul = el('ul');
    for (const l of v.legends) {
      const li = el('li');
      li.append(...artFigure('chronicle', l.artTags), l.text);
      ul.append(li);
    }
    box.append(el('h2', 'ตำนานที่เล่าขาน'), ul);
  }
}

async function refresh() {
  renderPlayer(await engine.request({ type: 'viewPlayer' }));
  showKnown(await engine.request({ type: 'viewKnown' }));
  const dynasty = await engine.request({ type: 'viewDynasty' });
  keepFocus($('dynasty'), () => renderDynasty(dynasty));
  // ผังสร้างใหม่ทั้งก้อน — ทำตอนเวลาหยุด ไม่ทำทุก tick ระหว่างเดิน (ไม่งั้นเลื่อน/กดในผังไม่ได้)
  if (tab === 'tree' && !clock.playing) await refreshTree();
  if (inspecting) await inspect(inspecting, false);
}

// ---------------- ผังตระกูล: เริ่มจากต้นตระกูล ลูกซ้อนใต้พ่อแม่ คู่ครองคนนอกอยู่บรรทัดเดียวกับคู่ ----------------
let playerNodeId: string | null = null;
/** สายที่ผู้เล่นพับไว้ — คงไว้ตอนสร้างผังใหม่ */
const collapsed = new Set<string>();

async function refreshTree() {
  try {
    const v = await engine.request({ type: 'viewTree' });
    keepFocus($('tree'), () => renderTree(v));
  } catch (e) {
    $('tree').replaceChildren(el('p', errorText(e), 'muted'));
  }
}

function renderTree(v: TreeView) {
  const byId = new Map(v.nodes.map((n) => [n.id, n]));
  const placed = new Set<string>();
  const branchesAt = new Map<string, TreeView['branches']>();
  for (const b of v.branches) branchesAt.set(b.rootNodeId, [...(branchesAt.get(b.rootNodeId) ?? []), b]);

  const personButton = (id: string) => {
    const n = byId.get(id)!;
    const cls = ['person', n.alive || n.drifted ? '' : 'dead', n.pruned ? 'pruned' : '', id === v.playerNodeId ? 'me' : '', id === inspecting ? 'selected' : '']
      .filter(Boolean).join(' ');
    const b = button(`${n.sex === 'm' ? '♂' : '♀'} ${n.name} (${n.birthYear}–${n.deathYear ?? ''})`, () => void inspect(id), cls);
    b.dataset.node = id;
    const frag = document.createDocumentFragment();
    frag.append(b);
    if (id === v.playerNodeId) frag.append(el('span', 'ผู้เล่น', 'badge'));
    if (id === v.headNodeId) frag.append(el('span', 'ผู้นำตระกูล', 'badge'));
    if (n.ownHouse) frag.append(el('span', `แยกเรือนปี ${n.ownHouse}`, 'badge'));
    if (n.parentage) frag.append(el('span', ` ${n.parentage}`, 'muted'));
    if (n.pruned) frag.append(el('span', n.drifted ? ' แยกไปอยู่ที่อื่น' : ' เหลือแต่ชื่อ', 'muted'));
    return frag;
  };

  const renderNode = (id: string): HTMLElement => {
    const n = byId.get(id)!;
    placed.add(id);
    const line = el('span');
    line.append(personButton(id));
    for (const sid of n.spouseIds) {
      const sp = byId.get(sid);
      if (!sp) continue;
      line.append(el('span', ' ⚭ ', 'muted'));
      if (sp.marriedIn) {
        placed.add(sid);
        line.append(personButton(sid));
      } else {
        // ญาติแต่งกันเอง — คู่ครองมีบรรทัดของตัวเองอยู่ในสายพ่อแม่
        line.append(el('span', `${sp.name} (${sp.birthYear})`, 'muted'));
      }
    }
    const kids = [...new Set(n.childIds)].filter((k) => byId.has(k)).sort((a, b) => byId.get(a)!.birthYear - byId.get(b)!.birthYear);
    const branches = branchesAt.get(id) ?? [];
    const li = el('li');
    if (!kids.length && !branches.length) {
      li.append(line);
      return li;
    }
    const ul = el('ul');
    for (const k of kids) {
      if (placed.has(k)) {
        // ลูกของญาติที่แต่งกันเอง — แสดงเต็มครั้งเดียว อีกฝั่งอ้างถึง
        ul.append(el('li', `${byId.get(k)!.name} (${byId.get(k)!.birthYear}) — ดูในสายอีกฝั่ง`, 'muted'));
      } else ul.append(renderNode(k));
    }
    for (const b of branches) ul.append(el('li', `${b.label} — ${b.memberCount} คน ${b.generations} รุ่น (ยุบเหลือบรรทัดเดียว)`, 'muted'));
    const details = el('details') as HTMLDetailsElement;
    details.open = !collapsed.has(id);
    details.ontoggle = () => (details.open ? collapsed.delete(id) : collapsed.add(id));
    const summary = el('summary');
    summary.append(line);
    details.append(summary, ul);
    li.append(details);
    return li;
  };

  const box = $('tree');
  const scroll = box.scrollTop;
  const root = el('ul');
  if (byId.has(v.founderNodeId)) root.append(renderNode(v.founderNodeId));
  // ใครที่ไม่ถูกวางจากต้นตระกูล = ผังขาดตอน (เช่น prune ตัดพ่อแม่ทิ้ง) — โชว์ไว้ให้เห็น ไม่ซ่อน
  const orphans = v.nodes.filter((n) => !placed.has(n.id) && !n.marriedIn);
  for (const n of orphans) if (!placed.has(n.id)) root.append(renderNode(n.id));
  const strays = v.nodes.filter((n) => !placed.has(n.id) && n.marriedIn);
  if (strays.length) {
    const li = el('li', 'คู่ครองที่ไม่ผูกกับใครในผัง: ', 'muted');
    for (const n of strays) li.append(personButton(n.id));
    root.append(li);
  }
  box.replaceChildren(root);
  box.scrollTop = scroll;
  $('treeInfo').textContent = `${v.dynastyName} · ${v.nodes.length} คนในผัง · ยังมีชีวิต ${v.nodes.filter((n) => n.alive).length}` +
    (orphans.length ? ` · ขาดตอน ${orphans.length}` : '');
}

$('findMe').onclick = () => {
  const b = playerNodeId ? $('tree').querySelector<HTMLElement>(`[data-node="${CSS.escape(playerNodeId)}"]`) : null;
  b?.scrollIntoView({ block: 'center' });
  b?.focus();
};

// ---------------- หน้าดูตัวละคร ----------------
let inspecting: string | null = null;
type InspectTab = 'info' | 'mind' | 'lore';
let inspectTab: InspectTab = 'info';

async function inspect(nodeId: string, reveal = true) {
  inspecting = nodeId;
  for (const b of document.querySelectorAll<HTMLElement>('#tree .person')) b.classList.toggle('selected', b.dataset.node === nodeId);
  try {
    const v = await engine.request({ type: 'viewCharacter', nodeId });
    if (inspecting === nodeId) keepFocus($('inspect'), () => renderInspect(v, reveal));
  } catch (e) {
    // คนนี้ถูกยุบออกจากผังไปแล้ว (prune) — ปิดหน้าแล้วบอกเหตุ
    closeInspect();
    fail(e);
  }
}

/** เปิดหน้าดูประวัติจากที่ไหน ปิดแล้วกลับไปที่นั่น */
let inspectBack: (() => void) | null = null;
function closeInspect() {
  inspecting = null;
  setSheet(false);
  inspectBack?.();
  inspectBack = null;
  for (const b of document.querySelectorAll<HTMLElement>('#tree .person.selected')) b.classList.remove('selected');
}

const MIND_TITLES = new Set(['เรื่องที่หนักใจอยู่', 'บุญที่ทำไว้', 'ร่างกาย', 'ร่องรอยบนร่างกาย', 'ปมในใจ (รวมปมแฝง)', 'ปมที่คนยังจำได้', 'นิสัย', 'ความทรงจำที่ฝังใจ']);
const LORE_TITLES = new Set(['ทักษะ', 'กฎในเรือน', 'ตำนานที่เล่าถึงคนนี้']);

function renderInspect(v: InspectView, reveal: boolean) {
  const box = $('inspect');
  const prevBody = box.querySelector<HTMLElement>('.inspect-body');
  const isNewPerson = box.dataset.node !== v.nodeId;
  const savedScroll = isNewPerson ? 0 : (prevBody?.scrollTop ?? 0);
  if (isNewPerson) inspectTab = 'info';
  box.dataset.node = v.nodeId;

  const head = el('div', undefined, 'inspect-head');
  const top = el('div', undefined, 'top');
  top.append(el('h2', `${v.sex === 'm' ? '♂' : '♀'} ${v.name}`));
  if (v.characterId) {
    const id = v.characterId;
    top.append(button(v.actLabel ?? 'ไปหา', () => void openActions(id)));
  }
  const shut = button('', closeInspect, 'shut');
  shut.append(icon('prev'), icon('close'), el('span', 'ปิด'));
  top.append(shut);
  head.append(top, el('div', `${v.lifespan} · ${v.status}`, 'muted'), ...statusPills(v.statuses));

  const infoSections = v.sections.filter((s) => !MIND_TITLES.has(s.title) && !LORE_TITLES.has(s.title));
  const mindSections = v.sections.filter((s) => MIND_TITLES.has(s.title));
  const loreSections = v.sections.filter((s) => LORE_TITLES.has(s.title));

  if (inspectTab === 'mind' && !mindSections.length) inspectTab = 'info';
  if (inspectTab === 'lore' && !loreSections.length) inspectTab = 'info';

  const tabBar = el('div', undefined, 'inspect-tabs');
  const tabs: Array<{ id: InspectTab; label: string; show: boolean }> = [
    { id: 'info', label: 'ข้อมูลและครอบครัว', show: true },
    { id: 'mind', label: 'กายและใจ', show: mindSections.length > 0 },
    { id: 'lore', label: 'ฝีมือและเรื่องเล่า', show: loreSections.length > 0 },
  ];
  for (const t of tabs) {
    if (!t.show) continue;
    const b = button(t.label, () => {
      inspectTab = t.id;
      renderInspect(v, false);
    });
    b.setAttribute('aria-selected', String(inspectTab === t.id));
    tabBar.append(b);
  }

  const body = el('div', undefined, 'inspect-body');
  const appendSections = (list: InspectView['sections']) => {
    for (const s of list) {
      const ul = el('ul');
      for (const i of s.items) ul.append(el('li', i));
      body.append(el('h3', s.title), ul);
    }
  };

  if (inspectTab === 'info') {
    const dl = el('dl');
    for (const [k, val] of v.facts) {
      const dd = el('dd');
      const people = v.links?.[k];
      if (people) people.forEach((p, i) => dd.append(...(i ? [document.createTextNode(k === 'บิดามารดา' ? ' · ' : ', ')] : []), button(p.name, () => void inspect(p.nodeId), 'who')));
      else dd.textContent = val;
      dl.append(el('dt', k), dd);
    }
    const figs = artFigure('portrait', v.portraitTags);
    if (figs.length) {
      const overview = el('div', undefined, 'inspect-overview');
      overview.append(...figs, dl);
      body.append(overview);
    } else {
      body.append(dl);
    }
    appendSections(infoSections);
  } else if (inspectTab === 'mind') {
    appendSections(mindSections);
  } else {
    appendSections(loreSections);
  }

  box.replaceChildren(head, ...(tabBar.childNodes.length > 1 ? [tabBar] : []), body);
  body.scrollTop = savedScroll;
  // refresh ระหว่างเวลาเดินแค่อัปเดตเนื้อหา — ไม่เปิดหน้าต่างที่ผู้เล่นปิดไปแล้วขึ้นมาใหม่
  if (reveal && $('sheet').hidden) {
    inspectBack = holdPlace(document.activeElement);
    setSheet(true);
    box.querySelector<HTMLElement>('.shut')?.focus({ preventScroll: true });
  }
}

// ปิดหน้าดูตัวละคร: คลิกพื้นหลัง หรือกด Esc (เมื่อไม่มีหน้าต่าง event ทับอยู่)
$('sheet').onclick = (e) => {
  if (e.target === $('sheet')) closeInspect();
};
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.isComposing || e.repeat) return;
  // หน้าต่างข้อมูล: เท่ากับกดปุ่มปิดหรือย้อนกลับของหน้าต่างนั้น · หน้าต่างที่ต้องเลือกไม่มีปุ่มแบบนี้ Esc จึงไม่ทำอะไร
  if (modalOpen()) return void ('ev' in scene || 'next' in scene ? null : modal.querySelector<HTMLButtonElement>('button[data-esc]'))?.click();
  if (!$('sheet').hidden) closeInspect();
});

// ---------------- เซฟ/โหลด ----------------
let slots: SaveSlotInfo[] = [];

async function refreshSlots() {
  try {
    slots = (await engine.request({ type: 'listSaves' })).sort((a, b) => b.savedAt - a.savedAt);
  } catch (e) {
    $('slots').replaceChildren(el('p', `อ่านรายการเซฟไม่ได้: ${errorText(e)}`, 'muted'));
    return;
  }
  startView.draw(slots);
  const box = $('slots');
  $('slotsHead').hidden = !slots.length;
  if (!slots.length) {
    box.replaceChildren(el('p', 'ยังไม่มีเซฟ — ระหว่างเวลาเดินเกมจะบันทึกอัตโนมัติให้เอง', 'muted'));
    return;
  }
  box.replaceChildren(...slots.map((s) => {
    const row = el('div', undefined, 'slot');
    const info = el('div', undefined, 'info');
    const when = whenText(s.savedAt);
    info.append(
      el('b', s.slot === 'autosave' ? 'บันทึกอัตโนมัติ' : s.slot),
      el('span', `พ.ศ. ${s.year} · ${s.playerName} · ${s.dynastyName} · ${when} · ${(s.bytes / 1024).toFixed(0)} KB`, 'muted'),
    );
    row.append(info, button('โหลด', () => void start(s.slot)), button('ลบ', () => void removeSlot(s.slot)));
    return row;
  }));
}

async function removeSlot(slot: string) {
  if (!confirm(`ลบเซฟ "${slot}"? ลบแล้วกู้คืนไม่ได้`)) return;
  try {
    await engine.request({ type: 'deleteSave', slot });
    say(`ลบเซฟ "${slot}" แล้ว`);
  } catch (e) {
    say(`ลบไม่สำเร็จ: ${errorText(e)}`, true);
  }
  await refreshSlots();
  ($('slots').querySelector('button') ?? (hasGame ? $('new') : $('startBox').querySelector<HTMLElement>('.big')))?.focus();
}

$('saveForm').onsubmit = async (e) => {
  e.preventDefault();
  const slot = $<HTMLInputElement>('slotName').value.trim();
  if (slots.some((s) => s.slot === slot) && !confirm(`ช่อง "${slot}" มีเซฟอยู่แล้ว บันทึกทับ?`)) return;
  try {
    const s = await engine.request({ type: 'save', slot });
    say(`บันทึก "${s.slot}" แล้ว (${(s.bytes / 1024).toFixed(1)} KB)`);
  } catch (err) {
    say(`บันทึกไม่สำเร็จ: ${errorText(err)}`, true);
  }
  await refreshSlots();
};

// ---------------- modal: event ทุกอันและหน้าตั้งชื่อ ----------------
const modal = $('event');
/** โฟกัสที่ต้องคืนเมื่อปิดหน้าต่าง */
let giveBack: (() => void) | null = null;
const openModal = (...children: Node[]) => {
  if (!modalOpen()) giveBack = holdPlace(document.activeElement);
  scene = {};
  modal.className = '';
  modal.replaceChildren(...children);
  const title = modal.querySelector<HTMLElement>('h2');
  if (title) {
    title.id = 'eventTitle';
    title.tabIndex = -1;
  }
  fitWindows();
  $('backdrop').hidden = false;
  renderClock();
  // ฟอร์มและหน้าที่มีปุ่มหลักย้ายโฟกัสต่อเอง (queueMicrotask หลังเปิด)
  title?.focus({ preventScroll: true });
};
/** ปุ่มที่ Esc กดแทนได้ */
const leave = (text: string, onclick: () => void) => {
  const b = button(text, onclick);
  b.dataset.esc = '';
  return b;
};
const closeModal = () => {
  const was = modalOpen();
  scene = {};
  modal.replaceChildren();
  $('backdrop').hidden = true;
  renderClock();
  if (was) giveBack?.();
  giveBack = null;
  queueMicrotask(() => {
    if (endingDue) return endIfOver();
    maybeSuggestInstall(); // หน้าต่างแนะนำติดตั้งรอจนไม่มีหน้าต่างอื่นค้าง
  });
};

/** ฟอร์มพิมพ์ชื่อ — ตรวจแบบเดียวกับ worker (อักษรไทย 1–20 ตัว) */
function nameInput(label: string, value: string): HTMLInputElement {
  const input = el('input') as HTMLInputElement;
  Object.assign(input, { value, required: true, maxLength: 20, autocomplete: 'off', pattern: '[฀-๿]+', title: 'อักษรไทย ไม่มีช่องว่าง' });
  input.setAttribute('aria-label', label);
  input.oninvalid = () => input.setCustomValidity(input.value ? 'ชื่อต้องเป็นอักษรไทย ไม่มีช่องว่าง' : 'พิมพ์ชื่อก่อน');
  input.oninput = () => input.setCustomValidity('');
  return input;
}

function nameForm(label: string, value: string, submitText: string, onSubmit: (name: string) => void, onCancel: () => void): HTMLFormElement {
  const form = el('form') as HTMLFormElement;
  const input = nameInput(label, value);
  const ok = el('button', submitText) as HTMLButtonElement;
  const cancel = leave('ย้อนกลับ', onCancel);
  const row = el('div', undefined, 'row');
  row.append(cancel, ok);
  form.append(el('label', label), input, row);
  form.onsubmit = (e) => {
    e.preventDefault();
    onSubmit(input.value.trim());
  };
  queueMicrotask(() => input.select());
  return form;
}

/** เรื่องที่เปิดให้เลือกอยู่ (กดเลขได้) และปุ่มไปต่อของหน้าผล (กด Enter ได้) */
let scene: { ev?: EventView; next?: () => void } = {};
let openedAt = 0;
let choosing = false;
/** บรรทัดบันทึกของจังหวะก่อนๆ ในบทสนทนาที่ยังไม่จบ */
const talkLines: string[] = [];
const guarded = () => choosing || performance.now() - openedAt < GUARD_MS;
modal.addEventListener('click', (e) => {
  if (!('ev' in scene || 'next' in scene) || !guarded()) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);

function openScene(next: typeof scene, ...children: Node[]) {
  // จอแคบ: สรุปของครั้งก่อนอยู่ทับตัวเลือก และไม่ควรโผล่กลับมาหลังตัดสินใจเรื่องใหม่แล้ว
  if (window.innerWidth <= 1100) for (const t of document.querySelectorAll('.toast.sum')) t.remove();
  openModal(...children);
  scene = next;
  modal.classList.add('scene');
  renderClock();
  openedAt = performance.now();
  modal.scrollTop = 0;
}

async function choose(ev: EventView, o: EventView['options'][number], name?: string) {
  if (choosing) return;
  choosing = true;
  endTip('event');
  stopNarration();
  hintVitals([]);
  vitalsMemory = settle(vitalsMemory); // เครื่องหมาย "เพิ่งเปลี่ยน" ค้างไว้ถึงการตัดสินใจครั้งถัดไป
  heldLog = [];
  try {
    const r = await engine.request({ type: 'choose', instanceId: ev.instanceId, optionId: o.id, name });
    // ยังคุยกันอยู่: จังหวะใหม่ขึ้นแทนที่ในหน้าต่างเดิม บันทึกและผลสรุปมาครั้งเดียวตอนจบ
    if (r.next) {
      talkLines.push(...r.lines);
      renderEvent(r.next);
      modal.querySelector<HTMLElement>('.talk-now')?.focus({ preventScroll: true });
      for (const box of modal.querySelectorAll('.talk-past')) box.scrollTop = box.scrollHeight;
      await refresh();
      return;
    }
    r.lines.unshift(...talkLines.splice(0));
    // เลือกผู้สืบ: ผลคือการสืบทอด อยู่ในกล่องเดียวกับคำถาม
    const passed = r.result ? undefined : heldLog.find((p) => p.type === 'handover');
    if (passed) {
      heldLog.splice(heldLog.indexOf(passed), 1);
      tell({ title: ev.title, did: o.text, lines: [passedTo(passed), ...passed.lines], medal: 'page.legacy' }, 'inherit');
    } else tell({ title: ev.title, did: r.result?.did ?? o.text, lines: r.lines, failed: !!r.result?.outcome?.failed, changes: r.result ? changePieces(r.result) : [], medal: eventMedal(ev.artTags, latestPlayer?.year ?? 0, o.id) });
    releaseLog();
    if (r.result?.stop && !deathNoticeOpen) {
      showResult(r.result); // ขึ้นแทนที่ในหน้าต่างเดิม เวลาหยุดรอจนกดไปต่อ
      await refresh();
      return;
    }
    // ผู้เล่นตายเพราะผลของตัวเลือก (ไม่มีหน้าผล) → หน้าแจ้งการตายเปิดอยู่แล้ว อย่าปิดทับ
    if (!deathNoticeOpen) closeModal();
    if (r.result) showSummary(r.result);
    await refresh();
    if (!deathNoticeOpen) await showPending(); // event ต่อเนื่อง (ถ้ามี) — ไม่มีแล้ว worker เดินเวลาต่อเอง
  } catch (e) {
    // event ยังค้างอยู่ใน worker → แสดงใหม่ให้เลือกอีกครั้ง แทนที่จะปล่อยให้ปุ่มค้าง
    await showPending();
    modal.append(el('p', errorText(e), 'error'));
  } finally {
    releaseLog();
    choosing = false;
    endIfOver();
  }
}

function showResult(r: ChoiceResult) {
  const next = async () => {
    closeModal();
    await engine.request({ type: 'resume' }).catch(() => {});
    await showPending();
  };
  openScene({ next: () => void next() }, ...resultWindow(r, holdBtn, () => void next()));
}

/** สรุปที่มุมจอราว 5 วินาที — มีได้ทีละอัน */
function showSummary(r: ChoiceResult) {
  for (const old of document.querySelectorAll('.toast.sum')) old.remove();
  const t = summaryToast(r);
  t.addEventListener('animationend', () => t.remove());
  $('toasts').append(t);
}

function hintVitals(rows: readonly string[]) {
  for (const li of document.querySelectorAll<HTMLElement>('.vitals > li, #strip .cell')) li.classList.toggle('hint', rows.includes(li.dataset.vit ?? ''));
}

/** หน้าคนวงกลมเล็ก ไม่มีภาพใช้ไอคอน */
function faceOf(tags: readonly string[]): HTMLElement {
  const box = el('span', undefined, 'face');
  const a = tags.includes('age:baby') ? null : pickArt(artManifest, 'portrait', tags);
  if (a) {
    const img = el('img') as HTMLImageElement;
    // ภาพหน้า 160 px ที่ตัดไว้แล้ว (npm run art:faces) — ไม่ต้องโหลดภาพเต็มของทุกคนในหน้าผู้คน
    Object.assign(img, { src: `art/faces/${a.id}.webp`, alt: '', width: 160, height: 160, decoding: 'async' });
    box.append(img);
  } else {
    // เด็กเล็กยังไม่มีภาพของวัยนี้ จึงเป็นเปล ไม่ใช่หน้าเด็กโต
    const baby = tags.includes('age:baby');
    box.classList.toggle('infant', baby);
    box.append(icon(baby ? 'baby' : 'me'));
  }
  return box;
}

function renderEvent(ev: EventView) {
  const host: EventHost = {
    hold: holdBtn,
    year: latestPlayer?.year ?? 0,
    art: (tags, seed) => artFigure('reality', tags, seed),
    face: faceOf,
    hint: hintVitals,
    pick: (o) => {
      const input = o.nameInput;
      if (!input) return void choose(ev, o);
      openScene({ next: undefined }, ...nameWindow(ev, host, nameForm(input.label, input.default, 'ตั้งชื่อ', (name) => void choose(ev, o, name), () => renderEvent(ev))));
    },
  };
  hintVitals([]);
  const parts = eventWindow(ev, host);
  if (!tipSeen('event')) {
    const tip = tipBox('event', () => { tip.remove(); modal.querySelector<HTMLElement>('.opt:not(:disabled)')?.focus(); });
    parts.at(-1)!.querySelector('.opt')?.before(tip);
  }
  openScene({ ev }, ...parts); // worker หยุดเวลาไว้แล้ว — ต้องตัดสินใจก่อนจึงเดินต่อ
  pickOption = host.pick;
}
let pickOption: EventHost['pick'] = () => {};

// ---------------- หน้าแจ้งการตายของผู้เล่น ----------------
let deathNoticeOpen = false;

function showDeathNotice(n: DeathNotice) {
  deathNoticeOpen = true;
  const next = n.extinct
    ? 'ตระกูลสิ้นสาย — ไม่มีผู้สืบ'
    : n.heir ? `${n.heir} สืบตระกูลต่อ` : 'ญาติพี่น้องรอเลือกผู้สืบตระกูล';
  const ok = button('รับทราบ', async () => {
    deathNoticeOpen = false;
    closeModal();
    if (clock.ended) return void showEnding();
    await engine.request({ type: 'resume' }).catch(() => {}); // ต้องเลือกผู้สืบก่อน → worker ไม่เดินต่อเอง
    await showPending();
  });
  ok.classList.add('opt');
  openModal(
    medal('state.funeral'),
    el('h2', n.taken ? `${n.name}ถูกกวาดต้อนไปพม่า` : `${n.name}สิ้นชีวิต`),
    el('p', `พ.ศ. ${n.year} อายุ ${n.age} ปี`, 'muted'),
    el('p', n.taken ? 'คนที่เห็นเป็นคนสุดท้ายบอกว่าเดินอยู่กลางแถว ไม่ได้หันมา ไม่มีใครรู้ว่าจะได้กลับมาหรือไม่' : `สาเหตุ: ${n.cause}`),
    el('p', n.epithet),
    el('p', next),
    ok,
    button('ทำการ์ดชีวิตนี้', () => void showCard(n.card, () => showDeathNotice(n))),
  );
  queueMicrotask(() => ok.focus());
}

// ---------------- การ์ดสรุป (บันทึกเป็นรูปหรือแชร์) ----------------
async function showCard(card: ChronicleCard, back: () => void) {
  try {
    const canvas = await drawCard(card);
    canvas.className = 'card-preview';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `${card.title} — ${card.epithet} ${card.years}`);
    const name = `${card.title} ${card.years}`.replace(/[\\/:*?"<>|]/g, ' ');
    const share = shareCard(canvas, name);
    const note = el('p', '', 'muted');
    const run = (job: () => Promise<void>) => void job().catch((e: unknown) => (note.textContent = errorText(e)));
    const row = el('div', undefined, 'row');
    row.append(
      button('บันทึกเป็นรูป', () => run(() => saveCard(canvas, name))),
      ...(share ? [button('แชร์', () => run(share))] : []),
      leave('กลับ', back),
    );
    openModal(el('h2', 'การ์ดสรุป'), canvas, note, row);
  } catch (e) {
    fail(e);
  }
}

// ---------------- ความสำเร็จ: ป้ายมุมจอ และหน้ารวม (จำต่อเครื่อง) ----------------
function onAchievements(items: Array<{ id: string; name: string; desc: string }>) {
  const known = prefs.get<string[]>('achievements', []);
  const fresh = items.filter((i) => !known.includes(i.id));
  if (!fresh.length) return; // เคยปลดในเกมก่อนแล้ว ไม่เด้งซ้ำ
  prefs.set('achievements', [...known, ...fresh.map((i) => i.id)]);
  for (const i of fresh) {
    const t = achToast(i);
    t.addEventListener('animationend', () => t.remove());
    $('toasts').append(t);
  }
}

async function showAchievements() {
  let all: AchievementView[];
  try {
    all = await engine.request({ type: 'viewAchievements' });
  } catch (e) {
    fail(e);
    return;
  }
  const known = new Set(prefs.get<string[]>('achievements', []));
  const ul = el('ul', undefined, 'ach');
  const rows = all.map((a) => achRow(a, known));
  ul.append(...rows.map(achItem));
  const got = rows.filter((r) => r.got).length;
  openModal(el('h2', `ความสำเร็จ ${got}/${all.length}`), ul, leave('ปิด', closeModal));
}

// ---------------- หน้าสรุปตอนจบ: ถึงปีจบของเรื่อง หรือตระกูลสิ้นสาย ----------------
let endingShown = false;
/** ผู้เล่นยังไม่ได้ออกจากหน้าสรุปเอง (มีหน้าต่างอื่นเปิดค้างหรือเปิดมาทับ) — ปิดหน้าต่างนั้นแล้วหน้าสรุปขึ้น */
let endingDue = false;
/** หน้าสรุปของเกมนี้ขึ้นแล้วจริง (endingShown เป็นจริงตั้งแต่เริ่มขอข้อมูล) — ก่อนนั้นไม่เสนอให้ติดตั้งแอป */
let endingSeen = false;
function endIfOver() {
  if (!clock.ended || (endingShown && !endingDue) || modalOpen() || choosing) return;
  void showEnding();
}

async function showEnding() {
  endingShown = true;
  endingDue = false;
  let v: EndingView;
  try {
    v = await engine.request({ type: 'viewEnding' });
  } catch (e) {
    fail(e);
    return;
  }
  const dl = el('dl');
  for (const [k, val] of v.facts) dl.append(el('dt', k), el('dd', val));
  const parts: Node[] = [el('h2', v.title), el('p', v.text), dl];
  for (const s of v.sections) {
    const ul = el('ul');
    for (const i of s.items) ul.append(el('li', i));
    parts.push(el('h3', s.title), ul);
  }
  parts.push(
    el(
      'p',
      `ขอบคุณที่เล่นจนจบนะครับ${v.continueTo ? ' ถ้ายังอยากเห็นตระกูลนี้ไปต่อ กด "เล่นต่อ" ได้เลย' : ''} และถ้าสนุก สนับสนุนผู้พัฒนาได้ที่ปุ่ม "เลี้ยงน้ำร้อนน้ำชา" ☕`,
      'release-meta',
    ),
  );
  const row = el('div', undefined, 'row split');
  const right = el('div', undefined, 'row');
  right.append(
    button('ดูผังตระกูล', () => {
      endingDue = false;
      closeModal();
      showTab('tree');
    }),
    ...(v.continueTo ? [button(`เล่นต่อ (เรื่องสมมติถึง พ.ศ. ${v.continueTo})`, () => confirmContinue(v, parts, row))] : []),
    button('ทำการ์ดตระกูล', () => void showCard(v.card, () => openModal(...parts, row))),
    button('เริ่มใหม่', () => void $('new').click()),
  );
  row.append(button('☕ เลี้ยงน้ำร้อนน้ำชา', () => showDonate(() => openModal(...parts, row))), right);
  openModal(...parts, row);
  endingDue = endingSeen = true;
}

/** ยืนยันก่อนเล่นต่อหลังปีจบ — บอกชัดว่าจากนี้ไม่ใช่ประวัติศาสตร์จริง */
function confirmContinue(v: EndingView, parts: Node[], row: HTMLElement) {
  const go = button('เล่นต่อ', async () => {
    try {
      await engine.request({ type: 'continueEra' });
      endingShown = endingDue = endingSeen = false;
      closeModal();
      say('เข้าสู่ยุคสมมติ กดเดินเวลาเพื่อเล่นต่อ');
    } catch (e) {
      fail(e);
    }
  });
  go.classList.add('opt');
  const back = leave('กลับไปหน้าสรุป', () => openModal(...parts, row));
  openModal(
    el('h2', 'เล่นต่อหลังจบเรื่อง'),
    el('p', `ตระกูลของคุณจะอยู่ต่อไปถึง พ.ศ. ${v.continueTo}`),
    el('p', 'จากนี้ไปเป็นเรื่องสมมติ ไม่อิงเหตุการณ์จริงอีกแล้ว: เหตุการณ์ใหญ่ (โรคระบาด น้ำท่วม ศึก ปีข้าวดี ฯลฯ) จะสุ่มมาเองทุกๆ ไม่กี่ปี ตระกูลที่บริหารดีอาจรุ่งเรืองและร่ำรวยได้ แต่ก็ล่มได้เช่นกัน'),
    el('p', 'ถึงปีนั้นจะมีหน้าสรุปอีกครั้งให้เลือกว่าจะเล่นต่ออีกไหม', 'notice-fine'),
    go,
    back,
  );
  queueMicrotask(() => go.focus());
}

/** แสดง event ที่ worker ยังรออยู่ (หลังโหลดเซฟ หรือหลังเลือกตัวเลือกไม่สำเร็จ) */
async function showPending() {
  if (deathNoticeOpen) return; // หน้าแจ้งการตายเปิดอยู่ — ปิดแล้วค่อยแสดง event ค้าง (showDeathNotice)
  try {
    const events = await engine.request({ type: 'viewPending' });
    if (events[0]) renderEvent(events[0]);
  } catch (e) {
    fail(e);
  }
}

type LogPush = Extract<Push, { type: 'log' | 'yearEnd' | 'progress' | 'handover' }>;
/** ระหว่างรอผลของตัวเลือก เวลาอาจเดินต่อแล้ว — พักเรื่องใหม่ไว้จนเขียนกล่องของตัวเลือกก่อน ผลจึงไม่ขึ้นก่อนคำถาม */
let heldLog: LogPush[] | null = null;
const passedTo = (p: Extract<Push, { type: 'handover' }>) => `สิ้น${p.deceased} — ${p.heir} สืบทอดตระกูล`;
function toLog(p: LogPush) {
  if (heldLog) heldLog.push(p);
  else if (p.type === 'log') logView.addLines(p.lines, p.year, p.heads);
  else if (p.type === 'yearEnd') logView.setHead(p.head);
  else if (p.type === 'progress') logView.setYear(p.head);
  else tell({ title: passedTo(p), lines: p.lines, medal: 'page.legacy' }, 'inherit');
}
function releaseLog() {
  const held = heldLog ?? [];
  heldLog = null;
  held.forEach(toLog);
}

engine.onPush((p) => {
  switch (p.type) {
    case 'ready':
      status.textContent = '';
      void refreshSlots();
      break;
    case 'log':
    case 'yearEnd':
      toLog(p);
      break;
    case 'progress':
      toLog(p);
      renderDates(p.solar, p.lunar);
      refreshSoon();
      break;
    case 'clock':
      clock = p.clock;
      renderClock();
      if (clock.ended && !endingShown) endingDue = true;
      endIfOver();
      if (!clock.playing) {
        void refresh().catch(() => {});
        if (tab === 'saves') void refreshSlots(); // หยุดแล้วเพิ่ง autosave
      }
      break;
    case 'pendingEvent':
      // หน้าแจ้งการตายยังเปิดอยู่ → รอผู้เล่นรับทราบก่อน แล้วค่อยดึง event ค้างมาแสดง (showPending)
      if (!deathNoticeOpen) renderEvent(p.event);
      break;
    case 'playerDied':
      showDeathNotice(p.notice);
      break;
    case 'achievement':
      onAchievements(p.items);
      break;
    case 'handover':
      toLog(p);
      break;
    case 'error':
      say(p.message, true);
      break;
  }
});

/** กำลังเปิดเกม — เรื่องที่ค้างหรือหน้าสรุปอาจกำลังจะขึ้น */
let starting = false;
async function start(from: 'new' | string, heroName?: string, look?: number) {
  starting = true;
  try {
    const v = from === 'new'
      ? await engine.request({ type: 'newGame', seed: Math.floor(Math.random() * 2 ** 31), heroName, look })
      : await engine.request({ type: 'load', slot: from });
    logView.clear();
    eraSeen = null;
    // ตัวละครแรกของทุกเกมใช้ id เดียวกัน — ชีวิตใหม่ไม่รับ "ไว้ก่อน" ของชีวิตก่อน
    if (from === 'new') for (const k of ['nowSnooze', 'focusSnooze']) prefs.set(k, null);
    endingDue = false; // ของชีวิตก่อน
    closeModal();
    closeInspect();
    endingShown = endingSeen = false;
    deathNoticeOpen = false;
    collapsed.clear();
    vitalsMemory = null;
    logView.setYear(v.head);
    write(from === 'new' ? `เริ่มชีวิตใหม่ในฐานะ${v.name}` : `โหลดเซฟ "${from}": ${v.name}`, 'system');
    renderPlayer(v);
    showKnown(await engine.request({ type: 'viewKnown' }));
    if (from === 'new') {
      // รายการภาพมักโหลดเสร็จตั้งแต่หน้าเริ่ม — เน็ตช้ารอไม่เกินวินาทีครึ่ง แล้วใช้ไอคอนแทนหน้า
      await Promise.race([artLoaded, new Promise((done) => setTimeout(done, 1500))]);
      logView.add({ type: 'faces', kind: 'family', title: 'รู้จักครอบครัวก่อน', people: known.filter((k) => /^(พ่อ|แม่|พี่|น้อง|ปู่|ย่า|ตา$|ยาย)/.test(k.tie)) });
      for (const line of await engine.request({ type: 'viewOpening' })) write(line, 'family');
    }
    renderDynasty(await engine.request({ type: 'viewDynasty' }));
    renderDates(v.solar, v.lunar);
    hasGame = true;
    document.body.classList.add('playing');
    fitWindows();
    clock = await engine.request({ type: 'pause' }); // เริ่ม/โหลดแล้วเวลาหยุดรอ ผู้เล่นกดเดินเอง
    if (from === 'new') showClockTip();
    else $('coach').replaceChildren(); // โหลดเซฟ = เคยเล่นแล้ว
    renderReadyBar();
    renderClock();
    showTab('log');
    if (from === 'new') logView.top();
    if (clock.ended) await showEnding();
    else await showPending();
    void requestPersistentStorage();
  } catch (e) {
    fail(e);
    if (from === 'new' && !modal.querySelector('.error')) modal.append(el('p', errorText(e), 'error'));
  } finally {
    starting = false;
  }
}

const heroFace = (look: number, age: number) => faceOf(portraitArtTags({ sex: 'm', age, estate: 'noble', look }));

async function newGame() {
  if (clock.playing) await clockCmd({ type: 'pause' });
  // เสนอชื่อสุ่มจากคลังชื่อก่อน — ไม่ชอบก็สุ่มใหม่หรือพิมพ์เอง
  const suggest = () => engine.request({ type: 'suggestName' }).catch(() => 'บุญมา');
  const form = nameForm('ชื่อตัวละคร', await suggest(), 'เริ่ม', (name) => void start('new', name, faces.look()), closeModal);
  const faces = facePicker(heroFace);
  form.querySelector('.row')!.before(faces.box);
  const input = form.querySelector('input')!;
  form.querySelector('.row')!.prepend(button('สุ่มชื่อใหม่', async () => { input.value = await suggest(); input.select(); }));
  openModal(
    el('h2', 'เริ่มชีวิตใหม่'),
    el('p', 'ลูกชายคนโตวัย 7 ขวบของขุนนางชั้นผู้น้อย ปลายกรุงศรีอยุธยา พ.ศ. 2288'),
    ...(hasGame ? [el('p', 'ช่องบันทึกอัตโนมัติจะถูกเขียนทับ ถ้าอยากเก็บเกมนี้ไว้ ให้บันทึกลงช่องอื่นก่อน', 'muted')] : []),
    form,
  );
}
$('new').onclick = () => void newGame();
const RATING = '15+';
const startView = startPage($('startBox'), {
  suggest: () => engine.request({ type: 'suggestName' }).catch(() => 'บุญมา'),
  begin: (name, look) => start('new', name, look),
  face: heroFace,
  resume: (slot) => start(slot),
  nameInput: (value) => nameInput('ชื่อตัวละคร', value),
  links: [
    { icon: 'help', label: `เรต ${RATING}`, run: () => showNotice(false) },
    { icon: 'about', label: 'เกี่ยวกับ', run: () => showAbout() },
    { icon: 'ach', label: 'ความสำเร็จ', run: () => void showAchievements() },
  ],
});
void artLoaded.then(startView.redrawFaces);
$('play').onclick = togglePlay;
$('slower').onclick = () => changeSpeed(-1);
$('faster').onclick = () => changeSpeed(1);
// Tab วนอยู่ในหน้าต่างที่เปิดอยู่
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab' || !modalOpen()) return;
  const all = [...modal.querySelectorAll<HTMLElement>('button, input, select, a[href], summary, [tabindex="0"]')].filter((b) => !(b as HTMLButtonElement).disabled && b.offsetParent);
  if (!all.length) return e.preventDefault();
  const at = document.activeElement;
  const inside = at instanceof HTMLElement && modal.contains(at);
  const edge = e.shiftKey ? !inside || at === all[0] || !all.includes(at) : !inside || at === all.at(-1);
  if (!edge) return;
  e.preventDefault();
  all.at(e.shiftKey ? -1 : 0)!.focus();
});
// คีย์ลัด: Space เดิน/หยุด, + / − ปรับความเร็ว · ในหน้าต่างเหตุการณ์ 1–9 เลือก Enter ไปต่อ — ไม่ทำงานตอนพิมพ์
document.addEventListener('keydown', (e) => {
  if (!hasGame || (e.target instanceof HTMLInputElement && e.target.type !== 'checkbox') || e.ctrlKey || e.metaKey || e.altKey) return;
  // Space ใช้ได้แม้มีหน้าต่าง event (สั่งหยุดค้างหลังเลือก) — แต่ถ้าโฟกัสอยู่ที่ปุ่มในหน้าต่าง ให้ปุ่มทำงานตามปกติ
  if (e.code === 'Space' && modalOpen() && e.target instanceof Element && $('event').contains(e.target) && e.target.closest('button, summary, a, input')) return;
  if (modalOpen()) {
    const inScene = 'ev' in scene || 'next' in scene;
    if (inScene && guarded()) {
      if (e.code === 'Space') e.preventDefault();
      return;
    }
    // แป้นตัวเลขตอนปิด NumLock คือ Home/End/ลูกศร ไม่ใช่เลข
    const digit = !e.shiftKey && (!e.code.startsWith('Numpad') || /^\d$/.test(e.key));
    const o = scene.ev && !e.repeat && digit ? optionForKey(scene.ev, e.code) : null;
    if (o) {
      e.preventDefault();
      return pickOption(o);
    }
    if (scene.next && e.key === 'Enter' && !e.repeat && !(e.target instanceof Element && e.target.closest('button'))) {
      e.preventDefault();
      return scene.next();
    }
    if (e.code !== 'Space' && !inScene) return;
  }
  if (e.code === 'Space') {
    e.preventDefault();
    void togglePlay();
  } else if (speedKey(e.key, e.code)) void changeSpeed(speedKey(e.key, e.code));
});

function showTerms() {
  const ok = leave('ปิด', closeModal);
  const row = el('div', undefined, 'row');
  row.append(ok);
  openModal(el('h2', 'ศัพท์เก่าในเรื่อง'), termList(), row);
  queueMicrotask(() => ok.focus());
}

// ---------------- เรตและข้อควรทราบก่อนเล่น ----------------
// เรตที่ผู้ทำประเมินเอง (ไม่ใช่เรตทางการ) — เปลี่ยนข้อความแล้วต้องขึ้นเลขเวอร์ชัน เพื่อให้ผู้เล่นเดิมเห็นอีกครั้ง
const NOTICE_VERSION = 3;
const NOTICE_TOPICS = [
  'ทางเลือกสายมืด เช่น เล่นชู้ (เล่าแบบตัดฉาก) ใส่ร้าย ขายข่าวให้ข้าศึก ฆ่าคน และโทษประหาร รวมทั้งการทิ้งระเบิดในสงครามโลก — ข้ามได้ทุกทาง',
  'ความตายของคนในตระกูลทุกวัย รวมทั้งเด็กทารก การตายตอนคลอดลูก โรคระบาด (ไข้ทรพิษ อหิวาต์) และการตายในศึกสงคราม',
  'ความรุนแรงระดับกลาง เช่น การลอบทำร้าย ชกต่อย การเฆี่ยนลงโทษ และการกวาดล้างตอนผลัดแผ่นดิน — บรรยายเป็นข้อความ ไม่มีภาพบาดแผลหรือเลือด',
  'ระบบทาสและไพร่ตามสังคมสมัยนั้น ตัวละครถูกซื้อขาย ใช้งาน และสืบทอดเป็นทรัพย์สิน',
  'เรื่องคู่ครองและครอบครัวตามธรรมเนียมเก่า เช่น แต่งงานตั้งแต่อายุน้อย ผู้ใหญ่จัดการสู่ขอ มีเมียหลายคน ความหึงหวง การหย่า — ไม่มีฉากเชิงเพศ',
  'ภาพประกอบแสดงการแต่งกายตามยุค เช่น ชายและเด็กมักไม่สวมเสื้อ หญิงส่วนใหญ่ห่มผ้าแถบหรือสไบแทนเสื้อ',
  'ความเชื่อเรื่องผี ลางสังหรณ์ และโหราศาสตร์ ที่เป็นของจริงในโลกของเกม',
];
function showNotice(first: boolean) {
  const list = el('ul', undefined, 'notice-list');
  for (const t of NOTICE_TOPICS) list.append(el('li', t));
  const head = el('div', undefined, 'notice-rating');
  head.append(el('b', RATING), el('span', `เหมาะสำหรับผู้เล่นอายุ ${RATING.replace('+', ' ปีขึ้นไป')}`));
  const row = el('div', undefined, 'row');
  row.append(
    (first ? button : leave)(first ? 'เข้าใจแล้ว เริ่มเล่น' : 'ปิด', () => {
      // ผู้เล่นใหม่ยังไม่รู้จักรุ่นก่อน ไม่ต้องอ่านว่ารุ่นนี้เปลี่ยนอะไร
      if (first && !prefs.get<number>('noticeAck', 0) && !slots.length) prefs.set('releaseAck', APP_VERSION);
      prefs.set('noticeAck', NOTICE_VERSION);
      closeModal();
      if (first) showReleaseIfNew(); // รุ่นใหม่ค้างอยู่ → แสดงต่อจากหน้าเรต
    }),
  );
  openModal(
    el('h2', 'ก่อนเล่น: เรตและข้อควรทราบ'),
    head,
    el('p', 'เกมนี้จำลองชีวิตตระกูลขุนนางผู้น้อยปลายอยุธยาถึงหลังสงครามโลก ตามสภาพสังคมสมัยนั้น เนื้อหาบางส่วนอาจไม่สบายใจ:'),
    list,
    el('p', 'เกมไม่ได้สนับสนุนหรือเชิดชูสิ่งเหล่านี้ เป็นการสะท้อนบริบทประวัติศาสตร์ เล่นหยุดพักได้ทุกเมื่อ และเซฟไว้ได้', 'notice-fine'),
    el('p', `เรตนี้ผู้ทำเกมประเมินเอง ไม่ใช่เรตทางการจากหน่วยงานใด (ฉบับที่ ${NOTICE_VERSION})`, 'notice-fine'),
    row,
  );
}

// ---------------- รุ่นของเกม: มีอะไรใหม่ · เกี่ยวกับ · สนับสนุนผู้พัฒนา ----------------
/** รายการของรุ่นหนึ่ง จัดเป็นกลุ่ม เพิ่ม/ปรับ/แก้ */
function releaseBody(e: ChangelogEntry): Node[] {
  const out: Node[] = [];
  if (e.summary) out.push(el('p', e.summary));
  for (const [title, items] of [['เพิ่มใหม่', e.added], ['ปรับปรุง', e.changed], ['แก้ไข', e.fixed]] as const) {
    if (!items?.length) continue;
    const ul = el('ul', undefined, 'release-list');
    for (const t of items) ul.append(el('li', t));
    out.push(el('h3', title, 'release-group'), ul);
  }
  return out;
}

/** รุ่นที่ผู้เล่นรับทราบแล้วจำไว้ต่อเครื่อง (localStorage) — ขึ้นอีกเมื่อเลขรุ่นเปลี่ยน */
function showReleaseIfNew() {
  if (prefs.get<string>('releaseAck', '') === APP_VERSION) return;
  const notes = releaseNotes(APP_VERSION);
  if (!notes) return;
  const first = prefs.get<string>('releaseAck', '') === '';
  const ok = leave('รับทราบ', () => {
    prefs.set('releaseAck', APP_VERSION);
    closeModal();
  });
  ok.classList.add('opt');
  openModal(
    el('h2', first ? `ยินดีต้อนรับสู่ หนึ่งตระกูล (รุ่น ${APP_VERSION})` : `หนึ่งตระกูล อัปเดตเป็นรุ่น ${APP_VERSION}`),
    el('p', `ออกเมื่อ ${thaiDate(notes.date)}`, 'release-meta'),
    ...releaseBody(notes),
    ok,
  );
  queueMicrotask(() => ok.focus());
}

function showDonate(back: () => void) {
  const img = el('img') as HTMLImageElement;
  Object.assign(img, { src: `${import.meta.env.BASE_URL}donate-qr.jpeg`, alt: 'QR Code พร้อมเพย์สำหรับสนับสนุนผู้พัฒนา', decoding: 'async' });
  const box = el('div', undefined, 'donate');
  box.append(
    el('p', 'ขอบคุณที่เล่นเกมนี้นะครับ ถ้าสนุกและอยากช่วยค่าน้ำร้อนน้ำชา ค่าไฟ และค่าประมวลผลระหว่างทำเกม สแกนพร้อมเพย์ด้านล่างได้เลย'),
    img,
    el('p', 'ไม่สนับสนุนก็ไม่เป็นไรเลย — แค่คุณได้ใช้เวลากับตระกูลของคุณสักพักก็ดีใจมากแล้ว ☕', 'muted'),
  );
  const row = el('div', undefined, 'row');
  row.append(leave('กลับ', back));
  openModal(el('h2', 'เลี้ยงน้ำร้อนน้ำชาผู้พัฒนา'), box, row);
}

function showAbout() {
  const links = el('div', undefined, 'about-links');
  const link = (text: string, href: string) => {
    const a = el('a', text) as HTMLAnchorElement;
    Object.assign(a, { href, target: '_blank', rel: 'noopener noreferrer' });
    return a;
  };
  links.append(link('โค้ดบน GitHub', REPO_URL), link('ประวัติการแก้ไข (git)', `${REPO_URL}/commits/main`), link('แจ้งปัญหา/เสนอไอเดีย', `${REPO_URL}/issues`), link('สัญญาอนุญาตฟอนต์ Sarabun', `${import.meta.env.BASE_URL}OFL-Sarabun.txt`));
  const dl = el('dl');
  dl.append(
    el('dt', 'รุ่น'), el('dd', APP_VERSION),
    el('dt', 'git'), el('dd', GIT_HASH),
    ...(BUILD_DATE ? [el('dt', 'สร้างเมื่อ'), el('dd', thaiDate(BUILD_DATE))] : []),
    el('dt', 'ผู้สร้าง'), el('dd', CREATOR),
  );
  // หน้าเกี่ยวกับแสดงแค่รุ่นล่าสุด — ประวัติทั้งหมดอยู่อีกหน้าต่าง หน้านี้จะได้ไม่ยาวขึ้นทุกรุ่น
  const history = el('div', undefined, 'history');
  history.append(releaseDetails(CHANGELOG[0]!, true));
  const more = el('div', undefined, 'row');
  if (CHANGELOG.length > 1) more.append(button(`ดูประวัติการอัปเดตทั้งหมด (${CHANGELOG.length} รุ่น)`, showHistory));
  const row = el('div', undefined, 'row split');
  const right = el('div', undefined, 'row');
  if (installOffered(prefs.get('pwaInstalled', false))) right.append(button('📲 ติดตั้งเป็นแอป', () => void installNow(showAbout)));
  right.append(leave('ปิด', closeModal));
  row.append(button('☕ เลี้ยงน้ำร้อนน้ำชาผู้พัฒนา', () => showDonate(showAbout)), right);
  openModal(
    el('h2', 'หนึ่งตระกูล'),
    el('p', 'เกมจำลองตระกูลขุนนางผู้น้อย ปลายอยุธยาถึงหลังสงครามโลก เล่นต่อกันหลายรุ่นจน พ.ศ. 2489 — ตัวเลขสมดุลเป็นของเกม ส่วนเนื้อหาประวัติศาสตร์อ้างอิงที่มาในคลัง lore', 'release-meta'),
    dl,
    links,
    el('p', 'ขอบคุณที่ลองเล่นนะครับ ถ้าเจอข้อผิดพลาดหรือมีไอเดีย บอกได้ตามลิงก์ด้านบน', 'release-meta'),
    el('h3', 'มีอะไรใหม่ในรุ่นล่าสุด'),
    history,
    more,
    row,
  );
}

/** รุ่นหนึ่งเป็นหัวข้อพับได้ */
function releaseDetails(e: ChangelogEntry, open: boolean): HTMLDetailsElement {
  const d = el('details') as HTMLDetailsElement;
  d.open = open;
  d.append(el('summary', `รุ่น ${e.version} · ${thaiDate(e.date)}`), ...releaseBody(e));
  return d;
}

function showHistory() {
  const history = el('div', undefined, 'history');
  CHANGELOG.forEach((e, i) => history.append(releaseDetails(e, i === 0)));
  const row = el('div', undefined, 'row');
  row.append(button('กลับ', showAbout), leave('ปิด', closeModal));
  openModal(el('h2', 'ประวัติการอัปเดต'), history, row);
}

// ---------------- ติดตั้งเป็นแอป (PWA) ----------------
// เปิดผ่านเบราว์เซอร์ปกติ: เด้งแนะนำครั้งเดียวต่อการเปิดหน้า (ติ๊ก "ไม่ต้องแสดงอีก" ได้)
// ปุ่ม "ติดตั้งเป็นแอป" ในหน้าเกี่ยวกับอยู่ตลอดจนกว่าจะติดตั้ง
let installSuggested = false;

/** วิธีติดตั้งเองเมื่อเบราว์เซอร์ไม่มีกล่องติดตั้งให้เรียก (Safari บน iPhone/iPad, Firefox ฯลฯ) */
function manualInstallSteps(): Node {
  const ol = el('ol', undefined, 'release-list');
  const steps = isIOS()
    ? ['เปิดหน้านี้ใน Safari', 'กดปุ่มแชร์ (สี่เหลี่ยมมีลูกศรชี้ขึ้น)', 'เลือก "เพิ่มไปยังหน้าจอโฮม" แล้วกด "เพิ่ม"']
    : ['เปิดเมนูของเบราว์เซอร์ (⋮ หรือ ☰)', 'เลือก "ติดตั้งแอป" หรือ "เพิ่มไปยังหน้าจอหลัก"', 'ถ้าไม่มีให้เลือก ลองเปิดหน้านี้ใน Chrome หรือ Edge'];
  for (const t of steps) ol.append(el('li', t));
  return ol;
}

async function installNow(back: () => void) {
  if (canPromptInstall()) {
    closeModal();
    if (await promptInstall()) say('ติดตั้งหนึ่งตระกูลเป็นแอปแล้ว');
    return;
  }
  const row = el('div', undefined, 'row');
  row.append(leave('กลับ', back));
  openModal(el('h2', 'ติดตั้งเป็นแอป'), el('p', 'เบราว์เซอร์นี้ให้ติดตั้งเองจากเมนู:'), manualInstallSteps(), row);
}

function maybeSuggestInstall() {
  if (!goodTimeToSuggest({ suggested: installSuggested, windowOpen: modalOpen() || starting, playing: clock.playing, ended: clock.ended, endingSeen })) return;
  if (prefs.get('installNever', false) || !installOffered(prefs.get('pwaInstalled', false))) return;
  if (!canPromptInstall() && !isIOS()) return; // เด้งเฉพาะเมื่อติดตั้งได้จริง — เบราว์เซอร์อื่นดูวิธีได้ที่ปุ่มในหน้าเกี่ยวกับ
  installSuggested = true;
  const never = el('input') as HTMLInputElement;
  never.type = 'checkbox';
  const label = el('label', undefined, 'install-never');
  label.append(never, document.createTextNode(' ไม่ต้องแสดงอีก'));
  const done = () => {
    if (never.checked) prefs.set('installNever', true);
  };
  const row = el('div', undefined, 'row');
  const later = leave('ไว้ทีหลัง', () => {
    done();
    closeModal();
  });
  const ok = button(canPromptInstall() ? 'ติดตั้ง' : 'ดูวิธีติดตั้ง', () => {
    done();
    void installNow(closeModal);
  });
  row.append(later, ok);
  openModal(
    el('h2', 'ติดตั้งหนึ่งตระกูลเป็นแอป'),
    el('p', 'เปิดเล่นจากหน้าจอโฮมหรือเดสก์ท็อปได้เลย ไม่มีแถบเบราว์เซอร์มาบัง และเปิดเล่นต่อได้แม้เน็ตหลุด เซฟยังอยู่ที่เดิม'),
    el('p', 'ติดตั้งภายหลังได้ตลอด เปิดเมนูแล้วเลือก "เกี่ยวกับเกม"', 'release-meta'),
    label,
    row,
  );
  queueMicrotask(() => ok.focus());
}

initPwa({
  version: APP_VERSION,
  onAvailable: () => {
    prefs.set('pwaInstalled', false); // เบราว์เซอร์ยอมให้ติดตั้งอีก = ถอนการติดตั้งไปแล้ว
    maybeSuggestInstall();
  },
  onInstalled: () => prefs.set('pwaInstalled', true),
});

if (prefs.get<number>('noticeAck', 0) < NOTICE_VERSION) showNotice(true);
else showReleaseIfNew();

{
  const auto = el('input') as HTMLInputElement;
  auto.type = 'checkbox';
  auto.checked = prefs.get('narrationAuto', false);
  auto.onchange = () => prefs.set('narrationAuto', auto.checked);
  const label = el('label', undefined, 'setting');
  label.append(auto, el('span', 'เล่าเรื่องให้ฟังเองทุกครั้ง เฉพาะเรื่องที่มีเสียง'));
  $('morePage').replaceChildren(...menuPage(showTab, [
    { label: 'ความสำเร็จ', about: 'สิ่งที่เคยทำได้ จำไว้ในเครื่องนี้', icon: 'ach', run: () => void showAchievements() },
    { label: 'เริ่มชีวิตใหม่', about: 'ตั้งต้นตระกูลใหม่ตั้งแต่ พ.ศ. 2288', icon: 'baby', run: () => void newGame() },
    { label: 'เกี่ยวกับเกม', about: `รุ่น ${APP_VERSION} ประวัติรุ่น ติดตั้งเป็นแอป สนับสนุน`, icon: 'about', run: showAbout },
    { label: `เรต ${RATING} และข้อควรทราบ`, about: 'เนื้อหาที่อาจไม่สบายใจ', icon: 'help', run: () => showNotice(false) },
    { label: 'ศัพท์เก่า', about: 'ศักดินา ไพร่ เข้าเวร และคำอื่นในเรื่อง', icon: 'letter', run: showTerms },
  ], [el('h2', 'ตั้งค่า'), label, button('แสดงคำแนะนำครั้งแรกอีกครั้ง', () => {
    resetTips();
    if (hasGame && !clock.playing) showClockTip();
    renderClock();
    renderReadyBar();
    say('จะแสดงคำแนะนำอีกครั้ง');
  })]));
  // เปลี่ยนจากหน้าต่างเหตุการณ์ได้ด้วย → อ่านใหม่ทุกครั้งที่เปิดเมนู
  new MutationObserver(() => { auto.checked = prefs.get('narrationAuto', false); }).observe($('tab-more'), { attributes: true, attributeFilter: ['hidden'] });
}
$('realm').onclick = () => showTab(tab === 'realm' ? 'log' : 'realm');
$('strip').onclick = () => showTab('player');
placeParts();
renderClock();
status.textContent = 'กำลังโหลด…';
new ResizeObserver(fitWindows).observe(document.querySelector('header')!);
new ResizeObserver(fitWindows).observe($('strip'));
new ResizeObserver(fitWindows).observe($('player'));
showTab('saves');
