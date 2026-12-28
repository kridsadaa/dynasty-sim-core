import type { FamilyNode, GameState } from '../core/types';

// ============================================================================
// แบบหน้า: คนหนึ่งใช้แบบเดิมทุกวัย พี่น้องไม่ซ้ำกันจนกว่าจะเกิน 5 คน
//  มีผลกับภาพเท่านั้น ไม่ใช้ RNG ของเกม ผลจำลองจึงไม่เปลี่ยน
// ============================================================================

export const LOOKS = 5;

/** คนที่ไม่มีแบบหน้าติดตัว (คนนอก เซฟเก่า): เลือกจาก id คงที่ตลอด */
export function lookOf(node: Pick<FamilyNode, 'id' | 'look'>): number {
  return node.look ?? hashLook(node.id);
}

function hashLook(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
  return (h >>> 0) % LOOKS;
}

/** คนรุ่นแรกของเกมใหม่: แบบหน้าตาม seed (คำนวณจากเลข seed ไม่จับ RNG) — ลูกหลานเหมือนตาม giveLook */
export const seedLook = (seed: number, who: string): number => hashLook(`${who}:${seed}`);

/** ลูกคนแรกหน้าเหมือนพ่อ (ลูกสาวเหมือนแม่) คนต่อมาใช้แบบที่พี่น้องเพศเดียวกันยังไม่ใช้ — เรียกหลังผูกพ่อแม่แล้ว */
export function giveLook(ctx: { state: Pick<GameState, 'familyNodes'> }, node: FamilyNode): void {
  const nodes = ctx.state.familyNodes;
  const parents = [node.fatherId, node.motherId].flatMap((id) => (id && nodes[id]) || []);
  const like = parents.find((p) => p.sex === node.sex) ?? parents[0];
  if (!like) return;
  const siblings = new Set(parents.flatMap((p) => p.childIds)).values();
  // พี่น้องที่ยังอยู่หนักกว่า: ซ้ำกับคนที่ตายแล้วดีกว่าซ้ำกับคนที่ยังเห็นหน้ากัน
  const used = [...siblings].flatMap((id) => (id !== node.id && nodes[id]?.sex === node.sex ? [nodes[id]!] : []));
  const first = lookOf(like);
  const order = Array.from({ length: LOOKS }, (_, i) => (first + i) % LOOKS);
  const times = (l: number) => used.reduce((n, u) => n + (lookOf(u) !== l ? 0 : u.deathYear === null ? 100 : 1), 0);
  node.look = order.reduce((best, l) => (times(l) < times(best) ? l : best));
}

/** เซฟก่อนมีแบบหน้า: แจกให้ครบตอนโหลด ตามลำดับเกิด พี่น้องที่เกิดแล้วจึงไม่ซ้ำกัน */
export function fillLooks(state: Pick<GameState, 'familyNodes'>): void {
  const missing = Object.values(state.familyNodes).filter((n) => n.look === undefined);
  for (const n of missing.sort((a, b) => a.birthYear - b.birthYear || (a.id < b.id ? -1 : 1))) giveLook({ state }, n);
}
