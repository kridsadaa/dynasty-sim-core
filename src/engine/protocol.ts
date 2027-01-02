// ============================================================================
// Main thread ⇄ Worker protocol
// - Request/Reply: มี id กำกับ (RPC แบบ promise)
// - Push: worker ส่งเองระหว่าง simulate (log, progress, event ที่รอผู้เล่นเลือก)
// ทุกอย่างเป็น plain data (structured-clone ได้) — ไม่ส่ง Ctx/class ข้ามเธรด
// ============================================================================

import type { HomeAction, HouseCare, HouseStyle } from '../core/types';
import type { LogKind } from '../systems/world';

export type { LogKind };

export type Command =
  | { type: 'newGame'; seed: number; heroName?: string; /** แบบหน้า 0–4 — ไม่ส่ง = ตาม seed */ look?: number }
  /** ชื่อตัวเอกที่สุ่มจากคลังชื่อ ไว้เติมในช่องตอนเริ่มเกมใหม่ */
  | { type: 'suggestName' }
  | { type: 'load'; slot: string }
  | { type: 'save'; slot: string }
  | { type: 'listSaves' }
  | { type: 'deleteSave'; slot: string }
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'setSpeed'; speed: number }
  | { type: 'choose'; instanceId: string; optionId: string; name?: string }
  | { type: 'viewPlayer' }
  | { type: 'viewDynasty' }
  | { type: 'viewPending' }
  | { type: 'viewTree' }
  | { type: 'viewCharacter'; nodeId: string }
  | { type: 'viewEnding' }
  /** หน้ารวมความสำเร็จ */
  | { type: 'viewAchievements' }
  /** หน้าจบ (ถึงปีจบของเรื่อง): เล่นต่อเป็นเรื่องสมมติอีก CONTINUE_YEARS ปี */
  | { type: 'continueEra' }
  | { type: 'viewKnown' }
  /** บรรทัดแนะนำครอบครัวตอนเริ่มชีวิตใหม่ (systems/origin.ts) */
  | { type: 'viewOpening' }
  | { type: 'planIntent'; targetId: string; kind: string }
  | { type: 'startIntent'; targetId: string; kind: string; approach: string }
  | { type: 'abandonIntent' }
  /** ผู้เล่นปิดหน้าผลของตัวเลือกแล้ว → เดินเวลาต่อ (ถ้าหยุดไว้เพราะ event) */
  | { type: 'resume' }
  /** ระหว่างมี event: ตัดสินใจครบแล้วให้เดินต่อเองไหม (ปุ่มหยุดตอน event เด้งถี่) */
  | { type: 'setResume'; on: boolean }
  /** ปุ่มหาคู่: ได้รายชื่อมาดูตัว / ปิดรายชื่อ (คนที่ไม่ได้เลือกห่างหายไป) / รับเป็นเมียน้อย */
  | { type: 'findMatches' }
  | { type: 'dropMatches'; keepId?: string }
  | { type: 'proposeMinorWife'; targetId: string }
  /** แม่เรือน/หัวเรือนเลือกการเลี้ยงดูทาส งานทาส ขยายเรือน และซื้อที่ดิน */
  | { type: 'setCare'; care: 'stingy' | 'normal' | 'generous' }
  | { type: 'setSlaveTask'; task: 'farm' | 'house' | 'guard' }
  | { type: 'expandHouse' }
  /** ดูแลเรือนปีละเท่าไร · ซ่อมใหญ่ ปลูกเรือนไม้แทนเรือนไม้ไผ่ หรือกลับไปปลูกที่เดิม (systems/house.ts) */
  | { type: 'setHouseCare'; care: HouseCare }
  | { type: 'home'; action: HomeAction }
  /** ปลูกเรือนแบบอื่นแทนหลังเดิม (systems/houseStyle.ts) */
  | { type: 'buildStyle'; style: HouseStyle }
  /** คนในเรือนและเรือนญาติ (systems/branching.ts) — id = หัวครอบครัว หรือ id เรือน (visit/help) */
  | { type: 'family'; act: 'build' | 'stay' | 'send' | 'keep' | 'leave' | 'visit' | 'help' | 'care'; id?: string; who?: string; tier?: number; land?: number }
  | { type: 'buyLand' }
  | { type: 'buySlave' }
  /** อาชีพนอกราชการ (null = เลิก) และเป้าหมายหลายปี — LivelihoodView */
  | { type: 'setOccupation'; occupation: string | null }
  | { type: 'startGoal'; goal: string }
  | { type: 'dropGoal' }
  | { type: 'freeSlave' }
  /** ฝึกวิชาประจำตัว 4 สาย และมรดกตระกูล 5 สาย */
  | { type: 'setFocus'; focus: 'martial' | 'diplomacy' | 'stewardship' | 'learning' | null }
  | { type: 'unlockPerk'; perkId: string }
  | { type: 'unlockLegacy'; trackId: 'court' | 'warrior' | 'wealth' | 'kin' | 'wisdom' }
  /** เมนูตัวละคร (⋯): สิ่งที่ทำกับคนนี้ได้ / ทำ */
  | { type: 'viewInteractions'; targetId: string }
  | { type: 'interact'; targetId: string; action: string; arg?: string }
  | { type: 'findSlaveConcubines' }
  | { type: 'takeSlaveConcubine'; targetId?: string };

export interface ReplyData {
  newGame: CharacterView;
  suggestName: string;
  load: CharacterView;
  save: SaveSlotInfo;
  listSaves: SaveSlotInfo[];
  deleteSave: null;
  play: ClockState;
  pause: ClockState;
  setSpeed: ClockState;
  /** next = ยังคุยกันอยู่ เรื่องเดิมจังหวะต่อไป (ยังไม่มีผลสรุป) */
  choose: { lines: string[]; result?: ChoiceResult; next?: EventView };
  viewPlayer: CharacterView;
  viewDynasty: DynastyView;
  viewPending: EventView[];
  viewTree: TreeView;
  viewCharacter: InspectView;
  viewEnding: EndingView;
  viewAchievements: AchievementView[];
  continueEra: ClockState;
  viewKnown: KnownPersonView[];
  viewOpening: string[];
  planIntent: IntentPlanView;
  startIntent: { lines: string[] };
  abandonIntent: { lines: string[] };
  resume: ClockState;
  setResume: ClockState;
  findMatches: MatchView;
  dropMatches: null;
  proposeMinorWife: EventView[];
  setCare: CharacterView;
  setSlaveTask: CharacterView;
  expandHouse: { line: string; player: CharacterView };
  setHouseCare: CharacterView;
  home: { line: string; player: CharacterView };
  buildStyle: { line: string; player: CharacterView };
  family: { line: string; player: CharacterView };
  buyLand: { line: string; player: CharacterView };
  buySlave: { line: string; player: CharacterView };
  setOccupation: { line: string; player: CharacterView };
  startGoal: { line: string; player: CharacterView };
  dropGoal: { line: string; player: CharacterView };
  freeSlave: { line: string; player: CharacterView };
  setFocus: { line: string; player: CharacterView };
  unlockPerk: { line: string; player: CharacterView };
  unlockLegacy: { line: string; dynasty: DynastyView; player: CharacterView };
  viewInteractions: InteractionView;
  interact: { lines: string[]; plan?: string; events?: EventView[]; page?: string };
  findSlaveConcubines: MatchView;
  takeSlaveConcubine: { lines: string[] };
}

export interface InteractionView {
  name: string;
  title: string;
  /** "ลูกชาย อายุ 11 ปี · อยู่เรือน" */
  about?: string;
  /** สิ่งที่กำลังทำตามที่ผู้ใหญ่จัดให้ และเรื่องที่เคยจัดให้ */
  current: string[];
  past: string[];
  groups: Array<{ id: string; title: string }>;
  pages: Array<{ id: string; title: string }>;
  actions: Array<{ id: string; label: string; problem?: string; hint?: string; arg?: string; group?: string; page?: string; opens?: string; head?: string; confirm?: string }>;
}

export interface MatchView {
  mode: 'court' | 'minor_wife' | 'slave_wife';
  people: Array<{ id: string; nodeId: string; name: string; age: number; detail: string; portraitTags: string[] }>;
}

/**
 * ผลของตัวเลือก — ส่งกลับทุกครั้งที่เลือก (ยกเว้นตอนเลือกผู้สืบตระกูล)
 * stop: ตัวเลือกเสี่ยงสำเร็จ/พลาด หรือความรู้สึกของใครเปลี่ยนมากพอ → ขึ้นหน้าผล เวลาหยุดอยู่จนผู้เล่นปิดหน้านี้แล้วส่ง resume
 * ไม่ stop: worker เดินต่อเอง หน้าจอสรุปสั้นๆ ที่มุม
 */
export interface ChoiceResult {
  title: string;
  did: string;
  stop: boolean;
  /** talk = คำตอบสุดท้ายของบทสนทนา ไม่ใช่สำเร็จหรือพลาด */
  outcome?: { text: string; failed: boolean; talk?: true };
  /** "บุญ +0.5" — good บอกสีว่าดีหรือร้ายสำหรับผู้เล่น */
  /** key: merit stress wealth favor prestige หรือ skill:<id> · word: เล่าเป็นคำ (ตัวเลขมีเฉพาะเงิน) */
  changes: Array<{ key: string; label: string; word: string; delta: string; good: boolean }>;
  /** ความรู้สึก −100..100 ก่อนและหลัง */
  relations: Array<{ who: string; word: string; before: number; after: number }>;
}

/** playing = เวลากำลังเดิน; ended = เกมจบ เล่นต่อไม่ได้ (endReason บอกว่าจบเพราะอะไร) */
export interface ClockState {
  playing: boolean;
  speed: number;
  maxSpeed: number;
  ended: boolean;
  /** หยุดเพราะ event อยู่ และตัดสินใจครบแล้วจะเดินต่อเอง — ผู้เล่นสั่งให้หยุดค้างไว้ได้ (setResume) */
  resumeAfter: boolean;
  /** era = ถึงปีจบของเรื่อง · extinct = ตระกูลสิ้นสาย */
  endReason?: EndReason;
}

export type EndReason = 'era' | 'extinct';

/** การ์ดสรุปสำหรับบันทึกเป็นรูป/แชร์ (src/card.ts วาด) */
export interface ChronicleCard {
  kicker: string;
  title: string;
  epithet: string;
  years: string;
  facts: Array<[string, string]>;
  highlights: string[];
  footer: string;
}

export interface AchievementView {
  id: string;
  name: string;
  desc: string;
  secret: boolean;
  /** ปีที่ปลดในเกมนี้ */
  year?: number;
}

/** หน้าแจ้งการตายของตัวละครผู้เล่น */
export interface DeathNotice {
  name: string;
  age: number;
  year: number;
  /** ป้ายสาเหตุ เช่น "ไข้ทรพิษ" "ชราภาพ" */
  cause: string;
  /** ถูกกวาดต้อนไป ไม่ใช่ตาย */
  taken?: true;
  /** ผู้สืบที่จะรับช่วงต่อโดยไม่ต้องเลือก (มีผู้สืบคนเดียว) */
  heir?: string;
  /** ตระกูลสิ้นสาย */
  extinct: boolean;
  epithet: string;
  card: ChronicleCard;
}

/** หน้าสรุปตอนจบ */
export interface EndingView {
  reason: EndReason;
  /** ถึงปีจบแล้วเล่นต่อได้ (มีสำรับเหตุการณ์สมมติ) — ปีที่จะไปถึงถ้ากดเล่นต่อ */
  continueTo?: number;
  title: string;
  text: string;
  facts: Array<[string, string]>;
  sections: Array<{ title: string; items: string[] }>;
  card: ChronicleCard;
}

export interface Request<T extends Command['type'] = Command['type']> {
  id: number;
  cmd: Extract<Command, { type: T }>;
}

export type Reply = { id: number; ok: true; data: unknown } | { id: number; ok: false; error: string };

export type Push =
  | { type: 'ready' }
  | { type: 'log'; year: number; lines: LogLine[]; heads: YearHead[] }
  /** solar: วันที่สุริยคติสำหรับผู้เล่น · lunar: วันจันทรคติแบบที่คนในเรื่องใช้ */
  | { type: 'progress'; day: number; head: YearHead; solar: string; lunar: string }
  /** ขึ้นปีใหม่: หัวของปีที่เพิ่งจบ (อายุ ณ สิ้นปี) */
  | { type: 'yearEnd'; head: YearHead }
  | { type: 'clock'; clock: ClockState }
  | { type: 'pendingEvent'; event: EventView }
  /** ผู้เล่นตาย — หน้าแจ้งสาเหตุขึ้นก่อนเลือกผู้สืบ (เวลาหยุดรอจนผู้เล่นรับทราบ) */
  | { type: 'playerDied'; notice: DeathNotice }
  /** ปลดความสำเร็จใหม่ — UI เด้งป้ายมุมจอ */
  | { type: 'achievement'; items: Array<{ id: string; name: string; desc: string }> }
  | { type: 'handover'; deceased: string; heir: string; lines: string[] }
  | { type: 'error'; message: string }; // ผิดพลาดที่ไม่ผูกกับ request ใด (เช่น โหลด content ไม่ได้, worker พัง)

export type WorkerMessage = { kind: 'reply'; reply: Reply } | { kind: 'push'; push: Push };

export interface LogLine {
  kind: LogKind;
  text: string;
  /** tag เลือกภาพจิตรกรรม (chronicle) แสดงเหนือบรรทัดนี้ */
  artTags?: string[];
  /** ปีที่เกิดเรื่อง (ไม่มี = ปีของ push) */
  year?: number;
  /** งานประจำปีที่ทำให้เองโดยไม่ถาม — บันทึกพับรวมไว้ · more: ผลของงานนั้น */
  routine?: boolean;
  more?: string[];
}

/** หัวปีในบันทึก */
export interface YearHead {
  year: number;
  age: number;
  /** คนที่เกิดและตายในปีนั้น (ทุกคนที่เกมรู้จัก ไม่เฉพาะคนในตระกูล) */
  born: number;
  died: number;
}

/** ผลหนึ่งชิ้นที่บอกก่อนเลือก */
export interface EventEffect {
  icon: 'merit' | 'mind' | 'money' | 'office' | 'talk' | 'wound' | 'ill' | 'death' | 'skill' | 'legacy' | 'war' | 'boat' | 'people' | 'city'
    | 'secret' | 'risk' | 'chain' | 'letter' | 'baby' | 'aim' | 'marry' | 'choice' | 'key';
  text: string;
  tone: 'good' | 'bad' | 'warn' | 'info';
  /** โอกาสเกิด (%) ที่ปัดแล้ว — ชิ้นที่มีช่องนี้แสดงเป็นบรรทัดความเสี่ยงของตัวเอง */
  chance?: number;
  /** ถ้าพลาดจะเจออะไร */
  fail?: EventEffect[];
  /** แถวสภาพของผู้เล่นที่อาจเปลี่ยน */
  row?: VitalRow['id'];
}

/** คนในเรื่อง — เฉพาะคนที่ข้อความเอ่ยชื่อแล้ว */
export interface EventCast { nodeId: string; name: string; tie: string; portraitTags: string[] }

export interface EventView {
  instanceId: string;
  title: string;
  text: string;
  /** note: เหตุผลที่ล็อก หรือคำเตือนว่าต้องฝืนใจ */
  /** nameInput: ตัวเลือกนี้ให้ผู้เล่นพิมพ์ชื่อ — default = ชื่อที่เสนอไว้ก่อน */
  options: Array<{
    id: string; text: string; locked: boolean; injected: boolean; note?: string;
    nameInput?: { default: string; label: string };
    /** ราคา/โอกาสของตัวเลือก (สินสอด ผู้ใหญ่จะยอมไหม) — คนละเรื่องกับ note ที่เป็นเรื่องในใจ */
    effects?: EventEffect[];
    /** effects เป็นบรรทัดเดียว */
    hint?: string;
  }>;
  cast?: EventCast[];
  /** บทสนทนาที่คุยกันไปแล้วอย่างน้อยหนึ่งจังหวะ: คำพูดก่อนหน้ากับสิ่งที่เราเลือก เรียงเก่าไปใหม่ (text = คำพูดล่าสุด) */
  past?: Array<{ told: string; did: string }>;
  /** ท่าทีของอีกฝ่ายตอนพูด */
  manner?: string;
  /** เหตุที่คนนี้พูดหรือไปได้แค่ไหน (systems/standing.ts) */
  footing?: string;
  triggered: string[]; // ปมที่ถูกกระตุ้น (สำหรับ UI แสดง "ใจสั่น...")
  /** tag สำหรับเลือกภาพฉากจากคลังภาพ (src/art/select.ts) — ไม่มี = ไม่แสดงภาพ */
  artTags?: string[];
}

/** เรือนที่ผู้เล่นอยู่: ขนาดเรือน ความจุ ที่นา บ่าวไพร่ รายรับรายจ่ายต่อเดือน และการจัดการ */
/** ครอบครัวย่อยในเรือนผู้เล่น (systems/branching.ts) */
export interface FamilyUnitView {
  id: string;
  nodeId: string;
  name: string;
  count: number;
  /** ใครบ้างที่จะไปด้วยกัน */
  people: string;
  /** จะแยกเมื่อไร หรือทำไมไม่แยก */
  note: string;
  worried?: string;
  leavingSoon: boolean;
  actions: Array<{ id: 'stay' | 'send' | 'keep'; label: string; hint: string; problem?: string }>;
  build?: { sizes: Array<{ tier: number; name: string; cost: number; hint: string; problem?: string }>; landMax: number; landNote: string };
}
export interface BranchHouseView {
  id: string;
  nodeId: string;
  name: string;
  note: string;
  visit: { hint: string; problem?: string };
  help: { hint: string; problem?: string };
}

export interface HouseholdView {
  families: FamilyUnitView[];
  branches: BranchHouseView[];
  /** เรือนที่เคยแยกออกไปแล้วขาดการติดต่อหรือไม่เหลือใคร */
  lostBranches: string[];
  /** เรือนแน่น: ใครเดือดร้อนและทำอะไรได้ */
  crowd?: string;
  /** ผู้เล่นที่ไม่ใช่หัวเรือนพาครอบครัวแยกไปเอง */
  leave?: { hint: string; warn?: string; problem?: string };
  /** ญาติสูงวัยที่ไม่มีคนวัยทำงานอยู่ด้วย และใครในเรือนเราไปอยู่ดูแลได้ */
  elders: Array<{ id: string; name: string; text: string; options: Array<{ who: string; label: string; hint: string; warn?: string }> }>;
  title: string;
  tier: number;
  /** เรือนเครื่องผูก */
  hut: boolean;
  /** ป้ายเลือกภาพตามแบบ ขนาด และสภาพเรือนวันนี้ */
  art: string;
  tierName: string;
  tierDesc: string;
  members: number;
  capacity: number;
  crowded: boolean;
  /** รายได้ของเรือนต่อปีเป็นคำ "เรือนนี้ได้ปีละ 2.3 ตำลึง" (ไม่นับรายได้จากราชการ) */
  net: string;
  landPlots: number;
  lines: string[];
  canManage: boolean;
  expand?: { nextName: string; nextCapacity: number; cost: number; canAfford: boolean; problem?: string };
  /** แบบนี้ใหญ่กว่านี้ไม่ได้แล้ว เพราะอะไร */
  full?: string;
  /** ระหว่างรอช่างเรือนหลังนี้จุคนได้น้อยลงจริง */
  buildSqueeze: boolean;
  /** แบบเรือนอื่นที่ปลูกแทนได้ในเมืองนี้ปีนี้ · notes = ข้อดีข้อเสียและคนจริงที่จะเห็น */
  styles: Array<{ id: HouseStyle; name: string; cost: number; hint: string; notes: Array<{ text: string; tone: 'good' | 'bad' | 'info' }>; problem?: string }>;
  /** คนที่เห็นเรือนที่เราเลือกปลูกแล้วว่าอย่างไร */
  eyes: string[];
  /** สภาพเรือน การดูแลประจำปี และงานใหญ่ที่ทำได้ */
  state: {
    label: string; tone: 'good' | 'info' | 'warn' | 'bad'; text: string; notes: string[];
    care?: { current: HouseCare; options: Array<{ id: HouseCare; label: string; note: string }> };
    acts: Array<{ id: HomeAction; label: string; hint: string; problem?: string }>;
  };
  /** yearly = เงินที่แปลงนี้จะเพิ่มให้ต่อปีตามแรงคนตอนนี้ · shared = ข้อความเมื่อต้องแบ่งข้าวให้คนอื่นทำ */
  buyLand?: { cost: number; canAfford: boolean; yearly: number; shared?: string };
  slaveActions?: { buyCost: number; canBuy: boolean; canFree: boolean };
  /** รับทาสหญิงในเรือนเป็นเมียน้อยได้ (หัวเรือนชาย มีทาส) */
  slaveConcubine?: boolean;
  care?: { current: 'stingy' | 'normal' | 'generous'; options: Array<{ id: 'stingy' | 'normal' | 'generous'; label: string; note: string }> };
  slaveTask?: { current: 'farm' | 'house' | 'guard'; options: Array<{ id: 'farm' | 'house' | 'guard'; label: string; note: string }> };
}

/** อาชีพ ราคาข้าว และเป้าหมายหลายปีของผู้เล่น (systems/livelihood.ts) */
export interface LivelihoodView {
  /** "ช่างทอง — ได้ปีละราว 9 ตำลึง" */
  current: string | null;
  rice: string;
  occupations: Array<{ id: string; label: string; hint: string; problem?: string; on: boolean }>;
  goal: { title: string; progress: number; yearsLeft: string; odds: number } | null;
  goals: Array<{ id: string; label: string; hint: string; problem?: string }>;
}

export interface SkillTrackView {
  id: 'martial' | 'diplomacy' | 'stewardship' | 'learning';
  name: string;
  focusLabel: string;
  focusDesc: string;
  focused: boolean;
  /** คนใกล้ชิดที่รู้วิชาสายนี้และช่วยแนะ (systems/learned.ts) */
  guide?: string;
  /** ความชำนาญในหลอด และราคาแต้มถัดไป */
  xp: number;
  price: number;
  /** แต้มที่เก็บไว้ */
  points: number;
  /** มีแต้มและมีวิชาที่เรียนได้เลย */
  canUnlock: boolean;
  /** ฝึกต่อแล้วยังได้แต้มที่ใช้ได้ (ไม่ = แต้มพอเรียนวิชาที่เหลือครบแล้ว) */
  canTrain: boolean;
  perks: PerkView[];
}

export interface PerkView {
  id: string;
  /** แถวและแขนงในผัง */
  tier: number;
  col: number;
  name: string;
  desc: string;
  state: 'owned' | 'open' | 'locked' | 'closed';
  /** วิชาในสายเดียวกันที่ต้องได้อย่างน้อยหนึ่งอย่างก่อน */
  needs: string[];
  /** วิชาจากสายอื่นที่ต้องได้ด้วย */
  also?: { name: string; track: string; owned: boolean };
  /** ทางแยก: เลือกอันนี้แล้วอันนั้นปิด */
  excludes?: string;
}

export interface SkillsView {
  canFocus: boolean;
  /** ค่าครูต่อเดือน (ตำลึง) */
  monthlyCost: number;
  /** มีเงินจ่ายค่าครูแต่ยังไม่ได้ฝึก (none) หรือฝึกสายที่เรียนต่อไม่ได้แล้ว (done) — หน้าจอเตือน */
  idle: 'none' | 'done' | null;
  currentFocus: 'martial' | 'diplomacy' | 'stewardship' | 'learning' | null;
  tracks: SkillTrackView[];
}

/** ป้ายสถานะตัวละคร — เช่น ป่วยหนัก, ตั้งครรภ์, แผลลึก, ใจหนัก */
export interface StatusBadge {
  label: string;
  tone: 'bad' | 'warn' | 'good' | 'info';
  /** เรื่องนี้มีในแถวสภาพ (vitals) แล้ว — แผงตัวละครไม่ต้องขึ้นป้ายซ้ำ */
  row?: 'body' | 'mind' | 'office';
}

/**
 * แถวสภาพของตัวละครผู้เล่น — คำนวณตอนส่ง ไม่เก็บในเซฟ
 * ค่าที่ซ่อนอยู่ (พื้นฐานร่างกาย ความสามารถมีลูก ตัวเลขความโปรดปราน) ห้ามมีผลหรือโผล่ที่นี่
 */
export interface VitalRow {
  id: 'body' | 'mind' | 'money' | 'office' | 'family' | 'aim';
  /** ชื่อแถว — เปลี่ยนตามวัย เช่น ราชการ / อาชีพ / ผู้ใหญ่ที่ดูแล */
  label: string;
  word: string;
  detail: string;
  tone: 'bad' | 'warn' | 'good' | 'info';
  /** ลำดับไว้เทียบว่าดีขึ้นหรือแย่ลง (มาก = ดี) — แถวที่ไม่มีค่านี้ไม่ขึ้นเครื่องหมาย "เพิ่งเปลี่ยน" */
  rank?: number;
  /** จุดบอกระดับ [ได้, เต็ม] — จำนวนเต็มเท่ากับจำนวนคำของแถวนั้น จึงไม่บอกละเอียดกว่าคำ */
  pips?: [number, number];
  /** แถวใจ: มีทางคลายใจให้เลือก (เปิดเมนูของตัวเอง) */
  ease?: true;
  /** แถวที่กำลังตั้งใจ: เปิดเมนูของตัวเองไปเรื่องบวช — คำบนปุ่ม */
  robe?: string;
  /** แถวครอบครัว: ญาติที่ยังอยู่ในเรือน — มีคนตายหรือย้ายออกเมื่อไร ห้ามบอกว่าดีขึ้น */
  here?: string[];
}

export interface EraSegment {
  /** ชื่อยุค; ยุคที่ยังไม่ถึงเป็น null */
  name: string | null;
  from: number;
  to: number;
  state: 'past' | 'now' | 'future';
}

/**
 * หมุดเหตุการณ์ใหญ่บนหลอดยุค (rules.json › history) — เหตุการณ์ที่ยังไม่ถึงไม่บอกชื่อและชนิด (กันสปอยล์ เช่น เสียกรุง)
 * pos = ตำแหน่งบนหลอดทั้งเส้น 0..100 (%)
 */
export interface EraPin {
  pos: number;
  /** ปีที่เกิด — หน้าจอใช้วางหมุดในช่องของยุค */
  year: number;
  /** ผ่านมาแล้ว: "ศึกเก้าทัพ พ.ศ. 2329" · ยังไม่ถึง: null */
  label: string | null;
  tone: 'bad' | 'warn' | null;
  state: 'past' | 'now' | 'future';
}

export interface CharacterView {
  name: string;
  nodeId: string; // เปิดหน้าดูตัวละคร/ผังตระกูลจากชื่อผู้เล่น
  age: number;
  year: number;
  head: YearHead;
  /** สิ่งที่จะทำได้เมื่อโตถึงวัย "อายุ 12 จะเลือกสายฝึกวิชาได้" — โตแล้วไม่มี */
  next: string | null;
  /** วันที่สุริยคติ / จันทรคติ ณ ตอนนี้ (แถบวันที่) */
  solar: string;
  lunar: string;
  estate: string;
  title: string | null;
  wealth: number;
  /** เงินที่ใช้ได้รวมเงินในเรือน (ผัว/เมีย พ่อแม่ที่เป็นหัวเรือน) — มากกว่า wealth เมื่อใช้เงินก้อนเดียวกับคนอื่น */
  purse: number;
  household?: HouseholdView;
  /** ผู้เล่นวัยทำงานเท่านั้น */
  livelihood?: LivelihoodView;
  skills: SkillsView;
  /** หกแถวสภาพ เรียงตามที่แสดง — ว่างเมื่อสิ้นชีวิตแล้ว */
  vitals: VitalRow[];
  /** ถูกกวาดต้อนไป ไม่ใช่ตาย */
  taken?: true;
  statuses: StatusBadge[];
  /** สภาวะบ้านเมืองที่กำลังดำเนินอยู่ (ศึก ข้าวยาก โรคระบาด) — คำนวณจากปีปัจจุบัน ไม่เก็บใน state */
  conditions: StatusBadge[];
  /** หลอดยุคสมัย 2288–2489 — ยุคที่ยังไม่ถึงซ่อนชื่อไว้ (ไม่สปอยล์) คำนวณจากปี ไม่เก็บใน state */
  eraBar: EraSegment[];
  eraPins: EraPin[];
  /** บรรทัดใต้หลอด: เหตุการณ์ล่าสุด และเหลืออีกกี่ครั้งก่อนสิ้นเรื่อง (อ่านได้บนมือถือที่ไม่มี hover) */
  eraNote: string | null;
  traits: string[];
  scars: string[];
  wounds: string[];
  capabilities: Record<string, number>;
  /** ชีวิตประจำวันตอนนี้ — เปลี่ยนตามความตั้งใจที่ทำอยู่ (ไปช่วยงานบ้านคนอื่น = ไม่ได้อยู่ช่วยบ้าน) */
  lifestyle: string;
  intent: IntentStatusView | null;
  /** หมั้น วันนัดแต่ง ค่าน้ำนมที่ค้าง ช่วยงานบ้านพ่อตาแม่ยาย */
  marriage: string[];
  /** ตำแหน่งราชการ (ไม่มี = null) */
  office: string | null;
  /** ฝีมืองานบ้าน: "งานครัว 23 (หัดได้ 4 ขั้น)" */
  craftSkills: string[];
  /** tag สำหรับเลือกภาพตัวละคร (portrait) */
  portraitTags?: string[];
}

/** คนในแผง "คนที่รู้จัก" — ญาติที่ยังมีชีวิต และคนนอกตระกูลที่ผู้เล่นรู้จัก */
export interface KnownPersonView {
  id: string;
  nodeId: string; // กดชื่อแล้วเปิดหน้าดูตัวละคร
  name: string;
  age: number;
  /** พ่อ แม่ พี่ชาย ภรรยา ลูกสาว / เพื่อนสนิท คนรู้จัก */
  tie: string;
  /** หัวข้อหน้าต่างสิ่งที่ทำกับคนนี้ได้ ใช้เป็นคำบนปุ่ม */
  actLabel: string;
  kin: boolean;
  /** อยู่เรือนเดียวกับผู้เล่นไหม (ใช้แยกหมวดคนในเรือน vs ญาติต่างเรือน) */
  inHousehold: boolean;
  /** ป้ายสถานะปัจจุบัน: ป่วย ท้อง แผลลึก ใจหนัก ฯลฯ */
  statuses: StatusBadge[];
  /** "ลูกสาวบ้านช่างทอง · ต่างตำบล · ยังไม่ออกเรือน" */
  detail: string;
  /** สิ่งที่ตั้งใจทำกับคนนี้ได้ (กดแล้วเปิดหน้าเลือกวิธี) */
  actions: Array<{ kind: string; label: string }>;
  /** มีวิธีผูกมิตรที่ทำได้เลย (เงิน อายุ และระยะทางถึง) */
  canBefriend?: boolean;
  /** เป็นเป้าของความตั้งใจที่ทำอยู่ */
  focus: boolean;
  /** ใช้เลือกหน้าวงกลมบนการ์ด */
  portraitTags: string[];
  /** คำบอกความรู้สึกที่คนนี้มีต่อผู้เล่น — เป็นคำเท่านั้น ไม่ส่งตัวเลข · เด็กเล็กไม่มี */
  feeling: string | null;
  /** ต้องดูแลตอนนี้ (เกณฑ์เดียวกับแถวครอบครัว) */
  care: { why: string; bad: boolean; mind?: true } | null;
  /** "หนักใจเรื่องเงินในเรือน" — เฉพาะญาติที่มีเรื่องในใจขึ้นไป */
  worry?: string | null;
}

export interface OddsFactorView {
  label: string;
  /** เปอร์เซ็นต์ (บวก/ลบ) */
  value: number;
}

export interface IntentPlanView {
  kind: string;
  targetId: string;
  title: string;
  text: string;
  /** ความตั้งใจเดิมที่จะถูกยกเลิกถ้าเริ่มอันนี้ */
  replaces?: string;
  approaches: Array<{
    id: string;
    label: string;
    odds: number;
    months: number;
    factors: OddsFactorView[];
    /** ชีวิตประจำวันจะเปลี่ยนอย่างไร */
    lifestyle: string;
    unavailable?: string;
  }>;
}

export interface IntentStatusView {
  title: string;
  approach: string;
  progress: number;
  monthsLeft: number;
  odds: number;
  factors: OddsFactorView[];
}

export interface LegacyTrackView {
  id: 'court' | 'warrior' | 'wealth' | 'kin' | 'wisdom';
  name: string;
  desc: string;
  level: number;
  canUnlock: boolean;
  steps: Array<{ tier: number; name: string; desc: string; unlocked: boolean }>;
}

/** ที่มาของบารมีตระกูล — แตะเลขบารมีแล้วเห็น */
export interface FameView {
  /** "+1.1" · ไม่มีอะไรเปลี่ยนปีนี้ = null */
  year: string | null;
  thisYear: FameLine[];
  /** ญาติที่ครองตำแหน่งอยู่ และแต้มต่อปี */
  kin: FameLine[];
  kinNote: string;
  /** ปีที่เริ่มนับยอดรุ่นนี้ */
  since: number | null;
  sums: FameLine[];
  /** เรื่องก่อนปีนี้ ใหม่สุดก่อน */
  past: FameLine[];
  decay: string;
}
export interface FameLine { text: string; amount: string; tone: 'good' | 'bad' | 'info' }

export interface DynastyView {
  name: string;
  /** นามสกุลที่จดแล้ว (หลัง 2456) */
  surname?: string;
  prestige: number;
  fame: FameView;
  isHead: boolean;
  nextLegacyCost: number;
  legacies: LegacyTrackView[];
  taboos: string[];
  /** เฉพาะฉบับ "ที่เล่ากัน" — ความจริงต้องค้นพบผ่าน gameplay; artTags เลือกภาพตำนาน (chronicle) */
  legends: Array<{ text: string; artTags: string[] }>;
  livingMembers: number;
  familyNodes: number;
}

export interface SaveSlotInfo {
  slot: string;
  savedAt: number;
  year: number;
  playerName: string;
  /** เซฟเก่าไม่มี */
  playerAge?: number;
  dynastyName: string;
  bytes: number;
  schemaVersion: number;
}

/** ผังตระกูลแบบแบน — UI ประกอบเป็นต้นไม้เอง (เริ่มจาก founder) */
export interface TreeView {
  dynastyName: string;
  founderNodeId: string;
  headNodeId: string;
  playerNodeId: string | null;
  nodes: TreeNodeView[];
  branches: Array<{ rootNodeId: string; label: string; memberCount: number; generations: number }>;
}

export interface TreeNodeView {
  id: string;
  name: string;
  sex: 'm' | 'f';
  birthYear: number;
  deathYear: number | null;
  alive: boolean;
  /** ตัวละครถูก prune แล้ว เหลือแต่ชื่อในผัง */
  pruned: boolean;
  /** แยกไปอยู่ที่อื่นทั้งที่ยังมีชีวิต (ญาติห่างไกล) — ไม่ได้ตาย */
  drifted: boolean;
  /** คู่ครองคนนอก (ไม่มีพ่อแม่ในผัง) */
  marriedIn: boolean;
  parentage: string | null; // null = ภรรยาเอก/ไม่ต้องบอก
  fatherId: string | null;
  motherId: string | null;
  spouseIds: string[];
  childIds: string[];
  /** หัวเรือนญาติที่แยกออกไป — ปีที่แยก */
  ownHouse?: number;
}

/** หน้าดูตัวละครแบบละเอียด (ใช้ debug ระบบ) — คนที่ถูก prune มีแค่ส่วน summary */
export interface InspectView {
  nodeId: string;
  name: string;
  sex: 'm' | 'f';
  lifespan: string;
  status: string; // ยังมีชีวิต / ถึงแก่กรรม (สาเหตุ) / เหลือแต่ชื่อ
  statuses: StatusBadge[];
  facts: Array<[string, string]>;
  sections: Array<{ title: string; items: string[] }>;
  /** ตัวละครที่ยังอยู่ในฉาก — เปิดเมนู ⋯ ได้ (ไม่มี = เหลือแต่ชื่อในผัง) */
  characterId?: string;
  /** คำบนปุ่มเปิดเมนูของคนนี้ */
  actLabel?: string;
  /** ชื่อญาติใน facts ที่กดเปิดดูต่อได้ — key คือหัวข้อของ fact */
  links?: Record<string, Array<{ name: string; nodeId: string }>>;
  /** tag สำหรับเลือกภาพตัวละคร (portrait) */
  portraitTags?: string[];
}
