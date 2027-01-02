import { ageOf, dayOfYear, inRobe, isAlive, isNovice, yearOf, type Ctx } from '../core/ctx';
import { clamp01 } from '../core/rng';
import type { Character, CharacterId, Condition, Effect, TempleLife } from '../core/types';
import { relationStrength, setRelation, spawnLocal } from './acquaintance';
import { prepareEvent, type PreparedEvent } from './events';
import { livingChildren, livingParents, livingSpouse } from './factory';
import { canRead } from './facts';
import { isMonk, ordainForLife } from './monk';
import { placeOf } from './places';
import { addPrestige, dynastyOf } from './prestige';
import { endRaising } from './raised';
import { raiseTie } from './raising';
import { addStress } from './stress';
import { newMentor } from './vassa';
import { besieged, siegeHush } from './war';
import { whereabouts } from './whereabouts';
import { adjustBond } from './will';

// ============================================================================
// เณรและธุระเรียน (PLAN 20b ขั้น 3, docs/design-monk-path.md ข้อ 5.1 5.5)
//
//  novice.send (ปีละครั้ง ช่วง 7–9 ขวบ) ──► เณรสามปี: เพื่อนเณร ครู แล้ว novice.stay
//  อยู่ต่อ = เณรยาว (temple.stay) นับเป็นคนครองผ้าเต็มตัว (inRobe) จนถึง novice.grown ตอน 20
//  pali.*: เลือกทางเรียน → ความรู้ขึ้นทุกปี → ปีที่มีสอบ เข้าสอบทีละชั้น หยุดหรือไปต่อได้ → เปรียญ
//  ความรู้ของเณรเก็บที่ temple.learn · บวชพระแล้วใช้ cloister.learning ต่อจากเดิม · ฉากของพระ cloister.ts เรียก studyScene
//  สึกแล้วเป็นเปรียญ → leave.scholar
//
//  lore: ritual.novice_schooling_1680s, social.novice_law_2326, social.pali_exam_old, social.pali_exam_nine, event.study_path_options
//  เกณฑ์ความรู้ โอกาสผ่าน และการเทียบชั้นเป็นตัวเลขของเกม
// ============================================================================

const B = (ctx: Ctx) => ctx.content.balance.ordination.study;
const today = (ctx: Ctx) => ctx.state.meta.day;
const thisYear = (ctx: Ctx) => yearOf(ctx, today(ctx));
const person = (ctx: Ctx, id: CharacterId | undefined): Character | undefined => {
  const c = id ? ctx.state.characters[id] : undefined;
  return isAlive(c) ? c : undefined;
};
const know = (ctx: Ctx, me: Character, c: Character, atLeast = 0.5) =>
  setRelation(ctx, me.id, c.id, 'acquaintance', Math.max(atLeast, relationStrength(ctx, me.id, c.id, 'acquaintance')));

type Scene = { id: string; weight: number; roles?: Record<string, CharacterId> };

// ---- สถานะ --------------------------------------------------------------------

export const isStudent = (me: Character): boolean => !!me.temple?.book && me.temple.book !== 'none';
export const learningOf = (me: Character): number => me.cloister?.learning ?? me.temple?.learn ?? 0;
export function addLearning(me: Character, delta: number): void {
  if (me.cloister) me.cloister.learning = clamp01(me.cloister.learning + delta);
  else if (me.temple) me.temple.learn = clamp01(me.temple.learn + delta);
}
/** ช่วงที่สอบเก้าประโยคแล้ว (ก่อนหน้านั้นสามชั้น ตรี โท เอก) */
const nine = (ctx: Ctx) => thisYear(ctx) >= B(ctx).nineFrom;

export const gradeText = (t: TempleLife | undefined): string | undefined =>
  !t?.grade ? undefined : t.old ? `เปรียญ${['ตรี', 'โท', 'เอก'][t.grade - 1]}` : `เปรียญ ${t.grade} ประโยค`;
/** บรรทัดบนแผงตัวละคร: ชั้นที่ได้ และความพร้อมของคนที่เรียนอยู่ */
export function studyText(ctx: Ctx, me: Character): string | undefined {
  const t = me.temple;
  if (!t) return undefined;
  const g = gradeText(t);
  if (!isStudent(me)) return g;
  const step = nextStep(ctx, t);
  const left = step === undefined ? undefined : learningOf(me) - needOf(ctx, step);
  const ready = left === undefined ? 'สอบครบทุกชั้นแล้ว' : left >= 0.1 ? 'ความรู้ถึงชั้นต่อไปแล้ว' : left >= -0.1 ? 'ใกล้ถึงชั้นต่อไป' : 'ยังต้องเรียนอีกหลายปี';
  return [g, `เรียนบาลีอยู่ ${ready}`, t.eyes === 'hurt' ? 'สายตาไม่ค่อยดี' : undefined].filter(Boolean).join(' · ');
}

function templeOf(ctx: Ctx, me: Character): TempleLife {
  return (me.temple ??= { place: 'near', since: thisYear(ctx), next: today(ctx) + 40, recent: [], learn: 0.2 + (canRead(ctx, me) ? 0.05 : 0), grade: 0 });
}
const friendOf = (ctx: Ctx, me: Character): Character | undefined => {
  const f = person(ctx, me.temple?.friendId);
  // เป็นพระแล้ว เพื่อนเณรที่สึกไปไม่ได้นั่งเรียนด้วยกันอีก
  if (!isMonk(me)) return f;
  return [f, person(ctx, me.cloister?.peerId)].find((c) => !!c && isMonk(c));
};
const isRival = (ctx: Ctx, me: Character, f: Character | undefined): boolean =>
  !!f && relationStrength(ctx, me.id, f.id, 'rival') > relationStrength(ctx, me.id, f.id, 'friend');

// ---- สอบ -----------------------------------------------------------------------

/** ชั้นถัดไปที่สอบได้: แบบเก่า 1–3 · แบบใหม่เริ่มที่สามประโยคแล้วทีละประโยคถึงเก้า */
function nextStep(ctx: Ctx, t: TempleLife): number | undefined {
  if (!nine(ctx)) return t.grade < 3 ? t.grade + 1 : undefined;
  return t.grade < 3 ? 3 : t.grade < 9 ? t.grade + 1 : undefined;
}
const needOf = (ctx: Ctx, step: number): number => (nine(ctx) ? B(ctx).need[step - 3] : B(ctx).needOld[step - 1]) ?? 1;
/** ปีที่มีสอบ: รัชกาลที่ 1–2 นานๆ ครั้ง · รัชกาลที่ 3 ทุกสามปี · ปลายรัชกาลที่ 5 ทุกปี (social.pali_exam_nine) · เว้นช่วงศึกและธนบุรีที่ยังไม่พบหลักฐานการสอบ */
export function examYear(ctx: Ctx, year = thisYear(ctx)): boolean {
  const [from, to] = B(ctx).noExam;
  const every = B(ctx).examEvery.filter(([since]) => year >= since).at(-1)?.[1] ?? 1;
  return (year < from || year > to) && year % every === 0;
}
/** แก้ชั้นแบบเก่าเป็นประโยคเมื่อเปลี่ยนวิธีสอบ (เทียบชั้นเป็นของเกม) */
function convert(ctx: Ctx, t: TempleLife): void {
  if (!t.old || !nine(ctx)) return;
  t.grade = [3, 5, 7][t.grade - 1]!;
  delete t.old;
}
export function passChance(ctx: Ctx, me: Character, how: 'literal' | 'taught'): number {
  const t = me.temple!;
  const step = nextStep(ctx, t);
  if (step === undefined) return 0;
  const mentor = person(ctx, me.cloister?.mentorId ?? t.masterId);
  const with_ = person(ctx, t.masterId) === mentor ? t.since : me.cloister ? yearOf(ctx, me.cloister.mentorSince ?? me.cloister.since) : thisYear(ctx);
  const close = !!mentor && thisYear(ctx) - with_ >= 5;
  const way = how === 'literal' ? (t.book === 'fast' ? -0.12 : t.book === 'slow' ? 0.1 : 0) : close ? 0.08 : -0.06;
  return Math.max(0.05, Math.min(0.95, 0.5 + (learningOf(me) - needOf(ctx, step)) * 2.5 + way - (t.eyes === 'hurt' ? 0.08 : 0) + (t.helped ? 0.05 : 0)));
}

/** ข้อเขียนแทนแปลปากเปล่า: ประโยค 1–3 ก่อน แล้วทุกประโยค */
const writing = (ctx: Ctx, t: TempleLife | undefined, grade = t?.grade ?? 0): boolean =>
  thisYear(ctx) >= (grade < 3 ? B(ctx).writtenLow : B(ctx).writtenAll);

// ---- ผลของตัวเลือก --------------------------------------------------------------

type Act = Extract<Effect, { op: 'temple' }>;
export interface TempleResult { notes: string[]; outcome?: { failed: boolean; textKey: string }; followUp?: string }

export function templeAct(ctx: Ctx, me: Character, e: Act): TempleResult {
  const year = thisYear(ctx);
  const done = (...notes: string[]): TempleResult => ({ notes });
  if (e.action === 'send') {
    me.marks = { ...me.marks, 'novice.asked': today(ctx) };
    if (!e.place || isNovice(ctx, me)) return done();
    const W = ctx.content.balance.world;
    me.temple = { ...templeOf(ctx, me), place: e.place, since: year, next: today(ctx) + 60, learn: e.place === 'city' ? 0.28 : 0.2 };
    me.skills['literacy'] = Math.max(me.skills['literacy'] ?? 0, W.noviceLiteracy);
    me.noviceUntilYear = year + W.noviceYears;
    me.wasNovice = true;
    me.topknotCutYear ??= year;
    return done(`${me.name}โกนหัวไปเป็นเณรเรียนหนังสือที่${e.place === 'city' ? 'วัดใหญ่ในเมือง' : 'วัดใกล้เรือน'}`);
  }
  const t = templeOf(ctx, me);
  switch (e.action) {
    case 'stay':
      if (!isNovice(ctx, me)) return done();
      endRaising(ctx, me);
      t.stay = true;
      me.noviceUntilYear = year + Math.max(1, 21 - ageOf(ctx, me));
      me.wasNovice = true;
      t.next = today(ctx) + 45;
      return done(`${me.name}เป็นเณรอยู่วัดต่อ`);
    case 'put': {
      // กฎพระสงฆ์ 2326 ข้อ 2: เณรโตที่ไม่ยอมบวชถูกโทษพร้อมอาจารย์ (lore: social.novice_law_2326) · โอกาสถูกเรียกเป็นของเกม
      t.put = (t.put ?? 0) + 1;
      if (year >= 2326 && year < B(ctx).lawUntil && ctx.rng.chance(B(ctx).caught)) {
        delete me.noviceUntilYear;
        const master = person(ctx, t.masterId);
        if (master) { adjustBond(ctx, master, me, 'affection', -0.3); setRelation(ctx, master.id, me.id, 'grudge', 0.3); }
        addStress(ctx, me, 0.12, 'strain', 'novice.grown');
        addPrestige(ctx, dynastyOf(ctx, me), -1.5, 'deed', 'เณรโตในตระกูลถูกเรียกไปลงโทษ');
        return { notes: [`${me.name}พ้นจากเป็นเณร กลับมาอยู่เรือน`], outcome: { failed: true, textKey: 'outcome.novice_grown.caught' } };
      }
      me.noviceUntilYear = year + 2;
      return { notes: [], outcome: { failed: false, textKey: 'outcome.novice_grown.put' } };
    }
    case 'ordain': return done(...ordain(ctx, me));
    case 'book':
      t.book = e.way;
      t.bookYear = year;
      return done();
    case 'eyes':
      t.eyes = e.how;
      return done();
    case 'rival': t.helped = e.help || undefined; if (!e.help) delete t.helped; return done();
    case 'sit': t.examFrom = t.grade; return { notes: [], followUp: 'pali.oral' };
    case 'answer': return answer(ctx, me, t, e.how);
    case 'stop': {
      const got = t.grade > (t.examFrom ?? t.grade);
      delete t.examFrom;
      return { notes: [], outcome: { failed: false, textKey: got ? 'outcome.pali_oral.stop' : 'outcome.pali_oral.stop_none' } };
    }
    case 'maha': {
      t.maha = e.to;
      if (!me.cloister && e.to !== 'teach') t.place = e.to === 'home' ? 'near' : 'city';
      if (me.cloister && e.to !== 'teach') {
        me.cloister.place = e.to === 'home' ? 'near' : 'teacher';
        me.cloister.placeYear = year;
      }
      return done();
    }
    case 'royal': {
      const out = ordain(ctx, me);
      if (me.cloister) me.cloister.following = clamp01(me.cloister.following + 0.2);
      me.marks = { ...me.marks, 'monk:naklaung': today(ctx) };
      addPrestige(ctx, dynastyOf(ctx, me), B(ctx).royalPrestige, 'deed', 'บวชเป็นนาคหลวง');
      return done(...out);
    }
  }
}

/** เณรบวชเป็นพระ ไม่กำหนดวันสึก — ครูกับเพื่อนเณรตามไปด้วย (startCloister) */
function ordain(ctx: Ctx, me: Character): string[] {
  delete me.noviceUntilYear;
  return ordainForLife(ctx, me, `${me.name}บวชเป็นพระ อยู่วัดต่อโดยไม่กำหนดวันสึก`);
}

function answer(ctx: Ctx, me: Character, t: TempleLife, how: 'literal' | 'taught'): TempleResult {
  const step = nextStep(ctx, t);
  if (step === undefined) return { notes: [] };
  const first = !t.grade;
  const written = writing(ctx, t); // ดูก่อนเลื่อนชั้น
  const said = (key: string) => `outcome.pali_oral.${key}${written ? '.written' : ''}`;
  if (!ctx.rng.chance(passChance(ctx, me, how))) {
    const got = t.grade > (t.examFrom ?? t.grade);
    delete t.examFrom;
    addStress(ctx, me, got ? 0.03 : 0.08, 'strain', 'pali.oral');
    return { notes: [], outcome: { failed: true, textKey: said(got || t.grade ? 'fail_keep' : 'fail') } };
  }
  t.grade = step;
  t.passYear = thisYear(ctx);
  if (nine(ctx)) delete t.old; else t.old = true;
  if (first) {
    me.marks = { ...me.marks, 'monk:maha': today(ctx) };
    addPrestige(ctx, dynastyOf(ctx, me), B(ctx).mahaPrestige, 'deed', 'สอบได้เปรียญ');
  }
  if (me.cloister) me.cloister.following = clamp01(me.cloister.following + 0.04);
  const more = nextStep(ctx, t) !== undefined;
  if (!more) delete t.examFrom;
  return { notes: [`${me.name}สอบได้${gradeText(t)}`], outcome: { failed: false, textKey: said(first ? 'first' : 'pass') }, ...(more ? { followUp: 'pali.oral' } : {}) };
}

// ---- เงื่อนไข --------------------------------------------------------------------

export function templeHolds(ctx: Ctx, me: Character, w: Extract<Condition, { type: 'temple' }>): boolean {
  const t = me.temple;
  const f = friendOf(ctx, me);
  switch (w.is) {
    case 'novice': return isNovice(ctx, me);
    case 'city': return t?.place === 'city';
    case 'student': return isStudent(me);
    case 'rival': return isRival(ctx, me, f);
    case 'old_friend': return !!f && f.id === t?.friendId;
    case 'nine': return nine(ctx);
    case 'passing': return t?.examFrom !== undefined && t.grade > t.examFrom;
    case 'ready': { const s = t && nextStep(ctx, t); return s !== undefined && learningOf(me) - needOf(ctx, s) >= 0.1; }
    case 'hurt': return t?.eyes === 'hurt';
    case 'may_wait': return (t?.put ?? 0) < B(ctx).maxPut;
    case 'strict': { const y = thisYear(ctx); return y >= 2326 && y < B(ctx).lawUntil; }
    case 'graded': return !!t?.grade;
    case 'writing': return writing(ctx, t);
  }
}

// ---- ส่งไปเป็นเณร -----------------------------------------------------------------

/** คนที่เรือนที่ถามเด็กเรื่องไปวัด: แม่ พ่อ แล้วจึงคนที่เลี้ยงมา */
function elderAtHome(ctx: Ctx, me: Character): Character | undefined {
  const near = (c: Character | undefined): c is Character => !!c && isAlive(c) && !!me.householdId && c.householdId === me.householdId && ageOf(ctx, c) >= 18;
  const parents = livingParents(ctx, me).filter(near);
  return parents.find((p) => p.sex === 'f') ?? parents[0] ?? me.caregiverIds.map((id) => ctx.state.characters[id]).find(near);
}
/** ญาติใกล้ตายระหว่างเป็นเณรยาว: งานศพอย่างเณร ไม่ใช่ฉากของคนอยู่เรือน (world.ts) */
export function noviceMourning(ctx: Ctx, me: Character, death: PreparedEvent | null): PreparedEvent | null {
  const t = me.temple;
  const gone = death?.instance.bindings['deceased'];
  if (!t || !gone) return null;
  company(ctx, me, t);
  return prepareEvent(ctx, 'novice.mourning', { actor: me.id, mentor: t.masterId!, deceased: gone });
}

/** ลูกของผู้เล่นและตัวผู้เล่นเอง: ถามก่อน ไม่ทอยแทน (world.ts lifeMilestones ข้ามคนเหล่านี้) */
export function asksBeforeNovice(ctx: Ctx, ch: Character): boolean {
  const me = person(ctx, ctx.state.meta.playerCharacterId);
  if (!me) return false;
  return (ch === me && !!elderAtHome(ctx, me)) || (ch !== me && !inRobe(me) && whereabouts(ctx, me) === 'home' && raiseTie(ctx, me, ch) === 'own' && !!me.householdId && ch.householdId === me.householdId);
}

export function noviceSendEvent(ctx: Ctx): PreparedEvent | null {
  const me = person(ctx, ctx.state.meta.playerCharacterId);
  if (!me || siegeHush(ctx, me)) return null;
  const year = thisYear(ctx);
  if (year >= 2307 && year <= 2310) return null;
  const [lo, hi] = B(ctx).sendAges;
  const fits = (c: Character) => c.sex === 'm' && ageOf(ctx, c) >= lo && ageOf(ctx, c) <= hi && !c.raising && !c.wasNovice && c.marks?.['novice.asked'] === undefined && whereabouts(ctx, c) === 'home';
  if (fits(me)) {
    const elder = elderAtHome(ctx, me);
    return elder ? prepareEvent(ctx, 'novice.send', { actor: me.id, elder: elder.id }) : null;
  }
  if (ageOf(ctx, me) < 18) return null;
  const kid = livingChildren(ctx, me).find((c) => fits(c) && asksBeforeNovice(ctx, c));
  return kid ? prepareEvent(ctx, 'novice.send_child', { actor: me.id, child: kid.id }) : null;
}

// ---- ทุกวัน ----------------------------------------------------------------------

/** ครูตายมีรูปใหม่มาแทน · เพื่อนเณรตายบอกไว้ แล้ววันหนึ่งมีเณรมาใหม่ (novice.friend อีกครั้ง) */
function company(ctx: Ctx, me: Character, t: TempleLife): string[] {
  const out: string[] = [];
  if (t.friendId && !person(ctx, t.friendId)) {
    out.push(`เณร${t.friendName ?? 'ที่นอนข้างกัน'}เป็นไข้ตาย เสื่อผืนข้างกันว่างอยู่`);
    delete t.friendId;
    delete t.helped;
  }
  if (!person(ctx, t.masterId)) {
    const m = newMentor(ctx, me);
    know(ctx, me, m);
    if (t.masterId) out.push(`พระอาจารย์รูปเดิมมรณภาพ พระอาจารย์${m.name}รับสอนเณรต่อ`);
    t.masterId = m.id;
  }
  return out;
}
function makeFriend(ctx: Ctx, me: Character, t: TempleLife): Character {
  const f = spawnLocal(ctx, me, { sex: 'm', age: Math.max(8, ageOf(ctx, me) + 1), distance: 'near', single: true });
  know(ctx, me, f);
  t.friendId = f.id;
  t.friendName = f.name;
  return f;
}
/** คนในวัดวัยเด็กห้ามห่างหายไปเอง (vassa.ts templeTies) */
export const studyTies = (me: Character): CharacterId[] => [me.cloister || !inRobe(me) ? undefined : me.temple?.masterId, me.temple?.friendId].filter((x): x is CharacterId => !!x);

/** ความรู้ของคนที่เรียนอยู่ขึ้นปีละครั้ง ยิ่งรู้มากยิ่งขึ้นช้า */
function yearOfStudy(ctx: Ctx, me: Character, t: TempleLife): void {
  const year = thisYear(ctx);
  if (t.learnYear === year) return;
  const fresh = t.learnYear === undefined;
  t.learnYear = year;
  if (fresh || !isStudent(me)) return;
  const S = B(ctx);
  const rate = S.rate[t.book as 'slow' | 'fast' | 'copy'] + ((me.cloister ? me.cloister.place === 'teacher' || t.maha === 'capital' : t.place === 'city') ? S.goodTemple : 0) + (t.eyes === 'reader' ? 0.02 : 0);
  addLearning(me, (1 - learningOf(me)) * rate);
  me.skills['literacy'] = Math.min(100, (me.skills['literacy'] ?? 0) + S.literacy * learningOf(me));
}

/** ฉากของคนเรียนบาลี ใช้ทั้งเณรยาวและพระ (cloister.ts pickScene) — due = เรื่องที่ถึงคราวแน่ pool = เรื่องที่สุ่มปนกับเรื่องอื่นได้ */
export function studyScenes(ctx: Ctx, me: Character): { due?: Scene; pool: Scene[] } {
  const t = templeOf(ctx, me);
  const year = thisYear(ctx);
  convert(ctx, t);
  const pool: Scene[] = [];
  const f = friendOf(ctx, me);
  const withFriend = f ? { roles: { friend: f.id } } : {};
  const monk = isMonk(me);
  const seen = (id: string) => me.seen?.[id] ?? 0;
  if (t.grade === 9 && !monk && ageOf(ctx, me) >= 20 && ageOf(ctx, me) <= 21 && !t.royalAsked && year >= B(ctx).royalFrom) {
    t.royalAsked = true;
    if (year >= B(ctx).royalOpen || ctx.rng.chance(B(ctx).royalRare)) return { due: { id: 'pali.naklaung', weight: 1 }, pool };
  }
  // ข่าวสอบได้ต้องยังใหม่ · คนที่ได้ชั้นไว้ก่อนตั้งกรุงใหม่ไม่มีเรื่องนี้ย้อนหลัง
  if (t.grade && !t.maha && year >= 2325 && year - (t.passYear ?? 0) <= 1) return { due: { id: 'pali.maha', weight: 1 }, pool };
  // เลือกธุระเรียน: เณรยาวถามทันที · พระถามเมื่ออ่านออกและอยู่ครบพรรษา
  if (!t.book || (t.book === 'none' && year - (t.bookYear ?? year) >= 6)) {
    const scene = { id: 'pali.first_book', weight: 5 };
    if (!monk) return { due: scene, pool };
    if ((me.cloister?.rains ?? 0) >= 1 && canRead(ctx, me)) pool.push(scene);
    return { pool };
  }
  if (!isStudent(me)) return { pool };
  const step = nextStep(ctx, t);
  if (step !== undefined && examYear(ctx) && year - (t.calledYear ?? 0) >= 3 && learningOf(me) >= needOf(ctx, step) - 0.1 && !besieged(ctx, me)) {
    t.calledYear = year;
    return { due: { id: 'pali.call', weight: 1, ...withFriend }, pool };
  }
  if (f && !inRivalGap(t, year)) pool.push({ id: 'pali.rival', weight: 2.5, roles: { friend: f.id } });
  if (!t.eyes && year - (t.bookYear ?? year) >= 4) pool.push({ id: 'pali.eyes', weight: seen('pali.eyes') ? 1 : 4 });
  return { pool };
}
const inRivalGap = (t: TempleLife, year: number) => year - (t.rivalYear ?? -99) < 7;

function noviceScene(ctx: Ctx, me: Character, t: TempleLife): Scene | undefined {
  const year = thisYear(ctx);
  const age = ageOf(ctx, me);
  const seen = (id: string) => me.seen?.[id] ?? 0;
  if (!t.stay) {
    // ปลายปีสุดท้าย
    // ศึกใกล้กรุง 2307–2310 ไม่ถาม ครบสามปีก็กลับเรือน (studyToday ส่งเณรยาวกลับปี 2308 อยู่แล้ว)
    if (!t.stayAsked && !(year >= 2307 && year <= 2310) && me.noviceUntilYear === year + 1 && dayOfYear(ctx, today(ctx)) >= 320) {
      t.stayAsked = true;
      const elder = livingParents(ctx, me).filter((p) => placeOf(ctx, p) === placeOf(ctx, me) && whereabouts(ctx, p) === 'home').sort((a, b) => Number(b.sex === 'f') - Number(a.sex === 'f'))[0];
      return { id: 'novice.stay', weight: 1, ...(elder ? { roles: { elder: elder.id } } : {}) };
    }
    if (!t.friendId) return { id: 'novice.friend', weight: 1 };
    if (age >= 9 && !seen('novice.master_eye')) return { id: 'novice.master_eye', weight: 1 };
    return undefined;
  }
  if (age >= 20 && t.grownYear !== year && t.grade !== 9) { t.grownYear = year; return { id: 'novice.grown', weight: 1 }; }
  const s = studyScenes(ctx, me);
  if (s.due) return s.due;
  if (age >= 20 && t.grownYear !== year) { t.grownYear = year; return { id: 'novice.grown', weight: 1 }; }
  if (!t.friendId) return { id: 'novice.friend', weight: 1 };
  if (!seen('novice.master_eye')) return { id: 'novice.master_eye', weight: 1 };
  const kin = livingParents(ctx, me).filter((p) => placeOf(ctx, p) === placeOf(ctx, me) && whereabouts(ctx, p) === 'home').sort((a, b) => Number(b.sex === 'f') - Number(a.sex === 'f'))[0];
  const pool: Scene[] = [
    ...s.pool,
    { id: 'novice.dye', weight: 2 },
    { id: 'novice.fair', weight: 2 },
    ...(age >= 12 ? [{ id: 'novice.little_one', weight: 2 }] : []),
    ...(age >= 12 && kin ? [{ id: 'novice.home_visit', weight: 2, roles: { elder: kin.id } }] : []),
  ].filter((x) => !t.recent.slice(-2).includes(x.id));
  return ctx.rng.weighted(pool, (x) => x.weight / (1 + 6 * seen(x.id)));
}

/** ทุกวัน: ชีวิตเณรของผู้เล่น ความรู้ที่เพิ่มทุกปี และเรื่องหลังสึกของคนเป็นเปรียญ */
export function studyToday(ctx: Ctx): { lines: string[]; event: PreparedEvent | null } {
  const none = { lines: [], event: null };
  const me = person(ctx, ctx.state.meta.playerCharacterId);
  if (!me || me.sex !== 'm') return none;
  if (isMonk(me)) {
    if (me.temple) { delete me.temple.left; yearOfStudy(ctx, me, me.temple); }
    return none;
  }
  if (!isNovice(ctx, me)) {
    const t = me.temple;
    if (t?.grade && thisYear(ctx) < 2325) t.left = true; // สึกก่อนตั้งกรุงใหม่ ไม่มีคนจากกรมมาตามย้อนหลัง
    if (!t?.grade || t.left || me.robe || me.homecoming || whereabouts(ctx, me) !== 'home' || me.office) return none;
    if (me.disrobedYear !== undefined && thisYear(ctx) - me.disrobedYear > 1) return none;
    t.left = true;
    const wife = livingSpouse(ctx, me);
    return { lines: [], event: prepareEvent(ctx, 'leave.scholar', { actor: me.id, ...(wife ? { wife: wife.id } : {}) }) };
  }
  const t = me.temple ?? Object.assign(templeOf(ctx, me), { next: today(ctx) + 20 });
  const year = thisYear(ctx);
  if (t.stay && year >= 2308 && year <= 2310) {
    // ศึกใกล้กรุง: ฉากของพระกับของคนที่เรือนไม่ได้เขียนไว้ให้เณรวัยรุ่น ให้กลับไปอยู่กับพ่อแม่
    delete me.noviceUntilYear;
    return { lines: [`ข่าวศึกมาถึงวัด พระอาจารย์ให้เณรกลับไปหาคนที่เรือน ${me.name}สึกกลับมา`], event: null };
  }
  yearOfStudy(ctx, me, t);
  // อายุ 20 แล้วต้องถูกถามก่อนพ้นปี ไม่รอรอบปกติ
  const due = t.stay && !t.grownYear && ageOf(ctx, me) >= 20;
  if (today(ctx) < t.next && !due) return none;
  const lines = company(ctx, me, t);
  const scene = noviceScene(ctx, me, t);
  const gap = B(ctx).gap;
  t.next = today(ctx) + (scene ? Math.round(ctx.rng.range(gap[0], gap[1])) : 20);
  // ปลายปีที่ต้องถามเรื่องอยู่ต่อ ไม่ให้เว้นเลยไป
  if (!t.stay && me.noviceUntilYear === year + 1) t.next = Math.min(t.next, Math.max(today(ctx) + 1, today(ctx) - dayOfYear(ctx, today(ctx)) + 322));
  if (!scene) return { lines, event: null };
  t.recent = [...t.recent, scene.id].slice(-3);
  if (scene.id === 'pali.rival') t.rivalYear = year;
  const friend = scene.id === 'novice.friend' ? makeFriend(ctx, me, t) : friendOf(ctx, me);
  return { lines, event: prepareEvent(ctx, scene.id, { actor: me.id, mentor: t.masterId!, ...(friend ? { friend: friend.id } : {}), ...scene.roles }) };
}
/** พระเจอฉาก pali.rival แล้ว (cloister.ts) */
export const markStudyScene = (ctx: Ctx, me: Character, id: string): void => { if (id === 'pali.rival' && me.temple) me.temple.rivalYear = thisYear(ctx); };
