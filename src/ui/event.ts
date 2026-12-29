import type { ChoiceResult, EventEffect, EventView } from '../engine/protocol';
import { narrationFor, playNarration, stopNarration } from '../narration';
import { button, el, prefs } from './dom';
import { storyText, termRow } from './glossary';
import { eventMedal, medal } from './medal';
import { icon, type IconId } from './icons';

// ============================================================================
// หน้าต่างเหตุการณ์: เรื่อง → ตัวเลือก → ผล อยู่ในหน้าต่างเดียวกัน
//  ไฟล์นี้สร้างหน้าจออย่างเดียว การส่งคำสั่งไป worker และการเปิดปิดหน้าต่างอยู่ใน main.ts
// ============================================================================

/** หลังหน้าต่างเปิด ไม่รับปุ่มช่วงสั้นๆ กันกดเลือกโดยไม่ตั้งใจ */
export const GUARD_MS = 350;

type Option = EventView['options'][number];

/** กดเลข 1–9 = ตัวเลือกตามลำดับที่เห็น · ดูตำแหน่งปุ่ม (code) เพราะแป้นไทยแถวเลขพิมพ์ออกมาเป็น ๅ / - ภ · ตัวเลือกที่ล็อกหรือไม่มี = ไม่ทำอะไร */
export function optionForKey(ev: Pick<EventView, 'options'>, code: string): Option | null {
  const n = /^(?:Digit|Numpad)([1-9])$/.exec(code)?.[1];
  const o = n ? ev.options[Number(n) - 1] : undefined;
  return o && !o.locked ? o : null;
}

const CHANGE_ICON: Record<string, IconId> = { merit: 'merit', stress: 'mind', wealth: 'money', favor: 'office', prestige: 'legacy' };
export const changeIcon = (key: string): IconId => CHANGE_ICON[key] ?? 'skill';

export interface Piece { icon: IconId; text: string; good: boolean }
/** ปุ่มปรับความเร็ว: +1 เร็วขึ้น −1 ช้าลง 0 ไม่ใช่ปุ่มนี้ — แถวเลขไม่นับ (แป้นไทยปุ่ม 3 คือ "-") */
export function speedKey(key: string, code: string): -1 | 0 | 1 {
  if (code.startsWith('Digit')) return 0;
  if (code === 'Equal' || code === 'NumpadAdd' || key === '+' || key === '=') return 1;
  return code === 'Minus' || code === 'NumpadSubtract' || key === '-' || key === '_' ? -1 : 0;
}

/** สิ่งที่เปลี่ยน เล่าเป็นคำ ใช้ทั้งมุมจอและบันทึก */
export const changePieces = (r: ChoiceResult): Piece[] => [
  ...r.changes.map((c) => ({ icon: changeIcon(c.key), text: c.word, good: c.good })),
  ...r.relations.map((x) => ({ icon: 'talk' as const, text: `${x.who} ${x.word}`, good: x.after >= x.before })),
];

export const chip = (id: IconId, text: string, tone: string) => {
  const c = el('span', undefined, `fx ${tone}`);
  c.append(icon(id), el('span', text));
  return c;
};

function line(id: IconId, cls: string, ...children: Array<Node | string>): HTMLElement {
  const row = el('span', undefined, `opt-line ${cls}`);
  const body = el('span');
  body.append(...children);
  row.append(icon(id), body);
  return row;
}

function effectRows(effects: readonly EventEffect[]): HTMLElement[] {
  const out: HTMLElement[] = [];
  const plain = effects.filter((e) => e.chance === undefined);
  if (plain.length) {
    const box = el('span', undefined, 'fxs');
    // ช่องว่างคั่นไว้ให้โปรแกรมอ่านจอไม่อ่านติดกัน
    for (const e of plain) box.append(chip(e.icon, e.text, e.tone), ' ');
    out.push(box);
  }
  for (const e of effects) {
    if (e.chance === undefined) continue;
    out.push(line('risk', 'risk', `${e.text} (ราว ${e.chance}%)`, ...(e.fail?.length ? [el('span', ` ถ้าพลาด: ${e.fail.map((f) => f.text).join(' · ')}`, 'fail')] : [])));
  }
  return out;
}

/** หัวหน้าต่าง: ชื่อเรื่อง (รับโฟกัสตอนเปิด) และปุ่ม "หยุดหลังเลือก" */
function head(title: string, hold: HTMLElement): HTMLElement {
  const box = el('div', undefined, 'ev-head');
  const h = el('h2', title);
  h.tabIndex = -1;
  box.append(h, hold);
  return box;
}

export interface EventHost {
  hold: HTMLElement;
  /** ปีในเกมตอนนี้ */
  year: number;
  art: (tags: readonly string[] | undefined, seed: string) => HTMLElement[];
  face: (tags: readonly string[]) => HTMLElement;
  /** ชี้หรือโฟกัสที่ตัวเลือก: แถวสภาพที่อาจเปลี่ยน */
  hint: (rows: readonly string[]) => void;
  pick: (o: Option) => void;
}

/** ที่คุยกันมาแล้ว ตัวจาง เลื่อนย้อนอ่านได้ */
function pastTalk(past: NonNullable<EventView['past']>): HTMLElement {
  const box = el('div', undefined, 'talk-past');
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'ที่คุยกันมาแล้ว');
  box.tabIndex = 0;
  for (const p of past) {
    const did = el('p', undefined, 'did');
    did.append(icon('choice'), el('span', p.did));
    box.append(el('p', p.told), did);
  }
  return box;
}

/** เรื่องและภาพ — ใช้ทั้งตอนเลือกและตอนพิมพ์ชื่อ */
export function eventParts(ev: EventView, host: EventHost): { top: HTMLElement; side: HTMLElement; story: HTMLElement } {
  const side = el('div', undefined, 'ev-side');
  const art = host.art(ev.artTags, ev.instanceId);
  side.append(...art);
  if (ev.cast?.length) {
    const cast = el('div', undefined, 'cast');
    for (const c of ev.cast) {
      const who = el('div');
      const name = el('span', c.name);
      name.append(el('small', c.tie));
      who.append(host.face(c.portraitTags), name);
      cast.append(who);
    }
    side.append(cast);
  }
  const story = el('div', undefined, 'ev-main');
  if (ev.past) story.append(pastTalk(ev.past));
  const now = storyText(ev.text, 'story');
  if (ev.past) {
    // คำพูดใหม่รับโฟกัส โปรแกรมอ่านจอจึงอ่านคำพูดก่อนปุ่ม
    const said = el('div', undefined, 'talk-now');
    said.tabIndex = -1;
    said.setAttribute('aria-live', 'polite');
    said.append(now);
    story.append(said);
  } else story.append(now, ...narrationRow(ev));
  if (ev.manner) story.append(el('p', ev.manner, 'manner'));
  if (ev.footing) story.append(el('p', ev.footing, 'footing'));
  story.append(...termRow([ev.title, ev.footing ?? '', ...ev.options.map((o) => o.text)].join(' '), ev.text));
  if (ev.triggered.length) story.append(el('p', `ใจสั่นขึ้นมา… (${ev.triggered.join(', ')})`, 'triggered'));
  const top = head(ev.title, host.hold);
  const id = art.length ? null : eventMedal(ev.artTags, host.year); // ไม่มีภาพฉาก
  if (id) top.prepend(medal(id));
  return { top, side, story };
}

const columns = (side: HTMLElement, main: HTMLElement, talking = false) => {
  const box = el('div', undefined, `ev-body${side.childElementCount ? '' : ' plain'}${talking ? ' talking' : ''}`);
  if (side.childElementCount) box.append(side);
  box.append(main);
  return box;
};

export function eventWindow(ev: EventView, host: EventHost): HTMLElement[] {
  const { top, side, story } = eventParts(ev, host);
  ev.options.forEach((o, i) => {
    const b = button('', () => host.pick(o), `opt${o.injected ? ' injected' : ''}${o.note && !o.locked ? ' strained' : ''}`);
    b.disabled = o.locked;
    if (i < 9) {
      const n = el('kbd', String(i + 1));
      n.setAttribute('aria-hidden', 'true');
      b.append(n);
    }
    const body = el('span', undefined, 'opt-body');
    body.append(el('strong', o.text), ' ', ...effectRows(o.effects ?? []));
    if (o.note) body.append(line(o.locked ? 'lock' : 'mind', 'note', o.note));
    else if (o.locked) body.append(line('lock', 'note', 'ตอนนี้เลือกไม่ได้'));
    b.append(body);
    const rows = (o.effects ?? []).flatMap((e) => [e, ...(e.fail ?? [])]).flatMap((e) => e.row ?? []);
    b.onmouseenter = b.onfocus = () => host.hint(rows);
    b.onmouseleave = b.onblur = () => host.hint([]);
    story.append(b);
  });
  return [top, columns(side, story, !!ev.past)];
}

/** ตัวเลือกที่ต้องพิมพ์ชื่อ: เรื่องเดิม แทนที่ตัวเลือกด้วยช่องชื่อ */
export function nameWindow(ev: EventView, host: EventHost, form: HTMLElement): HTMLElement[] {
  const { top, side, story } = eventParts(ev, host);
  story.append(form);
  return [top, columns(side, story)];
}

/** หน้าผล: คำขึ้นก่อน ตัวเลขอยู่หลังปุ่ม "ดูตัวเลข" */
export function resultWindow(r: ChoiceResult, hold: HTMLElement, next: () => void): HTMLElement[] {
  const box = el('div', undefined, 'res');
  const did = el('p');
  did.append(el('span', 'ที่เลือก: ', 'muted'), el('strong', r.did));
  box.append(did);
  if (r.outcome) {
    const o = el('div', undefined, `outcome ${r.outcome.talk ? 'talk' : r.outcome.failed ? 'bad' : 'good'}`);
    const verdict = el('b');
    verdict.append(icon(r.outcome.failed ? 'close' : 'check'), r.outcome.failed ? 'ไม่สำเร็จ' : 'สำเร็จ');
    if (!r.outcome.talk) o.append(verdict);
    o.append(el('p', r.outcome.text));
    box.append(o);
  }
  const foot = el('div', undefined, 'ev-foot');
  const signed = (n: number) => `${n > 0 ? '+' : ''}${n}`;
  const rows = [
    ...r.changes.map((c) => ({ icon: changeIcon(c.key), text: c.label, word: c.word, num: c.delta, good: c.good, more: c.delta.startsWith('+') })),
    ...r.relations.map((x) => ({ icon: 'talk' as const, text: x.who, word: x.word, num: `${signed(x.before)} → ${signed(x.after)}`, good: x.after >= x.before, more: x.after >= x.before })),
  ];
  if (rows.length) {
    const ul = el('ul', undefined, 'deltas');
    for (const d of rows) {
      const li = el('li');
      const word = el('b', undefined, d.good ? 'up' : 'down');
      word.append(icon(d.more ? 'up' : 'down'), d.word); // ลูกศรตามเพิ่มหรือลด สีบอกว่าดีหรือแย่
      li.append(icon(d.icon), el('span', d.text), ' ', word, el('span', d.num, 'num'));
      ul.append(li);
    }
    box.append(el('h3', 'สิ่งที่เปลี่ยนไป'), ul);
    const nums = button('ดูตัวเลข', () => {
      const on = ul.classList.toggle('nums');
      nums.setAttribute('aria-pressed', String(on));
    }, 'small');
    nums.setAttribute('aria-pressed', 'false');
    foot.append(nums);
  }
  foot.append(button('ไปต่อ', next, 'primary'));
  box.append(foot);
  return [head(r.title, hold), box];
}

/** สรุปมุมจอของครั้งที่ไม่ขึ้นหน้าผล */
export function summaryToast(r: ChoiceResult): HTMLElement {
  const t = el('div', undefined, 'toast sum');
  t.append(el('b', `${r.title}: ${r.did}`));
  if (r.outcome) t.append(el('span', r.outcome.text));
  const pieces = changePieces(r);
  const box = el('div', undefined, 'fxs');
  for (const p of pieces) box.append(chip(p.icon, p.text, p.good ? 'good' : 'bad'), ' ');
  t.append(pieces.length ? box : el('span', 'จดลงบันทึกแล้ว', 'muted'));
  return t;
}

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
