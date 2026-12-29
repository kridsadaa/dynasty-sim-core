import type { AchievementView } from '../engine/protocol';
import { el } from './dom';
import { achMedal, medal, type MedalId } from './medal';

// ============================================================================
// หน้ารวมความสำเร็จและป้ายมุมจอ (กติกาอยู่ที่ systems/achievements.ts)
//  แถวหนึ่งวาดจาก achRow เท่านั้น — อันลับที่ยังไม่ปลดจึงไม่มีชื่อ วิธี ภาพ หรือ id หลุดเข้าไปในหน้าจอ
// ============================================================================

export interface AchRow { got: boolean; medal: MedalId; name: string; desc: string; year?: number }

/** known = ปลดในเกมก่อนๆ ของเครื่องนี้ */
export function achRow(a: AchievementView, known: ReadonlySet<string>): AchRow {
  const got = known.has(a.id) || a.year !== undefined;
  if (!got && a.secret) return { got, medal: 'ach.closed', name: 'ยังไม่เปิดเผย', desc: 'เล่นไปจะรู้เอง' };
  return { got, medal: achMedal(a.id), name: a.name, desc: a.desc, ...(a.year !== undefined ? { year: a.year } : {}) };
}

export function achItem(r: AchRow): HTMLElement {
  const li = el('li', undefined, r.got ? '' : 'locked');
  const body = el('div');
  body.append(el('b', r.name), el('span', r.desc));
  if (!r.got) body.append(el('span', ' (ยังไม่ได้)', 'sr')); // สีเทาบอกด้วยตาอย่างเดียว
  if (r.year !== undefined) body.append(el('div', `ปลดในเกมนี้ พ.ศ. ${r.year}`, 'muted'));
  li.append(medal(r.medal), body);
  return li;
}

/** ป้ายมุมจอตอนปลดได้ */
export function achToast(a: { id: string; name: string; desc: string }): HTMLElement {
  const t = el('div', undefined, 'toast won');
  const body = el('div');
  body.append(el('b', a.name), el('span', a.desc));
  t.append(medal(achMedal(a.id)), body);
  return t;
}
