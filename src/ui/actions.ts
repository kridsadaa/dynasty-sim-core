import type { CharacterView, DynastyView, KnownPersonView } from '../engine/protocol';
import { button, el } from './dom';
import { icon, type IconId } from './icons';

// ============================================================================
// "ทำได้ตอนนี้": สิ่งที่พร้อมทำจากข้อมูลที่หน้าจอมีอยู่แล้ว ไม่เกิน 3 เรื่อง
//  ขึ้นเฉพาะเรื่องที่กดแล้วทำได้จริง (เงินพอ อายุถึง มีสิทธิ์สั่ง) — เรือนแน่นแต่เงินไม่พอขยายจึงไม่ขึ้น
// ============================================================================

export type DoId = 'train' | 'crowded' | 'branch' | 'care' | 'perk' | 'legacy' | 'aim' | 'buy' | 'mend' | 'plant';
export type DoPage = 'skills' | 'house' | 'legacy' | 'known';
export interface DoItem { id: DoId; icon: IconId; title: string; detail: string; page: DoPage }
export interface DoState { player: CharacterView; dynasty: DynastyView | null; known: readonly KnownPersonView[] }

export const MAX_ITEMS = 3;

/** ทุกเรื่องที่ทำได้ เรียงตามความสำคัญ (ยังไม่ตัดเหลือ 3 และยังไม่หักที่กด "ไว้ก่อน") · จำนวนเงินเป็นตำลึง ผู้แสดงแปลงเอง */
export function doable({ player: p, dynasty, known }: DoState): DoItem[] {
  const out: DoItem[] = [];
  const s = p.skills;
  const h = p.household;
  if (s.idle) out.push({ id: 'train', icon: 'skill', page: 'skills', title: s.idle === 'none' ? 'เลือกสายฝึกวิชา' : 'เลือกสายฝึกวิชาใหม่', detail: s.idle === 'none' ? 'ยังไม่ได้ฝึกสายไหนอยู่' : 'สายที่ฝึกอยู่เรียนต่อไม่ได้แล้ว' });
  const grow = h?.expand?.canAfford ? h.expand : undefined;
  if (h?.crowded && grow) out.push({ id: 'crowded', icon: 'house', page: 'house', title: 'ขยายเรือนที่แน่นเกิน', detail: `อยู่กัน ${h.members} คน จุได้ ${h.capacity} คน ใช้ ${grow.cost} ตำลึง` });
  const mend = h?.state.tone === 'bad' ? h.state.acts.find((a) => !a.problem) : undefined;
  const plant = h?.hut ? h.state.acts.find((a) => a.id === 'board' && !a.problem) : undefined;
  if (plant) out.push({ id: 'plant', icon: 'house', page: 'house', title: 'ปลูกเรือนไม้แทนเรือนไม้ไผ่', detail: 'เรือนไม้ไผ่จุคนได้น้อยและกันฝนไม่อยู่' });
  else if (mend) out.push({ id: 'mend', icon: 'house', page: 'house', title: 'ซ่อมเรือนที่ทรุด', detail: h!.state.text });
  const canBuild = (h?.families ?? []).filter((f) => f.build && !f.build.sizes[0]!.problem);
  const price = (f: (typeof canBuild)[number]) => `ใช้ ${f.build!.sizes[0]!.cost} ตำลึงขึ้นไป`;
  if (h?.crowded && !grow && canBuild[0]) out.push({ id: 'crowded', icon: 'house', page: 'house', title: `ปลูกเรือนแยกให้${canBuild[0].name}`, detail: `อยู่กัน ${h.members} คน จุได้ ${h.capacity} คน ${price(canBuild[0])}` });
  const going = canBuild.find((f) => f.leavingSoon);
  if (going && !(h!.crowded && !grow)) out.push({ id: 'branch', icon: 'house', page: 'house', title: `${going.name}จะแยกเรือนปีหน้า`, detail: `ปลูกเรือนให้ได้ ${price(going)}` });
  const elder = h?.elders[0];
  if (elder) out.push({ id: 'care', icon: 'people', page: 'house', title: `${elder.name}ไม่มีคนดูแล`, detail: h!.elders.length > 1 ? `ญาติสูงวัย ${h!.elders.length} คนไม่มีคนวัยทำงานอยู่ด้วย ส่งคนไปอยู่ดูแลได้` : 'ส่งคนในเรือนเราไปอยู่ด้วยได้' });
  const perks = s.tracks.filter((t) => t.canUnlock);
  if (perks.length) out.push({ id: 'perk', icon: 'star', page: 'skills', title: 'ใช้แต้มวิชาที่เก็บไว้', detail: perks.map((t) => `สาย${t.name} ${t.points} แต้ม`).join(' · ') });
  if (dynasty?.legacies.some((l) => l.canUnlock)) out.push({ id: 'legacy', icon: 'legacy', page: 'legacy', title: 'จารึกมรดกตระกูล', detail: 'บารมีของตระกูลพอแล้ว' });
  if (!p.intent && !p.livelihood?.goal) {
    if (p.livelihood?.goals.some((g) => !g.problem)) out.push({ id: 'aim', icon: 'aim', page: 'house', title: 'เลือกเป้าหมายชีวิต', detail: 'ตอนนี้ยังไม่ได้ตั้งใจทำอะไร' });
    else if (known.some((k) => k.canBefriend)) out.push({ id: 'aim', icon: 'talk', page: 'known', title: 'ผูกมิตรกับคนนอกบ้าน', detail: 'ตอนนี้ยังไม่ได้ตั้งใจทำอะไร' });
  }
  if (grow && !h!.crowded) out.push({ id: 'buy', icon: 'house', page: 'house', title: `ขยายเป็น${grow.nextName}`, detail: `จุได้ ${grow.nextCapacity} คน ใช้ ${grow.cost} ตำลึง` });
  else if (h?.buyLand?.canAfford) out.push({ id: 'buy', icon: 'rice', page: 'house', title: 'ซื้อที่นาเพิ่ม', detail: `ใช้ ${h.buyLand.cost} ตำลึง ได้เพิ่มปีละราว ${h.buyLand.yearly.toFixed(1)} ตำลึง` });
  return out;
}

/** กด "ไว้ก่อน" แล้วเงียบไป 3 ปีของตัวละครคนนั้น */
export const SNOOZE_YEARS = 3;
export type Snoozed = Partial<Record<DoId, { id: string; year: number }>>;
export function snoozed(s: Snoozed, id: DoId, who: { id: string; year: number }): boolean {
  const off = s[id];
  // ปีน้อยกว่าที่จดไว้ = เริ่มเกมใหม่หรือโหลดเซฟเก่า ให้ชวนตามปกติ
  return !!off && off.id === who.id && who.year >= off.year && who.year < off.year + SNOOZE_YEARS;
}

export function doList(items: readonly DoItem[], next: string | null, host: { go: (i: DoItem) => void; later: (id: DoId) => void; coin: (t: string) => string }): HTMLElement[] {
  const rows = items.map((i) => {
    const row = el('div', undefined, 'do-item');
    const go = button('', () => host.go(i), 'do-go');
    const text = el('span');
    text.append(el('b', i.title), ' ', el('small', host.coin(i.detail)));
    go.append(icon(i.icon), text);
    const later = button('ไว้ก่อน', () => host.later(i.id), 'later');
    later.setAttribute('aria-label', `ไว้ก่อน: ${i.title}`);
    row.append(go, later);
    return row;
  });
  return next ? [...rows, el('p', `ต่อไป: ${next}`, 'do-next')] : rows;
}
