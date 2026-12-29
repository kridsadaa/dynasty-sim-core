import { ageOf, isAlive, type Ctx } from '../core/ctx';
import type { Character, Distance, FamilyNode, KinHome, Manner } from '../core/types';
import { capitalAt } from './places';

// ============================================================================
// ญาติและความผูกพันตั้งต้น (PLAN ข้อ 20 ก ค) — ถามอย่างเดียว ไม่แก้ state ไม่ใช้ rng
//
//  ความผูกพันตั้งต้น = เป็นอะไรกัน × เรือนอยู่ใกล้แค่ไหน + ไปมาหาสู่กันบ่อยไหม
//  ใช้ที่เดียวกันทั้ง will.ts (bond ที่ยังไม่เคยมีเรื่องให้จด) และ opinion.ts (ตัวเลขที่แสดง)
//  เกมที่เริ่มก่อน 0.26 ไม่มี meta.origin → คืน undefined ทุกอย่างเป็นแบบเดิม
// ============================================================================

export type Tie = 'spouse' | 'parent' | 'child' | 'sibling' | 'grandparent' | 'grandchild' | 'uncle' | 'nephew';

const parentsOf = (n: FamilyNode | undefined) => [n?.fatherId, n?.motherId].filter((x): x is FamilyNode['id'] => !!x);

/** other เป็นอะไรกับ me ตามผังตระกูล */
export function tieOf(ctx: Ctx, me: Character, other: Character): Tie | undefined {
  const N = ctx.state.familyNodes;
  const a = N[me.familyNodeId];
  const b = N[other.familyNodeId];
  if (!a || !b || a === b) return undefined;
  if (a.spouseIds.includes(b.id)) return 'spouse';
  const pa = parentsOf(a);
  const pb = parentsOf(b);
  if (pa.includes(b.id)) return 'parent';
  if (pb.includes(a.id)) return 'child';
  if (pa.some((p) => pb.includes(p))) return 'sibling';
  const ga = pa.flatMap((p) => parentsOf(N[p]));
  const gb = pb.flatMap((p) => parentsOf(N[p]));
  if (ga.includes(b.id)) return 'grandparent';
  if (gb.includes(a.id)) return 'grandchild';
  if (pb.some((p) => ga.includes(p))) return 'uncle';
  return pa.some((p) => gb.includes(p)) ? 'nephew' : undefined;
}

/** ลุง ป้า น้า อา — พี่ของพ่อหรือแม่เป็นลุงป้า น้องของแม่เป็นน้า น้องของพ่อเป็นอา */
export function uncleWord(ctx: Ctx, me: Character, other: Character): string | undefined {
  const N = ctx.state.familyNodes;
  const mine = N[me.familyNodeId];
  const theirs = N[other.familyNodeId];
  if (!mine || !theirs) return undefined;
  for (const [id, young] of [[mine.fatherId, 'อา'], [mine.motherId, 'น้า']] as const) {
    const p = id ? N[id] : undefined;
    if (!p || p.id === theirs.id || !parentsOf(p).some((g) => parentsOf(theirs).includes(g))) continue;
    // พ่อหรือแม่ถูกตัดออกจาก characters แล้วก็ยังมีปีเกิดในผัง
    const parent = p.characterId ? ctx.state.characters[p.characterId] : undefined;
    const older = parent ? other.birthDay < parent.birthDay : theirs.birthYear < p.birthYear;
    return older ? (other.sex === 'm' ? 'ลุง' : 'ป้า') : young;
  }
  return undefined;
}

/** คำเรียกนำหน้าชื่อของญาติรุ่นแรกที่อยู่คนละเรือน — ใช้ในบันทึก "น้า(แดง)" ไม่ใช่ชื่อลอยๆ ที่ผู้เล่นนึกไม่ออก */
export function kinName(ctx: Ctx, c: Character): string {
  const me = ctx.state.characters[ctx.state.meta.playerCharacterId];
  if (!me || !c.kinHome) return c.name;
  const N = ctx.state.familyNodes;
  const mine = N[me.familyNodeId];
  const grand = (['fatherId', 'motherId'] as const).find((k) => mine?.[k] && parentsOf(N[mine[k]!]).includes(c.familyNodeId));
  const word = grand ? (grand === 'fatherId' ? (c.sex === 'm' ? 'ปู่' : 'ย่า') : c.sex === 'm' ? 'ตา' : 'ยาย') : uncleWord(ctx, me, c);
  return word ? `${word}(${c.name})` : c.name;
}

export const kinHomeOf = (ctx: Ctx, c: Character): KinHome | undefined =>
  c.kinHome && !c.householdId ? ctx.state.meta.origin?.homes[c.kinHome.id] : undefined;

const placeNow = (ctx: Ctx, c: Character) =>
  (c.householdId ? ctx.state.households[c.householdId]?.placeId : kinHomeOf(ctx, c)?.placeId) ?? capitalAt(ctx);

export interface Nearness { how: 'home' | Distance; home?: KinHome }
/**
 * สองคนนี้อยู่ใกล้กันแค่ไหนวันนี้ — คิดระยะเฉพาะกับญาติรุ่นแรกที่มีเรือนของตัวเองตั้งแต่ก่อนเริ่มเรื่อง ย้ายเมืองจากกันแล้วก็นับว่าไกล
 * ลูกหลานรุ่นหลังโตมาด้วยกันแล้วค่อยแยกเรือน ระยะของเรือนใหม่จึงไม่ลดความผูกพัน (เรื่องแยกเรือนจดเป็น affection ใน branching.ts)
 */
export function nearness(ctx: Ctx, a: Character, b: Character): Nearness {
  if (a.householdId ? a.householdId === b.householdId : !b.householdId && !!a.kinHome && a.kinHome.id === b.kinHome?.id) return { how: 'home' };
  const home = kinHomeOf(ctx, a) ?? kinHomeOf(ctx, b);
  if (!home) return { how: 'home' };
  return { how: placeNow(ctx, a) !== placeNow(ctx, b) ? 'far' : home.distance === 'far' ? 'town' : home.distance, home };
}

export interface BondPart { why: string; v: number }
const FAR_WHY: Record<Distance, string> = { near: 'เรือนอยู่ละแวกเดียวกัน', town: 'เรือนอยู่คนละตำบล', far: 'เรือนอยู่คนละเมือง' };

/** ความผูกพันตั้งต้น (−1..1) แยกเป็นเหตุผลที่บวกกันได้ค่ารวมพอดี — ไม่ใช่ญาติ หรือเกมเก่า = undefined */
export function kinBase(ctx: Ctx, from: Character, to: Character): BondPart[] | undefined {
  if (!ctx.state.meta.origin) return undefined;
  const tie = tieOf(ctx, from, to);
  if (!tie) return undefined;
  const K = ctx.content.balance.kinfolk;
  if (tie === 'spouse') return [{ why: 'ผัวเมียกัน', v: ctx.content.balance.bond.affection }];
  if (tie === 'parent' || tie === 'child') {
    const warmth = (tie === 'parent' ? from : to).raisedIn?.warmth ?? 0;
    return [
      { why: 'พ่อแม่ลูกกัน', v: ctx.content.balance.bond.affection },
      ...(warmth ? [{ why: warmth > 0 ? 'เรือนนี้ใกล้ชิดกัน' : 'เรือนนี้ไม่ค่อยได้พูดกัน', v: warmth }] : []),
    ];
  }
  if (tie === 'sibling') return [{ why: 'พี่น้องกัน', v: K.sibling }];
  const grand = tie === 'grandparent' || tie === 'grandchild';
  const by = grand ? K.grand : K.uncle;
  const { how, home } = nearness(ctx, from, to);
  const parts: BondPart[] = [{ why: grand ? 'ปู่ย่าตายายกับหลาน' : 'ลุงป้าน้าอากับหลาน', v: by.home }];
  if (how !== 'home') parts.push({ why: FAR_WHY[how], v: by[how] - by.home });
  const visit = home ? K.visitBond[home.visits] : 0;
  if (visit) parts.push({ why: visit > 0 ? 'ไปมาหาสู่กันบ่อย' : 'นานๆ จะได้เจอกัน', v: visit });
  return parts;
}

export const sumParts = (parts: readonly BondPart[]): number => parts.reduce((n, p) => n + p.v, 0);

/** แบบบ้านจากนิสัยจริงของพ่อแม่และความผูกพันจริงของลูก (warmth = ต่างจากค่ากลางเท่าไร) */
export function mannerOf(ctx: Ctx, parents: readonly Character[], warmth: number): Manner {
  const W = ctx.content.balance.kinfolk.warmth;
  const mean = (k: 'agreeableness' | 'neuroticism') => parents.reduce((n, p) => n + p.personality[k], 0) / Math.max(1, parents.length);
  if (warmth < W.distantAt) return 'distant';
  if (mean('agreeableness') < 0.5) return 'strict';
  return mean('neuroticism') < W.easyBelow ? 'easy' : 'kind';
}

/** ปู่ย่าตายายลุงป้าน้าอารุ่นแรกที่ยังอยู่และอยู่เรือนของตัวเอง */
export const originKin = (ctx: Ctx, adult = false): Character[] =>
  Object.values(ctx.state.characters).filter((c) => isAlive(c) && !!kinHomeOf(ctx, c) && (!adult || ageOf(ctx, c) >= 18));

