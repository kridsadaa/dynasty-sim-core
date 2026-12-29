import { DAYS_PER_YEAR, fullYears, solarDate, yearStartDay } from '../core/calendar';
import type { GameState, SkillTrackId } from '../core/types';
import type { PendingEventSnapshot } from '../systems/events';
import type { SaveSlotInfo } from './protocol';
import { fillLooks } from '../systems/looks';

// ============================================================================
// IndexedDB persistence (ใช้ได้ใน Dedicated Worker โดยตรง)
//
// DB "dynasty-sim"
//   slots  : keyPath 'slot' → SaveSlotInfo (สำหรับหน้า Load โดยไม่ต้องอ่านเซฟทั้งก้อน)
//   tables : key `${slot}:${table}` → Record<id, entity> ของตารางนั้น
//            key `${slot}:pending` → PendingEventSnapshot[] (event ที่รอผู้เล่น — ไม่ใช่ส่วนของ GameState)
//
// - เขียนทุกตารางใน transaction เดียว → atomic: ปิดแท็บกลางคันไม่มีวันได้เซฟครึ่งๆ กลางๆ
// - เก็บเป็น structured clone ตรงๆ (ไม่ JSON.stringify) → เร็วและไม่มี parse cost ตอนโหลด
// - 1 ตาราง = 1 record: ต่อยอดเป็น dirty-table save ได้ (เขียนเฉพาะตารางที่เปลี่ยน)
// ============================================================================

const DB_NAME = 'dynasty-sim';
const DB_VERSION = 1;
export const CURRENT_SCHEMA = 12;

type TableName = Exclude<keyof GameState, 'meta'>;
const TABLES: TableName[] = [
  'characters', 'bodyParts', 'wounds', 'memories', 'traits', 'households',
  'familyNodes', 'dynasties', 'legends', 'items', 'relations', 'eventLog', 'intents',
];

/** migration[v] แปลง state จาก schema v → v+1 */
const migrations: Record<number, (s: GameState) => void> = {
  // ปี 360 วัน → วันจริงตามปฏิทิน (core/calendar.ts): ทุกฟิลด์ที่เป็นวันยืดตามสัดส่วน ปีที่ n ยังตรงกับปีที่ n
  1: (s) => scaleDays(s, DAYS_PER_YEAR / 360),
  // เรือนมีที่ตั้ง (systems/places.ts): เรือนเดิมทุกเรือนอยู่เมืองหลวงของวันที่เซฟ — วันที่ตรึงไว้ตามเนื้อหาตอนเปลี่ยน schema
  2: (s) => {
    const since = (year: number, day: number) => s.meta.day >= yearStartDay(2280, year) + day;
    const placeId = since(2325, 120) ? 'bangkok' : since(2310, 0) ? 'thonburi' : 'ayutthaya';
    for (const hh of Object.values(s.households)) hh.placeId = placeId;
    // ไข้ป่วง 2363 เดิมลงวันที่ 1 ม.ค. ตอนนี้ลามตั้งแต่ปลายเดือนเมษายน — เซฟที่อยู่กลางปี 2363 ผ่านมาแล้ว ต้องไม่โดนซ้ำ
    if (since(2363, 0) && !since(2364, 0)) s.meta.pastEpidemic = 'history:cholera_2363';
  },
  // ไข้ป่วง 2392 ก็ลามตามแผนที่แล้ว (เดิมลงทั้งแผ่นดิน 1 ม.ค.) — เซฟกลางปี 2392 ผ่านมาแล้ว ต้องไม่โดนซ้ำ
  3: (s) => {
    const since = (year: number) => s.meta.day >= yearStartDay(2280, year);
    if (since(2392) && !since(2393)) s.meta.pastEpidemic = 'history:cholera_2392';
  },
  // เรื่องอิงประวัติศาสตร์ยาวถึงสิ้นปี 2484 (เดิมจบ 1 ม.ค. 2400) — เซฟที่ค้างอยู่หน้าจบเดินต่อได้เลย · ที่กดเล่นต่อไปไกลกว่านั้นแล้วคงปีเดิม
  4: (s) => {
    s.meta.endYear = Math.max(s.meta.endYear ?? 2400, 2485);
  },
  // เรื่องยาวต่อถึงสิ้นปี 2489 (สิ้นรัชกาลที่ 8)
  5: (s) => {
    s.meta.endYear = Math.max(s.meta.endYear ?? 2485, 2490);
  },
  // ความเสี่ยงตายมีพื้นตั้งแต่อายุร้อย (balance.mortality.centuryFrom) — คนที่เกินร้อยอยู่แล้วในเซฟใช้กฎเดิมจนตาย ไม่ให้การอัปเดตฆ่าตัวละคร
  6: (s) => {
    for (const ch of Object.values(s.characters)) {
      if (ch.deathDay === null && fullYears(2280, ch.birthDay, s.meta.day) > 100) ch.centuryExempt = true;
    }
  },
  // ความชำนาญเต็มหลอดแล้วเป็นแต้มเก็บไว้ (systems/skillxp.ts): หลอดเก่าที่เต็ม 100 = แต้มที่ได้แล้ว ที่ยังไม่เต็มเก็บไว้เท่าเดิม
  //  ราคาแต้มถัดไปนับจากวิชาที่เรียนแล้วเอง จึงไม่ต้องจดอะไรเพิ่ม
  7: (s) => {
    for (const ch of Object.values(s.characters)) {
      for (const [track, xp] of Object.entries(ch.skillXp ?? {}) as Array<[SkillTrackId, number]>) {
        if (xp < 100) continue;
        ch.skillPoints = { ...ch.skillPoints, [track]: 1 };
        ch.skillXp = { ...ch.skillXp, [track]: xp - 100 };
      }
    }
  },
  // ที่นาเกินแรงคนได้แค่ส่วนแบ่ง (systems/servants.ts landHands) — นาที่ซื้อไว้แล้วยังได้เต็มอยู่ก่อน แล้วเปลี่ยนปีละแปลง
  8: (s) => {
    for (const hh of Object.values(s.households)) if ((hh.land ?? 0) > 3) hh.oldDealPlots = hh.land! - 3;
  },
  // เรือนที่คนล้นมาก่อน (systems/branching.ts): ผลของเรือนแน่นคงเดิมจนกว่าคนจะพอดีเรือน — คนทยอยแยกออกเองปีละไม่กี่ครอบครัว
  // ความจุตามขนาดเรือน ณ วันเปลี่ยน schema (ไม่นับวิชาและมรดกที่เพิ่มที่ เรือนที่ไม่แน่นจริงรอบปีแรกลบป้ายให้เอง)
  9: (s) => {
    for (const hh of Object.values(s.households)) {
      const living = hh.memberIds.filter((id) => s.characters[id]?.deathDay === null).length;
      if (living > ([8, 12, 17, 24][(hh.tier ?? 1) - 1] ?? 24)) hh.oldCrowd = true;
    }
  },
  // เรื่องคู่ครองทุกอย่างเริ่มที่อายุ 18 (core/ctx.ts WED_AGE): คู่ที่แต่งไปแล้วยังเป็นคู่กัน วันนัดแต่งเลื่อนเองใน tickMarriage
  //  การเกี้ยวเลิกเองใน tickIntents · ครรภ์ของคนที่ยังไม่ถึงวัยตัดออก · บันทึกการเลี้ยงดู (systems/raising.ts) เริ่มว่าง ไม่แต่งย้อนหลัง
  //  เรื่องเกี้ยวหรือเที่ยวด้วยกันที่ค้างรอคำตอบและมีคนอายุไม่ถึง 18 ตัดทิ้ง (โหลดแล้วไม่มี instance = ไม่ขึ้นหน้าจอ — events.ts restoreEvent)
  10: (s) => {
    const young = (id: string | undefined) => { const c = id ? s.characters[id as keyof typeof s.characters] : undefined; return !!c && fullYears(2280, c.birthDay, s.meta.day) < 18; };
    for (const e of Object.values(s.eventLog)) {
      if (e.optionId !== null || !/^(festival|outing|intent\.court)\./.test(e.defId)) continue;
      const others = ['stranger', 'beloved', 'target'].map((r) => e.bindings[r]).filter(Boolean);
      if (others.length && [e.bindings['actor'], ...others].some(young)) delete s.eventLog[e.id];
    }
    for (const ch of Object.values(s.characters)) {
      if (!ch.pregnancy || fullYears(2280, ch.birthDay, s.meta.day) >= 18) continue;
      delete ch.pregnancy;
      delete ch.pregnantUntilDay;
    }
  },
  // 11→12 (0.23.0): เรือนมีสภาพ (systems/house.ts) — ทุกหลังเป็นเรือนไม้ใช้งานปกติ ขนาดเดิม ไม่ย้อนเอาเรือนที่ควรเสียตอนกรุงแตกไปจากเซฟเก่า
  11: (s) => {
    const year = solarDate(2280, s.meta.day).year;
    for (const hh of Object.values(s.households)) hh.house ??= { style: 'thai', wear: 0.3, at: year, since: year };
  },
};

/** ชื่อฟิลด์ที่เก็บ Day ใน GameState (ดู core/types.ts) */
const DAY_KEYS = new Set([
  'day', 'birthDay', 'deathDay', 'marriedDay', 'moveOutDay', 'weddingDay', 'untilDay', 'sinceDay', 'dueDay',
  'deathGraceUntil', 'askAfter', 'startDay', 'inflictedDay', 'stageSinceDay', 'acquiredDay', 'lastTriggeredDay',
]);

function scaleDays(node: unknown, k: number): void {
  if (!node || typeof node !== 'object') return;
  for (const [key, v] of Object.entries(node as Record<string, unknown>)) {
    if (typeof v === 'number' && DAY_KEYS.has(key)) (node as Record<string, unknown>)[key] = Math.round(v * k);
    else scaleDays(v, k);
  }
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    let blocked = false;
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('slots')) db.createObjectStore('slots', { keyPath: 'slot' });
      if (!db.objectStoreNames.contains('tables')) db.createObjectStore('tables');
    };
    r.onsuccess = () => {
      const db = r.result;
      if (blocked) return db.close(); // reject ไปแล้ว — การเปิดที่สำเร็จทีหลังไม่มีใครถือ ต้องปิดทิ้ง
      // แท็บอื่น (เวอร์ชันใหม่) ขออัปเกรด DB → ปิดของเราเพื่อไม่ขวาง แล้วเปิดใหม่ครั้งหน้า
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    r.onerror = () => reject(r.error);
    // แท็บเก่ายังเปิด DB เวอร์ชันเดิมค้างอยู่ → อัปเกรดไม่ได้ (ไม่งั้น save/load ค้างเงียบ)
    r.onblocked = () => {
      blocked = true;
      reject(new Error('ฐานข้อมูลเซฟถูกแท็บอื่นของเกมใช้อยู่ — ปิดแท็บอื่นแล้วลองใหม่'));
    };
  }).catch((err) => {
    dbPromise = null; // ไม่ cache ความล้มเหลว → ลองเปิดใหม่ได้
    throw err;
  });
  return dbPromise;
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
  });

const result = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

/** ':' เป็นตัวคั่น key — ถ้ายอมให้ชื่อ slot มี ':' ช่วงของ slot "a" จะกินเซฟของ "a:b" ด้วย */
function checkSlot(slot: string): void {
  if (!slot || slot.includes(':')) throw new Error(`ชื่อช่องเซฟไม่ถูกต้อง: "${slot}" (ห้ามว่างหรือมี ':')`);
}

const slotRange = (slot: string) => IDBKeyRange.bound(`${slot}:`, `${slot}:￿`);

export interface SavedGame {
  state: GameState;
  pending: PendingEventSnapshot[]; // event ที่รอผู้เล่นตัดสินใจ ณ ตอนเซฟ
}

export async function saveState(
  slot: string, { state, pending }: SavedGame, info: Pick<SaveSlotInfo, 'year' | 'playerName' | 'playerAge' | 'dynastyName'>,
): Promise<SaveSlotInfo> {
  checkSlot(slot);
  const full: SaveSlotInfo = {
    ...info,
    slot,
    savedAt: Date.now(),
    bytes: new Blob([JSON.stringify(state)]).size, // ขนาดโดยประมาณ แสดงใน UI
    schemaVersion: state.meta.schemaVersion,
  };
  const db = await openDb();
  const tx = db.transaction(['slots', 'tables'], 'readwrite');
  const committed = done(tx);
  try {
    const tables = tx.objectStore('tables');
    tables.delete(slotRange(slot));
    tables.put(state.meta, `${slot}:meta`);
    for (const t of TABLES) tables.put(state[t], `${slot}:${t}`);
    tables.put(pending, `${slot}:pending`);
    tx.objectStore('slots').put(full);
  } catch (err) {
    // put โยน error แบบ sync ได้ (เช่น DataCloneError) — ต้อง abort เอง ไม่งั้น delete + put ที่ผ่านแล้วจะ commit
    tx.abort();
    committed.catch(() => {});
    throw err;
  }
  await committed;
  return full;
}

export async function loadState(slot: string): Promise<SavedGame | null> {
  checkSlot(slot);
  const db = await openDb();
  const tx = db.transaction('tables', 'readonly');
  const store = tx.objectStore('tables');
  const meta = await result(store.get(`${slot}:meta`) as IDBRequest<GameState['meta'] | undefined>);
  if (!meta) return null;
  const state = { meta } as GameState;
  const [pending, ...parts] = await Promise.all([
    result(store.get(`${slot}:pending`) as IDBRequest<PendingEventSnapshot[] | undefined>),
    ...TABLES.map((t) => result(store.get(`${slot}:${t}`))),
  ]);
  TABLES.forEach((t, i) => ((state as unknown as Record<string, unknown>)[t] = parts[i] ?? {}));
  migrate(state);
  fillLooks(state);
  return { state, pending: pending ?? [] };
}

export async function listSlots(): Promise<SaveSlotInfo[]> {
  const db = await openDb();
  const all = await result(db.transaction('slots', 'readonly').objectStore('slots').getAll() as IDBRequest<SaveSlotInfo[]>);
  return all.sort((a, b) => b.savedAt - a.savedAt);
}

export async function deleteSlot(slot: string): Promise<void> {
  checkSlot(slot);
  const db = await openDb();
  const tx = db.transaction(['slots', 'tables'], 'readwrite');
  tx.objectStore('tables').delete(slotRange(slot));
  tx.objectStore('slots').delete(slot);
  await done(tx);
}

export function migrate(state: GameState): void {
  let v = state.meta.schemaVersion;
  if (v > CURRENT_SCHEMA) throw new Error(`เซฟมาจากเวอร์ชันใหม่กว่า (schema ${v})`);
  while (v < CURRENT_SCHEMA) {
    const step = migrations[v];
    if (!step) throw new Error(`ไม่มี migration จาก schema ${v}`);
    step(state);
    state.meta.schemaVersion = ++v;
  }
}
