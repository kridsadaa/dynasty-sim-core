// เรื่องคู่ครองเริ่มที่อายุ 18 ทั้งสองฝ่าย (core/ctx.ts WED_AGE): แต่งงาน หมั้น เกี้ยว รับเมีย หนีตาม ค้างเรือน ตั้งครรภ์ ฉากหนุ่มสาว
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ageOf, grown, grownDay, isAlive, makeCtx, WED_AGE, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { Character, ContentDB } from '../core/types';
import { migrate } from '../engine/persistence';
import { loadContent } from '../simcompetent';
import { chooseOption, prepareEvent, prepareFollowUp, type PreparedEvent } from './events';
import { setRelation, spawnLocal } from './acquaintance';
import { emptyState, marry, spawnCharacter, wed } from './factory';
import { heirCandidates, performHandover } from './handover';
import { startIntent, targetProblem, tickIntents } from './intent';
import { interactionsFor } from './interactions';
import { applyMarriageStep, tickMarriage } from './marriage';
import { matchProblem, minorWifeProposal } from './matchmaking';
import { bootstrapScenario } from './scenario';
import { takeMinorWife } from './wives';
import { advanceDay } from './world';

/** เหตุการณ์เรื่องคู่ และ role ที่เป็นคู่ในเรื่องนั้น */
const COUPLE: Array<[RegExp, string[]]> = [
  [/^intent\.court\./, ['actor', 'target']],
  [/^slavewife\./, ['actor', 'spouse']],
  [/^marriage\./, ['actor', 'target', 'spouse', 'other']],
  [/^marriage2478\./, ['actor', 'spouse', 'other']],
  [/^family\.arranged_match$/, ['actor', 'target']],
  [/^family\.child_wedding$/, ['child', 'spouse']],
  [/^family\.newborn$/, ['actor', 'spouse']],
  [/^dark\.affair/, ['actor', 'target', 'spouse']],
  [/^outing\.lotus/, ['actor', 'stranger']],
  [/^festival\./, ['stranger', 'beloved']],
];

/** สภาพของโลกวันนี้และเหตุการณ์ที่ขึ้น — คืนสิ่งที่ผิดกฎ */
function minorsIn(ctx: Ctx, prepared: PreparedEvent[]): string[] {
  const S = ctx.state;
  const bad: string[] = [];
  const say = (what: string, ...ids: Array<string | undefined>) => {
    const people = ids.map((id) => (id ? S.characters[id] : undefined)).filter((c): c is Character => !!c);
    if (!grown(ctx, ...people)) bad.push(`${yearOf(ctx, S.meta.day)} ${what}: ${people.map((c) => `${c.name} ${ageOf(ctx, c)}`).join(' / ')}`);
  };
  for (const r of Object.values(S.relations)) if (r.kind === 'spouse' && r.sinceDay === S.meta.day) say('แต่งงาน', r.from, r.to);
  for (const c of Object.values(S.characters)) {
    if (!isAlive(c)) continue;
    if (c.pregnancy) say('ตั้งครรภ์', c.id, c.pregnancy.memberId, c.pregnancy.partnerId);
    if (c.eloped) say('หนีตาม', c.id, c.eloped.withId);
    if (c.local?.wed && c.local && !grown(ctx, c)) bad.push(`คนนอกออกเรือนอายุ ${ageOf(ctx, c)}`);
    const to = c.betrothal && S.characters[c.betrothal.toId];
    if (c.betrothal && to && c.betrothal.weddingDay < grownDay(ctx, c, to)) bad.push(`นัดแต่งก่อนอายุ 18: ${c.name}`);
  }
  for (const i of Object.values(S.intents)) if (ctx.content.intents[i.kind]?.target === 'court') say('เกี้ยว', i.actorId, i.targetId);
  for (const p of prepared) for (const [re, roles] of COUPLE) if (re.test(p.def.id)) say(p.def.id, ...roles.map((r) => p.instance.bindings[r]));
  return bad;
}

/** เล่นแบบสุ่มทุกตัวเลือก เกี้ยวและหาคู่ทุกครั้งที่ปุ่มเปิด */
function live(content: ContentDB, seed: number, years: number) {
  const ctx = makeCtx(emptyState(seed * 104729), content);
  bootstrapScenario(ctx);
  const S = ctx.state;
  const bad = new Set<string>();
  const saw = { wed: 0, born: 0, court: 0 };
  const end = yearStart(ctx, yearOf(ctx, S.meta.day) + years);
  while (S.meta.day < end) {
    const me = S.characters[S.meta.playerCharacterId]!;
    if (isAlive(me) && S.meta.day % 60 === 7) {
      for (const c of Object.values(S.characters)) {
        if (!c.local || !interactionsFor(ctx, me, c).some((a) => a.id === 'court' && !a.problem)) continue;
        try { startIntent(ctx, 'court', me, c, 'visit'); saw.court++; } catch { /* ไกลเกินไป */ }
        break;
      }
    }
    for (const sig of advanceDay(ctx)) {
      if (sig.type === 'event') {
        for (let p: PreparedEvent | null = sig.prepared; p;) {
          for (const b of minorsIn(ctx, [p])) bad.add(b);
          if (p.def.id === 'family.newborn') saw.born++;
          const o = ctx.rng.pick(p.options.filter((x) => !p!.locked.has(x.id)));
          if (!o) break;
          p = prepareFollowUp(ctx, p, chooseOption(ctx, p, o.id));
          for (const b of minorsIn(ctx, [])) bad.add(b);
        }
      } else if (sig.type === 'playerDied') {
        const dead = S.characters[S.meta.playerCharacterId]!;
        if (!heirCandidates(ctx, dead).length) return { bad, saw };
        performHandover(ctx, dead.id);
      }
    }
    for (const b of minorsIn(ctx, [])) bad.add(b);
    saw.wed += Object.values(S.relations).filter((r) => r.kind === 'spouse' && r.sinceDay === S.meta.day).length;
  }
  return { bad, saw };
}

/** ตั้งตัวเลขในเนื้อหาให้ต่ำทุกตัว — ด่านในโค้ดต้องกันได้เองโดยไม่พึ่งตัวเลข */
function lowered(): ContentDB {
  const c = structuredClone(loadContent());
  c.balance.world.marriageAge = { f: [13, 17], m: [14, 18] };
  c.balance.wives.wifeAge = [13, 17];
  c.balance.festivals.peerAge = [12, 25];
  c.balance.chores.outingAge = [12, 20];
  c.intents.court!.minAge = 12;
  return c;
}

test('ตัวเลขในเนื้อหาไม่มีเรื่องคู่ที่เริ่มก่อน 18', () => {
  const c = loadContent();
  const B = c.balance;
  for (const n of [B.world.marriageAge.f[0], B.world.marriageAge.m[0], B.wives.wifeAge[0], B.wives.age[0], B.festivals.peerAge[0], B.chores.outingAge[0], c.intents.court!.minAge]) {
    assert.ok(n >= WED_AGE, `อายุ ${n}`);
  }
});

test('เล่นสุ่ม 10 เกม 60 ปี: ไม่มีคนอายุต่ำกว่า 18 ในการแต่ง หมั้น เกี้ยว หนีตาม ตั้งครรภ์ หรือฉากหนุ่มสาว', () => {
  const c = loadContent();
  const total = { wed: 0, born: 0, court: 0 };
  for (let s = 1; s <= 10; s++) {
    const { bad, saw } = live(c, s, 60);
    assert.deepEqual([...bad].slice(0, 5), [], `seed ${s}`);
    for (const k of ['wed', 'born', 'court'] as const) total[k] += saw[k];
  }
  assert.ok(total.wed > 20 && total.born > 5 && total.court > 20, JSON.stringify(total)); // มีเรื่องให้ตรวจจริง
});

test('ตั้งตัวเลขให้ต่ำทุกตัวแล้ว ด่านในโค้ดยังกันได้เอง', () => {
  const c = lowered();
  for (let s = 11; s <= 14; s++) assert.deepEqual([...live(c, s, 45).bad].slice(0, 5), [], `seed ${s}`);
});

function pair(meAge: number, otherAge: number, sex: 'm' | 'f' = 'm') {
  const ctx = makeCtx(emptyState(3), lowered());
  const me = bootstrapScenario(ctx);
  me.sex = sex;
  ctx.state.meta.day = yearStart(ctx, 2340) + 40;
  me.birthDay = ctx.state.meta.day - Math.round(meAge * 365.25) - 5;
  me.social.wealth = 900;
  const other = spawnLocal(ctx, me, { sex: sex === 'm' ? 'f' : 'm', age: otherAge, distance: 'near', single: true });
  setRelation(ctx, me.id, other.id, 'acquaintance', 0.9);
  return { ctx, me, other };
}

test('แต่ละทางปิดเมื่อฝ่ายใดฝ่ายหนึ่งอายุ 17 และเปิดเมื่อครบ 18 ทั้งคู่', () => {
  for (const sex of ['m', 'f'] as const) for (const [a, b, ok] of [[17, 18, false], [18, 17, false], [18, 18, true]] as const) {
    const { ctx, me, other } = pair(a, b, sex);
    const def = ctx.content.intents.court!;
    assert.equal(targetProblem(ctx, def, me, other) === null, ok, `เกี้ยว ${sex} ${a}/${b}`);
    for (const step of ['betroth', 'elope'] as const) {
      const t = pair(a, b, sex);
      applyMarriageStep(t.ctx, step, t.me, t.other);
      assert.equal(!!(step === 'betroth' ? t.me.betrothal : t.me.eloped), ok, `${step} ${sex} ${a}/${b}`);
    }
    wed(ctx, me, other);
    assert.equal(Object.values(ctx.state.relations).some((r) => r.kind === 'spouse' && r.from === me.id), ok, `wed ${sex} ${a}/${b}`);
  }
  const young = pair(17, 20);
  assert.deepEqual(matchProblem(young.ctx, young.me), { problem: 'ยังไม่ถึงวัยออกเรือน' });
  const minor = pair(40, 17);
  assert.equal(takeMinorWife(minor.ctx, minor.me, minor.other), '');
  assert.ok(minor.other.local, 'ยังเป็นคนนอก');
  // เลือกจากรายชื่อที่ถามหามา: อายุ 17 ถูกปฏิเสธเพราะอายุ ไม่ใช่เพราะเรื่องอื่น
  const wife = pair(40, 35);
  wed(wife.ctx, wife.me, wife.other);
  const pick = (age: number) => minorWifeProposal(wife.ctx, wife.me, spawnLocal(wife.ctx, wife.me, { sex: 'f', age, distance: 'near', single: true }));
  assert.throws(() => pick(17), /ยังเด็ก/);
  assert.equal(pick(20).def.id, 'marriage.minor_wife');
});

test('คู่ที่แต่งก่อน 18 ในเซฟเก่ายังเป็นคู่กัน แต่ไม่มีค้างเรือน ไม่ตั้งครรภ์ และไม่ถูกชวนไปงานแบบคู่รัก', () => {
  const { ctx, me } = pair(22, 20);
  const S = ctx.state;
  const wife = spawnCharacter(ctx, { name: 'จันทร์', sex: 'f', birthYear: 2340 - 15, estate: 'noble', dynastyId: null, householdId: me.householdId });
  marry(ctx, me, wife, S.meta.day - 800);
  me.marriedDay = S.meta.day - 800;
  wife.pregnancy = { memberId: me.id, partnerId: wife.id, dueDay: S.meta.day + 50 };
  wife.pregnantUntilDay = S.meta.day + 50;
  S.meta.schemaVersion = 10;
  migrate(S);
  assert.equal(wife.pregnancy, undefined);
  assert.equal(wife.pregnantUntilDay, undefined);
  assert.ok(S.familyNodes[me.familyNodeId]!.spouseIds.includes(wife.familyNodeId), 'ยังเป็นคู่กัน');
  assert.ok(!interactionsFor(ctx, me, wife).some((a) => a.id === 'visit'));
  const until = grownDay(ctx, wife);
  while (S.meta.day < until - 1) {
    for (const sig of advanceDay(ctx)) if (sig.type === 'event') {
      assert.notEqual(sig.prepared.instance.bindings.beloved, wife.id);
      const o = sig.prepared.options.find((x) => !sig.prepared.locked.has(x.id));
      if (o) chooseOption(ctx, sig.prepared, o.id);
    }
    if (!isAlive(wife) || !isAlive(me)) return;
    assert.equal(wife.pregnancy, undefined);
  }
  S.meta.day = until;
  assert.ok(interactionsFor(ctx, me, wife).some((a) => a.id === 'visit'));
});

test('หมั้นและเกี้ยวค้างจากเซฟเก่า: วันแต่งเลื่อนไปจนครบ 18 ทั้งคู่ การเกี้ยวเลิกเอง', () => {
  const { ctx, me, other } = pair(16, 16);
  me.betrothal = { toId: other.id, weddingDay: ctx.state.meta.day - 1, sinsot: 5 };
  assert.deepEqual(tickMarriage(ctx).events, []);
  assert.equal(me.betrothal.weddingDay, grownDay(ctx, me, other));
  const c = pair(20, 16);
  const S = c.ctx.state;
  S.intents.x = { id: 'x', kind: 'court', actorId: c.me.id, targetId: c.other.id, approach: 'visit', startDay: S.meta.day, months: 10, progress: 0.95, bonus: 0 } as never;
  assert.deepEqual(tickIntents(c.ctx).events, []);
  assert.equal(S.intents.x, undefined);
});

test('event แต่งลูกที่ค้างอยู่ไม่แต่งคนที่ยังไม่ถึง 18', () => {
  const { ctx, me, other } = pair(40, 20, 'f');
  const kid = spawnCharacter(ctx, { name: 'พุ่ม', sex: 'f', birthYear: 2340 - 16, estate: 'noble', mother: me, householdId: me.householdId });
  const p = prepareEvent(ctx, 'family.child_wedding', { actor: me.id, child: kid.id, spouse: other.id });
  chooseOption(ctx, p, 'bless');
  assert.equal(ctx.state.familyNodes[kid.familyNodeId]!.spouseIds.length, 0);
});
