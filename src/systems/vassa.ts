import { yearStartDay } from '../core/calendar';
import { ageOf, inRobe, isAlive, lunarOf, must, yearOf, type Ctx } from '../core/ctx';
import type { Character, CharacterId, Day, Effect, RobeFact, RobeLean, RobeSize } from '../core/types';
import { knownLocals, relationStrength, setRelation, spawnLocal } from './acquaintance';
import { meritEffectiveness, prepareEvent, type PreparedEvent } from './events';
import { addPrestige } from './prestige';
import { livingChildren, livingParents, livingSpouse } from './factory';
import { housemates, parentOf, pregnancyStage } from './facts';
import { stateOf } from './house';
import { activeIntent } from './intent';
import { purse, spend } from './marriage';
import { cloisterTies, leanCloister, ordainToStay } from './cloister';
import { heirCandidates } from './handover';
import { ordainForLife } from './monk';
import { placeOf } from './places';
import { studyTies } from './study';
import { mayCourt } from './talk';
import { templeStayProblem, troubleNow } from './worries';
import { whereabouts } from './whereabouts';

// ============================================================================
// หนึ่งพรรษาในวัด (PLAN 20b ขั้น 1, docs/design-monk-path.md ข้อ 5.2)
//
//  ขอบวช (ผู้ใหญ่เอ่ย ritual.ordination หรือเมนูของตัวเอง ordain.wish / ordain.wife) → robeWish รอวันเข้าวัดก่อนเข้าพรรษา
//  → คืนก่อนบวช vassa.eve → robe: อยู่วัดราว 95 วัน ฉากมาตามวันใน balance.ordination.vassa.scenes
//  → vassa.end: ลาสิกขา (robe หายไป เหลือ rains) หรืออยู่ต่อ (กลายเป็นพระที่ไม่กำหนดวันสึก monk.ts)
//  หลังสึก คนที่เคยอยู่วัดด้วยกันแวะมาคนละครั้ง (rains.peer rains.mentor) พูดตามที่เราเคยทำไว้
//
//  วันเข้าและออกพรรษามาจากปฏิทินจันทรคติ (เพ็ญเดือน 8 ปีเดือน 8 สองหนใช้หนหลัง ถึงเพ็ญเดือน 11)
//  lore: ritual.ordination_1829, ritual.temple_day_1680s, ritual.rains_seven_days, event.vassa_options (ส่วนที่แต่งขึ้น)
//  คนในวัดเป็นคนแต่งขึ้นทั้งหมด วัดไม่มีชื่อ · ตัวเลขเป็นของเกม
// ============================================================================

const V = (ctx: Ctx) => ctx.content.balance.ordination.vassa;
const today = (ctx: Ctx): Day => ctx.state.meta.day;
const thisYear = (ctx: Ctx) => yearOf(ctx, today(ctx));
const person = (ctx: Ctx, id: CharacterId | undefined): Character | undefined => {
  const c = id ? ctx.state.characters[id] : undefined;
  return isAlive(c) ? c : undefined;
};

/** วันเข้าวัดและวันที่ลาสิกขาได้ของปีนั้น */
export function rainsOf(ctx: Ctx, year: number): { from: Day; until: Day } {
  const first = yearStartDay(ctx.content.balance.epochYear, year);
  let start = first;
  let end = first;
  for (let d = first + 150; d < first + 330; d++) {
    const l = lunarOf(ctx, d);
    if (l.day !== 15) continue;
    if (l.month === 8) start = d;
    if (l.month === 11) end = d;
  }
  return { from: start - V(ctx).before, until: end + V(ctx).after };
}

/** วันเข้าวัดครั้งหน้าที่ยังเตรียมตัวทัน */
function nextRains(ctx: Ctx, after: Day = today(ctx)): Day {
  const year = yearOf(ctx, after);
  const now = rainsOf(ctx, year).from;
  return now - after >= V(ctx).notice ? now : rainsOf(ctx, year + 1).from;
}

/** ลูกเล็กที่จะไม่มีผู้ใหญ่อยู่ด้วยถ้าคนนี้ไม่อยู่เรือน */
function leavesChildrenAlone(ctx: Ctx, me: Character): boolean {
  const home = housemates(ctx, me);
  const F = ctx.content.balance.facts;
  return livingChildren(ctx, me).some((k) => k.householdId === me.householdId && ageOf(ctx, k) < F.childUnder)
    && !home.some((c) => ageOf(ctx, c) >= 18);
}

/** เรื่องที่ทำให้ไปบวชไม่ได้ตอนนี้ — ใช้ทั้งตอนขอและเช้าวันเข้าวัด */
function notNow(ctx: Ctx, me: Character): string | undefined {
  const year = thisYear(ctx);
  if (whereabouts(ctx, me) === 'army') return 'อยู่ในทัพ';
  if (year >= 2308 && year <= 2310) return 'บ้านเมืองมีศึก ยังทิ้งเรือนไม่ได้';
  if (me.social.estate === 'that') return 'ยังเป็นทาส นายไม่ได้ยอม';
  if (leavesChildrenAlone(ctx, me)) return 'ลูกยังเล็ก ไม่มีผู้ใหญ่คนอื่นอยู่ที่เรือน';
  if (me.eloped) return 'เรื่องพาลูกสาวเขามายังไม่จบ';
  return templeStayProblem(ctx, me);
}

/** ขอบวชจากเมนูได้ไหม — null = ไม่ต้องแสดงเลย, '' = ได้, ข้อความ = เหตุที่ยังไม่ได้ */
/** forLife = จะไม่สึก: ออกจากราชการไปเลย จึงไม่นับว่าลาไปแล้วกี่ครั้ง */
export function askRobeProblem(ctx: Ctx, me: Character, forLife = false): string | null {
  if (me.sex !== 'm' || ageOf(ctx, me) < ctx.content.balance.ordination.age[0] || inRobe(me) || me.robeWish) return null;
  if (!forLife && leaveUsed(me)) return 'ลาราชการไปบวชได้ครั้งเดียว';
  const last = Math.max(me.rains?.year ?? me.ordainedYear ?? -Infinity, me.disrobedYear ?? -Infinity);
  if (Number.isFinite(last) && thisYear(ctx) - last < V(ctx).gapYears) return 'เพิ่งสึกมาไม่นาน';
  const from = nextRains(ctx);
  if (me.betrothal && me.betrothal.weddingDay <= from + 100) return 'นัดวันแต่งไว้แล้ว';
  return notNow(ctx, me) ?? '';
}

/** เปิดเรื่องขอบวช: มีเมียต้องพูดกับเมียก่อน */
export function askRobeEvent(ctx: Ctx, me: Character): PreparedEvent {
  const wife = livingSpouse(ctx, me);
  if (wife) return prepareEvent(ctx, 'ordain.wife', { actor: me.id, wife: wife.id });
  const mother = parentOf(ctx, me, 'mother');
  return prepareEvent(ctx, 'ordain.wish', { actor: me.id, ...(mother?.householdId && mother.householdId === me.householdId ? { mother: mother.id } : {}) });
}

/** คนใกล้ตัว (คู่ พ่อแม่ ลูก) ตายภายในสองปี — ถามผังตระกูล เพราะคนตายถูกตัดออกจาก characters */
function grieving(ctx: Ctx, me: Character): boolean {
  const nodes = ctx.state.familyNodes;
  const mine = nodes[me.familyNodeId];
  const year = thisYear(ctx);
  return [mine?.fatherId, mine?.motherId, ...(mine?.spouseIds ?? []), ...(mine?.childIds ?? [])]
    .some((id) => { const y = id ? nodes[id]?.deathYear : undefined; return y !== undefined && y !== null && year - y <= 2; });
}

const LEANS: readonly RobeLean[] = ['study', 'still', 'people'];
/** ทางที่เอนไปมากที่สุดและถึงขั้นที่คนเห็น */
function leanOf(ctx: Ctx, me: Character): RobeLean | undefined {
  if (!me.robe) return me.rains?.lean;
  const l = me.robe.leans;
  const top = [...LEANS].sort((a, b) => (l[b] ?? 0) - (l[a] ?? 0))[0]!;
  return (l[top] ?? 0) >= V(ctx).leanAt ? top : undefined;
}

/** รับราชการอยู่และเคยลาไปบวชแล้ว */
const leaveUsed = (me: Character) => !!me.rains && !!me.office;

/** เงื่อนไข { type: 'robe' } ใน events.json */
export function robeHolds(ctx: Ctx, me: Character, is: RobeFact): boolean {
  switch (is) {
    case 'first': return !!me.robe?.first;
    case 'novice': return !!me.wasNovice;
    case 'again': return !!me.rains || (!me.robe && me.ordainedYear !== undefined);
    case 'grief': return grieving(ctx, me);
    case 'early': return me.rains?.full === false;
    case 'grand': case 'quiet': case 'bare': return (me.robe?.size ?? me.robeWish?.size) === is;
    case 'study': case 'still': case 'people': return leanOf(ctx, me) === is;
    case 'split': return !!me.splitWith && me.splitWith === livingSpouse(ctx, me)?.id;
    case 'own_money': return me.social.wealth >= 2;
    case 'cannot_stay': return leavesChildrenAlone(ctx, me);
    case 'leave_used': return leaveUsed(me);
    case 'no_heir': return !heirCandidates(ctx, me).some((h) => h.ch.social.estate !== 'monk');
  }
}

// ---- เข้าและออก --------------------------------------------------------------

const plainTrade = (ctx: Ctx) => must(ctx.content.trades.find((t) => t.estate === 'phrai_som'), 'phrai trade');
export function newMentor(ctx: Ctx, me: Character): Character {
  const age = ageOf(ctx, me);
  const mentor = spawnLocal(ctx, me, { sex: 'm', age: Math.min(74, Math.max(age + 12, 52) + Math.floor(ctx.rng.range(0, 8))), distance: 'near', trade: plainTrade(ctx) });
  mentor.social.estate = 'monk';
  delete mentor.local!.wed;
  return mentor;
}
export const newPeer = (ctx: Ctx, me: Character): Character =>
  spawnLocal(ctx, me, { sex: 'm', age: Math.max(20, ageOf(ctx, me) + Math.floor(ctx.rng.range(-3, 4))), distance: 'near', trade: plainTrade(ctx) });
const knowEach = (ctx: Ctx, me: Character, c: Character) => setRelation(ctx, me.id, c.id, 'acquaintance', Math.max(0.35, relationStrength(ctx, me.id, c.id, 'acquaintance')));

/** คนในวัดตายกลางพรรษา (โรคระบาด) → รูปอื่นมาแทน ทุกฉากจึงมีพระอาจารย์และเพื่อนร่วมพรรษาเสมอ */
function fillCompany(ctx: Ctx, me: Character): string[] {
  const r = must(me.robe, 'robe');
  const out: string[] = [];
  if (!person(ctx, r.mentorId)) {
    const c = newMentor(ctx, me);
    knowEach(ctx, me, c);
    r.mentorId = c.id;
    out.push(`พระอาจารย์รูปเดิมมรณภาพแล้ว พระอาจารย์${c.name}รับสอน${me.name}ต่อ`);
  }
  if (!person(ctx, r.peerId)) {
    const c = newPeer(ctx, me);
    knowEach(ctx, me, c);
    [r.peerId, r.peerEstate] = [c.id, c.social.estate];
    c.social.estate = 'monk';
    out.push(`พระที่บวชพร้อมกันมรณภาพแล้ว ${c.name}ย้ายมาอยู่กุฏิข้างๆ แทน`);
  }
  return out;
}

/** วันนั้นชายคนนี้อยู่วัดในพรรษาที่ผ่านมาไหม — ถ้าใช่ คืนวันที่เขากลับถึงเรือน (world.ts วันกำหนดคลอด) */
export function rainsAway(ctx: Ctx, man: Character, day: Day): Day | undefined {
  if (!man.rains || yearOf(ctx, day) !== man.rains.year) return undefined;
  const { from, until } = rainsOf(ctx, man.rains.year);
  return day >= from && day < until ? until : undefined;
}

/** คนในวัด: พระอาจารย์คนเดิมถ้ายังอยู่ · เพื่อนร่วมพรรษาเป็นคนที่รู้จักอยู่แล้วถ้ามีคนวัยใกล้กัน */
function templePeople(ctx: Ctx, me: Character): { mentor: Character; peer: Character } {
  const age = ageOf(ctx, me);
  const old = person(ctx, me.rains?.mentorId) ?? person(ctx, me.temple?.masterId);
  const friend = person(ctx, me.temple?.friendId); // เพื่อนเณรที่ยังไม่มีเมีย มาบวชพร้อมกัน
  const mentor = old && old.social.estate === 'monk' ? old : newMentor(ctx, me);
  const peer = friend && friend.id !== me.rains?.peerId && !friend.local?.wed && !friend.office && friend.social.estate !== 'monk' && ageOf(ctx, friend) >= 20 ? friend : ctx.rng.pick(knownLocals(ctx, me).filter((c) => c.sex === 'm' && c.id !== mentor.id && c.id !== me.rains?.peerId && c.local!.distance === 'near' && !c.promise
      && ageOf(ctx, c) >= 20 && Math.abs(ageOf(ctx, c) - age) <= 8 && ['phrai_som', 'phrai_luang', 'merchant'].includes(c.social.estate)))
    ?? newPeer(ctx, me);
  for (const c of [mentor, peer]) knowEach(ctx, me, c);
  return { mentor, peer };
}

function begin(ctx: Ctx, me: Character): string[] {
  const wish = me.robeWish;
  if (!wish) return [];
  delete me.robeWish;
  const B = V(ctx);
  const out: string[] = [];
  const payer = person(ctx, wish.payerId) ?? me;
  let size = wish.size;
  if (size === 'grand' && purse(ctx, payer) < B.grand) {
    size = 'quiet';
    out.push('เงินไม่พอจัดงานใหญ่อย่างที่ตั้งใจ จึงบวชเงียบๆ');
  }
  if (size === 'grand') spend(ctx, payer, B.grand);
  if (size === 'quiet' && spend(ctx, me, B.quiet) < B.quiet) out.push('เงินไม่ครบ ส่วนที่ขาดเพื่อนบ้านช่วยกันออกให้');
  me.merit += B.merit[size];
  const dyn = me.dynastyId ? ctx.state.dynasties[me.dynastyId] : undefined;
  if (size === 'grand') addPrestige(ctx, dyn, B.prestige * meritEffectiveness(me), 'deed', 'บวชเต็มงาน');
  for (const p of livingParents(ctx, me)) p.merit += B.merit[size];
  if (me.office) me.office.favor = Math.max(-1, me.office.favor - ctx.content.balance.stress.relief.dutyFavor);
  const { mentor, peer } = templePeople(ctx, me);
  if (wish.life) {
    if (leavesChildrenAlone(ctx, me)) return [...out, `ลูกยังเล็ก ไม่มีผู้ใหญ่คนอื่นอยู่ที่เรือน ${me.name}จึงยังไม่บวช`];
    return [...out, ...ordainToStay(ctx, me, mentor, peer)];
  }
  me.robe = {
    from: today(ctx), until: Math.max(rainsOf(ctx, thisYear(ctx)).until, today(ctx) + 90), size, mentorId: mentor.id, peerId: peer.id, peerEstate: peer.social.estate,
    next: today(ctx) + B.scenes[0]!, done: [], leans: {},
    ...(!me.wasNovice && me.ordainedYear === undefined && (me.skills['literacy'] ?? 0) < ctx.content.balance.ordination.literacy ? { first: true as const } : {}),
  };
  peer.social.estate = 'monk';
  me.ordainedYear = thisYear(ctx);
  out.push(`${me.name}ตอบคำถามก่อนบวชครบทุกข้อ แล้วเข้าไปอยู่กุฏิริมน้ำที่วัดใกล้เรือน พระอาจารย์${mentor.name}รับไว้เป็นศิษย์ ${peer.name}${peer.id === me.temple?.friendId ? 'เพื่อนเณรเก่า' : ''}บวชวันเดียวกัน`);
  return out;
}

/** จบพรรษา: เพื่อนร่วมพรรษาสึกกลับไปทำมาหากิน จดไว้ว่าอยู่กับใคร */
function close(ctx: Ctx, me: Character, full: boolean): void {
  const r = must(me.robe, 'robe');
  const lean = leanOf(ctx, me);
  me.rains = { year: thisYear(ctx), full, mentorId: r.mentorId, peerId: r.peerId, ...(lean ? { lean } : {}) };
  delete me.robe;
  const peer = person(ctx, r.peerId);
  if (peer) peer.social.estate = r.peerEstate;
  const O = ctx.content.balance.ordination;
  if (full) me.skills['literacy'] = Math.max(me.skills['literacy'] ?? 0, O.literacy);
}

/** ลาสิกขาก่อนออกพรรษา (เมนูของตัวเอง) */
export function leaveEarly(ctx: Ctx, me: Character): string[] {
  if (!me.robe) return [];
  close(ctx, me, false);
  me.merit += V(ctx).earlyMerit;
  const home = livingSpouse(ctx, me) ?? parentOf(ctx, me, 'mother') ?? parentOf(ctx, me, 'father');
  return [`${me.name}ลาสิกขาทั้งที่ยังไม่ออกพรรษา กลับมาอยู่เรือน${home && home.householdId === me.householdId ? ` ${home.name}ไม่ได้ถามว่าทำไมจึงกลับก่อน` : ''}`];
}

/** effect robe */
export function robeAct(ctx: Ctx, me: Character, e: Extract<Effect, { op: 'robe' }>, who: (role: string) => Character | undefined): string[] {
  switch (e.action) {
    case 'wish': {
      const payer = e.payer ? who(e.payer) : undefined;
      me.robeWish = { asked: today(ctx), day: nextRains(ctx), size: e.size ?? 'quiet', ...(e.life ? { life: true as const } : {}), ...(payer ? { payerId: payer.id } : {}) };
      return [`${me.name}ไปบอกไว้ที่วัดแล้ว จะเข้าวัดก่อนเข้าพรรษา ${daysText(me.robeWish.day - today(ctx))}`];
    }
    case 'split': {
      const wife = livingSpouse(ctx, me);
      if (!wife) return [];
      const half = Math.floor(Math.max(0, me.social.wealth) / 2);
      me.social.wealth -= half;
      wife.social.wealth += half;
      me.splitWith = wife.id;
      return [`${me.name}แบ่งสินให้${wife.name} ${half} ตำลึง`];
    }
    case 'drop': {
      if (!me.robeWish) return [];
      delete me.robeWish;
      return [`${me.name}เปลี่ยนใจ ยังไม่บวช`];
    }
    case 'begin': return begin(ctx, me);
    case 'lean': {
      if (e.lean) leanCloister(me, e.lean);
      if (me.robe && e.lean) me.robe.leans[e.lean] = (me.robe.leans[e.lean] ?? 0) + 1;
      return [];
    }
    case 'leave': {
      if (!me.robe) return [];
      close(ctx, me, true);
      return [`${me.name}ลาสิกขาเมื่อออกพรรษา กลับมาอยู่เรือน`];
    }
    case 'stay': {
      if (!me.robe) return [];
      close(ctx, me, true);
      return ordainForLife(ctx, me, `${me.name}อยู่วัดต่อ ยังไม่กำหนดวันสึก`);
    }
  }
}

/** "อีกราว 40 วัน" / "อีกราว 9 เดือน" */
export const daysText = (n: number): string => (n < 1 ? 'วันนี้' : n < 60 ? `อีก ${n} วัน` : `อีกราว ${Math.round(n / 30)} เดือน`);

// ---- ฉากในวัด ----------------------------------------------------------------

type Scene = { id: string; weight: number; roles?: Record<string, CharacterId> };
const near = (ctx: Ctx, me: Character, c: Character | undefined): c is Character => isAlive(c) && placeOf(ctx, c) === placeOf(ctx, me) && whereabouts(ctx, c) === 'home';

/** คนที่มารอใส่บาตรเช้าวันที่สี่ — แม่ พ่อ เมีย ลูก ตามที่มีจริงและอยู่เมืองเดียวกัน */
export function giver(ctx: Ctx, me: Character): Record<string, CharacterId> {
  const mother = parentOf(ctx, me, 'mother');
  const father = parentOf(ctx, me, 'father');
  const wife = livingSpouse(ctx, me);
  const child = livingChildren(ctx, me).filter((c) => near(ctx, me, c) && ageOf(ctx, c) >= 5).sort((a, b) => a.birthDay - b.birthDay)[0];
  return near(ctx, me, mother) ? { mother: mother.id } : near(ctx, me, father) ? { father: father.id } : near(ctx, me, wife) ? { wife: wife.id } : child ? { child: child.id } : {};
}

/** เรื่องเดือดร้อนจริงที่เรือนตอนนี้ */
export function homeTrouble(ctx: Ctx, me: Character): Scene | undefined {
  const id = 'vassa.home_trouble';
  const year = thisYear(ctx);
  const wife = livingSpouse(ctx, me);
  const kin = [...livingParents(ctx, me), ...(wife ? [wife] : []), ...livingChildren(ctx, me)].filter((c) => near(ctx, me, c));
  const ill = kin.find((c) => c.illYear === year);
  if (ill) return { id, weight: 1, roles: { sick: ill.id } };
  if (wife && near(ctx, me, wife) && pregnancyStage(ctx, wife) === 'late') return { id, weight: 1, roles: { wife: wife.id } };
  const L = ctx.content.balance.life;
  const frail = livingParents(ctx, me).find((c) => near(ctx, me, c) && ageOf(ctx, c) >= L.illnessAge);
  if (frail && ctx.rng.chance(V(ctx).parentIll)) {
    frail.illYear = year;
    return { id, weight: 1, roles: { sick: frail.id } };
  }
  const hh = me.householdId ? ctx.state.households[me.householdId] : undefined;
  if (hh && housemates(ctx, me).length && (stateOf(ctx, hh).stormed === year || troubleNow(ctx, me, 'money'))) return { id, weight: 1 };
  return undefined;
}

/** หญิงที่หมั้นไว้หรือกำลังเกี้ยวอยู่ */
function sweetheart(ctx: Ctx, me: Character): Character | undefined {
  const i = activeIntent(ctx, me.id);
  const c = person(ctx, me.betrothal?.toId ?? (i && ctx.content.intents[i.kind]?.target === 'court' ? i.targetId : undefined));
  return c && mayCourt(ctx, me, c) && near(ctx, me, c) ? c : undefined;
}

function nextScene(ctx: Ctx, me: Character): PreparedEvent | null {
  const r = must(me.robe, 'robe');
  const mentor = person(ctx, r.mentorId);
  const peer = person(ctx, r.peerId);
  const base = { actor: me.id, ...(mentor ? { mentor: mentor.id } : {}), ...(peer ? { peer: peer.id } : {}) };
  const open = (s: Scene): PreparedEvent => {
    r.done.push(s.id);
    return prepareEvent(ctx, s.id, { ...base, ...s.roles });
  };
  const slot = r.done.length;
  if (slot === 0) return open({ id: 'vassa.first_alms', weight: 1, roles: giver(ctx, me) });
  if (slot >= V(ctx).scenes.length - 1) return leanOf(ctx, me) && mentor ? open({ id: 'vassa.teacher_word', weight: 1 }) : null;
  const fresh = (id: string) => !r.done.includes(id);
  const trouble = fresh('vassa.home_trouble') ? homeTrouble(ctx, me) : undefined;
  if (trouble) return open(trouble);
  const love = fresh('vassa.letter') ? sweetheart(ctx, me) : undefined;
  if (love) return open({ id: 'vassa.letter', weight: 1, roles: { love: love.id } });
  const reads = (me.skills['literacy'] ?? 0) >= ctx.content.balance.facts.readsAt;
  const listener = giver(ctx, me)['mother'];
  const pool: Scene[] = [
    { id: 'vassa.chant', weight: reads ? 1 : 2 },
    ...(peer ? [{ id: 'vassa.quarrel', weight: 1.5 }] : []),
    ...(reads ? [{ id: 'vassa.preach', weight: 2, ...(listener ? { roles: { mother: listener } } : {}) }] : []),
    { id: 'vassa.night', weight: grieving(ctx, me) ? 4 : 1.2 },
  ].filter((s) => fresh(s.id));
  // พรรษาที่สอง: ฉากที่ยังไม่เคยเจอมาก่อน
  const pick = ctx.rng.weighted(pool, (s) => s.weight / (1 + 3 * (me.seen?.[s.id] ?? 0)));
  return pick ? open(pick) : null;
}

/** ทุกวัน: ถึงวันเข้าวัด ฉากในวัด และวันออกพรรษา */
export function vassaToday(ctx: Ctx): { lines: string[]; event: PreparedEvent | null } {
  const me = person(ctx, ctx.state.meta.playerCharacterId);
  const none = { lines: [], event: null };
  if (!me) return none;
  // ครบอายุบวชแล้ว บอกครั้งเดียว · เลยช่วงที่ผู้ใหญ่เอ่ยเรื่องบวชไปแล้วไม่ต้องบอก
  const [from, to] = ctx.content.balance.ordination.age;
  if (!me.toldRobe && ageOf(ctx, me) >= from && ageOf(ctx, me) <= to && askRobeProblem(ctx, me) === '') {
    me.toldRobe = true;
    if (me.ordainedYear === undefined) return { lines: [`${me.name}อายุ ${ageOf(ctx, me)} แล้ว ขอบวชได้ที่ปุ่ม เรื่องบวช ในหน้าตัวเรา`], event: null };
  }
  const wish = me.robeWish;
  if (wish && today(ctx) >= wish.day) {
    if (inRobe(me)) { delete me.robeWish; return none; }
    const no = notNow(ctx, me) ?? (me.betrothal && me.betrothal.weddingDay <= today(ctx) + 100 ? 'นัดวันแต่งไว้แล้ว' : undefined);
    // แต่งงานหลังขอบวช: เมียยังไม่ได้ยอม ต้องพูดกันก่อน
    const wife = livingSpouse(ctx, me);
    if (!no && wife && (me.marriedDay ?? -Infinity) > wish.asked) {
      delete me.robeWish;
      return { lines: [], event: prepareEvent(ctx, 'ordain.wife', { actor: me.id, wife: wife.id }) };
    }
    wish.day = nextRains(ctx, today(ctx) + 30);
    if (no) return { lines: [`${me.name}ยังไม่ได้บวชปีนี้ (${no}) เลื่อนไปก่อนเข้าพรรษาปีหน้า`], event: null };
    wish.eve = today(ctx);
    return { lines: [], event: eveEvent(ctx, me, wife) };
  }
  const r = me.robe;
  if (!r) return none;
  const lines = fillCompany(ctx, me);
  if (today(ctx) >= r.until) {
    r.ended = today(ctx);
    r.until = today(ctx) + 7; // ยังไม่ตอบก็ยังอยู่วัด ถามอีกครั้งสัปดาห์หน้า
    const wife = livingSpouse(ctx, me);
    const mother = parentOf(ctx, me, 'mother');
    const father = parentOf(ctx, me, 'father');
    const at = (c: Character | undefined) => c && c.householdId !== null && c.householdId === me.householdId;
    const small = livingChildren(ctx, me).find((c) => at(c) && ageOf(ctx, c) >= 2 && ageOf(ctx, c) <= 5);
    return { lines, event: prepareEvent(ctx, 'vassa.end', {
      actor: me.id, ...(person(ctx, r.mentorId) ? { mentor: r.mentorId } : {}), ...(person(ctx, r.peerId) ? { peer: r.peerId } : {}),
      ...(wife ? { wife: wife.id } : {}), ...(at(mother) ? { mother: mother!.id } : {}), ...(at(father) ? { father: father!.id } : {}), ...(small ? { child: small.id } : {}),
    }) };
  }
  if (today(ctx) < r.next) return { lines, event: null };
  const event = nextScene(ctx, me);
  const S = V(ctx).scenes;
  r.next = event && r.done.length < S.length ? Math.max(r.from + S[r.done.length]!, today(ctx) + 7) : r.until;
  return { lines, event };
}

/** คืนก่อนบวช — ผูกคนที่ขอขมาได้จริง: แม่ พ่อ เมีย และคนที่ขัดใจกันอยู่ */
function eveEvent(ctx: Ctx, me: Character, wife: Character | undefined): PreparedEvent {
  const mother = parentOf(ctx, me, 'mother');
  const father = parentOf(ctx, me, 'father');
  const anger = (c: Character) => Math.max(...(['grudge', 'rival'] as const).flatMap((k) => [relationStrength(ctx, me.id, c.id, k), relationStrength(ctx, c.id, me.id, k)]));
  const foe = knownLocals(ctx, me).filter((c) => c.sex === 'm' && c.local!.distance !== 'far' && anger(c) >= 0.2).sort((a, b) => anger(b) - anger(a))[0];
  return prepareEvent(ctx, 'vassa.eve', {
    actor: me.id, ...(near(ctx, me, mother) ? { mother: mother.id } : {}), ...(near(ctx, me, father) ? { father: father.id } : {}),
    ...(near(ctx, me, wife) ? { wife: wife.id } : {}), ...(foe ? { foe: foe.id } : {}),
  });
}

// ---- หลังสึก -----------------------------------------------------------------

/** คนที่เคยอยู่วัดด้วยกันแวะมาหา คนละครั้ง — ปีละไม่เกินหนึ่งคน */
export function rainsVisitEvent(ctx: Ctx): PreparedEvent | null {
  const me = person(ctx, ctx.state.meta.playerCharacterId);
  const r = me?.rains;
  if (!me || !r || inRobe(me)) return null;
  const years = thisYear(ctx) - r.year;
  const met = r.met ?? [];
  const waiting = (['peer', 'mentor'] as const).filter((k) => !met.includes(k) && person(ctx, k === 'peer' ? r.peerId : r.mentorId));
  if (years < V(ctx).meetYears[0] || years > V(ctx).meetYears[1] || !waiting.length || !ctx.rng.chance(V(ctx).meetChance)) return null;
  const k = waiting[0]!;
  r.met = [...met, k];
  return prepareEvent(ctx, `rains.${k}`, { actor: me.id, [k]: k === 'peer' ? r.peerId : r.mentorId });
}

/** คนในวัดที่ยังมีเรื่องค้างกับเรา ห้ามห่างหายไปเอง (acquaintance.ts meetPeople) */
export function templeTies(ctx: Ctx, me: Character): CharacterId[] {
  if (me.cloister) return [...cloisterTies(me), ...studyTies(me)];
  const r = me.robe ?? me.rains;
  if (!r || (!me.robe && me.rains && thisYear(ctx) - me.rains.year > V(ctx).meetYears[1])) return studyTies(me);
  return [r.mentorId, r.peerId, ...studyTies(me)];
}
