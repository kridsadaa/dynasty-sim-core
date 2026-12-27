import type { EventView } from '../engine/protocol';
import { narrationFor, playNarration, stopNarration } from '../narration';
import { button, el, prefs } from './dom';

/** ปุ่มฟังเสียงเล่า + ตัวเลือกให้เล่าเองทุกครั้ง — แสดงเฉพาะ event ที่มีเสียง */
export function narrationRow(ev: EventView): HTMLElement[] {
  const file = narrationFor(ev.artTags, ev.text);
  if (!file) return [];
  const row = el('div', undefined, 'narration');
  let playing = false;
  const btn = button('', () => (playing ? stop() : void start()));
  const show = () => {
    btn.textContent = playing ? '⏹ หยุดเสียง' : '🔊 ฟังเรื่องเล่า';
    btn.setAttribute('aria-pressed', String(playing));
  };
  const stop = () => { stopNarration(); playing = false; show(); };
  const start = async () => {
    playing = true; show();
    if (!(await playNarration(file, () => { playing = false; show(); }))) { playing = false; show(); }
  };
  show();
  const auto = el('input') as HTMLInputElement;
  auto.type = 'checkbox';
  auto.checked = prefs.get('narrationAuto', false);
  auto.onchange = () => { prefs.set('narrationAuto', auto.checked); if (auto.checked && !playing) void start(); };
  const label = el('label');
  label.append(auto, document.createTextNode(' เล่าให้ฟังเองทุกครั้ง'));
  row.append(btn, label);
  if (auto.checked) void start();
  return [row];
}
