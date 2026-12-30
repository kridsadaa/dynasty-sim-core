import { ageOf, isAlive, yearOf, type Ctx } from '../core/ctx';
import type { Character, Dynasty, EventDefId, FamilyNode, PrestigeSource, TagId } from '../core/types';
import { postName, postOf } from './career';
import { kinTie } from './mourning';

// ============================================================================
// บารมีตระกูล: ทางเดียวที่แต้มขึ้นลง พร้อมจดที่มา (docs/design-era-life.md ข้อ ง)
//  addPrestige  ทุกระบบเรียกตัวนี้ ห้ามแก้ dyn.prestige ตรงๆ · ไม่ต่ำกว่า 0 · จดเฉพาะตระกูลของผู้เล่น (Dynasty.prestigeLog)
//  kinRows      ญาติที่ครองตำแหน่งอยู่ตอนนี้ให้ปีละเท่าไร — ใช้ทั้งตอนบวกจริงและตอนบอกผู้เล่น
//  kinFall      ญาติต้องโทษ ตระกูลเสียตามความใกล้ รวมไม่เกิน kinLossCap ต่อปี
//  ตัวเลขทั้งหมดเป็นของเกม (balance.kinPrestige)
// ============================================================================

const K = (ctx: Ctx) => ctx.content.balance.kinPrestige;
export const dynastyOf = (ctx: Ctx, ch: Character): Dynasty | undefined => (ch.dynastyId ? ctx.state.dynasties[ch.dynastyId] : undefined);

/**
 * บารมีขึ้นหรือลง คืนค่าที่เปลี่ยนจริง
 * what: เรื่องอะไร (ข้อความไทยสั้นๆ) หรือ event ที่ทำให้เกิด (หน้าจอใช้หัวเรื่องของ event นั้น)
 * yearly: แต้มประจำปีของเรื่องเดิม — รายการล่าสุดเก็บแค่ของปีล่าสุด ไม่ดันเรื่องอื่นตกไป (event เดิมที่เกิดซ้ำก็เช่นกัน)
 */
export function addPrestige(ctx: Ctx, dyn: Dynasty | undefined, delta: number, source: PrestigeSource, what: string | { event: EventDefId }, yearly = false): number {
  if (!dyn || !delta) return 0;
  const before = dyn.prestige;
  dyn.prestige = Math.max(0, before + delta);
  const got = dyn.prestige - before;
  if (!got || dyn.id !== ctx.state.meta.playerDynastyId) return got;
  const year = yearOf(ctx, ctx.state.meta.day);
  const log = (dyn.prestigeLog ??= { since: year, sum: {}, recent: [] });
  log.sum[source] = (log.sum[source] ?? 0) + got;
  log.year = log.year?.at === year ? { ...log.year, sum: log.year.sum + got } : { at: year, sum: got };
  const about = typeof what === 'string' ? { what } : what;
  const same = log.recent.findIndex((r) => r.source === source && (typeof what === 'string' ? r.what === what : r.event === what.event) && (yearly || typeof what !== 'string' || r.year === year));
  const old = same < 0 ? undefined : log.recent.splice(same, 1)[0];
  log.recent.unshift({ year, source, amount: got + (old?.year === year ? old.amount : 0), ...about });
  log.recent.length = Math.min(log.recent.length, K(ctx).recent);
  return got;
}

/** เปลี่ยนตัวผู้เล่น: เริ่มนับยอดของรุ่นใหม่ (งานศพของคนก่อนและส่วนที่ลดตอนเปลี่ยนรุ่นนับในรุ่นใหม่) */
export function newPrestigeGeneration(ctx: Ctx, dyn: Dynasty): void {
  dyn.prestigeLog = { since: yearOf(ctx, ctx.state.meta.day), sum: {}, recent: dyn.prestigeLog?.recent ?? [], ...(dyn.prestigeLog?.year ? { year: dyn.prestigeLog.year } : {}), ...(dyn.prestigeLog?.kinLost ? { kinLost: dyn.prestigeLog.kinLost } : {}) };
}

export interface KinTieNear { near: number; tie: TagId }
/** ญาติคนนี้ใกล้เราแค่ไหนในสายตาคนนอก (1 ใกล้สุด) และเรียกเขาว่าอะไร — ไม่ใช่ญาติในวงนี้ = undefined */
export function kinNear(ctx: Ctx, me: Character, other: Character): KinTieNear | undefined {
  if (me === other) return undefined;
  const [first, second, third] = K(ctx).near;
  const close = kinTie(ctx, me, other);
  if (close) return { near: close.rank <= 3 ? first : second, tie: close.tie }; // คู่ ลูก พ่อแม่ พี่น้อง / หลาน ปู่ย่าตายาย
  const nodes = ctx.state.familyNodes;
  const mine = nodes[me.familyNodeId];
  const theirs = nodes[other.familyNodeId];
  if (!mine || !theirs) return undefined;
  const up = (n: FamilyNode | undefined) => [n?.fatherId, n?.motherId].filter((x): x is FamilyNode['id'] => !!x);
  const sibs = (a: FamilyNode | undefined, b: FamilyNode | undefined) => !!a && !!b && a !== b && up(a).some((p) => up(b).includes(p));
  const m = other.sex === 'm';
  const parentsOfTheirs = up(theirs).map((id) => nodes[id]);
  if (parentsOfTheirs.some((p) => sibs(p, mine))) return { near: second, tie: m ? 'kin:nephew' : 'kin:niece' };
  for (const [side, id] of [['f', mine.fatherId], ['m', mine.motherId]] as const) {
    const parent = id ? nodes[id] : undefined;
    if (!sibs(parent, theirs)) continue;
    const older = theirs.birthYear < parent!.birthYear;
    return { near: second, tie: older ? (m ? 'kin:uncle' : 'kin:aunt') : side === 'f' ? 'kin:father_younger_sibling' : 'kin:mother_younger_sibling' };
  }
  if (up(mine).some((a) => parentsOfTheirs.some((b) => sibs(nodes[a], b)))) return { near: third, tie: 'kin:cousin' };
  // เขยและสะใภ้: คู่ของลูกหรือของพี่น้องเรา
  if (theirs.spouseIds.some((id) => mine.childIds.includes(id) || sibs(nodes[id], mine))) return { near: third, tie: m ? 'kin:in_law_m' : 'kin:in_law_f' };
  return undefined;
}

/** "น้องชาย(คง)" — แบบเดียวกับคำเรียกญาติใน event */
export function kinName(ctx: Ctx, me: Character, other: Character): string {
  const tie = kinNear(ctx, me, other)?.tie;
  const word = tie === 'kin:parent' ? (other.sex === 'm' ? 'พ่อ' : 'แม่') : tie ? ctx.tags.label(tie) : '';
  return word ? `${word}(${other.name})` : other.name;
}

export interface KinRow { ch: Character; near: number; post: string; /** บารมีต่อปีที่ได้จริง 0 = ยังไม่นับ */ perYear: number }
/** ญาติที่ครองตำแหน่งราชการอยู่ มากไปน้อย · นับ top คนแรก รวมไม่เกิน cap ตระกูลที่บารมีสูงแล้วได้ครึ่งเดียว · ไม่นับตัวที่เล่น */
export function kinRows(ctx: Ctx, me: Character): KinRow[] {
  const B = K(ctx);
  const dyn = dynastyOf(ctx, me);
  const rows = Object.values(ctx.state.characters).flatMap((ch): KinRow[] => {
    const post = isAlive(ch) && ch !== me ? postOf(ctx, ch) : undefined;
    const kin = post && kinNear(ctx, me, ch);
    return post && kin ? [{ ch, near: kin.near, post: postName(ctx, ch), perYear: B.perYear[Math.min(post.rank, B.perYear.length - 1)]! * kin.near }] : [];
  }).sort((a, b) => b.perYear - a.perYear);
  const total = rows.slice(0, B.top).reduce((n, r) => n + r.perYear, 0);
  const scale = (total > B.cap ? B.cap / total : 1) * ((dyn?.prestige ?? 0) > B.halfAbove ? 0.5 : 1);
  return rows.map((r, i) => ({ ...r, perYear: i < B.top ? r.perYear * scale : 0 }));
}

/** 1 ม.ค.: บารมีรายปีจากตำแหน่งที่ญาติครองอยู่ — คืนหนึ่งบรรทัดบอกว่าใครให้มากที่สุด เมื่อมากพอให้รู้สึก (tell) */
export function kinPrestigeYearTick(ctx: Ctx): string | undefined {
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId];
  if (!isAlive(me)) return undefined;
  const rows = kinRows(ctx, me);
  for (const r of rows) addPrestige(ctx, dynastyOf(ctx, me), r.perYear, 'kin', `${kinName(ctx, me, r.ch)}เป็น${r.post}`, true);
  const top = rows[0];
  return top && top.perYear >= K(ctx).tell ? `ปีนี้คนเกรงใจตระกูลเราเพราะ${kinName(ctx, me, top.ch)}เป็น${top.post} · บารมี +${+top.perYear.toFixed(1)}` : undefined;
}

/** บารมีที่ได้เมื่อญาติคนนี้ได้เลื่อน — ใช้ทั้งตอนบอกบนปุ่มและตอนบวกจริง (0 = ไม่ใช่ญาติในวง) */
export function kinRiseSize(ctx: Ctx, who: Character): number {
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId];
  return ctx.content.balance.raising.office.prestige * ((me && kinNear(ctx, me, who)?.near) ?? 0);
}
/** ญาติได้เลื่อนตำแหน่ง */
export function kinRise(ctx: Ctx, who: Character): void {
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId];
  if (me) addPrestige(ctx, dynastyOf(ctx, me), kinRiseSize(ctx, who), 'kin', `${kinName(ctx, me, who)}ได้เป็น${postName(ctx, who)}`);
}

/** บารมีที่จะเสียเพราะญาติคนนี้ หลังหักเพดานของปีนี้แล้ว — ใช้ทั้งตอนบอกบนปุ่มและตอนหักจริง */
export function kinFallSize(ctx: Ctx, who: Character, kind: 'demoted' | 'removed' | 'trial'): number {
  const B = K(ctx);
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId];
  const near = me && kinNear(ctx, me, who)?.near;
  const log = me && dynastyOf(ctx, me)?.prestigeLog?.kinLost;
  const lost = log?.year === yearOf(ctx, ctx.state.meta.day) ? log.sum : 0;
  return near ? Math.max(0, Math.min(B.lossCap - lost, near * (kind === 'demoted' ? ctx.content.balance.raising.office.prestige : B[kind]))) : 0;
}
/** ญาติต้องโทษ: demoted ถูกลดขั้น · removed ถูกถอดเพราะความผิด · trial ตำแหน่งใหญ่ต้องคดี — คืนบารมีที่เสียจริง */
export function kinFall(ctx: Ctx, who: Character, kind: 'demoted' | 'removed' | 'trial'): number {
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId];
  const dyn = me && dynastyOf(ctx, me);
  const size = kinFallSize(ctx, who, kind);
  if (!dyn || size <= 0) return 0;
  const year = yearOf(ctx, ctx.state.meta.day);
  const lost = dyn.prestigeLog?.kinLost?.year === year ? dyn.prestigeLog.kinLost.sum : 0;
  const got = -addPrestige(ctx, dyn, -size, 'kin', `${kinName(ctx, me!, who)}${{ demoted: 'ถูกลดตำแหน่ง', removed: 'ถูกถอดจากราชการ', trial: 'ต้องคดี' }[kind]}`);
  if (got > 0 && dyn.prestigeLog) dyn.prestigeLog.kinLost = { year, sum: lost + got };
  return got;
}

/** ผู้ใหญ่พอจะรับรู้และตัดสินใจเรื่องของญาติ */
export const hearsKin = (ctx: Ctx, me: Character): boolean => isAlive(me) && ageOf(ctx, me) >= 15;
