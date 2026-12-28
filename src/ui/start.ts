import type { SaveSlotInfo } from '../engine/protocol';
import { LOOKS } from '../systems/looks';
import { button, el, prefs } from './dom';
import { icon, type IconId } from './icons';

// ============================================================================
// หน้าเริ่มเกม และคำแนะนำครั้งแรก (แต่ละข้อปิดแล้วไม่ขึ้นอีก จำไว้ต่อเครื่อง)
// ============================================================================

export interface StartHost {
  suggest: () => Promise<string>;
  begin: (name: string, look: number) => Promise<void>;
  /** หน้าตัวเอกแบบที่ look ในวัยนั้น (ภาพยังไม่โหลด = ไอคอน) */
  face: (look: number, age: number) => HTMLElement;
  resume: (slot: string) => Promise<void>;
  links: ReadonlyArray<{ icon: IconId; label: string; run: () => void }>;
  /** ช่องชื่อที่ตรวจอักษรไทยแล้ว */
  nameInput: (value: string) => HTMLInputElement;
}

/** เซฟล่าสุด = ที่กด "เล่นต่อ" (รายการเรียงใหม่สุดก่อนแล้ว) */
export const saveLine = (s: SaveSlotInfo, when: string): string =>
  [`${s.playerName}${s.playerAge === undefined ? '' : ` อายุ ${s.playerAge} ปี`}`, `พ.ศ. ${s.year}`, `บันทึกเมื่อ ${when}`].join(' · ');

export const whenText = (at: number): string => new Date(at).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' });

function bigButton(id: IconId, label: string, note: string, run: (() => void) | null, main: boolean): HTMLButtonElement {
  const b = button('', run ?? (() => {}), `big${main ? ' primary' : ''}`);
  const text = el('span', label);
  if (note) text.append(el('small', note));
  b.append(icon(id), text);
  return b;
}

/** เลือกแบบหน้า: ห้าแบบ วัยเด็กกับวัยผู้ใหญ่ของคนเดียวกัน สุ่มไว้ให้ก่อนหนึ่งแบบ */
export function facePicker(face: StartHost['face']): { box: HTMLElement; look: () => number; redraw: () => void } {
  let chosen = Math.floor(Math.random() * LOOKS);
  const box = el('fieldset', undefined, 'faces-pick');
  const labels = Array.from({ length: LOOKS }, (_, look) => {
    const input = el('input') as HTMLInputElement;
    Object.assign(input, { type: 'radio', name: 'look', checked: look === chosen });
    input.setAttribute('aria-label', `หน้าแบบที่ ${look + 1}`);
    input.onchange = () => { chosen = look; };
    const pics = el('span');
    const label = el('label');
    label.append(input, pics);
    return { label, pics };
  });
  const redraw = () => labels.forEach(({ pics }, look) => pics.replaceChildren(face(look, 7), face(look, 30)));
  redraw();
  const row = el('div', undefined, 'faces');
  row.append(...labels.map((l) => l.label));
  box.append(el('legend', 'หน้าตา'), row, el('p', 'บนคือวัยเด็ก ล่างคือวัยผู้ใหญ่ พ่อหน้าเหมือนเรา ลูกหลานก็อาจเหมือน', 'muted'));
  return { box, look: () => chosen, redraw };
}

/** วาดใหม่เมื่อรายการเซฟเปลี่ยน ชื่อที่พิมพ์และหน้าที่เลือกค้างไว้อยู่ครบ */
export function startPage(root: HTMLElement, host: StartHost): { draw: (slots: readonly SaveSlotInfo[]) => void; redrawFaces: () => void } {
  const faces = facePicker(host.face);
  const input = host.nameInput('');
  let busy = false;
  const once = async (run: () => Promise<void>) => {
    if (busy) return;
    busy = true;
    try {
      await run();
    } finally {
      busy = false;
    }
  };
  const roll = async () => { input.value = await host.suggest(); input.setCustomValidity(''); };
  void roll();
  let shown = '';
  const draw = (slots: readonly SaveSlotInfo[]) => {
    const last = slots[0];
    const key = JSON.stringify([last?.slot, last?.savedAt, slots.some((s) => s.slot === 'autosave')]);
    if (key === shown) return;
    shown = key;
    const form = el('form', undefined, 'newgame') as HTMLFormElement;
    input.id = 'hero';
    const label = el('label', 'ชื่อตัวละคร') as HTMLLabelElement;
    label.htmlFor = 'hero';
    const row = el('div', undefined, 'row');
    row.append(input, button('สุ่มชื่อใหม่', () => void roll()));
    const go = bigButton('key', 'เริ่มชีวิตใหม่', slots.some((s) => s.slot === 'autosave') ? 'เขียนทับช่องบันทึกอัตโนมัติ เซฟช่องอื่นอยู่ครบ' : '', null, !last);
    go.type = 'submit';
    form.append(label, row, faces.box, el('p', 'ลูกชายคนโตวัย 7 ขวบของขุนนางชั้นผู้น้อย ปลายกรุงศรีอยุธยา พ.ศ. 2288', 'muted'), go);
    form.onsubmit = (e) => {
      e.preventDefault();
      void once(() => host.begin(input.value.trim(), faces.look()));
    };
    const links = el('div', undefined, 'start-links');
    for (const l of host.links) {
      const b = button('', l.run);
      b.append(icon(l.icon), l.label);
      links.append(b);
    }
    root.replaceChildren(
      el('h2', 'หนึ่งตระกูล'),
      el('p', 'เล่นเป็นคนในตระกูลเดียวกันต่อไปหลายรุ่น ตั้งแต่ปลายกรุงศรีอยุธยาจนถึงหลังสงครามโลก'),
      ...(last ? [bigButton('play', 'เล่นต่อ', saveLine(last, whenText(last.savedAt)), () => void once(() => host.resume(last.slot)), true), el('p', 'หรือ', 'or muted')] : []),
      form,
      links,
    );
  };
  return { draw, redrawFaces: faces.redraw };
}

// ---------------- คำแนะนำครั้งแรก ----------------
export type TipId = 'clock' | 'event' | 'now';
const TIPS: Record<TipId, { icon: IconId; title: string; text: string }> = {
  clock: { icon: 'play', title: 'กด "เดินเวลา" เพื่อเริ่ม', text: 'วันเดือนจะเดินไปเอง แล้วหยุดให้เมื่อมีเรื่องต้องตัดสินใจ' },
  event: { icon: 'choice', title: 'เลือกหนึ่งข้อ ไม่ต้องรีบ เวลาหยุดรออยู่', text: 'ใต้แต่ละข้อบอกผลที่รู้ล่วงหน้า เลือกแล้วเวลาเดินต่อเอง' },
  now: { icon: 'star', title: 'เรื่องที่ลงมือได้เลยจะขึ้นตรงนี้', text: 'ไม่ทำก็เล่นต่อได้ กด "ไว้ก่อน" แล้วจะไม่ชวนอีก 3 ปี' },
};
const seen = () => prefs.get<TipId[]>('tipsSeen', []);
export const tipSeen = (id: TipId): boolean => seen().includes(id);
export const endTip = (id: TipId): void => { if (!tipSeen(id)) prefs.set('tipsSeen', [...seen(), id]); };
export const resetTips = (): void => prefs.set('tipsSeen', []);

export function tipBox(id: TipId, close: () => void): HTMLElement {
  const t = TIPS[id];
  const box = el('div', undefined, 'coach');
  box.setAttribute('role', 'note');
  const text = el('span');
  text.append(el('b', t.title), el('br'), t.text);
  box.append(icon(t.icon), text, button('เข้าใจแล้ว', () => { endTip(id); close(); }));
  return box;
}
