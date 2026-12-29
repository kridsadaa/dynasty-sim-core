import type { InteractionView } from '../engine/protocol';
import { button, el } from './dom';

// ============================================================================
// หน้าต่างสิ่งที่ทำกับคนหนึ่งได้: กำลังทำ → หมวดต่างๆ → ที่ผ่านมา
//  ปุ่มที่ลงท้ายด้วย … เปิดหน้าที่สองในหน้าต่างเดิม มีปุ่มกลับ · ทำไม่ได้ก็บอกเหตุผล
// ============================================================================

export type InteractionAct = InteractionView['actions'][number];

function actButton(a: InteractionAct, press: () => void): HTMLElement {
  const b = el('button', undefined, 'opt') as HTMLButtonElement;
  b.type = 'button';
  b.append(el('strong', a.label));
  if (a.problem) b.append(el('span', `ทำไม่ได้: ${a.problem}`, 'note'));
  else if (a.hint) b.append(el('span', a.hint, 'note'));
  b.disabled = !!a.problem;
  b.onclick = press;
  return b;
}

export interface InteractHost {
  run: (a: InteractionAct) => void;
  go: (page?: string) => void;
}

/** เนื้อหาในหน้าต่าง ไม่รวมแถวปุ่มล่าง */
export function interactionBody(v: InteractionView, page: string | undefined, host: InteractHost): HTMLElement[] {
  const here = page && v.pages.find((p) => p.id === page);
  if (here) {
    const out: HTMLElement[] = [el('h2', here.title), button('‹ กลับ', () => host.go(), 'act-back')];
    const about = v.actions.find((a) => a.opens === page)?.hint;
    if (about) out.push(el('p', about, 'muted act-about'));
    let head: string | undefined;
    for (const a of v.actions.filter((x) => x.page === page)) {
      if (a.head && a.head !== head) out.push(el('h3', a.head, 'act-head'));
      head = a.head;
      out.push(actButton(a, () => host.run(a)));
    }
    return out;
  }
  const out: HTMLElement[] = [el('h2', v.title)];
  if (v.about) out.push(el('p', v.about, 'muted act-about'));
  const main = v.actions.filter((a) => !a.page);
  // หมวดเดียวไม่ต้องมีหัวข้อ
  const shown = v.groups.filter((g) => main.some((a) => (a.group ?? 'heart') === g.id) || (g.id === 'current' && v.current.length));
  for (const g of shown) {
    if (shown.length > 1) out.push(el('h3', g.title, 'act-head'));
    if (g.id === 'current') for (const line of v.current) out.push(el('p', line, 'act-now'));
    for (const a of main) if ((a.group ?? 'heart') === g.id) out.push(actButton(a, () => (a.opens ? host.go(a.opens) : host.run(a))));
  }
  if (!main.length) out.push(el('p', 'ตอนนี้ไม่มีอะไรที่ทำกับคนนี้ได้', 'muted'));
  if (v.past.length) {
    const d = el('details', undefined, 'act-past');
    const ul = el('ul');
    for (const line of [...v.past].reverse()) ul.append(el('li', line));
    d.append(el('summary', `ที่ผ่านมา ${v.past.length} เรื่อง`), ul);
    out.push(d);
  }
  return out;
}
