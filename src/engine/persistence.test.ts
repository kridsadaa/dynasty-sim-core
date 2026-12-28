// npm test — ทางที่ save/load ล้มได้ ซึ่งเดิมตรวจด้วยการอ่านโค้ดเท่านั้น (fake-indexeddb แทน IndexedDB ของเบราว์เซอร์)
// ลำดับ test มีผล: persistence.ts cache การเปิด DB ไว้ทั้งโมดูล → test "แท็บอื่น block" ต้องรันก่อนเปิด DB ครั้งแรก
import { IDBFactory } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { yearStartDay } from '../core/calendar';
import type { Character, GameState, Household } from '../core/types';
import { emptyState } from '../systems/factory';
import { CURRENT_SCHEMA, deleteSlot, listSlots, loadState, saveState } from './persistence';

const info = { year: 2290, playerName: 'ทดสอบ', dynastyName: 'ตระกูลทดสอบ' };

function stateWith(name: string): GameState {
  const s = emptyState(7);
  s.characters['chr_1' as Character['id']] = { name } as Character;
  return s;
}

test('แท็บอื่น block การเปิด DB → reject พร้อมข้อความ และครั้งถัดไปลองเปิดใหม่ได้', async () => {
  const real = globalThis.indexedDB;
  globalThis.indexedDB = {
    open: () => {
      const r = {} as IDBOpenDBRequest;
      queueMicrotask(() => r.onblocked?.(new Event('blocked') as IDBVersionChangeEvent));
      return r;
    },
  } as unknown as IDBFactory;
  await assert.rejects(saveState('a', { state: stateWith('ก'), pending: [] }, info), /แท็บอื่น/);
  globalThis.indexedDB = real;
  await saveState('a', { state: stateWith('ก'), pending: [] }, info);
  await deleteSlot('a');
});

test('เซฟแล้วโหลดได้ state และ event ที่รออยู่ครบ', async () => {
  const pending = [{ defId: 'childhood.kitchen_cut' }] as never[];
  await saveState('round', { state: stateWith('ทอง'), pending }, info);
  const got = await loadState('round');
  assert.equal(got?.state.characters['chr_1' as Character['id']]?.name, 'ทอง');
  assert.deepEqual(got?.pending, pending);
  assert.deepEqual((await listSlots()).map((s) => s.slot), ['round']);
  await deleteSlot('round');
  assert.equal(await loadState('round'), null);
});

test('put ล้มกลาง transaction (DataCloneError) → abort ทั้งก้อน เซฟเดิมในช่องนั้นไม่หาย', async () => {
  await saveState('keep', { state: stateWith('เดิม'), pending: [] }, info);
  const bad = stateWith('ใหม่');
  (bad.characters['chr_1' as Character['id']] as unknown as Record<string, unknown>).fn = () => 1;
  await assert.rejects(saveState('keep', { state: bad, pending: [] }, info));
  const got = await loadState('keep');
  assert.equal(got?.state.characters['chr_1' as Character['id']]?.name, 'เดิม');
  await deleteSlot('keep');
});

test('ลบช่อง "a" ไม่กินเซฟของช่องที่ชื่อขึ้นต้นเหมือนกัน', async () => {
  await saveState('a', { state: stateWith('ก'), pending: [] }, info);
  await saveState('ab', { state: stateWith('ข'), pending: [] }, info);
  await deleteSlot('a');
  assert.equal((await loadState('ab'))?.state.characters['chr_1' as Character['id']]?.name, 'ข');
  await deleteSlot('ab');
});

test('ชื่อช่องว่างหรือมี ":" ถูกปฏิเสธ', async () => {
  await assert.rejects(saveState('', { state: stateWith('ก'), pending: [] }, info), /ชื่อช่องเซฟ/);
  await assert.rejects(loadState('a:b'), /ชื่อช่องเซฟ/);
});

test('เซฟจาก schema ที่ใหม่กว่าเกม → โหลดไม่ได้ (ไม่เดาแปลงย้อน)', async () => {
  const s = stateWith('ก');
  s.meta.schemaVersion = 999;
  await saveState('future', { state: s, pending: [] }, info);
  await assert.rejects(loadState('future'), /เวอร์ชันใหม่กว่า/);
  await deleteSlot('future');
});

test('เซฟ schema 2 (เรือนไม่มีที่ตั้ง) → ทุกเรือนอยู่เมืองหลวงของวันที่เซฟ', async () => {
  for (const [year, day, want] of [[2290, 0, 'ayutthaya'], [2309, 364, 'ayutthaya'], [2310, 0, 'thonburi'], [2325, 119, 'thonburi'], [2325, 120, 'bangkok'], [2362, 364, 'bangkok'], [2363, 30, 'bangkok'], [2399, 0, 'bangkok']] as const) {
    const s = stateWith('ก');
    s.meta.schemaVersion = 2;
    s.meta.day = yearStartDay(2280, year) + day;
    for (const id of ['hh_1', 'hh_2']) s.households[id as Household['id']] = { id, memberIds: [], rules: [] } as unknown as Household;
    await saveState('old', { state: s, pending: [] }, info);
    const got = (await loadState('old'))!.state;
    assert.equal(got.meta.schemaVersion, CURRENT_SCHEMA);
    assert.equal(got.meta.day, s.meta.day);
    assert.equal(got.meta.pastEpidemic, year === 2363 ? 'history:cholera_2363' : undefined);
    assert.deepEqual(Object.values(got.households).map((h) => h.placeId), [want, want], `${year}/${day}`);
  }
  assert.equal(emptyState(1).meta.schemaVersion, CURRENT_SCHEMA); // factory.ts ต้องขึ้นเลขตาม
  await deleteSlot('old');
});

test('เซฟ schema 4 ที่จบเรื่อง 2400 เดินต่อได้ถึงสิ้นปี 2489 · ที่กดเล่นต่อไกลกว่านั้นคงปีเดิม', async () => {
  for (const [had, want] of [[2400, 2490], [undefined, 2490], [2485, 2490], [2600, 2600]] as const) {
    const s = stateWith('ก');
    s.meta.schemaVersion = 4;
    if (had === undefined) delete s.meta.endYear;
    else s.meta.endYear = had;
    await saveState('old4', { state: s, pending: [] }, info);
    assert.equal((await loadState('old4'))!.state.meta.endYear, want);
  }
  await deleteSlot('old4');
});

test('เซฟ schema 7: หลอดวิชาที่เต็มแล้วเป็นแต้มเก็บไว้ ที่ยังไม่เต็มและวิชาที่เรียนแล้วอยู่ครบ', async () => {
  const s = emptyState(7);
  s.meta.schemaVersion = 7;
  const id = 'chr_x' as Character['id'];
  s.characters[id] = { id, name: 'ก', birthDay: 0, deathDay: null, perks: ['martial_1', 'martial_2'], skillXp: { martial: 100, learning: 62.4 } } as unknown as Character;
  await saveState('old7', { state: s, pending: [] }, info);
  const got = (await loadState('old7'))!.state;
  assert.equal(got.meta.schemaVersion, CURRENT_SCHEMA);
  const ch = got.characters[id]!;
  assert.deepEqual([ch.perks, ch.skillPoints, ch.skillXp], [['martial_1', 'martial_2'], { martial: 1 }, { martial: 0, learning: 62.4 }]);
  // โหลดซ้ำไม่แปลงซ้ำ
  ch.skillXp!.martial = 120;
  await saveState('old7', { state: got, pending: [] }, info);
  assert.deepEqual((await loadState('old7'))!.state.characters[id]!.skillPoints, { martial: 1 });
  await deleteSlot('old7');
});

test('เซฟ schema 8: นาที่เกินแรงคนได้ข้อตกลงเดิมไว้ก่อน นาน้อยไม่มีอะไรเปลี่ยน เงินและความหนักใจเท่าเดิม', async () => {
  const id = 'chr_x' as Character['id'];
  const load = async (land: number, schema = 8) => {
    const s = emptyState(8);
    s.meta.schemaVersion = schema;
    s.characters[id] = { id, name: 'ก', birthDay: 0, deathDay: null, stress: 0.5, social: { wealth: 3000 } } as unknown as Character;
    s.households['hh_x' as Household['id']] = { id: 'hh_x', headId: id, memberIds: [id], land } as unknown as Household;
    await saveState('old8', { state: s, pending: [] }, info);
    const got = (await loadState('old8'))!.state;
    await deleteSlot('old8');
    assert.equal(got.meta.schemaVersion, CURRENT_SCHEMA);
    assert.deepEqual([got.characters[id]!.social.wealth, got.characters[id]!.stress], [3000, 0.5]);
    return got.households['hh_x' as Household['id']]!.oldDealPlots;
  };
  assert.deepEqual([await load(15), await load(4), await load(3), await load(1)], [12, 1, undefined, undefined]);
  assert.equal(await load(15, CURRENT_SCHEMA), undefined, 'เซฟรุ่นใหม่ไม่ได้สิทธิ์นี้');
});

test('เซฟ schema 6: คนที่เกินร้อยอยู่แล้วใช้กฎความตายเดิมจนตาย · คนอื่นไม่ได้ และเซฟรุ่นใหม่ไม่ได้เพิ่ม', async () => {
  const day = yearStartDay(2280, 2430) + 100;
  const born = (age: number, more = 0) => yearStartDay(2280, 2430 - age) + 100 + more;
  const make = (schema: number) => {
    const s = emptyState(7);
    s.meta.schemaVersion = schema;
    s.meta.day = day;
    const add = (id: string, birthDay: number, deathDay: number | null = null) => {
      s.characters[id as Character['id']] = { id, name: id, birthDay, deathDay } as Character;
    };
    add('old', born(133));
    add('kin101', born(101, -5));
    add('almost101', born(101, 5));
    add('young', born(40));
    add('dead', born(120), day - 10);
    return s;
  };
  const exempt = (s: GameState) => Object.values(s.characters).filter((c) => c.centuryExempt).map((c) => c.id as string).sort();
  await saveState('old6', { state: make(6), pending: [] }, info);
  const got = (await loadState('old6'))!.state;
  assert.equal(got.meta.schemaVersion, CURRENT_SCHEMA);
  assert.deepEqual(exempt(got), ['kin101', 'old']);
  // เซฟซ้ำแล้วโหลดใหม่: ของเดิมยังอยู่ คนที่เพิ่งเกินร้อยหลังอัปเดตไม่ได้ข้อยกเว้น
  got.meta.day += 400;
  await saveState('old6', { state: got, pending: [] }, info);
  assert.deepEqual(exempt((await loadState('old6'))!.state), ['kin101', 'old']);
  await saveState('old6', { state: make(CURRENT_SCHEMA), pending: [] }, info);
  assert.deepEqual(exempt((await loadState('old6'))!.state), []);
  await deleteSlot('old6');
});
