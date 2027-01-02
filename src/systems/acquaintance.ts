import { ageOf, inRobe, isAlive, must, yearOf, WED_AGE, grown, type Ctx } from '../core/ctx';
import type { Character, CharacterId, Distance, RelationKind, TradeDef } from '../core/types';
import { livingSpouse, marriedShare, marriesThisYear, namesInUse, pickName, singleSpawnAge, spawnCharacter, spouseNamesOfDynasty } from './factory';
import { institutionActive } from './eras';
import { forget } from './talk';
import { templeTies } from './vassa';

// ============================================================================
// คนรู้จักนอกตระกูล — เพื่อนบ้าน คนต่างตำบล คนต่างเมืองที่พบในงานวัด
//
//  ผู้เล่นรู้จักใคร = Relation 'acquaintance' จากผู้เล่นไปหาคนนั้น (0 เคยเห็นหน้า .. 1 สนิท)
//  ปีละครั้ง: คนที่ยังไม่มีคู่อาจออกเรือนไปนอกฉาก · คนที่ไม่ค่อยสนิทห่างหายไป · ได้รู้จักคนใหม่
//  ครอบครัวของคนนอกไม่ได้จำลอง — เก็บแค่ระยะทางกับอาชีพของบ้าน (Character.local)
//  คนที่ไม่มีใครในฉากรู้จักแล้ว (เช่นหลังผู้เล่นเปลี่ยนรุ่น) ถูกลบทิ้ง → เซฟไม่โตตามเวลา
// ============================================================================

const relId = (from: CharacterId, to: CharacterId, kind: RelationKind) => `${from}|${to}|${kind}`;

export function relationStrength(ctx: Ctx, from: CharacterId, to: CharacterId, kind: RelationKind): number {
  return ctx.state.relations[relId(from, to, kind)]?.strength ?? 0;
}

export function setRelation(ctx: Ctx, from: CharacterId, to: CharacterId, kind: RelationKind, strength: number): void {
  const id = relId(from, to, kind);
  const prev = ctx.state.relations[id];
  ctx.state.relations[id] = {
    id, from, to, kind, strength: Math.max(-1, Math.min(1, strength)), sinceDay: prev?.sinceDay ?? ctx.state.meta.day,
  };
}

export const familiarity = (ctx: Ctx, from: CharacterId, to: CharacterId) => relationStrength(ctx, from, to, 'acquaintance');

/** คนนอกตระกูลที่ยังมีชีวิตซึ่ง ch รู้จัก */
export function knownLocals(ctx: Ctx, ch: Character): Character[] {
  const out: Character[] = [];
  for (const r of Object.values(ctx.state.relations)) {
    if (r.kind !== 'acquaintance' || r.from !== ch.id) continue;
    const other = ctx.state.characters[r.to];
    if (isAlive(other) && other.local) out.push(other);
  }
  return out;
}

export function tradeOf(ctx: Ctx, ch: Character): TradeDef | undefined {
  return ch.local ? ctx.content.trades.find((t) => t.id === ch.local!.trade) : undefined;
}

/** คนนอกที่ยังไม่มีคู่ (ไม่ได้ออกเรือนนอกฉาก และไม่มีคู่ครองในฉาก) */
export const isSingle = (ctx: Ctx, ch: Character) =>
  !ch.local?.wed && !ch.promise && !livingSpouse(ctx, ch) && !Object.values(ctx.state.characters).some((c) => c.eloped?.withId === ch.id);

export interface LocalOpts {
  sex: 'm' | 'f';
  age: number;
  distance: Distance;
  trade?: TradeDef;
  /** ชื่อที่ห้ามใช้เพิ่ม (เช่น สะใภ้/เขยของพี่น้อง สำหรับคู่ที่ผู้ใหญ่ทาบทาม) */
  avoid?: ReadonlySet<string>;
  /** สร้างมาเป็นคนที่ยังไม่มีคู่ (คนให้เกี้ยว) — ไม่ระบุ = ออกเรือนแล้วหรือยังตามวัย */
  single?: boolean;
}

export function spawnLocal(ctx: Ctx, knower: Character, o: LocalOpts): Character {
  const trade = o.trade ?? must(ctx.rng.weighted(ctx.content.trades, (t) => (t.estate === 'that' && !institutionActive(ctx, 'slavery') ? 0 : t.weight)), 'trade');
  const year = yearOf(ctx, ctx.state.meta.day);
  // ชื่อไม่ซ้ำกับคนที่ผู้เล่นรู้จักอยู่แล้ว (รายชื่อในแผงอ่านไม่รู้เรื่อง) และเลี่ยงชื่อที่คนในตระกูลใช้อยู่
  const avoid = new Set([knower.name, ...knownLocals(ctx, knower).map((c) => c.name), ...spouseNamesOfDynasty(ctx, knower.dynastyId), ...(o.avoid ?? [])]);
  const ch = spawnCharacter(ctx, {
    name: pickName(ctx, o.sex, trade.estate, avoid, namesInUse(ctx, knower.dynastyId, year)),
    sex: o.sex, birthYear: year - o.age, estate: trade.estate, dynastyId: null, householdId: null,
  });
  ch.local = { distance: o.distance, trade: trade.id };
  if (!o.single && ctx.rng.chance(marriedShare(ctx, o.sex, o.age))) ch.local.wed = true;
  return ch;
}

/**
 * คนนอกต่างเพศที่ยังไม่มีคู่และอายุใกล้กัน (ไม่เกิน 6 ปี และถึงวัยออกเรือนแล้ว — WED_AGE) — สุ่มจากคนที่ ch รู้จัก
 * ไม่มีและ spawn → คนใหม่ละแวกบ้าน; ได้ใครมาก็อย่างน้อยเคยเห็นหน้ากัน
 */
export function singlePeer(ctx: Ctx, ch: Character, spawn: boolean, fits: (c: Character) => boolean = () => true): Character | undefined {
  const sex = ch.sex === 'm' ? 'f' : 'm';
  // อายุราวคราวเดียวกัน แต่ไม่เลยช่วงออกเรือนของอีกฝ่าย (คนใหม่ไม่ใช่สาวแก่)
  const age = singleSpawnAge(ctx, sex, ageOf(ctx, ch), WED_AGE);
  const close = (c: Character) => Math.abs(ageOf(ctx, c) - age) <= 6;
  const candidates = knownLocals(ctx, ch).filter((c) => c.sex === sex && isSingle(ctx, c) && close(c) && grown(ctx, c) && fits(c));
  let other = ctx.rng.pick(candidates);
  if (!other && spawn) other = spawnLocal(ctx, ch, { sex, age: singleSpawnAge(ctx, sex, age + Math.floor(ctx.rng.range(-2, 3)), WED_AGE), distance: 'near', single: true });
  if (other && familiarity(ctx, ch.id, other.id) <= 0) setRelation(ctx, ch.id, other.id, 'acquaintance', 0.05);
  return other;
}

/**
 * ขุนนางที่ผู้เล่นพบในราชการ — คู่ขัดในกรม (rival) หรือขุนนางผู้ใหญ่ที่เอ็นดู (patron)
 * มีคนเดิมอยู่แล้วใช้คนเดิม เรื่องจึงต่อกันได้ (คนที่เคยกล่าวโทษกลับมาอีก) ไม่มีก็พบคนใหม่ในวัง
 * ความสัมพันธ์เก็บเป็น Relation จากผู้เล่นไปหาคนนั้น ชนิด rival/patron (ค่าบอกว่ายังผูกกันอยู่ ไม่ใช่ความรู้สึก)
 */
export function findCourtier(ctx: Ctx, actor: Character, kind: 'rival' | 'patron'): Character | undefined {
  return ctx.rng.pick(knownLocals(ctx, actor).filter((c) => relationStrength(ctx, actor.id, c.id, kind) > 0 && ageOf(ctx, c) < 70));
}

/** พบขุนนางคนใหม่ (เรียกหลังเลือก event แล้วเท่านั้น — ตอนไล่หา event ห้ามสร้างคน) */
export function newCourtier(ctx: Ctx, actor: Character, kind: 'rival' | 'patron'): Character {
  const age = ageOf(ctx, actor);
  const noble = must(ctx.content.trades.find((t) => t.estate === 'noble'), 'noble trade');
  const ch = spawnLocal(ctx, actor, {
    sex: 'm', distance: 'near', trade: noble,
    age: kind === 'patron' ? Math.min(68, Math.max(age + 15, 45)) : Math.max(20, age + Math.round(ctx.rng.range(-6, 6))),
  });
  ch.local!.wed = true;
  setRelation(ctx, actor.id, ch.id, 'acquaintance', 0.2);
  setRelation(ctx, actor.id, ch.id, kind, 0.3);
  return ch;
}

/** คนในราชการที่ผูกเรื่องกับผู้เล่นอยู่ — ห้ามห่างหายไปเองตอนรายชื่อเต็ม */
const tiedAtCourt = (ctx: Ctx, from: CharacterId, to: CharacterId) =>
  relationStrength(ctx, from, to, 'rival') > 0 || relationStrength(ctx, from, to, 'patron') > 0;

/** ลบคนนอกที่ไม่มีใครในฉากเกี่ยวข้องแล้ว — ไม่มีลูก/คู่ในผัง จึงลบ node ได้เลย */
export function forgetLocal(ctx: Ctx, ch: Character): void {
  const S = ctx.state;
  for (const r of Object.values(S.relations)) if (r.from === ch.id || r.to === ch.id) delete S.relations[r.id];
  for (const i of Object.values(S.intents)) if (i.targetId === ch.id) delete S.intents[i.id];
  for (const id of ch.memoryIds) delete S.memories[id];
  for (const id of ch.traitIds) delete S.traits[id];
  for (const id of ch.woundIds) delete S.wounds[id];
  for (const id of ch.bodyPartIds) delete S.bodyParts[id];
  for (const c of Object.values(S.characters)) if (c.talks?.[ch.id]) forget(c, ch.id);
  delete S.familyNodes[ch.familyNodeId];
  delete S.characters[ch.id];
}

export const DISTANCE_TH: Record<Distance, string> = { near: 'ละแวกบ้าน', town: 'ต่างตำบล', far: 'ต่างเมือง' };

/** "ลูกสาวบ้านช่างทอง" — ใช้ใน log และแผงคนที่รู้จัก */
export function localOrigin(ctx: Ctx, ch: Character): string {
  if (ch.social.estate === 'monk') return 'พระที่วัด';
  const who = ageOf(ctx, ch) < 25 ? (ch.sex === 'f' ? 'ลูกสาว' : 'ลูกชาย') : 'คน';
  return `${who}บ้าน${tradeOf(ctx, ch)?.label.th ?? ''}`;
}

/** ปีละครั้ง — คืน log ของผู้เล่น; keep = คนที่ event ค้างของผู้เล่นอ้างถึงอยู่ ห้ามลบและห้ามออกเรือนไปกับคนอื่นก่อน (เช่น คู่ที่ผู้ใหญ่มาทาบทามให้ลูก) */
export function meetPeople(ctx: Ctx, keep: Iterable<CharacterId> = []): string[] {
  const awaited = new Set(keep);
  const S = ctx.state;
  const L = ctx.content.balance.locals;
  const W = ctx.content.balance.world;
  const player = S.characters[S.meta.playerCharacterId];
  if (!isAlive(player)) return [];
  const out: string[] = [];
  // คนที่กำลังเกี้ยว/หมั้นอยู่ ห้ามห่างหายหรือถูกลบ
  const intentTargets = new Set([...Object.values(S.intents).map((i) => i.targetId), ...awaited]);
  if (player.betrothal) intentTargets.add(player.betrothal.toId);
  if (player.eloped) intentTargets.add(player.eloped.withId);
  for (const id of templeTies(ctx, player)) intentTargets.add(id);
  // คู่หมั้นของลูกหลาน และบ้านที่ถามมาให้เลือก (promise.ts)
  for (const c of Object.values(S.characters)) {
    if (c.promise && c.local) intentTargets.add(c.id);
    if (c.promiseOffers && S.meta.day - c.promiseOffers.day < ctx.content.balance.raising.promise.offerDays) for (const id of c.promiseOffers.ids) intentTargets.add(id);
  }

  // คนนอกที่ผู้เล่นไม่รู้จักแล้ว (รุ่นก่อนรู้จัก ทายาทไม่ได้รับต่อ) → ลบ
  for (const ch of Object.values(S.characters)) {
    if (ch.local && familiarity(ctx, player.id, ch.id) <= 0 && !intentTargets.has(ch.id)) forgetLocal(ctx, ch);
  }

  const known = knownLocals(ctx, player);
  // ออกเรือนไปนอกฉาก — คนที่กำลังถูกเกี้ยวอยู่ก็อาจถูกคนอื่นชิงไป (tickIntents แจ้งเอง)
  for (const ch of known) {
    if (!isSingle(ctx, ch) || ch.social.estate === 'monk' || !marriesThisYear(ctx, ch.sex, ageOf(ctx, ch)) || awaited.has(ch.id) || (ch.id === player.temple?.friendId && inRobe(player))) continue; // เพื่อนเณรยังอยู่วัดด้วยกัน
    ch.local!.wed = true;
    if (familiarity(ctx, player.id, ch.id) >= 0.3 && !intentTargets.has(ch.id)) out.push(`${ch.name}ออกเรือนไปแล้ว`);
  }

  const age = ageOf(ctx, player);
  if (age < L.startAge) return out;
  const cap = age < 14 ? L.maxKnown[0] : L.maxKnown[1];
  let alive = known.filter(isAlive);

  // เต็มแล้ว → คนที่ไม่ค่อยสนิทห่างหายไป เปิดที่ให้คนใหม่
  if (alive.length >= cap && ctx.rng.chance(L.fadeChance)) {
    // คนที่ออกเรือนไปแล้วห่างหายก่อน แล้วจึงคนที่รู้จักน้อยที่สุด
    const loosest = alive
      .filter((c) => !intentTargets.has(c.id) && !tiedAtCourt(ctx, player.id, c.id) && relationStrength(ctx, player.id, c.id, 'friend') < 0.5)
      .sort((a, b) => Number(isSingle(ctx, a)) - Number(isSingle(ctx, b)) || familiarity(ctx, player.id, a.id) - familiarity(ctx, player.id, b.id))[0];
    if (loosest && familiarity(ctx, player.id, loosest.id) < 0.5) {
      forgetLocal(ctx, loosest);
      alive = alive.filter((c) => c !== loosest);
    }
  }

  const single = !livingSpouse(ctx, player);
  const meet = Math.min(cap - alive.length, cap - alive.length >= 3 ? 2 : 1);
  for (let i = 0; i < meet; i++) {
    const opposite = single && age >= WED_AGE && age <= 35 && ctx.rng.chance(L.oppositeSexWhenSingle);
    const sex = opposite ? (player.sex === 'm' ? 'f' : 'm') : ctx.rng.chance(0.5) ? player.sex : player.sex === 'm' ? 'f' : 'm';
    // วัยหนุ่มสาวต่างเพศที่ยังไม่มีคู่: อยู่ในช่วงอายุออกเรือน ผู้หญิงมักอ่อนกว่า · อื่นๆ รุ่นราวคราวเดียวกัน (ออกเรือนแล้วหรือยังตามวัย)
    const r = ctx.rng.range(0, 1);
    const inRange = (a: number) => singleSpawnAge(ctx, sex, a, W.marriageAge[sex][0]);
    const otherAge = opposite
      ? inRange(sex === 'f' ? age - 1 - Math.floor(r * 7) : age + 1 + Math.floor(r * 7))
      : Math.max(3, age - 3 + Math.floor(r * 7));
    const distance = must(ctx.rng.weighted(Object.entries(L.distanceWeights) as Array<[Distance, number]>, ([, w]) => w), 'distance')[0];
    const ch = spawnLocal(ctx, player, { sex, age: otherAge, distance, single: opposite });
    setRelation(ctx, player.id, ch.id, 'acquaintance', Math.round(ctx.rng.range(0.1, 0.3) * 100) / 100);
    out.push(`${player.name}ได้รู้จักกับ${ch.name} ${localOrigin(ctx, ch)} ${DISTANCE_TH[distance]}`);
  }
  return out;
}
