// worker ตัวจริงใน node: หลังเลือกแล้วเวลาเดินต่อ/หยุดรอ และการแจ้งตายมาถูกจังหวะ ทั้งครั้งที่ขึ้นหน้าผลและไม่ขึ้น
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { buildContentDB } from '../content';
import { makeCtx } from '../core/ctx';
import { prepareEvent, snapshotEvent, type PreparedEvent } from '../systems/events';
import { emptyState, joinHousehold, spawnCharacter } from '../systems/factory';
import { spawnLocal } from '../systems/acquaintance';
import { bootstrapScenario } from '../systems/scenario';
import { saveState } from './persistence';
import type { ClockState, Command, Push, ReplyData, WorkerMessage } from './protocol';

const load = (f: string) => JSON.parse(readFileSync(`public/content/${f}`, 'utf8'));
const pushes: Push[] = [];
const waiting = new Map<number, (m: { ok: boolean; data?: unknown; error?: string }) => void>();
const scope = globalThis as unknown as { self: { postMessage: (m: WorkerMessage) => void; onmessage: ((e: { data: unknown }) => void) | null } };
scope.self = {
  postMessage: (m) => (m.kind === 'push' ? void pushes.push(m.push) : waiting.get(m.reply.id)?.(m.reply as { ok: boolean })),
  onmessage: null,
};
globalThis.fetch = (async (url: string) => ({ ok: true, json: async () => load(String(url).replace('content/', '')) })) as unknown as typeof fetch;

let nextId = 1;
async function send<T extends keyof ReplyData>(cmd: Extract<Command, { type: T }>): Promise<ReplyData[T]> {
  const id = nextId++;
  const r = await new Promise<{ ok: boolean; data?: unknown; error?: string }>((done) => {
    waiting.set(id, done);
    scope.self.onmessage!({ data: { id, cmd } });
  });
  if (!r.ok) throw new Error(r.error);
  return r.data as ReplyData[T];
}

const content = buildContentDB({
  names: load('names.json'), tags: load('tags.json'), anatomy: load('anatomy.json'), traitKinds: load('traitKinds.json'),
  events: load('events.json'), rules: load('rules.json'), intents: load('intents.json'), offices: load('offices.json'),
  chores: load('chores.json'), balance: load('balance.json'), places: load('places.json'),
});

type Opt = PreparedEvent['options'][number];
/** เซฟที่มีเรื่องรออยู่หนึ่งเรื่อง ตัวเลือกเดียว แล้วโหลดเข้า worker โดยเปิด "เดินต่อหลังเลือก" ไว้ */
async function waitingOn(effects: unknown[], risk?: unknown): Promise<string> {
  await import('./engine.worker');
  const ctx = makeCtx(emptyState(7919), content);
  const me = bootstrapScenario(ctx);
  const p = prepareEvent(ctx, 'festival.temple_fair', { actor: me.id });
  const option = { ...p.options[0]!, id: 'go', effects, risk } as unknown as Opt;
  const snap = { ...snapshotEvent(p), options: [option], locked: [], resist: [], extraEffects: [] } as unknown as ReturnType<typeof snapshotEvent>;
  await saveState('t', { state: ctx.state, pending: [snap] }, { year: 2288, playerName: 'ก', dynastyName: 'ก' });
  await send({ type: 'load', slot: 't' });
  await send({ type: 'setResume', on: true });
  pushes.length = 0;
  return p.instance.id;
}
const died = () => pushes.filter((p) => p.type === 'playerDied').length;
const running = () => pushes.flatMap((p) => (p.type === 'clock' ? [p.clock] : [])).at(-1)?.playing ?? false;
const KILL = { op: 'kill', role: 'actor', cause: 'situation:drowning', allowKin: true };
const FAIL = (effects: unknown[]) => ({ base: 5, hintKey: 'risk.box_lose', fail: { textKey: 'outcome.box.lose', effects } });
after(() => send({ type: 'pause' }));

test('ไม่ขึ้นหน้าผล: ได้ผลกลับมาและเวลาเดินต่อเองทันที', async () => {
  const id = await waitingOn([{ op: 'merit', role: 'actor', delta: 1 }]);
  const r = await send({ type: 'choose', instanceId: id, optionId: 'go' });
  assert.equal(r.result!.stop, false);
  assert.deepEqual(r.result!.changes.map((c) => [c.key, c.word]), [['merit', 'ได้บุญ']]);
  assert.equal(running(), true);
  assert.equal(((await send({ type: 'pause' })) as ClockState).playing, false);
});

test('ไม่ขึ้นหน้าผล แต่สั่งหยุดหลังเลือกไว้: เวลาไม่เดิน', async () => {
  const id = await waitingOn([{ op: 'merit', role: 'actor', delta: 1 }]);
  await send({ type: 'setResume', on: false });
  await send({ type: 'choose', instanceId: id, optionId: 'go' });
  assert.equal(running(), false);
});

test('ขึ้นหน้าผล: เวลารอจนส่ง resume', async () => {
  const id = await waitingOn([], FAIL([{ op: 'stress', role: 'actor', delta: 0.03 }]));
  const r = await send({ type: 'choose', instanceId: id, optionId: 'go' });
  assert.equal(r.result!.stop, true);
  assert.equal(running(), false);
  assert.equal(((await send({ type: 'resume' })) as ClockState).playing, true);
  await send({ type: 'pause' });
});

test('ตายจากตัวเลือกที่ขึ้นหน้าผล: แจ้งการตายครั้งเดียว หลัง resume', async () => {
  const id = await waitingOn([], FAIL([KILL]));
  const r = await send({ type: 'choose', instanceId: id, optionId: 'go' });
  assert.equal(r.result!.stop, true);
  assert.equal(died(), 0, 'ต้องอ่านหน้าผลก่อน');
  await send({ type: 'resume' });
  assert.equal(died(), 1);
  assert.equal(running(), false, 'หน้าแจ้งการตายยังเปิดอยู่ เวลาต้องรอ');
  await send({ type: 'resume' });
  assert.equal(died(), 1);
  assert.equal(running(), true, 'ปิดหน้าแจ้งแล้ว ทายาทคนเดียวเล่นต่อเลย');
  await send({ type: 'pause' });
});

test('ตายจากตัวเลือกที่ไม่ขึ้นหน้าผล: แจ้งการตายทันทีและเวลาไม่เดิน', async () => {
  const id = await waitingOn([KILL]);
  const r = await send({ type: 'choose', instanceId: id, optionId: 'go' });
  assert.equal(r.result!.stop, false);
  assert.equal(died(), 1);
  assert.equal(running(), false);
});

test('เริ่มเกมใหม่ใช้หน้าที่ผู้เล่นเลือก ไม่เลือกก็ตาม seed และไม่รับหน้าที่ไม่มี', async () => {
  await import('./engine.worker');
  const look = async (cmd: { seed: number; look?: number }) => (await send({ type: 'newGame', heroName: 'ทดสอบ', ...cmd })).portraitTags!.find((t) => t.startsWith('look:'));
  for (let l = 0; l < 5; l++) assert.equal(await look({ seed: 42, look: l }), `look:${l}`);
  const bySeed = new Set<string | undefined>();
  for (let seed = 1; seed <= 12; seed++) bySeed.add(await look({ seed }));
  assert.ok(bySeed.size > 1);
  for (const bad of [5, -1, 1.5]) await assert.rejects(look({ seed: 42, look: bad }));
});

test('หน้าต่างลูกหลานผ่าน worker: ปุ่มที่บอกว่าทำได้ทำได้จริง เปิดหน้าหมั้นต่อหลังถามหา และขึ้นว่ากำลังทำอยู่', async () => {
  await import('./engine.worker');
  const ctx = makeCtx(emptyState(7919), content);
  const me = bootstrapScenario(ctx);
  me.birthDay = ctx.state.meta.day - 45 * 366;
  me.social.wealth = 500;
  me.skills = { literacy: 70 };
  const kid = spawnCharacter(ctx, { name: 'ก', sex: 'f', birthYear: 2288 - 17, father: me, estate: 'noble' });
  joinHousehold(ctx, kid, ctx.state.households[me.householdId!]!);
  await saveState('t', { state: ctx.state, pending: [] }, { year: 2288, playerName: 'ก', dynastyName: 'ก' });
  await send({ type: 'load', slot: 't' });
  const look = () => send({ type: 'viewInteractions', targetId: kid.id });
  const v = await look();
  assert.match(v.title, /^ดูแล/);
  const learn = v.actions.find((a) => a.id === 'raise_skill' && a.arg!.startsWith('literacy') && !a.problem)!;
  assert.deepEqual((await send({ type: 'interact', targetId: kid.id, action: 'raise_search' })).page, 'promise');
  const offer = (await look()).actions.find((a) => a.id === 'raise_promise')!;
  await send({ type: 'interact', targetId: kid.id, action: offer.id, arg: offer.arg! });
  await send({ type: 'interact', targetId: kid.id, action: learn.id, arg: learn.arg! });
  assert.equal((await look()).current.length, 2);
  await assert.rejects(send({ type: 'interact', targetId: kid.id, action: learn.id, arg: learn.arg! }));
});

test('บทสนทนาผ่าน worker: เลือกแล้วได้จังหวะถัดไปแทนผล โหลดกลางเรื่องได้หน้าเดิม และเวลาไม่เดินจนคุยจบ', async () => {
  await import('./engine.worker');
  const ctx = makeCtx(emptyState(7919), content);
  const me = bootstrapScenario(ctx);
  me.birthDay = ctx.state.meta.day - 20 * 366;
  const other = spawnLocal(ctx, me, { sex: me.sex === 'm' ? 'f' : 'm', age: 20, distance: 'near', single: true });
  const p = prepareEvent(ctx, me.sex === 'm' ? 'outing.lotus_m' : 'outing.lotus_f', { actor: me.id, stranger: other.id });
  ctx.state.meta.rngState = ctx.rng.state;
  await saveState('t', { state: ctx.state, pending: [snapshotEvent(p)] }, { year: 2288, playerName: 'ก', dynastyName: 'ก' });
  await send({ type: 'load', slot: 't' });
  await send({ type: 'setResume', on: true });
  pushes.length = 0;
  const first = p.options.find((o) => o.talk)!;
  const r = await send({ type: 'choose', instanceId: p.instance.id, optionId: first.id });
  assert.ok(r.next && !r.result, 'คุยต่อ ไม่ใช่หน้าผล');
  assert.equal(r.next.instanceId, p.instance.id);
  assert.equal(r.next.past!.length, 1);
  assert.equal(running(), false);
  await assert.rejects(send({ type: 'choose', instanceId: p.instance.id, optionId: first.id }), 'กดข้อเดิมของจังหวะก่อนซ้ำไม่ได้');
  await send({ type: 'save', slot: 't2' } as never);
  await send({ type: 'load', slot: 't2' });
  const last = r.next.options.find((o) => !o.locked && ['lead', 'ferry', 'tow', 'dry_off'].includes(o.id))!;
  const end = await send({ type: 'choose', instanceId: p.instance.id, optionId: last.id });
  assert.ok(end.result && !end.next);
  assert.ok(end.result.outcome, 'ตอนจบมีคำตอบของเขาให้อ่าน');
});
