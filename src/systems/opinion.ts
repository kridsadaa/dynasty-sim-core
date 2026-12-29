import type { Ctx } from '../core/ctx';
import type { CharacterId, RelationKind } from '../core/types';
import { houseReason } from './houseStyle';
import { kinBase, sumParts } from './kinfolk';

// ============================================================================
// Opinion — ความรู้สึกที่ from มีต่อ to เป็นตัวเลขเดียว −100..100 สำหรับแสดงผล
//
//  รวมจาก Relation หลายชนิดที่ระบบอื่นเก็บไว้ (เพื่อน ความรัก ความแค้น บุญคุณ …) — ไม่ได้เก็บเพิ่มใน state
//  เรือนที่เจ้าของเลือกแบบปลูกเองบวกหรือลบไม่เกิน 5 (houseStyle.ts houseReason) คิดจากคนมองวันนี้ ไม่สะสม
//  น้ำหนักแต่ละชนิดเป็นค่าของเกม: ความแค้นหนักกว่ามิตรภาพ (ลืมยากกว่า)
// ============================================================================

//  เกมที่เริ่มตั้งแต่ 0.26: ญาติทุกคนมีค่าตั้งต้นตามความใกล้ของเรือนและการไปมาหาสู่ (kinfolk.ts kinBase)

const AFFECTION = 60;
const WEIGHT: Partial<Record<RelationKind, number>> = {
  friend: 50, gratitude: 40, spouse: 30, acquaintance: 15, grudge: -80, rival: -30,
};

/** พ่อแม่ ลูก ผัวเมีย — ความรักใคร่มีค่าตั้งต้นเสมอ (will.ts bond) แม้ยังไม่เคยมีเรื่องให้เปลี่ยน */
function closeKin(ctx: Ctx, from: CharacterId, to: CharacterId): boolean {
  const S = ctx.state;
  const fromNode = S.characters[from]?.familyNodeId;
  const a = fromNode ? S.familyNodes[fromNode] : undefined;
  const b = S.characters[to]?.familyNodeId;
  return !!a && !!b && (a.fatherId === b || a.motherId === b || a.childIds.includes(b) || a.spouseIds.includes(b));
}

export interface OpinionPart { why: string; v: number }
const WHY: Partial<Record<RelationKind, [good: string, bad: string]>> = {
  friend: ['เป็นเพื่อนกัน', 'เลิกคบกันแล้ว'], gratitude: ['บุญคุณที่เคยมีต่อกัน', 'บุญคุณที่ค้างกันอยู่'], spouse: ['แต่งงานอยู่กินกันมา', 'แต่งงานอยู่กินกันมา'],
  acquaintance: ['รู้จักคุ้นหน้ากัน', 'รู้จักคุ้นหน้ากัน'], grudge: ['หายแค้นแล้ว', 'แค้นใจกันอยู่'], rival: ['เลิกแข่งกันแล้ว', 'แข่งดีกันอยู่'],
};

/** ส่วนประกอบก่อนปัดเศษ */
function rawParts(ctx: Ctx, from: CharacterId, to: CharacterId, assumed: boolean): OpinionPart[] {
  const S = ctx.state;
  const [a, b] = [S.characters[from], S.characters[to]];
  const out: OpinionPart[] = [];
  const stored = S.relations[`${from}|${to}|affection`]?.strength;
  // ญาติ: ค่าตั้งต้นตามความใกล้ของเรือน (kinfolk.ts) · เกมเก่า: เฉพาะพ่อแม่ ลูก ผัวเมีย
  const plain = ctx.content.balance.bond.affection;
  const base = (a && b && kinBase(ctx, a, b)) ?? (assumed || stored !== undefined ? [{ why: 'ความผูกพันแต่เดิม', v: plain }] : []);
  for (const p of base) out.push({ why: p.why, v: p.v * AFFECTION });
  if (stored !== undefined) {
    const since = stored - sumParts(base);
    if (since) out.push({ why: since > 0 ? 'เรื่องดีๆ ที่ผ่านมาด้วยกัน' : 'เรื่องที่บาดหมางกันมา', v: since * AFFECTION });
  }
  for (const [kind, w] of Object.entries(WEIGHT) as Array<[RelationKind, number]>) {
    const v = (S.relations[`${from}|${to}|${kind}`]?.strength ?? 0) * w;
    if (v) out.push({ why: WHY[kind]![v > 0 ? 0 : 1], v });
  }
  const house = houseReason(ctx, a, b);
  if (house) out.push({ why: `เห็นเรือนของ${b!.name}แล้วว่า${house.why}`, v: house.v });
  return out;
}

/** assumed = นับความรักใคร่ตั้งต้นด้วยแม้ยังไม่เคยจด — ใช้ตอนเทียบก่อนและหลังเลือก ค่าที่จดครั้งแรกตั้งต้นจากตรงนั้น */
export function opinion(ctx: Ctx, from: CharacterId, to: CharacterId, assumed = closeKin(ctx, from, to)): number {
  return Math.round(Math.max(-100, Math.min(100, sumParts(rawParts(ctx, from, to, assumed))))) || 0; // ไม่คืน −0
}

/** เหตุผลของตัวเลขใน opinion() เป็นจำนวนเต็มที่บวกกันได้เท่าตัวเลขนั้นพอดี — เศษและส่วนที่เกิน ±100 หักจากข้อที่หนักที่สุด */
export function opinionParts(ctx: Ctx, from: CharacterId, to: CharacterId): OpinionPart[] {
  const parts = rawParts(ctx, from, to, closeKin(ctx, from, to)).map((p) => ({ why: p.why, v: Math.round(p.v) }));
  const top = [...parts].sort((x, y) => Math.abs(y.v) - Math.abs(x.v))[0];
  if (top) top.v += opinion(ctx, from, to) - sumParts(parts);
  return parts.filter((p) => p.v);
}

export function opinionWord(v: number): string {
  return v >= 60 ? 'รักใคร่' : v >= 25 ? 'ชอบพอ' : v > -25 ? 'เฉยๆ' : v > -60 ? 'ไม่ชอบหน้า' : 'เกลียดชัง';
}

/** "ชอบพอ +35" — หน้าดูตัวละคร */
export function opinionLabel(v: number): string {
  return `${opinionWord(v)} ${v > 0 ? '+' : ''}${v}`;
}
