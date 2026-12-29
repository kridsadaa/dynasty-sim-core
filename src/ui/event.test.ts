import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildContentDB } from '../content';
import { makeCtx, yearOf, type Ctx } from '../core/ctx';
import type { EventView } from '../engine/protocol';
import { choiceResult, choiceSnapshot, effectText, eventView } from '../engine/views';
import { chooseOption, prepareEvent, prepareFollowUp, type EventReport, type PreparedEvent } from '../systems/events';
import { emptyState } from '../systems/factory';
import { heirCandidates, performHandover } from '../systems/handover';
import { bootstrapScenario } from '../systems/scenario';
import { advanceDay } from '../systems/world';
import { changePieces, optionForKey, speedKey } from './event';

const load = (f: string) => JSON.parse(readFileSync(`public/content/${f}`, 'utf8'));
const text = load('text.th.json') as Record<string, string>;
const content = buildContentDB({
  names: load('names.json'), tags: load('tags.json'), anatomy: load('anatomy.json'), traitKinds: load('traitKinds.json'),
  events: load('events.json'), rules: load('rules.json'), intents: load('intents.json'), offices: load('offices.json'),
  chores: load('chores.json'), balance: load('balance.json'), places: load('places.json'),
});
const hero = (ctx: Ctx) => ctx.state.characters[ctx.state.meta.playerCharacterId]!;

/** เล่นสุ่มทั้งเรื่อง เรียก seen ทุกครั้งที่เลือก */
function play(seed: number, seen: (ctx: Ctx, p: PreparedEvent, v: EventView, before: ReturnType<typeof choiceSnapshot>, r: EventReport) => void) {
  const ctx = makeCtx(emptyState(seed * 7919), content);
  bootstrapScenario(ctx);
  while (yearOf(ctx, ctx.state.meta.day) < 2489) {
    for (const s of advanceDay(ctx)) {
      if (s.type === 'playerDied') {
        if (!heirCandidates(ctx, hero(ctx)).length) return;
        performHandover(ctx, hero(ctx).id);
      }
      if (s.type !== 'event') continue;
      for (let p: PreparedEvent | null | undefined = s.prepared; p;) {
        const now: PreparedEvent = p;
        const open = now.options.filter((o) => !now.locked.has(o.id));
        if (!open.length) break;
        const v = eventView(ctx, now, text);
        const before = choiceSnapshot(ctx, now);
        const r = chooseOption(ctx, now, open[Math.floor(ctx.rng.next() * open.length)]!.id);
        seen(ctx, now, v, before, r);
        p = prepareFollowUp(ctx, now, r);
      }
    }
  }
}

/** เกณฑ์ขึ้นหน้าผลของรุ่น 0.13.0 เขียนแยกไว้ ไม่เรียกของใหม่ — ถ้าตั้งใจเปลี่ยนเกณฑ์ต้องแก้ตรงนี้ด้วย */
function oldRule(ctx: Ctx, p: PreparedEvent, before: ReturnType<typeof choiceSnapshot>, r: EventReport): boolean {
  const after = choiceSnapshot(ctx, p, before);
  if (Object.entries(after.opinions).some(([k, v]) => Math.abs(v - (before.opinions[k] ?? 0)) >= 5)) return true;
  if (!r.outcome?.textKey) return false;
  if (r.outcome.failed) return true;
  return Object.entries(after.stats).some(([k, v]) => {
    if (k === 'stress' || k === 'merit') return false;
    const d = Math.abs(v - (before.stats[k] ?? 0));
    return k === 'favor' ? d * 100 >= 0.5 : k === 'prestige' ? d >= 0.05 : d >= 0.5;
  });
}

test('ทุกครั้งที่เลือกมีผลกลับมา และ stop ตรงกับเกณฑ์หน้าผลเดิมทุกครั้ง', () => {
  let all = 0;
  let stops = 0;
  for (const seed of [1, 2, 3, 4]) {
    play(seed, (ctx, p, _v, before, r) => {
      if (r.talk) return; // ยังคุยกันอยู่ ไม่มีหน้าผล
      const want = oldRule(ctx, p, before, r) || (!!p.def.nodes && !!r.outcome); // บทสนทนาจบด้วยคำของอีกฝ่ายเสมอ ต้องได้อ่าน
      const got = choiceResult(ctx, p, before, r, text);
      assert.equal(got.stop, want, `${p.def.id}.${r.optionId}`);
      all++;
      if (got.stop) stops++;
      assert.ok(got.title && got.did);
      for (const c of got.changes) {
        assert.ok(c.word, c.key);
        if (c.key !== 'wealth' && !c.key.startsWith('xp:')) assert.doesNotMatch(c.word, /\d/, 'คำบอกผลมีตัวเลขเฉพาะเงินกับความชำนาญ');
      }
      for (const x of got.relations) assert.doesNotMatch(x.word, /\d/);
      assert.equal(changePieces(got).length, got.changes.length + got.relations.length);
    });
  }
  assert.ok(all > 1000 && stops > 100, `เล่นสุ่มได้ ${all} ครั้ง ขึ้นหน้าผล ${stops}`);
});

test('ชิ้นผลตรงกับคำใบ้บรรทัดเดียว ข้อความครบ และคนในเรื่องมีเฉพาะคนที่ข้อความเอ่ยชื่อ', () => {
  let cast = 0;
  for (const seed of [7, 8, 9]) {
    play(seed, (_ctx, p, v) => {
      for (const o of v.options) {
        assert.equal(o.hint ?? '', o.effects!.map(effectText).join(' · '));
        for (const e of o.effects!) assert.ok(e.text && !/[{}]|undefined|NaN/.test(effectText(e)), `${p.def.id}.${o.id}: ${effectText(e)}`);
      }
      for (const c of v.cast!) {
        cast++;
        assert.ok(v.text.includes(c.name), `${p.def.id}: ${c.name} ไม่อยู่ในข้อความ`);
        assert.ok(c.tie, `${p.def.id}: ${c.name} ไม่บอกความเกี่ยวข้อง`);
        assert.notEqual(c.nodeId, p.actor.familyNodeId);
      }
    });
  }
  assert.ok(cast > 100);
});

test('ก้มหน้ารับผิด: บอกก่อนเลือกว่าหนักใจขึ้นและไม่ชอบหน้าคู่กรณี', () => {
  const ctx = makeCtx(emptyState(7919), content);
  bootstrapScenario(ctx);
  const me = hero(ctx);
  const rival = Object.values(ctx.state.characters).find((c) => c !== me)!;
  const v = eventView(ctx, prepareEvent(ctx, 'career.rival_accuses', { actor: me.id, rival: rival.id }), text);
  const bear = v.options.find((o) => o.id === 'bear')!;
  const said = bear.effects!.map((e) => e.text);
  assert.ok(said.includes('หนักใจขึ้น') && said.includes(`ไม่ชอบหน้า${rival.name}`), said.join(' · '));
  assert.equal(bear.effects!.find((e) => e.text === 'หนักใจขึ้น')!.row, 'mind');
  const risky = v.options.find((o) => o.id === 'explain')!.effects!.at(-1)!;
  assert.ok(risky.icon === 'risk' && risky.chance! % 5 === 0 && risky.fail!.length > 0);
});

test('ปุ่มเลขเลือกตามลำดับที่เห็น ตัวที่ล็อกหรือไม่มีไม่ทำงาน', () => {
  const o = (id: string, locked = false) => ({ id, text: id, locked, injected: false });
  const ev = { options: [o('a'), o('b', true), o('c')] };
  assert.equal(optionForKey(ev, 'Digit1')?.id, 'a');
  assert.equal(optionForKey(ev, 'Digit2'), null);
  assert.equal(optionForKey(ev, 'Numpad3')?.id, 'c');
  for (const k of ['Digit4', 'Digit0', 'Enter', 'Space', 'Digit12', '']) assert.equal(optionForKey(ev, k), null);
});

test('ปุ่มความเร็ว: แป้นไทยกดเลข 3 (ได้เครื่องหมายลบ) ต้องไม่ลดความเร็ว', () => {
  assert.equal(speedKey('-', 'Digit3'), 0);
  assert.equal(speedKey('ข', 'Minus'), -1);
  assert.equal(speedKey('ช', 'Equal'), 1);
  assert.equal(speedKey('+', 'NumpadAdd'), 1);
  assert.equal(speedKey('+', 'BracketRight'), 1);
  assert.equal(speedKey('a', 'KeyA'), 0);
});

test('เงินและใจคนอื่นที่ตัวเลือกเปลี่ยนแน่ๆ บอกก่อนเลือกเสมอ ถ้าข้อความตัวเลือกยังไม่บอก', () => {
  let costs = 0;
  let hearts = 0;
  for (const seed of [10, 11, 12]) {
    play(seed, (_ctx, p, v) => {
      p.options.forEach((o, i) => {
        const shown = v.options[i]!;
        const own = text[`${o.textKey}.adult`] ?? text[o.textKey] ?? '';
        if (!o.hintKey && !own.includes('ตำลึง') && !/ตำลึง/.test(shown.text)) {
          const cost = o.effects.find((e) => e.op === 'wealth' && e.role === 'actor' && (e.delta ?? 0) <= -0.1);
          if (cost && !o.effects.some((e) => e.op === 'marriage' || e.op === 'career')) {
            costs++;
            assert.match(shown.hint ?? '', /ตำลึง/, `${p.def.id}.${o.id} ไม่บอกราคา`);
          }
        }
        const fine = o.risk?.fail.effects.some((e) => e.op === 'wealth' && e.role === 'actor' && (e.delta ?? 0) <= -0.1);
        if (fine && !o.params?.harm) assert.ok([...shown.effects!, ...shown.effects!.at(-1)!.fail!].some((e) => e.icon === 'money'), `${p.def.id}.${o.id} ไม่บอกค่าเสียหายถ้าพลาด`);
        if (o.effects.some((e) => e.op === 'wound' && e.role === 'actor')) assert.match(shown.hint ?? '', /เจ็บ/, `${p.def.id}.${o.id} ไม่บอกว่าจะเจ็บตัว`);
        for (const e of o.effects) {
          if (o.hintKey || e.op !== 'bond' || e.role === 'actor' || e.toward !== 'actor' || !e.affection || !(text[p.def.textKey] ?? '').includes(`{${e.role}}`)) continue;
          hearts++;
          assert.match(shown.hint ?? '', /ผูกพันกับเรา|น้อยใจเรา/, `${p.def.id}.${o.id} ไม่บอกใจของ ${e.role}`);
        }
      });
    });
  }
  assert.ok(costs > 20 && hearts > 5, `ราคา ${costs} ใจ ${hearts}`);
});

test('งานแต่งลูก: คู่ที่มาทาบทามยังไม่ออกเรือนไปก่อน และสินสอดที่บอกเท่ากับที่จ่ายจริง', () => {
  let weddings = 0;
  for (const seed of [300, 301, 302, 303, 304, 305]) {
    play(seed, (ctx, p, v, _before, r) => {
      if (p.def.id !== 'family.child_wedding') return;
      const partner = ctx.state.characters[p.instance.bindings['spouse']!];
      if (r.optionId === 'refuse') return void assert.ok(!partner?.local?.wed, 'คู่ออกเรือนไปก่อนแล้ว');
      weddings++;
      const real = /สินสอด (\d+) ตำลึง/.exec(r.notes.join(' '))?.[1];
      const told = /สินสอดราว (\d+) ตำลึง/.exec(v.options.find((o) => o.id === r.optionId)!.hint ?? '')?.[1];
      assert.ok(r.notes.length, 'เลือกยกให้แล้วแต่ไม่ได้แต่ง');
      assert.equal(told, real);
    });
  }
  assert.ok(weddings > 5, `งานแต่ง ${weddings}`);
});

test('ไม่ขึ้นหน้าผล: ไม่บอกความรู้สึกของคนที่ข้อความยังไม่เอ่ยชื่อ', () => {
  const ctx = makeCtx(emptyState(7919), content);
  bootstrapScenario(ctx);
  const me = hero(ctx);
  const other = Object.values(ctx.state.characters).find((c) => c !== me)!;
  const small = (id: string, role: string, option: string) => {
    const p = prepareEvent(ctx, id, { actor: me.id, [role]: other.id });
    const before = choiceSnapshot(ctx, p);
    before.opinions[`${role}|out`]! -= 2;
    return choiceResult(ctx, p, before, { optionId: option } as EventReport, text);
  };
  const hidden = small('festival.temple_fair', 'stranger', 'offer');
  assert.equal(hidden.stop, false);
  assert.deepEqual(hidden.relations, []);
  assert.equal(small('career.rival_accuses', 'rival', 'bear').relations.length, 1);
});
