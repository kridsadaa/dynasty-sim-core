// ครอบครัวตอนเริ่มเกม ความรู้สึกตั้งต้น และวิชาของคนที่ไม่ได้เล่น (PLAN ข้อ 20)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { yearsToDays } from '../core/calendar';
import { ageOf, isAlive, makeCtx, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { Character, GameState, Manner } from '../core/types';
import { migrate } from '../engine/persistence';
import { inspectView, interactionTitle, knownView, playerView } from '../engine/views';
import { loadContent } from '../simcompetent';
import { interactionsFor } from './interactions';
import { knownLocals, setRelation, spawnLocal } from './acquaintance';
import { checkCondition, chooseOption, prepareEvent } from './events';
import { createHousehold, emptyState, marry, spawnCharacter, wedAges } from './factory';
import { applyHistoricalShocks } from './handover';
import { childWrongEvent, kinSkillsYearTick } from './homelife';
import { kinBase, kinHomeOf, kinName, mannerOf, originKin, sumParts, tieOf, uncleWord } from './kinfolk';
import { guideOf, learnYear, longLife, nextLearned, perkUses } from './learned';
import { mortalityShield } from './skills';
import { opinion, opinionParts } from './opinion';
import { openingLines, originYearTick } from './origin';
import { SKILL_TRACKS, perkById } from './perks';
import { capitalAt, followCapital, placeOf } from './places';
import { bootstrapScenario, START_YEAR } from './scenario';
import { noviceSendEvent } from './study';
import { adjustBond, bond } from './will';
import { advanceDay, YEARLY_HOME_EVENTS } from './world';

const content = loadContent();
const text = JSON.parse(readFileSync('public/content/text.th.json', 'utf8')) as Record<string, string>;
const K = content.balance.kinfolk;

interface Game { ctx: Ctx; me: Character; dad: Character; mum: Character; grand: Character[] }
function game(seed: number, name?: string): Game {
  const ctx = makeCtx(emptyState(seed), content);
  const me = bootstrapScenario(ctx, name);
  const S = ctx.state;
  const of = (id: string | null) => S.characters[S.familyNodes[id as never]!.characterId!]!;
  const n = S.familyNodes[me.familyNodeId]!;
  const [dad, mum] = [of(n.fatherId), of(n.motherId)];
  const grand = [dad, mum].flatMap((p) => { const x = S.familyNodes[p.familyNodeId]!; return [of(x.fatherId), of(x.motherId)]; });
  return { ctx, me, dad, mum, grand };
}
const MANY = Array.from({ length: 120 }, (_, i) => game(i + 1));

test('บ้านต่างกันตาม seed และ seed เดิมได้บ้านเดิม: มีเกมที่ปู่ยังอยู่ มีเกมที่ไม่อยู่', () => {
  const alive = MANY.filter((g) => isAlive(g.grand[0])).length;
  assert.ok(alive > 30 && alive < 115, `ปู่ยังอยู่ ${alive}/120`);
  for (const i of [1, 2, 3]) assert.ok(MANY.some((g) => !isAlive(g.grand[i])) && MANY.some((g) => isAlive(g.grand[i])));
  const shape = (g: Game) => JSON.stringify([g.grand.map((c) => isAlive(c)), originKin(g.ctx).length, Object.values(g.ctx.state.meta.origin!.homes)]);
  assert.ok(new Set(MANY.map(shape)).size > 90);
  assert.equal(shape(game(7)), shape(game(7)));
  assert.ok(new Set(MANY.map((g) => originKin(g.ctx).length)).size >= 6);
  for (const d of ['near', 'town', 'far']) assert.ok(MANY.some((g) => Object.values(g.ctx.state.meta.origin!.homes).some((h) => h.distance === d)));
});

test('อายุตรงกติกาแต่งงานและมีลูกของเกม', () => {
  const B = content.balance.world.births;
  for (const { ctx, dad, mum, grand } of MANY) {
    const S = ctx.state;
    for (const [child, gf, gm] of [[dad, grand[0]!, grand[1]!], [mum, grand[2]!, grand[3]!]] as const) {
      const wedDay = S.relations[`${gf.id}|${gm.id}|spouse`]!.sinceDay;
      for (const g of [gf, gm]) {
        const [lo, hi] = wedAges(ctx, g.sex);
        const a = ageOf(ctx, g, wedDay);
        assert.ok(a >= lo && a <= hi, `แต่งตอนอายุ ${a}`);
        assert.ok(g.deathDay === null || (g.deathDay > child.birthDay && g.deathDay < S.meta.day));
      }
      const kids = S.familyNodes[gm.familyNodeId]!.childIds.map((id) => S.characters[S.familyNodes[id]!.characterId!]!).sort((a, b) => a.birthDay - b.birthDay);
      assert.ok(kids.includes(child) && kids.length <= K.maxSiblings + 1);
      assert.ok(kids[0]!.birthDay > wedDay + 270);
      kids.forEach((k, i) => {
        assert.ok(ageOf(ctx, gm, k.birthDay) <= B.maxMotherAge);
        for (const g of [gf, gm]) assert.ok(g.deathDay === null || k.birthDay <= g.deathDay, 'เกิดหลังพ่อแม่ตาย');
        if (i) assert.ok(k.birthDay - kids[i - 1]!.birthDay >= yearsToDays(B.minGapYears) - 2);
      });
    }
  }
});

test('ทุกคนมีที่อยู่ ผู้เฒ่าอยู่กับลูกสาวคนสุดท้องหรืออยู่กับเรา ไม่มีเด็กอยู่ลำพัง ชื่อไม่ซ้ำ', () => {
  for (const { ctx, me, grand } of MANY) {
    const S = ctx.state;
    const people = Object.values(S.characters).filter((c) => isAlive(c) && !c.local);
    assert.equal(new Set(people.map((c) => c.name)).size, people.length, people.map((c) => c.name).join(' '));
    const homes = new Map<string, Character[]>();
    for (const c of people) {
      if (c.householdId) { assert.equal(c.householdId, me.householdId); assert.equal(c.kinHome, undefined); assert.ok(S.households[c.householdId]!.memberIds.includes(c.id)); continue; }
      assert.ok(kinHomeOf(ctx, c), c.name);
      homes.set(c.kinHome!.id, [...(homes.get(c.kinHome!.id) ?? []), c]);
    }
    for (const list of homes.values()) assert.ok(list.some((c) => ageOf(ctx, c) >= 18));
    for (const g of grand.filter(isAlive)) {
      if (g.householdId) continue;
      const kids = homes.get(g.kinHome!.id)!.filter((c) => S.familyNodes[c.familyNodeId]!.motherId === grand[grand.indexOf(g) | 1]!.familyNodeId);
      assert.ok(kids.length, 'ผู้เฒ่าอยู่กับลูก');
      const girls = originKin(ctx).filter((c) => c.sex === 'f' && S.familyNodes[c.familyNodeId]!.motherId === grand[grand.indexOf(g) | 1]!.familyNodeId).sort((a, b) => b.birthDay - a.birthDay);
      if (girls[0]) assert.equal(girls[0].kinHome!.id, g.kinHome!.id);
    }
    assert.ok(S.households[me.householdId!]!.memberIds.length <= 10);
  }
  assert.ok(MANY.some((g) => g.grand.some((c) => isAlive(c) && c.householdId)), 'มีเกมที่ผู้เฒ่าอยู่กับเรา');
});

test('เรือนใกล้และไปมาหาสู่กันบ่อยรักกันกว่า ไม่มีญาติใกล้คนไหนเป็น 0', () => {
  for (const { ctx, me } of MANY) for (const c of originKin(ctx)) {
    const v = opinion(ctx, c.id, me.id);
    assert.ok(v > 0, `${kinName(ctx, c)} ${v}`);
    assert.equal(opinion(ctx, me.id, c.id), v, kinName(ctx, c));
  }
  const { ctx, me } = MANY.find((g) => originKin(g.ctx).some((c) => tieOf(g.ctx, g.me, c) === 'grandparent'))!;
  const old = originKin(ctx).find((c) => tieOf(ctx, me, c) === 'grandparent')!;
  const h = kinHomeOf(ctx, old)!;
  const at = (distance: 'near' | 'town' | 'far', visits: 'often' | 'feast' | 'seldom') => { Object.assign(h, { distance, visits, placeId: distance === 'far' ? 'phetchaburi' : capitalAt(ctx) }); return opinion(ctx, old.id, me.id); };
  assert.ok(at('near', 'often') > at('near', 'feast') && at('near', 'feast') > at('town', 'feast') && at('town', 'feast') > at('far', 'feast') && at('far', 'feast') > at('far', 'seldom'));
  const sib = Object.values(ctx.state.characters).find((c) => tieOf(ctx, me, c) === 'sibling')!;
  assert.equal(opinion(ctx, sib.id, me.id), Math.round(K.sibling * 60));
});

test('เหตุผลในหน้าคนบวกกันได้เท่าตัวเลขพอดี แม้มีเรื่องเพิ่มและเกินร้อย', () => {
  for (const { ctx, me } of MANY.slice(0, 40)) for (const c of Object.values(ctx.state.characters)) {
    if (c === me || !isAlive(c)) continue;
    adjustBond(ctx, c, me, 'affection', 0.137);
    setRelation(ctx, c.id, me.id, 'grudge', 0.21);
    for (const kind of ['', 'friend', 'gratitude'] as const) {
      if (kind) setRelation(ctx, c.id, me.id, kind, 1);
      assert.equal(opinionParts(ctx, c.id, me.id).reduce((n, p) => n + p.v, 0), opinion(ctx, c.id, me.id));
    }
  }
  const { ctx, me } = game(1);
  const c = originKin(ctx)[0]!;
  const v = inspectView(ctx, c.familyNodeId, text);
  const why = v.sections.find((s) => s.title === `ทำไม${c.name}รู้สึกต่อ${me.name}อย่างนี้`)!;
  assert.ok(why.items.some((l) => /เรือน|ไปมาหาสู่|เจอกัน/.test(l)), why.items.join(' / '));
  assert.ok(v.facts.some(([k, x]) => k === 'เรือน' && /เรือนอยู่/.test(x)));
});

test('ค่าที่จดครั้งแรกตั้งต้นจากความผูกพันเดิม ไม่กระโดด', () => {
  const { ctx, me } = game(1);
  const c = originKin(ctx)[0]!;
  const before = bond(ctx, c, me, 'affection');
  assert.ok(Math.abs(before - sumParts(kinBase(ctx, c, me)!)) < 1e-9);
  adjustBond(ctx, c, me, 'affection', 0.05);
  assert.ok(Math.abs(bond(ctx, c, me, 'affection') - before - 0.05) < 1e-9);
});

test('คำเรียก ลุง ป้า น้า อา ถูกตามฝ่ายและอายุ และอยู่ในรายชื่อคนที่รู้จัก', () => {
  const words = new Set<string>();
  for (const { ctx, me, dad, mum } of MANY) {
    const known = knownView(ctx, text);
    for (const c of originKin(ctx)) {
      const tie = known.find((k) => k.id === c.id)!.tie;
      if (tieOf(ctx, me, c) !== 'uncle') { assert.match(tie, /^(ปู่|ย่า|ตา|ยาย)$/); continue; }
      const mine = [dad, mum].find((p) => ctx.state.familyNodes[p.familyNodeId]!.fatherId === ctx.state.familyNodes[c.familyNodeId]!.fatherId)!;
      const older = c.birthDay < mine.birthDay;
      assert.equal(tie, older ? (c.sex === 'm' ? 'ลุง' : 'ป้า') : mine === dad ? 'อา' : 'น้า');
      assert.equal(uncleWord(ctx, me, c), tie);
      words.add(tie);
    }
  }
  assert.deepEqual([...words].sort(), ['น้า', 'ป้า', 'ลุง', 'อา']);
});

test('แบบบ้านเป็นแนวโน้ม: ออกครบสี่แบบ ตรงกับนิสัยพ่อแม่จริง เด็กโน้มตามแต่มีคนที่ไม่เป็นตามบ้าน', () => {
  const many = Array.from({ length: 600 }, (_, i) => game(i + 1));
  const by = (m: Manner) => many.filter((g) => g.me.raisedIn!.manner === m);
  const mean = (list: Game[], t: 'boldness' | 'agreeableness') => list.reduce((n, g) => n + g.me.personality[t], 0) / list.length;
  for (const m of ['kind', 'strict', 'distant', 'easy'] as const) assert.ok(by(m).length > 40, `${m} ${by(m).length}`);
  for (const g of many) assert.equal(mannerOf(g.ctx, [g.dad, g.mum], g.me.raisedIn!.warmth!), g.me.raisedIn!.manner);
  assert.ok(mean(by('easy'), 'boldness') > mean(by('strict'), 'boldness') + 0.05);
  assert.ok(by('strict').some((g) => g.me.personality.boldness > 0.6) && by('easy').some((g) => g.me.personality.boldness < 0.4));
  assert.ok(new Set(by('distant').map((g) => bond(g.ctx, g.me, g.dad, 'affection'))).size > 3);
  assert.ok(by('distant').every((g) => bond(g.ctx, g.me, g.dad, 'affection') < 0.5));
});

test('บรรทัดตอนเริ่มมี 4 บรรทัด และพูดตรงกับคนจริง', () => {
  const turned = { yes: 0, no: 0 };
  for (const g of MANY) {
    const lines = openingLines(g.ctx);
    assert.equal(lines.length, 4);
    [[0, 'ปู่', 0], [0, 'ย่า', 1], [1, 'ตา', 2], [1, 'ยาย', 3]].forEach(([line, word, i]) => {
      const c = g.grand[i as number]!;
      assert.equal(lines[line as number]!.includes(`${word}(${c.name})`), isAlive(c), lines[line as number]);
      assert.equal(lines[line as number]!.includes(`${word}ตายไปตั้งแต่ พ.ศ. ${yearOf(g.ctx, c.deathDay ?? 0)}`), !isAlive(c));
    });
    turned[lines[3]!.startsWith('แต่') ? 'no' : 'yes']++;
  }
  assert.ok(turned.yes > turned.no && turned.no > 10, JSON.stringify(turned));
});

test('ปีต่อมา: เรื่องไปมาหาสู่ไม่ซ้ำบทและมาจากเรือนที่ยังมีคนอยู่ น้าอาที่ยังโสดออกเรือนได้', () => {
  let visits = 0, weddings = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const { ctx } = game(seed);
    const seen: string[] = [];
    for (let y = 1; y <= 12; y++) {
      ctx.state.meta.day = yearStart(ctx, START_YEAR + y);
      const alive = new Set(originKin(ctx).map((c) => kinName(ctx, c)));
      for (const l of originYearTick(ctx)) {
        if (l.endsWith('ออกเรือนแล้ว')) { weddings++; continue; }
        visits++; seen.push(l);
        assert.ok([...alive].some((n) => l.includes(n)), l);
      }
    }
    assert.equal(new Set(seen).size, seen.length, seen.join('\n'));
    assert.ok(seen.length <= 8);
  }
  assert.ok(visits > 40 && weddings > 3, `${visits} ${weddings}`);
});

test('เมืองหลวงย้าย เรือนญาติในกรุงย้ายตามแต่ไม่ติดกันแล้ว เรือนหัวเมืองอยู่ที่เดิม', () => {
  const { ctx } = Array.from({ length: 60 }, (_, i) => game(i + 1)).find((x) => { const h = Object.values(x.ctx.state.meta.origin!.homes); return h.some((a) => a.distance === 'near') && h.some((a) => a.distance === 'far'); })!;
  const homes = Object.values(ctx.state.meta.origin!.homes);
  const near = homes.find((h) => h.distance === 'near')!, far = homes.find((h) => h.distance === 'far')!;
  const was = far.placeId;
  const from = capitalAt(ctx);
  for (let d = yearStart(ctx, 2310); d < yearStart(ctx, 2312); d++) { ctx.state.meta.day = d; followCapital(ctx); }
  assert.notEqual(near.placeId, from);
  assert.deepEqual([near.placeId, near.distance, far.placeId], [capitalAt(ctx), 'town', was]);
  assert.ok(originKin(ctx).every((c) => placeOf(ctx, c) === kinHomeOf(ctx, c)!.placeId));
});

test('กรุงแตก: ญาติในกรุงเสี่ยงเหมือนคนในตระกูล ญาติที่หัวเมืองไม่โดน', () => {
  let city = 0, town = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const { ctx } = game(seed);
    const kin = originKin(ctx);
    ctx.state.meta.day = yearStart(ctx, 2310);
    applyHistoricalShocks(ctx, 2310);
    for (const c of kin) if (!isAlive(c)) { if (kinHomeOf(ctx, c)!.distance === 'far') town++; else city++; }
  }
  assert.ok(city > 5, String(city));
  assert.equal(town, 0);
});

test('คนที่ไม่ได้เล่นเรียนวิชาเองได้ ไม่เกินสามวิชา และไม่มีวิชาที่ทำให้อายุยืน', () => {
  const banned = SKILL_TRACKS.flatMap((t) => t.perks).filter(longLife).map((p) => p.id);
  assert.deepEqual(banned.sort(), ['learning_2', 'martial_4', 'martial_medic']);
  let learned = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const { ctx, me } = game(seed);
    for (const c of Object.values(ctx.state.characters)) if (c !== me) for (const s of ['combat', 'speech', 'stewardship', 'literacy', 'medicine']) c.skills[s] = 100;
    for (let y = 1; y <= 40; y++) {
      ctx.state.meta.day = yearStart(ctx, START_YEAR + y);
      kinSkillsYearTick(ctx);
    }
    for (const c of Object.values(ctx.state.characters)) {
      if (c === me) { assert.equal(c.perks, undefined); continue; }
      learned += c.perks?.length ?? 0;
      assert.ok((c.perks?.length ?? 0) <= K.learnAt.length);
      for (const id of c.perks ?? []) { assert.ok(!banned.includes(id), id); assert.ok(perkById(id)!.tier <= K.learnTier); }
      assert.equal(mortalityShield(ctx, c, 60), 1);
      const wasPlayer = ctx.state.meta.playerCharacterId;
      ctx.state.meta.playerCharacterId = c.id; // ขึ้นมาเล่นต่อก็ไม่ได้อายุยืนมาเปล่าๆ
      assert.equal(mortalityShield(ctx, c, 60), 1);
      ctx.state.meta.playerCharacterId = wasPlayer;
    }
  }
  assert.ok(learned > 40, String(learned));
});

test('ทักษะไม่ถึงหรือเด็กเกินไปยังไม่ได้วิชา เรียนแล้วทักษะขึ้นจริง', () => {
  const { ctx, me } = game(1);
  const c = spawnLocal(ctx, me, { sex: 'm', age: 20, distance: 'near' });
  c.skills = { combat: K.learnAt[0]! - 1 };
  assert.equal(nextLearned(ctx, c), undefined);
  c.skills = { combat: K.learnAt[0]! };
  assert.equal(nextLearned(ctx, c)!.id, 'martial_1');
  const kid = spawnLocal(ctx, me, { sex: 'm', age: 12, distance: 'near' });
  kid.skills = { combat: 90 };
  assert.equal(nextLearned(ctx, kid), undefined);
  ctx.rng.chance = () => true;
  assert.equal(learnYear(ctx, c)!.id, 'martial_1');
  assert.equal(c.skills.combat, K.learnAt[0]! + 15);
});

test('คนใกล้ชิดที่รู้วิชาช่วยแนะ: ผู้เล่นเห็นในหน้าคนและหน้าวิชา ห่างกันหรืออยู่คนละเมืองช่วยไม่ได้', () => {
  const { ctx, me } = game(1);
  ctx.state.meta.day = yearStart(ctx, START_YEAR + 10);
  me.social.wealth = 100;
  const c = originKin(ctx).find((k) => ageOf(ctx, k) >= 18)!;
  for (const x of Object.values(ctx.state.characters)) delete x.perks;
  c.perks = ['martial_1'];
  const h = kinHomeOf(ctx, c)!;
  Object.assign(h, { distance: 'near', placeId: capitalAt(ctx), visits: 'often' });
  assert.equal(guideOf(ctx, me, 'martial'), c);
  assert.equal(guideOf(ctx, me, 'learning'), undefined);
  assert.match(perkUses(ctx, me, c, perkById('martial_1')!)[0]!, /ฝึกสายนี้เร็วขึ้น 10 ใน 100 ส่วน/);
  assert.match(playerView(ctx, text).skills.tracks.find((t) => t.id === 'martial')!.guide!, /ช่วยแนะ/);
  assert.ok(inspectView(ctx, c.familyNodeId, text).sections.some((s) => s.items.some((l) => l.startsWith('มวยคาดเชือก · '))));
  setRelation(ctx, c.id, me.id, 'grudge', 0.8);
  assert.equal(guideOf(ctx, me, 'martial'), undefined);
  setRelation(ctx, c.id, me.id, 'grudge', 0);
  Object.assign(h, { distance: 'far', placeId: 'phetchaburi' });
  assert.equal(guideOf(ctx, me, 'martial'), undefined);
  assert.match(perkUses(ctx, me, c, perkById('martial_1')!)[0]!, /คนละเมือง/);
});

/** ผู้เล่นโตแล้ว มีเมียและลูกอายุ 8 ในเรือน */
function parentGame(seed: number) {
  const g = game(seed);
  const { ctx, me } = g;
  ctx.state.meta.day = yearStart(ctx, START_YEAR + 25);
  const wife = spawnCharacter(ctx, { name: 'บัวผัน', sex: 'f', birthYear: 2285, estate: 'noble', dynastyId: null, householdId: null });
  const hh = createHousehold(ctx, me);
  wife.householdId = hh.id; hh.memberIds.push(wife.id);
  marry(ctx, me, wife);
  const kid = spawnCharacter(ctx, { name: 'แดงน้อย', sex: 'm', birthYear: 2305, estate: 'noble', father: me, mother: wife });
  return { ...g, kid };
}

test('ลูกทำผิด: บทนึกถึงเรือนที่โตมาจริงครบสี่แบบ ถามครั้งเดียว และถึงคราวในเกมจริง', () => {
  const seen = new Map<Manner, string>();
  for (let seed = 1; seed < 60 && seen.size < 4; seed++) {
    const { ctx, me, kid } = parentGame(seed);
    ctx.rng.chance = () => true;
    const at = YEARLY_HOME_EVENTS.filter((y) => y.day === 260);
    const p = at.map((y) => y.make(ctx)).find((e) => e?.def.id === 'family.child_wrong')!;
    assert.ok(p);
    seen.set(me.raisedIn!.manner, p.instance.textKey!);
    assert.equal(p.instance.bindings.child, kid.id);
    me.seen = { ...me.seen, 'family.child_wrong': 1 };
    assert.equal(childWrongEvent(ctx), null);
  }
  for (const m of ['kind', 'strict', 'distant', 'easy'] as const) assert.equal(seen.get(m), `event.child_wrong.${m}`);
});

test('บทไหกะปิไม่พูดถึงเรือนเดิม เพราะผู้เล่นอาจยังอยู่เรือนที่โตมา', () => {
  for (const [k, v] of Object.entries(text)) if (k.startsWith('event.child_wrong')) assert.ok(!v.includes('เรือนเดิม'), k);
});

test('ปุ่มของญาติต่างเรือนตรงกับระยะจริง: เมืองเดียวกันไปหา คนละเมืองฝากของ', () => {
  const seen = { near: 0, far: 0 };
  for (const { ctx, me } of MANY) for (const c of originKin(ctx)) {
    const far = placeOf(ctx, c) !== placeOf(ctx, me);
    seen[far ? 'far' : 'near']++;
    assert.equal(interactionTitle(ctx, me, c), `${far ? 'ฝากของถึง' : 'ไปหา'}${c.name}`);
    assert.equal(interactionsFor(ctx, me, c).find((a) => a.id === 'gift')!.label, far ? 'ฝากของไปให้' : 'ให้ของกำนัล', c.name);
  }
  assert.ok(seen.near > 0 && seen.far > 0, JSON.stringify(seen));
});

test('เงื่อนไข raisedIn: ลูกรุ่นต่อมาได้แบบบ้านจากพ่อแม่จริงตอนอายุ 15', () => {
  const { ctx, me, kid } = parentGame(3);
  assert.equal(kid.raisedIn, undefined);
  assert.equal(checkCondition(ctx, kid, { type: 'raisedIn', in: ['kind', 'strict', 'distant', 'easy'] }, {}), false);
  const wife = Object.values(ctx.state.characters).find((c) => c.name === 'บัวผัน')!;
  for (const p of [me, wife]) Object.assign(p.personality, { agreeableness: 0.2 });
  while (ageOf(ctx, kid) < 15) ctx.state.meta.day = yearStart(ctx, yearOf(ctx, ctx.state.meta.day) + 1);
  originYearTick(ctx);
  assert.equal(kid.raisedIn!.manner, 'strict');
  assert.ok(checkCondition(ctx, kid, { type: 'raisedIn', in: ['strict'] }, {}));
  delete kid.raisedIn;
  adjustBond(ctx, kid, me, 'affection', -0.5);
  originYearTick(ctx);
  assert.equal(kid.raisedIn!.manner, 'distant');
});

test('งานศพและรดน้ำพ่อแม่มีบทจากเรือนที่โตมา', () => {
  const keys = new Set<string>();
  for (let seed = 1; seed <= 200; seed++) {
    const { ctx, me, dad } = game(seed);
    ctx.state.meta.day = yearStart(ctx, START_YEAR + 14);
    keys.add(prepareEvent(ctx, 'festival.bathing', { actor: me.id, parent: dad.id }).instance.textKey!);
    dad.deathDay = ctx.state.meta.day;
    const k = prepareEvent(ctx, 'family.death', { actor: me.id, deceased: dad.id }, { tie: 'kin:parent' }).instance.textKey!;
    if (k === 'event.death.cane') assert.equal(me.raisedIn!.manner, 'strict');
    keys.add(k);
  }
  for (const k of ['event.bathing.strict', 'event.bathing.kind', 'event.bathing.distant', 'event.death.cane']) assert.ok(keys.has(k), k);
});

test('เซฟเก่า (ไม่มี meta.origin): ความรู้สึก วิชา และบันทึกประจำปีเป็นแบบเดิม', () => {
  const { ctx } = game(5);
  const old = JSON.parse(JSON.stringify(ctx.state)) as GameState;
  delete old.meta.origin;
  for (const c of Object.values(old.characters)) { delete c.kinHome; delete c.raisedIn; c.skills = {}; delete c.perks; }
  migrate(old);
  const back = makeCtx(old, content);
  const S = back.state;
  const me = S.characters[S.meta.playerCharacterId]!;
  assert.equal(S.meta.origin, undefined);
  for (const c of Object.values(S.characters)) {
    if (c === me || !isAlive(c)) continue;
    const tie = tieOf(back, me, c);
    assert.equal(opinion(back, c.id, me.id), tie === 'parent' ? 30 : 0, tie);
    assert.equal(bond(back, me, c, 'affection'), 0.5);
  }
  S.meta.day = yearStart(back, START_YEAR + 10);
  assert.deepEqual([originYearTick(back), openingLines(back), kinSkillsYearTick(back)], [[], [], []]);
  for (const c of [...knownLocals(back, me), ...Object.values(S.characters)]) assert.equal(c.perks, undefined);
  assert.equal(guideOf(back, me, 'martial'), undefined);
  assert.equal(childWrongEvent(back), null);
});

test('วันที่เข้าเป็นเณร ไม่มีงานวัดหรืองานบุญอย่างคนอยู่เรือนในวันเดียวกัน', () => {
  const W = content.balance;
  const F = { ...W.festivals }, chance0 = W.world.noviceChance;
  try {
    W.festivals.templeFairsPerYear = 1e6;
    W.festivals.fairMonths = [1, 12];
    const run = (go: boolean) => {
      W.world.noviceChance = 1; // ตัวผู้เล่นถูกถามก่อนเสมอ ไม่ทอยแทน (study.ts)
      const first = game(23);
      first.ctx.state.meta.day = yearStart(first.ctx, START_YEAR + 1) - 1;
      const fairOf = (c: Ctx) => advanceDay(c).some((s) => (s.type === 'event' || s.type === 'habit') && s.prepared.def.id === 'festival.temple_fair');
      const before = fairOf(first.ctx);
      assert.equal(first.me.noviceUntilYear, undefined);
      const { ctx, me } = game(23); // ปีละหน จึงเริ่มเกมใหม่
      ctx.state.meta.day = yearStart(ctx, START_YEAR + 1) + 91;
      if (go) chooseOption(ctx, noviceSendEvent(ctx)!, 'near');
      return { before, novice: me.noviceUntilYear !== undefined, fair: fairOf(ctx) };
    };
    assert.deepEqual([run(false), run(true)], [{ before: true, novice: false, fair: true }, { before: true, novice: true, fair: false }]);
  } finally {
    Object.assign(W.festivals, F);
    W.world.noviceChance = chance0;
  }
});
