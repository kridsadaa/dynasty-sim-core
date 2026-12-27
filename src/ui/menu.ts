import { button, el } from './dom';
import { icon, type IconId } from './icons';

// ============================================================================
// หน้าของเกม เมนูข้าง (จอคอม) เมนูล่างและหน้า "อื่นๆ" (มือถือ)
//  ขนาดจอตาม docs/design-ui-overhaul.md ข้อ 2.1 — ตัวเลขต้องตรงกับ @media ใน index.html
// ============================================================================

export type Page = 'log' | 'player' | 'known' | 'house' | 'skills' | 'legacy' | 'tree' | 'saves' | 'realm' | 'more';
export type Size = 'phone' | 'mid' | 'wide' | 'duo';

export const sizeOf = (width: number): Size => (width < 820 ? 'phone' : width < 1600 ? 'mid' : width < 2300 ? 'wide' : 'duo');

/** หน้าที่เห็นพร้อมกัน: จอกว้างมากเห็นบันทึกคู่กับหน้าที่เลือก */
export function pagesShown(page: Page, size: Size): Page[] {
  // จอกว้างเห็นตัวเราเต็มๆ ที่แผงซ้ายอยู่แล้ว
  const at = page === 'player' && (size === 'wide' || size === 'duo') ? 'log' : page;
  if (size !== 'duo') return [at];
  return ['log', at === 'log' ? 'known' : at];
}

interface Item { page: Page; label: string; icon: IconId; about?: string }
const ITEMS: Record<Page, Item> = {
  log: { page: 'log', label: 'บันทึก', icon: 'log' },
  player: { page: 'player', label: 'ตัวเรา', icon: 'me' },
  known: { page: 'known', label: 'ผู้คน', icon: 'people' },
  house: { page: 'house', label: 'เรือน', icon: 'house' },
  skills: { page: 'skills', label: 'วิชา', icon: 'skill', about: 'เลือกสายฝึกและเรียนวิชา' },
  legacy: { page: 'legacy', label: 'มรดก', icon: 'legacy', about: 'มรดก ข้อห้าม และตำนานของตระกูล' },
  tree: { page: 'tree', label: 'ผังตระกูล', icon: 'tree', about: 'ญาติทุกรุ่น ทั้งที่อยู่และที่จากไป' },
  saves: { page: 'saves', label: 'เซฟ/โหลด', icon: 'save', about: 'บันทึก โหลด หรือลบเซฟ' },
  realm: { page: 'realm', label: 'บ้านเมือง', icon: 'city' },
  more: { page: 'more', label: 'เมนู', icon: 'menu' },
};
const SIDE: Page[] = ['log', 'known', 'house', 'skills', 'legacy', 'tree', 'saves', 'more'];
const DOCK: Page[] = ['log', 'player', 'known', 'house', 'more'];
/** หน้าที่มือถือเข้าผ่าน "อื่นๆ" */
const UNDER_MORE: Page[] = ['skills', 'legacy', 'tree', 'saves'];

export type Badges = Partial<Record<Page, number>>;

export function buildMenus(side: HTMLElement, dock: HTMLElement, go: (page: Page) => void) {
  const make = (box: HTMLElement, pages: Page[], phone: boolean) => pages.map((page) => {
    const item = ITEMS[page];
    const b = button('', () => go(page), 'nav');
    b.dataset.page = page;
    b.append(icon(item.icon), el('span', phone && page === 'more' ? 'อื่นๆ' : item.label));
    const dot = el('i', undefined, 'dot');
    dot.hidden = true;
    b.append(dot);
    box.append(b);
    return { page, b, dot, phone };
  });
  const all = [...make(side, SIDE, false), ...make(dock, DOCK, true)];
  return {
    current(page: Page) {
      for (const m of all) {
        if (m.page === page || (m.phone && m.page === 'more' && UNDER_MORE.includes(page))) m.b.setAttribute('aria-current', 'page');
        else m.b.removeAttribute('aria-current');
      }
    },
    /** จำนวนเรื่องที่พร้อมทำในแต่ละหน้า · มือถือรวมไว้ที่ "อื่นๆ" */
    badges(n: Badges) {
      for (const m of all) {
        const count = m.phone && m.page === 'more' ? UNDER_MORE.reduce((sum, p) => sum + (n[p] ?? 0), 0) : n[m.page] ?? 0;
        m.dot.hidden = !count;
        m.dot.textContent = String(count);
        m.b.setAttribute('aria-label', `${m.b.querySelector('span')!.textContent}${count ? ` มี ${count} เรื่องพร้อมทำ` : ''}`);
      }
    },
  };
}

export interface MenuAction { label: string; about: string; icon: IconId; run: () => void }

/** หน้าเมนู: ปุ่มใหญ่พร้อมคำอธิบาย · หน้าที่เมนูข้างมีอยู่แล้วแสดงเฉพาะมือถือ */
export function menuPage(go: (page: Page) => void, actions: MenuAction[], extra: Node[]): Node[] {
  const list = el('div', undefined, 'menu-list');
  const add = (label: string, about: string, id: IconId, run: () => void, cls = '') => {
    const b = button('', run, cls);
    const text = el('span');
    text.append(el('b', label), el('small', about));
    b.append(icon(id), text);
    list.append(b);
  };
  for (const p of UNDER_MORE) add(ITEMS[p].label, ITEMS[p].about!, ITEMS[p].icon, () => go(p), p === 'saves' ? 'phone-only' : 'phone-only in-game');
  for (const a of actions) add(a.label, a.about, a.icon, a.run);
  return [el('h2', 'เมนู'), list, ...extra];
}

const REALM_SHORT: Record<string, string> = {
  ศึกเสียกรุงครั้งที่สอง: 'ศึกเสียกรุง', ถูกกวาดต้อนไปพม่า: 'ถูกกวาดต้อน', การผลัดแผ่นดินกรุงธนบุรี: 'ผลัดแผ่นดิน',
  ข้าวยากหมากแพงหลังเสียกรุง: 'ข้าวยาก', ผลัดแผ่นดินและคดีเจ้าฟ้ากรมขุนกระษัตรานุชิต: 'ผลัดแผ่นดิน', 'ขึ้นครองราชย์รัชกาลที่ ๓': 'ผลัดแผ่นดิน',
  'ผลัดแผ่นดินรัชกาลที่ ๔': 'ผลัดแผ่นดิน', 'ผลัดแผ่นดินรัชกาลที่ 5': 'ผลัดแผ่นดิน', จีนตั้วเหี่ยฉะเชิงเทรา: 'จีนตั้วเหี่ย', อหิวาตกโรคปีระกา: 'อหิวาตกโรค',
  รบกับฝรั่งเศสที่ปากน้ำ: 'รบที่ปากน้ำ', 'รัชกาลที่ 7 สละราชสมบัติ': 'ร.7 สละราชย์', สงครามและวันสันติภาพ: 'สงครามโลก', หลังเปลี่ยนการปกครอง: 'หลัง 2475',
};
/** ชื่อสั้นบนปุ่มบ้านเมือง (มือถือกว้างราว 100 px) — ชื่อเต็มอยู่หน้าบ้านเมืองและ aria-label */
export const realmShort = (label: string): string => {
  const plain = label.replace(/ — .*$/, '').replace(/ 24\d\d$/, '');
  return REALM_SHORT[plain] ?? plain;
};

const REALM_ICONS: Array<[RegExp, IconId]> = [[/ศึก|ทัพ|สงคราม|รบ|กบฏ/, 'war'], [/โรค|ไข้|ป่วง|อหิวาต์|ฝีดาษ|ทรพิษ/, 'plague'], [/ข้าว/, 'famine'], [/น้ำ/, 'flood']];
export const realmIcon = (label: string | undefined): IconId => REALM_ICONS.find(([re]) => label && re.test(label))?.[1] ?? 'city';
