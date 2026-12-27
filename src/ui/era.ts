import type { CharacterView } from '../engine/protocol';
import { eraMedal, medal } from './medal';
import { $, button, el } from './dom';

// วันที่บนแถบบน และหลอดยุคสมัย

/** สร้างช่องข้อความที่จองความกว้างเท่าคำที่ยาวที่สุด (data-max) ไม่ให้ดิ้นหรือทับกัน */
function dSlot(text: string, maxText: string, cls?: string): HTMLElement {
  const sp = el('span', text, cls ? `d-slot ${cls}` : 'd-slot');
  sp.dataset.max = maxText;
  return sp;
}

/** แยกวันที่เป็นช่องความกว้างคงที่ตามคำที่ยาวที่สุดของแต่ละส่วน ไม่ให้ตัวหนังสือดิ้นไปมาระหว่างเวลาเดิน */
let shownDates = '';
export function renderDates(solar: string, lunar: string) {
  // progress มาทุก tick แม้วันยังไม่เปลี่ยน — ไม่ต้องสร้างช่องใหม่ถ้าข้อความเดิม
  const key = `${solar}|${lunar}`;
  if (key === shownDates) return;
  shownDates = key;
  const sBox = $('date');
  const sParts = solar.split(' ');
  sBox.replaceChildren(
    dSlot(sParts[0] ?? '', '31', 'r'),
    dSlot(sParts[1] ?? '', 'เม.ย.', 'c'),
    dSlot(sParts[2] ? `พ.ศ. ${sParts[2]}` : '', 'พ.ศ. 2499'),
  );
  const lBox = $('lunar');
  const m = lunar.match(/^(\S+)\s+(ขึ้น|แรม)\s+(\d+)\s+ค่ำ\s+(เดือน(?:\s+\d+(?:\s+หลัง)?|\S+))\s+(ปี\S+)\s+(จ\.ศ\.\s*\d+)$/);
  if (m) {
    const phase = el('span', undefined, 'l-phase');
    phase.append(dSlot(m[2]!, 'แรม'), dSlot(m[3]!, '15', 'r'), el('span', 'ค่ำ'));
    lBox.replaceChildren(
      dSlot(m[1]!, 'วันพฤหัสบดี', 'l-dow'),
      phase,
      dSlot(m[4]!, 'เดือน 8 หลัง'),
      dSlot(m[5]!, 'ปีมะเมีย'),
    );
  } else {
    lBox.textContent = lunar;
  }
}

/** หมุดที่แตะค้างไว้ (ลำดับใน eraPins) — จำข้ามการวาดใหม่ ขึ้นปีใหม่แล้วกลับไปแสดงเหตุการณ์ล่าสุด */
let eraPick: { index: number; year: number } | null = null;

/** ผู้เล่นเลื่อนหลอดไปดูช่วงอื่นค้างไว้ — จำข้ามการวาดใหม่ เข้ายุคใหม่แล้วกลับมาที่ยุคปัจจุบัน */
let eraScroll: { era: number; left: number } | null = null;

/** หลอดยุคสมัย: ทุกยุคกว้างเท่ากัน เห็นทีละสองยุคกว่า ๆ ปัดหรือกดลูกศรเลื่อนดูได้ เปิดมาตรงยุคปัจจุบัน · ยุคที่ยังไม่ถึงไม่บอกชื่อ */
export function eraBarEl(segs: CharacterView['eraBar'], year: number, pins: CharacterView['eraPins'] = [], note: string | null = null): HTMLElement {
  const wrap = el('div', '', 'era-wrap');
  const view = el('div', '', 'era-view');
  const strip = el('div', '', 'era-strip');
  strip.style.setProperty('--n', String(segs.length));
  const bar = el('div', '', 'era-bar');
  const nowAt = Math.max(0, segs.findIndex((g) => g.state === 'now') >= 0 ? segs.findIndex((g) => g.state === 'now') : segs.length - 1);
  for (const [i, g] of segs.entries()) {
    const seg = el('div', '', 'era-seg ' + g.state);
    const coin = g.name ? eraMedal(i) : null;
    seg.append(coin ? medal(coin) : el('span', '', 'medal blank'));
    seg.append(el('div', g.name ?? '?', 'era-name'), el('div', g.name ? `${g.from}–${g.to}` : ' ', 'era-years'));
    seg.title = g.name ? g.name + ' (พ.ศ. ' + g.from + '–' + g.to + ')' : 'ยุคที่ยังมาไม่ถึง';
    if (g.state === 'now') seg.style.setProperty('--pos', String(Math.round(((year - g.from) / (g.to - g.from)) * 100)) + '%');
    bar.append(seg);
  }
  /** ตำแหน่งของปีบนแถบ 0..100 — แต่ละยุคกว้างเท่ากัน ในยุคไล่ตามปี */
  const posOf = (y: number) => {
    const k = segs.findIndex((g) => y >= g.from && y < g.to);
    const at = k < 0 ? segs.length - 1 : k;
    const g = segs[at]!;
    // เว้นขอบยุคไว้เล็กน้อย หมุดของปีแรกในยุคจะได้ไม่คร่อมยุคก่อนหน้า
    return ((at + 0.05 + 0.9 * Math.min(1, (y - g.from) / (g.to - g.from))) / segs.length) * 100;
  };
  const pos = pins.map((p) => posOf(p.year));
  // หมุดเหตุการณ์ใหญ่: ผ่านมาแล้วมีสีและชื่อ · ยังไม่ถึงเป็นหมุดกลวงไม่บอกว่าอะไร
  //  ทั้งแถวเป็นปุ่มเดียว: แตะตรงไหนได้หมุดที่ใกล้สุด (หมุดเล็กและชิดกันเกินจะแตะทีละอัน) แตะซ้ำที่เดิมหรือกดจากแป้นพิมพ์ = หมุดถัดไป
  const row = el('button', '', 'era-pins') as HTMLButtonElement;
  row.type = 'button';
  row.setAttribute('aria-label', 'ดูเหตุการณ์ใหญ่บนหลอดยุคทีละเรื่อง');
  pins.forEach((p, i) => {
    const pin = el('span', '', `era-pin ${p.state}${p.tone ? ' ' + p.tone : ''}`);
    pin.style.left = pos[i] + '%';
    pin.title = p.label ?? 'เหตุการณ์ใหญ่ที่ยังมาไม่ถึง';
    row.append(pin);
  });
  strip.append(bar, row);
  view.append(strip);

  const arrow = (text: string, label: string, dir: -1 | 1) => {
    const a = el('button', text, 'era-arrow') as HTMLButtonElement;
    a.type = 'button';
    a.setAttribute('aria-label', label);
    a.onclick = () => goTo((eraScroll?.left ?? view.scrollLeft) + dir * view.clientWidth * 0.85, true);
    return a;
  };
  const prev = arrow('‹', 'ดูยุคก่อนหน้า', -1);
  const next = arrow('›', 'ดูยุคถัดไป', 1);
  const back = button('กลับไปยุคนี้', () => { eraScroll = null; goTo(centerOf(nowAt), true); eraScroll = null; }, 'small era-back');
  const max = () => view.scrollWidth - view.clientWidth;
  const centerOf = (i: number) => ((i + 0.5) / segs.length) * view.scrollWidth - view.clientWidth / 2;
  const edges = () => {
    const left = eraScroll?.left ?? view.scrollLeft;
    prev.disabled = left <= 1;
    next.disabled = left >= max() - 1;
    // ยุคปัจจุบันเลื่อนพ้นจอไปแล้ว
    const w = view.scrollWidth / segs.length;
    back.hidden = !(left > (nowAt + 0.8) * w || left + view.clientWidth < (nowAt + 0.2) * w);
  };
  const goTo = (x: number, smooth: boolean) => {
    const left = Math.max(0, Math.min(max(), x));
    // จดปลายทางไว้เลย เผื่อเวลาเดินแล้ววาดใหม่ระหว่างที่ยังเลื่อนไม่ถึง
    if (smooth) eraScroll = { era: nowAt, left };
    view.scrollTo({ left, behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant' });
    edges();
  };
  let dragging = false;
  for (const ev of ['pointerdown', 'touchstart', 'wheel'] as const) view.addEventListener(ev, () => { dragging = true; }, { passive: true });
  view.addEventListener('scroll', () => {
    if (dragging) eraScroll = { era: nowAt, left: view.scrollLeft };
    edges();
  }, { passive: true });
  if (eraScroll && eraScroll.era !== nowAt) eraScroll = null;
  // แผงวาดใหม่ทุกครั้งที่เวลาเดิน: จัดตำแหน่งทันทีหลังใส่ลงหน้า (ก่อนจอวาด) หลอดจะได้ไม่กระโดดกลับต้นเส้น
  //  แท็บที่ซ่อนอยู่ยังวัดขนาดไม่ได้ — รอเปิดแท็บหรือหมุนจอแล้วจัดอีกที
  const place = () => { if (view.clientWidth) goTo(eraScroll?.left ?? centerOf(nowAt), false); };
  queueMicrotask(place);
  new ResizeObserver(place).observe(view);

  const line = el('div', '', 'era-line');
  line.append(prev, view, next);
  const noteEl = el('div', '', 'era-note muted');
  noteEl.setAttribute('aria-live', 'polite');
  const show = () => {
    if (eraPick && (eraPick.year !== year || !pins[eraPick.index])) eraPick = null;
    [...row.children].forEach((c, i) => c.classList.toggle('picked', i === eraPick?.index));
    noteEl.textContent = eraPick ? pins[eraPick.index]!.label ?? 'เหตุการณ์ใหญ่ที่ยังมาไม่ถึง' : note ?? '';
  };
  row.onclick = (e) => {
    if (!pins.length) return;
    const box = row.getBoundingClientRect();
    const px = pos.map((p) => (p / 100) * box.width);
    const at = e.clientX - box.left;
    const near = px.reduce((best, x, i) => (Math.abs(x - at) < Math.abs(px[best]! - at) ? i : best), 0);
    const cur = eraPick?.index;
    // แตะซ้ำใกล้หมุดเดิม → เลื่อนไปหมุดถัดไป
    const again = cur !== undefined && px[cur] !== undefined && Math.abs(px[cur]! - at) <= 14;
    const index = e.detail === 0 || again ? ((cur ?? -1) + 1) % pins.length : near;
    eraPick = { index, year };
    show();
    if (px[index]! < view.scrollLeft + 8 || px[index]! > view.scrollLeft + view.clientWidth - 8) goTo(px[index]! - view.clientWidth / 2, true);
  };
  show();
  const foot = el('div', '', 'era-foot');
  foot.append(noteEl, back);
  wrap.append(line, foot);
  return wrap;
}
