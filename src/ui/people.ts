import type { KnownPersonView } from '../engine/protocol';
import { button, el } from './dom';
import { icon, type IconId } from './icons';

// ============================================================================
// หน้าคน: การ์ดมีหน้า แบ่งกลุ่ม ต้องดูแลตอนนี้ / ในเรือน / ญาติต่างเรือน / คนนอก
//  "ต้องดูแลตอนนี้" นับเฉพาะคนในเรือน ตัวเลขจึงตรงกับแถวครอบครัวเสมอ
// ============================================================================

export interface PeopleHost {
  face: (tags: readonly string[]) => HTMLElement;
  /** โหลดรายการภาพแล้วหรือยัง — การ์ดที่วาดก่อนหน้านั้นยังไม่มีหน้า */
  artReady: () => boolean;
  /** เมนูสิ่งที่ทำกับคนนี้ได้ */
  act: (id: string) => void;
  /** หน้าประวัติ */
  open: (nodeId: string) => void;
}

export type GroupId = 'care' | 'house' | 'kin' | 'others';
export interface PeopleGroup { id: GroupId; title: string; icon: IconId; people: KnownPersonView[] }

export function groupPeople(people: readonly KnownPersonView[]): PeopleGroup[] {
  const care = people.filter((p) => p.kin && p.inHousehold && p.care);
  // ญาติต่างเรือนที่เจ็บป่วยขึ้นก่อนในกลุ่มของตัวเอง
  const sick = (p: KnownPersonView) => (p.care?.bad ? 0 : p.care ? 1 : 2);
  const bySick = (list: KnownPersonView[]) => [...list].sort((a, b) => sick(a) - sick(b));
  return [
    { id: 'care', title: 'ต้องดูแลตอนนี้', icon: 'ill', people: bySick(care) },
    { id: 'house', title: 'คนในเรือนเดียวกัน', icon: 'house', people: people.filter((p) => p.kin && p.inHousehold && !p.care) },
    { id: 'kin', title: 'ญาติต่างเรือน', icon: 'family', people: bySick(people.filter((p) => p.kin && !p.inHousehold)) },
    { id: 'others', title: 'คนนอกบ้าน', icon: 'talk', people: people.filter((p) => !p.kin) },
  ];
}

export function personCard(p: KnownPersonView, host: PeopleHost): HTMLElement {
  const card = el('article', undefined, `card${p.focus ? ' focus' : ''}${p.care ? (p.care.bad ? ' ill' : ' tend') : ''}`);
  card.dataset.key = p.id;
  const face = host.face(p.portraitTags);
  if (p.care) {
    const mark = el('i', undefined, 'mark');
    mark.append(icon(p.care.mind ? 'mind' : p.care.bad ? 'ill' : 'baby'));
    face.append(mark);
  }
  const who = el('div', undefined, 'c-who');
  const name = el('div');
  name.append(el('b', p.name), ' ', el('span', p.tie, 'tie'));
  who.append(name, el('div', `${p.age < 1 ? 'ไม่ถึงขวบ' : `${p.age} ปี`} · ${p.detail}`, 'muted'));
  if (p.worry) who.append(el('div', p.worry, 'muted'));
  const state = el('div', undefined, 'c-state');
  if (p.feeling) {
    const feel = el('span', undefined, 'feel');
    feel.append(icon('mind'), p.feeling);
    feel.title = `ความรู้สึกที่${p.name}มีต่อเรา`;
    feel.setAttribute('role', 'img');
    feel.setAttribute('aria-label', `รู้สึกต่อเรา: ${p.feeling}`);
    state.append(feel);
  }
  // ป้ายติดตัวไปนาน (ขี้โรค เด็กเลี้ยงยาก) เป็นสีจาง ไม่ให้ปนกับเรื่องที่ต้องดูแล
  for (const s of p.statuses) state.append(el('span', s.label, `pill ${s.tone === 'warn' && !s.row ? 'info' : s.tone}`));
  const acts = el('div', undefined, 'c-acts');
  const act = button(`ทำอะไรกับ${p.name}`, () => host.act(p.id));
  act.prepend(icon('talk'));
  const past = button('ประวัติ', () => host.open(p.nodeId));
  past.setAttribute('aria-label', `ดูประวัติ${p.name}`);
  acts.append(act, past);
  card.append(face, who, state, acts);
  return card;
}

/** การ์ดที่วาดไว้แล้วของแต่ละคน — ข้อมูลไม่เปลี่ยนก็ใช้ใบเดิม ภาพจึงไม่กะพริบตอนเวลาเดิน */
const drawn = new Map<string, { data: string; card: HTMLElement }>();
function cardFor(p: KnownPersonView, host: PeopleHost): HTMLElement {
  const data = JSON.stringify([p, host.artReady()]);
  const old = drawn.get(p.id);
  if (old?.data === data) return old.card;
  const card = personCard(p, host);
  drawn.set(p.id, { data, card });
  return card;
}

/** closed: กลุ่มที่ผู้เล่นพับไว้ — จำข้ามการวาดใหม่ */
export function peopleGroups(people: readonly KnownPersonView[], closed: Set<GroupId>, host: PeopleHost): HTMLElement[] {
  const ids = new Set(people.map((p) => p.id));
  for (const id of drawn.keys()) if (!ids.has(id)) drawn.delete(id);
  return groupPeople(people).flatMap((g) => {
    if (!g.people.length && g.id !== 'others') return [];
    const box = el('details', undefined, `grp g-${g.id}`) as HTMLDetailsElement;
    box.open = !closed.has(g.id);
    box.ontoggle = () => (box.open ? closed.delete(g.id) : closed.add(g.id));
    const head = el('summary');
    head.append(icon(g.icon), `${g.title} (${g.people.length})`);
    const cards = el('div', undefined, 'cards');
    cards.append(...(g.people.length ? g.people.map((p) => cardFor(p, host)) : [el('div', 'ยังไม่รู้จักใครนอกบ้าน', 'muted')]));
    box.append(head, cards);
    return [box];
  });
}

const FACES_SHOWN = 6;
/** หน้าคนในเรือนใต้แถวครอบครัว คนที่ต้องดูแลอยู่หน้าสุด แตะแล้วไปหน้าผู้คน */
export function homeFaces(people: readonly KnownPersonView[], host: Pick<PeopleHost, 'face'>, go: () => void): HTMLElement | null {
  const groups = groupPeople(people);
  const home = [...groups[0]!.people, ...groups[1]!.people];
  if (!home.length) return null;
  const b = button('', go, 'home-faces');
  for (const p of home.slice(0, FACES_SHOWN)) {
    const f = host.face(p.portraitTags);
    if (p.care) f.classList.add(p.care.bad ? 'ill' : 'tend');
    f.title = `${p.name} ${p.tie}${p.care ? ` ${p.care.why}` : ''}`;
    b.append(f);
  }
  if (home.length > FACES_SHOWN) b.append(el('span', `+${home.length - FACES_SHOWN}`));
  b.setAttribute('aria-label', `ญาติในเรือน ${home.length} คน: ${home.map((p) => `${p.name} ${p.tie}`).join(' · ')} แตะเพื่อไปหน้าผู้คน`);
  return b;
}
