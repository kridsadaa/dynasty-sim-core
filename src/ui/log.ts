import type { LogKind, LogLine, YearHead } from '../engine/protocol';
import { button, el } from './dom';
import { chip, type Piece } from './event';
import { icon, type IconId } from './icons';
import { medal, type MedalId } from './medal';

// ============================================================================
// บันทึก: จัดเป็นปี การตัดสินใจหนึ่งครั้งเป็นกล่องเดียว งานประจำปีพับรวม
//  ข้อมูลทั้งหมดอยู่ใน years หน้าจอวาดเฉพาะเรื่องที่ผ่านตัวกรอง และไม่เกิน 40 ปีล่าสุด
//  (ปีที่อ่านย้อนอยู่ไม่ถูกดึงออก — ตัดปีเก่าเฉพาะตอนตามเรื่องล่าสุดอยู่ท้ายบันทึก)
// ============================================================================

export const GROUPS = [
  { id: 'all', label: 'ทั้งหมด', icon: 'log' },
  { id: 'family', label: 'ครอบครัว', icon: 'family' },
  { id: 'me', label: 'ตัวเรา', icon: 'me' },
  { id: 'house', label: 'เรือนและเงิน', icon: 'house' },
  { id: 'office', label: 'ราชการ', icon: 'office' },
  { id: 'city', label: 'บ้านเมือง', icon: 'city' },
  { id: 'choice', label: 'ที่เราเลือก', icon: 'choice' },
] as const satisfies ReadonlyArray<{ id: string; label: string; icon: IconId }>;
export type LogGroup = (typeof GROUPS)[number]['id'];

/** ทุกชนิดของบรรทัดอยู่ในตัวกรองหนึ่งปุ่ม — ชนิดใหม่ที่ลืมใส่ TypeScript จะฟ้อง */
export const KINDS: Record<LogKind, { group: Exclude<LogGroup, 'all'>; icon: IconId; word: string }> = {
  family: { group: 'family', icon: 'family', word: 'ครอบครัว' },
  death: { group: 'family', icon: 'death', word: 'การตาย' },
  inherit: { group: 'family', icon: 'key', word: 'สืบทอด' },
  people: { group: 'family', icon: 'talk', word: 'ผู้คน' },
  body: { group: 'me', icon: 'body', word: 'ร่างกาย' },
  skill: { group: 'me', icon: 'skill', word: 'วิชา' },
  household: { group: 'house', icon: 'house', word: 'เรือน' },
  daily: { group: 'house', icon: 'pot', word: 'งานบ้าน' },
  career: { group: 'office', icon: 'office', word: 'ราชการ' },
  history: { group: 'city', icon: 'city', word: 'บ้านเมือง' },
  choice: { group: 'choice', icon: 'choice', word: 'ที่เราเลือก' },
};

/** คำถาม → ที่เลือก → ผล → สิ่งที่เปลี่ยน */
export interface Story {
  title: string;
  did?: string;
  lines: readonly string[];
  /** ตัวเลือกเสี่ยงที่พลาด */
  failed?: boolean;
  changes?: readonly Piece[];
  medal?: MedalId | null;
}
export type Entry =
  | { type: 'line'; kind: LogKind | 'system'; text: string; artTags?: readonly string[] }
  | { type: 'story'; kind: LogKind; story: Story }
  | { type: 'routine'; text: string; more: readonly string[] }
  /** หน้าคนในครอบครัวตอนเริ่มชีวิต */
  | { type: 'faces'; kind: 'family'; title: string; people: readonly Face[] };
export interface Face { nodeId: string; name: string; age: number; tie: string; portraitTags: readonly string[] }

export const inGroup = (e: Entry, g: LogGroup): boolean => {
  if (g === 'all') return true;
  if (e.type === 'routine') return g === 'choice';
  // เลือกผู้สืบตระกูล: เป็นเรื่องครอบครัวและเป็นเรื่องที่เราเลือกด้วย
  if (g === 'choice' && e.type === 'story' && e.story.did) return true;
  return e.kind !== 'system' && KINDS[e.kind].group === g;
};

/** หัวปี: "อายุ 24 ปี · เกิด 1 คน · ตาย 2 คน" */
export const headText = (h: YearHead | undefined): string =>
  !h ? '' : [h.age < 1 ? 'อายุไม่ถึงขวบ' : `อายุ ${h.age} ปี`, h.born ? `เกิด ${h.born} คน` : '', h.died ? `ตาย ${h.died} คน` : ''].filter(Boolean).join(' · ');

export const YEARS_SHOWN = 40;

type Drawn = Entry | Year;
interface Year { year: number; head?: YearHead; entries: Entry[]; foldOpen: boolean }
interface Block { year: Year; box: HTMLElement; small: HTMLElement; list: HTMLElement; fold: HTMLDetailsElement; count: HTMLElement; items: HTMLElement }

export interface LogHost {
  group: LogGroup;
  onGroup: (g: LogGroup) => void;
  /** ภาพจิตรกรรมเหนือบรรทัดเรื่องบ้านเมือง */
  art: (tags: readonly string[]) => HTMLElement[];
  face: (tags: readonly string[]) => HTMLElement;
  /** เปิดหน้าประวัติของคน */
  open: (nodeId: string) => void;
}

export interface LogView {
  clear(): void;
  /** ปีของเรื่องที่จะเขียนต่อจากนี้ */
  setYear(head: YearHead): void;
  setHead(head: YearHead): void;
  add(e: Entry): void;
  addLines(lines: readonly LogLine[], year: number, heads: readonly YearHead[]): void;
  /** กลับไปที่เดิมหลังขนาดจอเปลี่ยนหรือเปิดหน้านี้ใหม่ */
  restore(): void;
  /** แสดงจากบรรทัดแรก แต่ยังตามเรื่องใหม่เมื่อมีมา (จอแรกของชีวิตใหม่) */
  top(): void;
}

export function makeLog(box: HTMLElement, filters: HTMLElement, host: LogHost): LogView {
  let years: Year[] = [];
  let year = 0;
  let group = host.group;
  let limit = YEARS_SHOWN;
  const blocks = new Map<number, Block>();
  const older = button('', () => {
    const at = reading();
    limit += YEARS_SHOWN;
    draw();
    go(at);
    // ปุ่มหายไปเมื่อไม่มีปีเก่าแล้ว โฟกัสไม่หลุดไปที่ต้นหน้า
    if (!older.isConnected) box.focus({ preventScroll: true });
  }, 'older');
  const empty = el('div', undefined, 'empty');
  empty.append(medal('page.log'), el('p', 'ยังไม่มีเรื่องในหมวดนี้', 'muted'));

  /** ที่ที่อ่านค้างอยู่ (null = อยู่ท้ายสุด ตามเรื่องใหม่) */
  let place: { what: Drawn; year: Year; above: number } | null = null;
  // จำเรื่อง ไม่จำกล่องบนจอ เพราะเปลี่ยนตัวกรองแล้ววาดกล่องใหม่ · งานประจำปีของปีหนึ่งจำเป็นปีนั้น
  const nodeOf = new WeakMap<Drawn, HTMLElement>();
  const drawnBy = new WeakMap<Element, { what: Drawn; year: Year }>();
  function remember(node: HTMLElement, what: Drawn, y: Year) {
    nodeOf.set(what, node);
    drawnBy.set(node, { what, year: y });
  }
  const headHeight = () => box.querySelector<HTMLElement>('.yr > h3')?.offsetHeight ?? 0;
  const topOf = (n: HTMLElement) => n.getBoundingClientRect().top;
  function placeNow() {
    if (!box.clientHeight || box.scrollHeight - box.scrollTop - box.clientHeight < 40) return null;
    const top = topOf(box);
    const line = top + headHeight() + 1; // หัวปีค้างอยู่ขอบบน บังบรรทัดข้างใต้
    const b = [...blocks.values()].find((x) => x.box.getBoundingClientRect().bottom > line);
    const node = [...(b?.box.querySelectorAll<HTMLElement>('.ent, .fold:not([hidden])') ?? [])].find((n) => n.getBoundingClientRect().bottom > line);
    return node ? { ...drawnBy.get(node)!, above: topOf(node) - top } : null;
  }
  /** scrollTop ที่โค้ดตั้งไว้เอง — ยังเท่านี้อยู่แปลว่าผู้เล่นยังไม่ได้เลื่อน ที่อ่านค้างจึงยังเป็นของเดิม (แม้หมวดที่กรองสั้นจนเลื่อนไปถึงไม่ได้) */
  let settled = -1;
  const reading = () => (box.clientHeight && Math.abs(box.scrollTop - settled) > 1 ? placeNow() : place);
  function go(to: typeof place) {
    place = to;
    scrollToPlace(to);
    if (box.clientHeight) settled = box.scrollTop;
  }
  function scrollToPlace(to: typeof place) {
    if (!to) return void (box.scrollTop = box.scrollHeight);
    // เรื่องเดิมไม่ผ่านตัวกรอง → เรื่องถัดไปในปีเดียวกัน เรื่องก่อนหน้าในปีนั้น หรือปีถัดไปที่มีเรื่อง
    const at = to.year.entries.indexOf(to.what as Entry);
    const inYear = at < 0 ? [to.year, ...[...to.year.entries].reverse()] : [...to.year.entries.slice(at), to.year, ...to.year.entries.slice(0, at).reverse()];
    const later = [...blocks.values()].find((b) => b.year.year > to.year.year)?.year;
    const what = inYear.find(onScreen) ?? (later && [...later.entries, later].find(onScreen));
    if (!what) return void (box.scrollTop = box.scrollHeight);
    box.scrollTop += topOf(nodeOf.get(what)!) - topOf(box) - (what === to.what ? to.above : Math.max(to.above, headHeight()));
  }
  const onScreen = (what: Drawn) => {
    const n = nodeOf.get(what);
    return !!n?.isConnected && !n.hidden;
  };
  box.addEventListener('scroll', () => {
    if (!box.clientHeight || Math.abs(box.scrollTop - settled) <= 1) return;
    place = placeNow();
    settled = -1;
  });

  const buttons = GROUPS.map((g) => {
    const b = button('', () => {
      if (group === g.id) return;
      const at = reading();
      group = g.id;
      // อ่านปีเก่าอยู่ ปีนั้นต้องยังอยู่บนจอหลังเปลี่ยนตัวกรอง
      limit = Math.max(YEARS_SHOWN, at ? years.filter((y) => y.year >= at.year.year && visible(y)).length : 0);
      host.onGroup(group);
      press();
      draw();
      go(at);
    });
    b.append(icon(g.icon), g.label);
    b.dataset.group = g.id;
    return b;
  });
  const press = () => buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.group === group)));
  filters.replaceChildren(...buttons);
  press();

  const visible = (y: Year) => y.entries.some((e) => inGroup(e, group));

  function entryNode(e: Exclude<Entry, { type: 'routine' }>, y: Year): HTMLElement {
    const kind = e.kind === 'system' ? null : KINDS[e.kind];
    const row = el('div', undefined, `ent ${e.kind}`);
    const mark = icon(kind?.icon ?? 'log');
    const body = el('div', undefined, 'ent-body');
    if (e.type === 'line') {
      if (e.artTags) body.append(...host.art(e.artTags));
      body.append(el('p', e.text));
    } else if (e.type === 'faces') {
      const all = el('div', undefined, 'intro-faces');
      for (const p of e.people) {
        const b = button('', () => host.open(p.nodeId));
        b.append(host.face(p.portraitTags), el('b', p.tie), ' ', el('small', `${p.name} ${p.age} ปี`));
        all.append(b);
      }
      body.append(el('p', e.title, 'q'), all);
    } else {
      body.classList.add('story');
      if (e.story.medal) body.append(medal(e.story.medal));
      body.append(el('p', e.story.title, 'q'));
      if (e.story.did) {
        const did = el('p', undefined, 'a');
        did.append(icon('check'), el('span', 'เลือก ', 'sr'), e.story.did);
        body.append(did);
      }
      e.story.lines.forEach((l, i) => body.append(el('p', l, i === 0 && e.story.failed ? 'r failed' : 'r')));
      if (e.story.changes?.length) {
        const fx = el('div', undefined, 'fxs');
        for (const c of e.story.changes) fx.append(chip(c.icon, c.text, c.good ? 'good' : 'bad'), ' ');
        body.append(fx);
      } else if (e.story.did && !e.story.lines.length) body.append(el('p', 'ไม่มีผลที่เห็นได้ในตอนนี้', 'r muted'));
    }
    row.append(mark, body);
    remember(row, e, y);
    return row;
  }

  function put(b: Block, e: Entry) {
    if (e.type !== 'routine') return void b.list.append(entryNode(e, b.year));
    const li = el('li', e.text);
    for (const m of e.more) li.append(el('div', m, 'muted'));
    b.items.append(li);
    b.fold.hidden = false;
    b.count.textContent = `งานประจำปี ${b.items.children.length} เรื่อง`;
  }

  function block(y: Year): Block {
    const root = el('section', undefined, 'yr');
    root.dataset.year = String(y.year);
    const h = el('h3', `พ.ศ. ${y.year}`);
    const small = el('small', headText(y.head));
    h.append(' ', small);
    const list = el('div');
    const fold = el('details', undefined, 'fold') as HTMLDetailsElement;
    remember(fold, y, y);
    fold.hidden = true;
    fold.open = y.foldOpen;
    fold.ontoggle = () => (y.foldOpen = fold.open);
    const sum = el('summary');
    const count = el('span');
    sum.append(icon('sun'), count);
    const items = el('ul');
    fold.append(sum, items);
    root.append(h, list, fold);
    const b = { year: y, box: root, small, list, fold, count, items };
    for (const e of y.entries) if (inGroup(e, group)) put(b, e);
    return b;
  }

  /** จำนวนปีเก่าที่ยังไม่ได้วาด และข้อความว่าง */
  function ends() {
    const hidden = years.filter(visible).length - blocks.size;
    older.textContent = `ดูปีก่อนหน้า (อีก ${hidden} ปี)`;
    if (hidden > 0) box.prepend(older);
    else older.remove();
    if (blocks.size) empty.remove();
    else box.append(empty);
  }

  function draw() {
    blocks.clear();
    for (const y of years.filter(visible).slice(-limit)) blocks.set(y.year, block(y));
    box.replaceChildren(...[...blocks.values()].map((b) => b.box));
    ends();
  }

  function yearOf(at: number): Year {
    let y = years.find((x) => x.year === at);
    if (!y) {
      y = { year: at, entries: [], foldOpen: false };
      years.push(y);
      years.sort((a, b) => a.year - b.year);
    }
    return y;
  }

  function addTo(at: number, e: Entry) {
    const y = yearOf(at);
    y.entries.push(e);
    if (!inGroup(e, group)) return;
    // reading() เป็น null = อยู่ท้ายบันทึกและไม่ได้อ่านปีเก่าค้างไว้
    const following = reading() === null;
    const had = blocks.get(at);
    if (had) put(had, e);
    else {
      const b = block(y);
      const next = [...blocks.values()].find((x) => x.year.year > at);
      if (next) next.box.before(b.box);
      else box.append(b.box);
      blocks.set(at, b);
      if (next) draw(); // ปีแทรกกลาง (พบน้อยมาก) — วาดใหม่ให้ลำดับใน blocks ตรงกับบนจอ
      if (following) {
        limit = YEARS_SHOWN;
        for (const old of [...blocks.keys()].slice(0, -limit)) {
          blocks.get(old)!.box.remove();
          blocks.delete(old);
        }
      } else limit = Math.max(limit, blocks.size);
      ends();
    }
    // เลื่อนตามเฉพาะตอนอยู่ท้ายบันทึก — ไม่ดึงกลับถ้ากำลังอ่านย้อนหลัง
    if (following) go(null);
  }

  function setHead(head: YearHead) {
    const y = yearOf(head.year);
    y.head = head;
    const b = blocks.get(head.year);
    if (b) b.small.textContent = headText(y.head);
  }

  return {
    clear() {
      years = [];
      limit = YEARS_SHOWN;
      place = null;
      draw();
    },
    setYear(head) {
      year = head.year;
      setHead(head);
    },
    setHead,
    add: (e) => addTo(year, e),
    addLines(lines, at, heads) {
      heads.forEach(setHead);
      for (const l of lines) {
        year = l.year ?? at;
        addTo(year, l.routine ? { type: 'routine', text: l.text, more: l.more ?? [] } : { type: 'line', kind: l.kind, text: l.text, artTags: l.artTags });
      }
      year = at;
    },
    restore: () => go(place),
    top() {
      place = null;
      box.scrollTop = 0;
      settled = 0;
    },
  };
}
