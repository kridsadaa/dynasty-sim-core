import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildContentDB } from '../content';
import { makeCtx, yearOf, type Ctx } from '../core/ctx';
import { dynastyView, intentPlanView, knownView, playerView } from '../engine/views';
import { familyCommand } from '../systems/branching';
import { chooseOption } from '../systems/events';
import { homeAct } from '../systems/house';
import { emptyState } from '../systems/factory';
import { heirCandidates, performHandover } from '../systems/handover';
import { buyHouseholdLand, expandHousehold } from '../systems/servants';
import { startIntent } from '../systems/intent';
import { startGoal } from '../systems/livelihood';
import { bootstrapScenario } from '../systems/scenario';
import { setSkillFocus, unlockDynastyLegacy, unlockPerk } from '../systems/skills';
import { advanceDay } from '../systems/world';
import { doable, snoozed, type DoItem, type DoState } from './actions';
import { splitTerms, TERMS, termsIn } from './glossary';

const load = (f: string) => JSON.parse(readFileSync(`public/content/${f}`, 'utf8'));
const text = load('text.th.json') as Record<string, string>;
const content = buildContentDB({
  names: load('names.json'), tags: load('tags.json'), anatomy: load('anatomy.json'), traitKinds: load('traitKinds.json'),
  events: load('events.json'), rules: load('rules.json'), intents: load('intents.json'), offices: load('offices.json'),
  chores: load('chores.json'), balance: load('balance.json'), places: load('places.json'),
});
const hero = (c: Ctx) => c.state.characters[c.state.meta.playerCharacterId]!;
const view = (c: Ctx): DoState => ({ player: playerView(c, text), dynasty: dynastyView(c), known: knownView(c, text) });

/** ทำสิ่งที่ปุ่มพาไปทำจริง — ทำไม่ได้จะโยน error */
function perform(c: Ctx, item: DoItem, v: DoState): void {
  const me = hero(c);
  if (item.id === 'train') return void setSkillFocus(c, me, v.player.skills.tracks.find((t) => t.canTrain)!.id);
  if (item.id === 'perk') return void unlockPerk(me, v.player.skills.tracks.find((t) => t.canUnlock)!.perks.find((p) => p.state === 'open')!.id);
  if (item.id === 'legacy') return void unlockDynastyLegacy(c, me, v.dynasty!.legacies.find((l) => l.canUnlock)!.id);
  if (item.id === 'plant') return void homeAct(c, me, 'board');
  if (item.id === 'mend') return void homeAct(c, me, v.player.household!.state.acts.find((a) => !a.problem)!.id);
  if (item.id === 'care') { const e = v.player.household!.elders[0]!; return void familyCommand(c, me, { act: 'care', id: e.id, who: e.options[0]!.who }); }
  const fam = v.player.household?.families.filter((f) => f.build && !f.build.sizes[0]!.problem) ?? [];
  if (item.id === 'branch') return void familyCommand(c, me, { act: 'build', id: fam.find((f) => f.leavingSoon)!.id });
  if (item.id === 'crowded' && !v.player.household!.expand?.canAfford) return void familyCommand(c, me, { act: 'build', id: fam[0]!.id });
  if (item.id === 'crowded') return void expandHousehold(c, me);
  if (item.id === 'buy') return void (item.icon === 'rice' ? buyHouseholdLand(c, me) : expandHousehold(c, me));
  if (item.page === 'house') return void startGoal(c, me, v.player.livelihood!.goals.find((g) => !g.problem)!.id);
  const who = v.known.find((k) => k.canBefriend)!;
  const way = intentPlanView(c, text, who.id, 'befriend').approaches.find((a) => !a.unavailable);
  assert.ok(way, `${who.name}: ไม่มีวิธีผูกมิตรที่ทำได้`);
  startIntent(c, 'befriend', me, c.state.characters[who.id as typeof me.id]!, way.id);
}

test('ทุกปุ่มใน "ทำได้ตอนนี้" ทำได้จริง ตลอดหลายชีวิต', () => {
  const done = new Map<string, number>();
  for (const seed of [3, 4, 5, 6]) {
    const c = makeCtx(emptyState(seed * 7919), content);
    bootstrapScenario(c);
    for (let day = 0; yearOf(c, c.state.meta.day) < 2380; day++) {
      let dead = false;
      for (const s of advanceDay(c)) {
        if (s.type === 'playerDied') {
          if (!heirCandidates(c, hero(c)).length) { dead = true; break; }
          performHandover(c, hero(c).id);
        } else if (s.type === 'event') {
          const o = s.prepared.options.find((x) => !s.prepared.locked.has(x.id));
          if (o) chooseOption(c, s.prepared, o.id);
          if (hero(c).deathDay !== null) {
            if (!heirCandidates(c, hero(c)).length) { dead = true; break; }
            performHandover(c, hero(c).id);
          }
        }
      }
      if (dead) break;
      if (day % 150) continue;
      const items = doable(view(c));
      assert.equal(new Set(items.map((i) => i.id)).size, items.length);
      // ทำทีละเรื่องสลับกันไป เรื่องแรกอาจใช้เงินที่เรื่องถัดไปต้องใช้ จึงดูใหม่หลังทำทุกครั้ง
      const item = items[day / 150 % Math.max(1, items.length)];
      if (!item) continue;
      perform(c, item, view(c));
      done.set(item.id, (done.get(item.id) ?? 0) + 1);
    }
  }
  for (const id of ['train', 'perk', 'legacy', 'aim', 'buy']) assert.ok(done.get(id), `ไม่เคยเจอ ${id}: ${JSON.stringify([...done])}`);
});

test('วัย 7 ขวบ: ไม่มีอะไรให้ซื้อหรือเรียน และบอกว่าต่อไปทำอะไรได้', () => {
  const c = makeCtx(emptyState(7919), content);
  bootstrapScenario(c);
  const v = view(c);
  assert.ok(doable(v).every((i) => i.id === 'aim' && i.page === 'known'));
  assert.equal(v.player.next, 'อายุ 12 จะเลือกสายฝึกวิชาได้');
});

test('"ไว้ก่อน" เงียบ 3 ปีเฉพาะคนนั้นและเรื่องนั้น', () => {
  const s = { train: { id: 'a', year: 2300 } };
  assert.ok(snoozed(s, 'train', { id: 'a', year: 2302 }));
  assert.ok(!snoozed(s, 'train', { id: 'a', year: 2303 }));
  assert.ok(!snoozed(s, 'train', { id: 'b', year: 2301 }));
  assert.ok(!snoozed(s, 'train', { id: 'a', year: 2299 }));
  assert.ok(!snoozed(s, 'perk', { id: 'a', year: 2301 }));
});

test('ศัพท์เก่าทุกคำมีที่มาใน lore และคำที่ซ้อนกันไม่ขึ้นซ้ำ', () => {
  const lore = ['social', 'event', 'health', 'vocab', 'ritual', 'kinship', 'psyche', 'material'].flatMap((f) => (JSON.parse(readFileSync(`lore/entries/${f}.json`, 'utf8')) as Array<{ id: string }>).map((e) => e.id));
  for (const id of TERMS.flatMap((t) => t.from)) assert.ok(lore.includes(id), id);
  assert.deepEqual(termsIn('ไพร่หลวงไปเข้าเวร เสีย 2 ตำลึง').map((t) => t.word), ['ไพร่หลวง', 'เข้าเวร']);
  assert.deepEqual(termsIn('ไม่มีคำเก่า พาไพร่พลไป'), []);
  // คำสีฟ้าในเนื้อเรื่อง: ต่อกลับแล้วได้ข้อความเดิมทุกตัวอักษร และทำสีคำละครั้ง
  for (const s of ['ไพร่หลวงกับไพร่สมไปเข้าเวร ไพร่พลมาทีหลัง ไพร่หลวงกลับก่อน', 'ไพร่พลกับไพร่', 'ไม่มี', 'เข้าเวร']) {
    const parts = splitTerms(s);
    assert.equal(parts.map((x) => (typeof x === 'string' ? x : x.word)).join(''), s);
    assert.deepEqual(parts.flatMap((x) => (typeof x === 'string' ? [] : [x.word])).sort(), termsIn(s).map((t) => t.word).sort());
  }
});
