import { ageOf, dayOfYear, inRobe, isAlive, yearOf, type Ctx } from '../core/ctx';
import { clamp01 } from '../core/rng';
import type { Character, CharacterId, Cloister, CloisterValue, Condition, Day, Effect, GameEventDef } from '../core/types';
import { knownLocals, relationStrength, setRelation, spawnLocal } from './acquaintance';
import { campaignBindings, SOLDIER_AGES } from './campaign';
import { meritEffectiveness, prepareEvent, type PreparedEvent } from './events';
import { createHousehold, joinHousehold, livingChildren, livingParents, livingSpouse, marry } from './factory';
import { canRead, parentOf } from './facts';
import { heirCandidates, oldHome } from './handover';
import { ricePrice } from './livelihood';
import { isMonk, leaveMonkhood, ordainForLife } from './monk';
import { placeOf } from './places';
import { addPrestige, dynastyOf } from './prestige';
import { easeStress, isHeavy } from './stress';
import { addLearning, isStudent, markStudyScene, studyScenes } from './study';
import { adjustBond, bond } from './will';
import { askRobeProblem, leaveEarly, newMentor, newPeer, giver, homeTrouble } from './vassa';
import { awayFromSiege, siegeHush } from './war';
import { whereabouts } from './whereabouts';
import { troubleNow } from './worries';

// ============================================================================
// อยู่วัดยาว (PLAN 20b ขั้น 2, docs/design-monk-path.md ข้อ 4.2 5.3 6)
//
//  ordainForLife (monk.ts) ──► startCloister: ครู เพื่อนพระ และสามค่า วัตร / ความรู้ / คนนับถือ
//  cloisterToday ทุกวัน: วันนับพรรษา · ฉากถัดไปเมื่อถึงวัน (ปีละราวสามฉาก) เรื่องที่มีเหตุจริงมาก่อนเรื่องประจำปี
//  หมายเกณฑ์มาตอนบวชยังไม่ครบปี → temple.exam_dodge (examEvent เรียกจาก historyEvents.ts) ครบปีแล้วพ้น
//  สึกแล้วเมียเดิมยังครองตัว → leave.home รุ่งขึ้น
//  ผู้เล่นคุมพระต่อได้ตลอด หรือส่งเรือนให้คนสืบแล้วไปเล่นคนนั้น (handover.ts passHouse) → พระส่ง kinmonk.* กลับมา
//
//  lore: ritual.monk_field_huts_1680s, social.monk_exam_1680s, social.monk_papers_three_seals, kinship.marriage_law_three_seals,
//        event.cloister_options (ส่วนที่แต่งขึ้น) · คนในวัดแต่งขึ้นทั้งหมด วัดไม่มีชื่อ · ตัวเลขเป็นของเกม
// ============================================================================

const C = (ctx: Ctx) => ctx.content.balance.ordination.cloister;
const today = (ctx: Ctx): Day => ctx.state.meta.day;
const thisYear = (ctx: Ctx) => yearOf(ctx, today(ctx));
const person = (ctx: Ctx, id: CharacterId | undefined): Character | undefined => {
  const c = id ? ctx.state.characters[id] : undefined;
  return isAlive(c) ? c : undefined;
};
const know = (ctx: Ctx, me: Character, c: Character, atLeast = 0.4) =>
  setRelation(ctx, me.id, c.id, 'acquaintance', Math.max(atLeast, relationStrength(ctx, me.id, c.id, 'acquaintance')));
/** วันออกพรรษาโดยประมาณ ใช้นับพรรษา (เพ็ญเดือน 11 ตกราวตุลาคม) */
const RAINS_END = 300;
/** ฉากในพรรษาหนึ่งที่ใช้กับพระที่อยู่ยาวได้ด้วย */
const LEAN: Record<'study' | 'still' | 'people', CloisterValue> = { study: 'learning', still: 'discipline', people: 'following' };

// ---- เริ่มและจบ --------------------------------------------------------------

/** เริ่มนับชีวิตพระที่อยู่ยาว — เซฟเก่าหรือญาติที่เป็นพระอยู่แล้วเริ่มที่นี่ตอนผู้เล่นมาคุม */
export function startCloister(ctx: Ctx, me: Character): Cloister {
  if (me.cloister) return me.cloister;
  const B = C(ctx);
  const year = thisYear(ctx);
  const lean = me.rains && year - me.rains.year <= 1 ? me.rains.lean : undefined;
  const fresh = me.rains?.year === year && me.rains.full;
  const c: Cloister = {
    since: today(ctx), rains: fresh ? 1 : 0, counted: fresh ? year : year - 1,
    discipline: B.start, learning: clamp01(B.start + (me.wasNovice ? 0.05 : 0) + (canRead(ctx, me) ? 0.05 : 0)), following: B.start,
    next: today(ctx) + 2, recent: [], place: 'near', placeYear: year,
    ...(ageOf(ctx, me) >= B.lateAge ? { late: true as const } : {}),
  };
  if (lean) c[LEAN[lean]] = clamp01(c[LEAN[lean]] + 0.1);
  me.cloister = c;
  const mentor = person(ctx, me.rains?.mentorId);
  if (mentor && isMonk(mentor)) c.mentorId = mentor.id;
  // เณรมาก่อน: ความรู้ ครู และเพื่อนเณรตามมา
  const t = me.temple;
  if (t) {
    c.learning = Math.max(c.learning, t.learn);
    c.following = clamp01(c.following + (t.respect ?? 0));
    const master = person(ctx, t.masterId);
    const friend = person(ctx, t.friendId);
    if (!c.mentorId && master && isMonk(master)) c.mentorId = master.id;
    if (friend && !friend.local?.wed && ageOf(ctx, friend) >= 19 && !friend.office) { friend.social.estate = 'monk'; c.peerId = friend.id; }
  }
  return c;
}
/** พระที่อยู่มาก่อนมีระบบนี้: นับพรรษาย้อนจากปีที่บวชครั้งล่าสุดเท่าที่จดไว้ */
function adopt(ctx: Ctx, me: Character): Cloister {
  const c = startCloister(ctx, me);
  const from = Math.max(me.ordainedYear ?? thisYear(ctx), me.rains?.year ?? 0, me.disrobedYear ?? 0);
  c.rains = Math.max(c.rains, thisYear(ctx) - from);
  c.since = Math.min(c.since, today(ctx) - c.rains * 365);
  c.keysAsked = true;
  c.next = today(ctx) + 30;
  return c;
}

/** บวชหนึ่งพรรษาที่ตั้งใจไม่สึกตั้งแต่แรก (vassa.ts begin) */
export const ordainToStay = (ctx: Ctx, me: Character, mentor: Character, peer: Character): string[] => {
  const out = ordainForLife(ctx, me, `${me.name}บวชโดยไม่กำหนดวันสึก`);
  const c = startCloister(ctx, me);
  c.mentorId = mentor.id;
  c.peerId = peer.id;
  peer.social.estate = 'monk';
  return out;
};

/** คนประจำทาง: ไม่มีหรือตายแล้วหาคนใหม่ · ครูตายจดไว้ให้ฉากถาม */
function company(ctx: Ctx, me: Character, c: Cloister): string[] {
  const out: string[] = [];
  if (!person(ctx, c.mentorId)) {
    const gone = c.mentorId !== undefined;
    const m = newMentor(ctx, me);
    know(ctx, me, m);
    c.mentorId = m.id;
    if (gone) {
      c.mentorSince = today(ctx);
      c.teacherGone = 'new';
      out.push(`พระอาจารย์รูปเดิมมรณภาพ พระอาจารย์${m.name}รับดูแลวัดต่อ`);
    }
  }
  if (!person(ctx, c.peerId)) {
    const p = newPeer(ctx, me);
    know(ctx, me, p);
    p.social.estate = 'monk';
    delete p.local!.wed;
    c.peerId = p.id;
  }
  if (c.pupilId && !person(ctx, c.pupilId)) delete c.pupilId;
  return out;
}

/** คนในวัดของพระที่ผู้เล่นคุม ห้ามห่างหายไปเอง (vassa.ts templeTies) */
export const cloisterTies = (me: Character): CharacterId[] => [me.cloister?.mentorId, me.cloister?.peerId, me.cloister?.pupilId].filter((x): x is CharacterId => !!x);

// ---- เงื่อนไขและผล ------------------------------------------------------------

type Want = Extract<Condition, { type: 'cloister' }>;
const wifeBefore = (ctx: Ctx, me: Character): Character | undefined => {
  const w = person(ctx, me.layLife?.wifeId);
  return w && !livingSpouse(ctx, w) ? w : undefined;
};
const keyHolder = (ctx: Ctx, me: Character): Character | undefined => person(ctx, oldHome(ctx, me)?.headId as CharacterId | undefined);

export function cloisterHolds(ctx: Ctx, me: Character, w: Want, bindings: Record<string, CharacterId>): boolean {
  const c = me.cloister;
  if ('value' in w) return !!c && c[w.value] >= (w.min ?? 0) && c[w.value] <= (w.max ?? 1);
  const kin = person(ctx, bindings['kin']);
  switch (w.is) {
    case 'papers': return !!c && !c.unlisted;
    case 'late': return !!c?.late;
    case 'near': case 'teacher': case 'ruin': return c?.place === w.is;
    case 'has_pupil': return !!person(ctx, c?.pupilId);
    case 'poor_home': return !!kin && troubleNow(ctx, kin, 'money');
    case 'heavy_home': return !!kin && isHeavy(kin);
    case 'new_child': return !!kin && livingChildren(ctx, kin).some((k) => today(ctx) - k.birthDay < 365);
    case 'keen': return !!kin && kin.personality.agreeableness >= 0.5;
    case 'old_love': return !!bindings['love'];
    case 'teacher_gone': return !!c?.teacherGone;
    case 'home_trouble': return homeCause(ctx, me);
  }
}

export function cloisterValue(me: Character, value: CloisterValue, delta: number): void {
  if (value === 'learning') addLearning(me, delta);
  else if (me.cloister) me.cloister[value] = clamp01(me.cloister[value] + delta);
  else if (value === 'following' && me.temple) me.temple.respect = clamp01((me.temple.respect ?? 0) + delta);
}
/** ฉากในพรรษา (vassa.*) ที่เกิดกับพระที่อยู่ยาว: เอนไปทางไหนค่านั้นขึ้น */
export const leanCloister = (me: Character, lean: keyof typeof LEAN): void => cloisterValue(me, LEAN[lean], 0.04);

export function cloisterAct(ctx: Ctx, me: Character, e: Extract<Effect, { op: 'cloisterAct' }>, who: (role: string) => Character | undefined): string[] {
  const c = me.cloister;
  switch (e.action) {
    case 'keys': {
      const to = who(e.to);
      const hh = oldHome(ctx, me);
      if (!to || !hh?.memberIds.includes(to.id)) return [];
      hh.headId = to.id;
      const out = [`${to.name}ถือกุญแจเรือนต่อจาก${me.name}`];
      // ลูกคนโตที่ถูกข้าม: ขุ่นกับคนที่ได้
      const first = livingChildren(ctx, me).filter((k) => k.householdId === hh.id && ageOf(ctx, k) >= 18).sort((a, b) => a.birthDay - b.birthDay)[0];
      if (first && first !== to && livingChildren(ctx, me).includes(to)) {
        setRelation(ctx, first.id, to.id, 'grudge', Math.max(0.35, relationStrength(ctx, first.id, to.id, 'grudge')));
        adjustBond(ctx, first, me, 'affection', -0.1);
        out.push(`${first.name}เป็นลูกคนโตแต่ไม่ได้ถือกุญแจ`);
      }
      return out;
    }
    case 'pupil': {
      const to = who(e.to);
      if (c && to) { c.pupilId = to.id; know(ctx, me, to, 0.6); }
      return [];
    }
    case 'place': {
      if (!c) return [];
      const from = c.place;
      c.place = e.place;
      if (e.place === from && from !== 'teacher') return [];
      if (e.place === 'near') return from === 'near' ? [] : [`${me.name}กลับมาจำพรรษาที่วัดใกล้เรือน`];
      if (e.place === 'teacher') {
        const m = newMentor(ctx, me);
        know(ctx, me, m);
        c.mentorId = m.id;
        c.mentorSince = today(ctx);
        cloisterValue(me, 'learning', 0.1);
        cloisterValue(me, 'following', -0.06);
        return [`${me.name}ไปอยู่กับพระอาจารย์${m.name}ต่างตำบล`];
      }
      cloisterValue(me, 'discipline', 0.08);
      cloisterValue(me, 'following', -0.04);
      return [`${me.name}ไปจำพรรษาที่วัดร้าง`];
    }
    case 'list': if (c) delete c.unlisted; return [];
    case 'unlist': if (c) c.unlisted = true; return [];
    case 'war': {
      return me.robe ? leaveEarly(ctx, me) : leaveMonkhood(ctx, me);
    }
    case 'last': if (c) c.last = e.word; return [];
    case 'home': return homeWith(ctx, me, e.with, e.to ? who(e.to) : undefined);
  }
}

/** สึกแล้วไปอยู่กับใคร */
function homeWith(ctx: Ctx, me: Character, kind: 'wife' | 'child' | 'own', to: Character | undefined): string[] {
  const S = ctx.state;
  if (kind === 'wife') {
    if (!to || !isAlive(to) || livingSpouse(ctx, to) || livingSpouse(ctx, me)) return [];
    marry(ctx, me, to);
    me.marriedDay = today(ctx);
    const hh = to.householdId ? S.households[to.householdId] : undefined;
    if (hh) joinHousehold(ctx, me, hh);
    else if (me.householdId) joinHousehold(ctx, to, S.households[me.householdId]!);
    return [`${me.name}กับ${to.name}กลับมาอยู่ด้วยกันเป็นผัวเมีย`];
  }
  if (kind === 'child') {
    const hh = to?.householdId ? S.households[to.householdId] : undefined;
    if (!to || !hh) return [];
    if (me.householdId !== hh.id) joinHousehold(ctx, me, hh);
    return [`${me.name}ไปอยู่เรือนเดียวกับ${to.name}`];
  }
  // อยู่เรือนเดียวกับนางหรือเรือนคนอื่น → แยกออกไป · มีเรือนของตัวเองอยู่แล้วก็อยู่ต่อ
  const hh = me.householdId ? ctx.state.households[me.householdId] : undefined;
  if (hh?.headId === me.id && to?.householdId !== hh.id) return [];
  createHousehold(ctx, me);
  return [`${me.name}ตั้งเรือนใหม่เอง`];
}

// ---- หมายเกณฑ์ ----------------------------------------------------------------

/** หมายเกณฑ์ทัพมาถึงพระที่บวชยังไม่ครบปี → ถูกเรียกสอบ · ครบปีแล้วพ้น */
export function examEvent(ctx: Ctx, me: Character, levy: GameEventDef): PreparedEvent | null {
  if (!inRobe(me) || !/^war\d*\.levy$/.test(levy.id)) return null;
  const age = ageOf(ctx, me);
  const since = me.robe?.from ?? (me.cloister && me.cloister.rains <= 1 ? me.cloister.since : undefined);
  if (since === undefined || today(ctx) - since >= 365 || age < SOLDIER_AGES[0] || age > SOLDIER_AGES[1]) return null;
  const mentor = person(ctx, me.robe?.mentorId ?? me.cloister?.mentorId);
  return prepareEvent(ctx, 'temple.exam_dodge', { actor: me.id, ...(mentor ? { mentor: mentor.id } : {}), ...campaignBindings(ctx, me, ['son', 'kin']) }, { levy: levy.id } as never);
}

// ---- ฉาก ----------------------------------------------------------------------

type Scene = { id: string; weight: number; roles?: Record<string, CharacterId> };
const PLACE_DAYS: [number, number] = [120, 205];

/** ญาติที่ส่งข่าวถึงวัด: คนที่กำลังลำบากก่อน */
function newsKin(ctx: Ctx, me: Character): Character | undefined {
  const w = wifeBefore(ctx, me);
  const kin = [...livingChildren(ctx, me).filter((k) => ageOf(ctx, k) >= 16), ...(w ? [w] : []), ...livingParents(ctx, me)]
    .filter((k) => whereabouts(ctx, k) === 'home' && k.householdId && placeOf(ctx, k) === placeOf(ctx, me));
  const need = (k: Character) => (troubleNow(ctx, k, 'money') ? 3 : 0) + (isHeavy(k) ? 2 : 0);
  return ctx.rng.weighted(kin, (k) => 1 + need(k));
}

/** ลูกผู้ใหญ่คู่ที่ขัดกันมากที่สุด */
function quarrel(ctx: Ctx, me: Character): { a: Character; b: Character; grudge: number } | undefined {
  const kids = livingChildren(ctx, me).filter((k) => ageOf(ctx, k) >= 18 && !inRobe(k) && placeOf(ctx, k) === placeOf(ctx, me));
  const pairs = kids.flatMap((a) => kids.filter((b) => b !== a).map((b) => ({ a, b, grudge: relationStrength(ctx, a.id, b.id, 'grudge') })));
  return pairs.sort((x, y) => y.grudge - x.grudge)[0];
}

/** เรือนเดิมลำบากถึงขั้นอยากให้สึกกลับไป: เหลือแต่เด็ก หรือคนถือกุญแจใจหนักและเงินขาด */
function homeCause(ctx: Ctx, me: Character): boolean {
  const hh = oldHome(ctx, me);
  const head = keyHolder(ctx, me);
  if (!hh || !head) return false;
  const adults = hh.memberIds.map((id) => person(ctx, id)).filter((x) => x && ageOf(ctx, x) >= 18);
  return !adults.length || (isHeavy(head) && troubleNow(ctx, head, 'money'));
}

/** หญิงที่รู้จักกันดีมาก่อนและผัวเพิ่งตาย — คนนอกฉากไม่ได้จำลองคู่ จึงเกิดตรงนี้ */
function widow(ctx: Ctx, me: Character): Character | undefined {
  const age = ageOf(ctx, me);
  return knownLocals(ctx, me).filter((c) => c.sex === 'f' && c.local?.wed && ageOf(ctx, c) >= 25 && Math.abs(ageOf(ctx, c) - age) <= 10
    && relationStrength(ctx, me.id, c.id, 'friend') >= 0.4)[0];
}

function leaveScene(ctx: Ctx, me: Character, c: Cloister): Scene | undefined {
  const year = thisYear(ctx);
  const id = 'monk.leave';
  if (c.teacherGone === 'new') { c.teacherGone = 'asked'; return { id, weight: 1 }; }
  if (year - (c.leaveYear ?? -99) < C(ctx).leaveEvery || c.rains < 1) return undefined;
  if (homeCause(ctx, me)) {
    const head = keyHolder(ctx, me)!;
    const comes = ageOf(ctx, head) >= 14 && whereabouts(ctx, head) === 'home' && placeOf(ctx, head) === placeOf(ctx, me); // เด็กเล็กหรือคนที่ไม่อยู่ ไม่ได้มาเอง ใช้บทที่ไม่บอกชื่อ
    return { id, weight: 1, roles: comes ? { kin: head.id } : {} };
  }
  const love = ctx.rng.chance(0.15) ? widow(ctx, me) : undefined;
  if (love) {
    delete love.local!.wed;
    return { id, weight: 1, roles: { love: love.id } };
  }
  return undefined;
}

function foeOf(ctx: Ctx, me: Character): Character | undefined {
  const anger = (x: Character) => Math.max(...(['grudge', 'rival'] as const).flatMap((k) => [relationStrength(ctx, me.id, x.id, k), relationStrength(ctx, x.id, me.id, k)]));
  return knownLocals(ctx, me).filter((x) => !inRobe(x) && ageOf(ctx, x) >= 18 && anger(x) >= 0.2).sort((a, b) => anger(b) - anger(a))[0];
}

/** ฉากของวันนี้: เรื่องที่มีเหตุจริงก่อน แล้วจึงสุ่มเรื่องตามฤดู */
function pickScene(ctx: Ctx, me: Character, c: Cloister): Scene | undefined {
  const B = C(ctx);
  const year = thisYear(ctx);
  const doy = dayOfYear(ctx, today(ctx));
  if (siegeHush(ctx, me)) return undefined;
  if (c.teacherGone === 'asked') delete c.teacherGone;
  const age = ageOf(ctx, me);
  const seen = (id: string) => me.seen?.[id] ?? 0;
  const first = today(ctx) - c.since < 365;
  // ปีแรก
  if (!c.keysAsked) {
    c.keysAsked = true;
    const hh = oldHome(ctx, me);
    const kids = livingChildren(ctx, me).filter((k) => hh?.memberIds.includes(k.id) && ageOf(ctx, k) >= 18 && !inRobe(k)).sort((a, b) => a.birthDay - b.birthDay);
    const wife = person(ctx, me.layLife?.wifeId);
    const atHome = wife && hh?.memberIds.includes(wife.id) ? wife : undefined;
    const able = kids.slice(1).filter((k) => ableness(k) > ableness(kids[0]!)).sort((a, b) => ableness(b) - ableness(a))[0];
    // บวชออกมาจากเรือนที่ตัวเองเป็นหัว และมีคนให้เลือกมากกว่าหนึ่ง
    if (me.layLife?.head && kids.length + (atHome ? 1 : 0) >= 2) {
      return { id: 'ordain.house', weight: 1, roles: { ...(kids[0] ? { eldest: kids[0].id } : {}), ...(able ? { able: able.id } : {}), ...(atHome ? { wife: atHome.id } : {}) } };
    }
  }
  if (first && !seen('vassa.first_alms')) return { id: 'vassa.first_alms', weight: 1, roles: giver(ctx, me) };
  if (first && c.late && !seen('ordain.old_novice_monk')) return { id: 'ordain.old_novice_monk', weight: 1 };
  // บัญชีพระ ปีที่มีกฎ
  if (year === 2326 && doy >= 195 && !seen('temple2326.papers')) return { id: 'temple2326.papers', weight: 1 };
  const leave = leaveScene(ctx, me, c);
  if (leave) { c.leaveYear = year; return leave; }
  if (age >= B.lastAge && c.rains >= 1 && !c.last && (me.illYear === year || ctx.rng.chance(B.lastChance))) {
    const child = livingChildren(ctx, me).filter((k) => ageOf(ctx, k) >= 12 && placeOf(ctx, k) === placeOf(ctx, me)).sort((a, b) => bond(ctx, b, me, 'affection') - bond(ctx, a, me, 'affection'))[0];
    return { id: 'end.last_teaching', weight: 1, roles: child ? { child: child.id } : {} };
  }
  const study = studyScenes(ctx, me);
  if (study.due) return study.due;
  const split = quarrel(ctx, me);
  // ก่อนเข้าพรรษา ทุกสองสามปี
  if (!first && doy >= PLACE_DAYS[0] && doy <= PLACE_DAYS[1] && year - c.placeYear >= B.placeEvery) {
    c.placeYear = year;
    return { id: 'monk.rains_place', weight: 1 };
  }
  const dear = ricePrice(ctx, placeOf(ctx, me)) >= B.dearRice;
  const kin = newsKin(ctx, me);
  const foe = foeOf(ctx, me);
  const rains = doy >= 195 && doy <= 300;
  const trouble = rains ? homeTrouble(ctx, me) : undefined;
  const mother = parentOf(ctx, me, 'mother');
  const listens = mother && placeOf(ctx, mother) === placeOf(ctx, me) && whereabouts(ctx, mother) === 'home' ? { mother: mother.id } : undefined;
  const pool: Scene[] = [
    ...study.pool,
    ...(kin ? [{ id: 'monk.home_news', weight: 2.2, roles: { kin: kin.id } }] : []),
    { id: 'monk.funeral', weight: foe ? 2.5 : 1, ...(foe ? { roles: { foe: foe.id } } : {}) },
    { id: 'monk.advice', weight: 1.2 },
    { id: 'monk.newcomer', weight: 1.2 },
    ...(dear ? [{ id: 'monk.alms_lean', weight: 4 }] : []),
    ...(split ? [{ id: 'monk.kin_quarrel', weight: split.grudge >= 0.25 ? 4 : 1, roles: { a: split.a.id, b: split.b.id } }] : []),
    ...(doy >= 150 && doy <= 310 ? [{ id: 'monk.kuti', weight: 1.5 }] : []),
    ...((doy >= 340 || doy <= 45) && year <= B.fieldUntil ? [{ id: 'monk.field_hut', weight: 10 }] : []),
    ...(c.rains >= 3 && !person(ctx, c.pupilId) ? [{ id: 'monk.temple_boy', weight: 3 }] : []),
    ...(age >= B.bodyAge ? [{ id: 'monk.body_old', weight: 1.6 }] : []),
    ...(trouble ? [{ ...trouble, weight: 3 }] : []),
    // เรื่องในวัดชุดเดียวกับพรรษาแรก
    ...(first || rains ? [{ id: 'vassa.chant', weight: 3 }, { id: 'vassa.quarrel', weight: 3 }] : []),
    ...(rains && canRead(ctx, me) ? [{ id: 'vassa.preach', weight: 5, ...(listens ? { roles: listens } : {}) }] : []),
    { id: 'vassa.night', weight: 0.8 },
  ].filter((s) => !c.recent.includes(s.id));
  // เรื่องที่ยังไม่เคยเจอมาก่อนเสมอเท่าที่ฤดูเปิดให้
  return ctx.rng.weighted(pool, (s) => s.weight / (1 + 15 * seen(s.id)));
}
/** เก่งแค่ไหนในสายตาพ่อ — ฝีมือคุมเรือนและการพูดจา */
const ableness = (k: Character) => (k.skills['stewardship'] ?? 0) + (k.skills['speech'] ?? 0) / 2;

/** ออกพรรษา: นับพรรษา สามค่ามีผลจริง */
function countRains(ctx: Ctx, me: Character, c: Cloister): string[] {
  const B = C(ctx);
  c.rains++;
  c.counted = thisYear(ctx);
  me.merit += B.merit * (c.discipline + c.learning + c.following) / 3;
  if (c.discipline >= B.calmFrom) easeStress(ctx, me, B.calm);
  const lit = Math.max(me.skills['literacy'] ?? 0, ctx.content.balance.ordination.literacy);
  me.skills['literacy'] = Math.min(100, lit + B.literacy * c.learning);
  if (c.following >= B.followFrom) addPrestige(ctx, dynastyOf(ctx, me), B.prestige * meritEffectiveness(me), 'deed', 'คนนับถือพระในตระกูล');
  // ไม่ทำอะไรเลยค่าก็ค่อยๆ กลับมากลางๆ
  for (const k of ['discipline', 'learning', 'following'] as const) if (k !== 'learning' || !isStudent(me)) c[k] += (B.start - c[k]) * 0.04;
  const heir = heirCandidates(ctx, me).some((h) => !isMonk(h.ch) && ageOf(ctx, h.ch) >= 18);
  return [`${me.name}ออกพรรษาที่ ${c.rains}${heir && c.rains <= 2 ? ' ถ้าอยากไปเล่นเป็นคนที่เรือนแทน ดูที่ “เรื่องบวช”' : ''}`];
}

/** ทุกวัน: ชีวิตในวัดของผู้เล่นที่บวชไม่กำหนดวันสึก และเช้าหลังสึก */
export function cloisterToday(ctx: Ctx): { lines: string[]; event: PreparedEvent | null } {
  const me = person(ctx, ctx.state.meta.playerCharacterId);
  if (!me) return { lines: [], event: null };
  if (me.homecoming && !inRobe(me)) {
    if (whereabouts(ctx, me) === 'army' || awayFromSiege(ctx, me)) return { lines: [], event: null }; // ไปทัพหรือหนีศึกอยู่ กลับมาแล้วค่อยถาม
    const wife = person(ctx, me.homecoming.wifeId);
    delete me.homecoming;
    if (!wife || livingSpouse(ctx, wife) || livingSpouse(ctx, me) || whereabouts(ctx, me) !== 'home') return { lines: [], event: null };
    const child = livingChildren(ctx, me).filter((k) => ageOf(ctx, k) >= 18 && k.householdId && k.householdId !== wife.householdId && !inRobe(k)).sort((a, b) => a.birthDay - b.birthDay)[0];
    return { lines: [], event: prepareEvent(ctx, 'leave.home', { actor: me.id, wife: wife.id, ...(child ? { child: child.id } : {}) }) };
  }
  if (!isMonk(me)) return { lines: [], event: null };
  const c = me.cloister ?? adopt(ctx, me);
  delete c.passed;
  // ผู้เล่นกลับมาคุมพระที่เคยส่งเรือนไปแล้ว: พรรษาระหว่างนั้นนับให้ครบ
  const missed = thisYear(ctx) - 1 - c.counted;
  if (missed > 0) { c.rains += missed; c.counted += missed; }
  const lines = company(ctx, me, c);
  if (dayOfYear(ctx, today(ctx)) >= RAINS_END && c.counted < thisYear(ctx)) {
    // บวชหลังเข้าพรรษาแล้ว ปีนั้นยังไม่นับ
    if (today(ctx) - c.since >= 90) lines.push(...countRains(ctx, me, c));
    else c.counted = thisYear(ctx);
  }
  if (today(ctx) < c.next) return { lines, event: null };
  const scene = pickScene(ctx, me, c);
  const early = scene && ['ordain.house', 'vassa.first_alms'].includes(scene.id);
  c.next = today(ctx) + (!scene ? 30 : early ? 14 : Math.round(ctx.rng.range(...C(ctx).gap)));
  if (!scene) return { lines, event: null };
  c.recent = [...c.recent, scene.id].slice(-4);
  markStudyScene(ctx, me, scene.id);
  const roles: Record<string, CharacterId> = { actor: me.id, mentor: c.mentorId!, peer: c.peerId!, ...(c.pupilId ? { pupil: c.pupilId } : {}), ...scene.roles };
  if (scene.id === 'monk.temple_boy') {
    const boy = spawnLocal(ctx, me, { sex: 'm', age: 8 + Math.floor(ctx.rng.range(0, 4)), distance: 'near', single: true });
    know(ctx, me, boy, 0.3);
    roles['boy'] = boy.id;
  }
  // พ่อไม่อยู่เรือนแล้ว พี่น้องมีเรื่องกันขึ้นมาใหม่
  if (scene.id === 'monk.kin_quarrel') for (const [x, y] of [['a', 'b'], ['b', 'a']] as const) setRelation(ctx, roles[x]!, roles[y]!, 'grudge', Math.max(0.25, relationStrength(ctx, roles[x]!, roles[y]!, 'grudge')));
  const event = prepareEvent(ctx, scene.id, roles);
  return { lines, event };
}

// ---- คนที่เรือนมีพระในตระกูล ----------------------------------------------------

/** พระที่ใกล้ที่สุดของคนนี้: ผัวเก่า พ่อ ลูก ปู่ตา พี่น้อง */
export function monkKin(ctx: Ctx, me: Character): Character | undefined {
  if (inRobe(me)) return undefined;
  const nodes = ctx.state.familyNodes;
  const mine = nodes[me.familyNodeId];
  if (!mine) return undefined;
  const of = (ids: Array<string | null | undefined>) => ids.map((id) => (id ? nodes[id] : undefined)).filter((n) => !!n);
  const parents = of([mine.fatherId, mine.motherId]);
  const near = [...parents, ...of(mine.childIds), ...of(parents.flatMap((p) => [p!.fatherId, p!.motherId])), ...of(parents.flatMap((p) => p!.childIds))]
    .map((n) => person(ctx, n!.characterId as CharacterId | undefined));
  const ex = Object.values(ctx.state.characters).find((c) => isAlive(c) && isMonk(c) && c.layLife?.wifeId === me.id);
  return [ex, ...near].find((c) => !!c && c !== me && isMonk(c) && placeOf(ctx, c) === placeOf(ctx, me));
}

/** ปีละไม่เกินหนึ่งเรื่องจากพระในตระกูล: คำแนะนำเมื่อเรือนมีเรื่องจริง ไม่งั้นไปใส่บาตร */
export function kinMonkEvent(ctx: Ctx): PreparedEvent | null {
  const me = person(ctx, ctx.state.meta.playerCharacterId);
  if (!me || inRobe(me) || ageOf(ctx, me) < 15) return null;
  const monk = monkKin(ctx, me);
  if (!monk) return null;
  const B = C(ctx);
  const year = thisYear(ctx);
  const poor = troubleNow(ctx, me, 'money');
  if ((poor || isHeavy(me)) && year - (me.marks?.['kinmonk'] !== undefined ? yearOf(ctx, me.marks['kinmonk']) : -99) >= B.kinEvery && ctx.rng.chance(B.adviceChance)) {
    (me.marks ??= {})['kinmonk'] = today(ctx);
    return prepareEvent(ctx, 'kinmonk.advice', { actor: me.id, kinMonk: monk.id });
  }
  const last = me.marks?.['kinmonk'];
  if ((last !== undefined && year - yearOf(ctx, last) < B.kinEvery) || !ctx.rng.chance(B.kinChance)) return null;
  (me.marks ??= {})['kinmonk'] = today(ctx);
  return prepareEvent(ctx, 'kinmonk.alms', { actor: me.id, kinMonk: monk.id });
}

/** กลับจากศึกปีก่อนแล้วใจยังหนัก */
export function afterWarEvent(ctx: Ctx): PreparedEvent | null {
  const me = person(ctx, ctx.state.meta.playerCharacterId);
  if (!me || me.sex !== 'm' || inRobe(me) || me.robeWish || whereabouts(ctx, me) !== 'home') return null;
  const went = Object.entries(ctx.state.meta.campaigns ?? {}).find(([k, s]) => s.mode === 'self' && s.soldier === me.id && me.marks?.[`afterwar:${k}`] === undefined);
  if (!went) return null;
  (me.marks ??= {})[`afterwar:${went[0]}`] = today(ctx); // ถามเฉพาะต้นปีแรกหลังกลับ ใจไม่หนักก็ผ่านไป
  const end = ctx.content.historyEvents.find((h) => h.resolve === went[0]);
  if (!end || thisYear(ctx) - end.year > 1 || me.stress < 0.3 || askRobeProblem(ctx, me) !== '') return null;
  const wife = livingSpouse(ctx, me);
  return prepareEvent(ctx, 'ordain.after_war', { actor: me.id, ...(wife ? { wife: wife.id } : {}) });
}

// ---- คำบนหน้าจอ ----------------------------------------------------------------

const WORDS: Record<CloisterValue, [string, string, string, string]> = {
  discipline: ['วัตรหย่อน', 'วัตรพอดีๆ', 'วัตรเคร่ง', 'วัตรเคร่งจนคนพูดถึง'],
  learning: ['ยังอ่อนเรื่องเรียน', 'เรียนมาพอสมควร', 'รู้มาก', 'รู้มากจนพระอื่นมาถาม'],
  following: ['คนยังไม่ค่อยรู้จัก', 'คนแถววัดคุ้นหน้า', 'คนนับถือ', 'คนนับถือไปถึงต่างตำบล'],
};
export const cloisterWord = (c: Cloister, v: CloisterValue): string => WORDS[v][c[v] < 0.25 ? 0 : c[v] < 0.5 ? 1 : c[v] < 0.75 ? 2 : 3];
export const PLACE_TH: Record<Cloister['place'], string> = { near: 'วัดใกล้เรือน', teacher: 'วัดของครูต่างตำบล', ruin: 'วัดร้างที่กำลังซ่อม' };
