import { button, el } from './dom';
import { icon } from './icons';

// ============================================================================
// ศัพท์เก่า: ในเนื้อเรื่องเป็นคำสีฟ้าขีดเส้นใต้ ชี้ แตะ หรือกด Tab ไปถึงแล้วเห็นความหมาย (storyText) · ที่อื่นเป็นปุ่ม ? ใต้ข้อความ (termRow) — คำอธิบายสรุปจาก lore/entries (id ใน from, เทสต์เช็กว่ามีจริง)
//  คำยาวอยู่ก่อนคำสั้นที่ซ้อนกัน (ไพร่หลวง ก่อน ไพร่)
// ============================================================================

export interface Term { word: string; says: string; from: readonly string[] }
export const TERMS: readonly Term[] = [
  { word: 'ศักดินา', says: 'ตัวเลขบอกชั้นของตำแหน่งราชการ ผูกกับตำแหน่ง ไม่ใช่ตัวคน เช่น หมื่นต่างกรม 300 ขุนต่างกรม 400', from: ['social.sakdina_civil_list'] },
  { word: 'ไพร่หลวง', says: 'ไพร่ที่ขึ้นกับพระเจ้าแผ่นดินผ่านขุนนาง งานเกณฑ์หนักกว่าไพร่สม', from: ['social.manpower_over_land', 'social.corvee_burden_by_status'] },
  { word: 'ไพร่สม', says: 'ไพร่ที่ขึ้นกับเจ้านาย งานเกณฑ์เบากว่าไพร่หลวง', from: ['social.manpower_over_land', 'social.corvee_burden_by_status'] },
  { word: 'ไพร่', says: 'คนสามัญที่ขึ้นทะเบียนอยู่ใต้นาย ต้องไปทำงานเกณฑ์ตามเวร สมัยนั้นที่ดินมีมากแต่คนมีน้อย ใครมีไพร่ในสังกัดมากจึงมีกำลังมาก', from: ['social.manpower_over_land'] },
  { word: 'เข้าเวร', says: 'ไปทำงานหลวงตามรอบที่กำหนด มีทั้งข้าราชการและไพร่ ไพร่ต้องไปปีละหลายเดือน', from: ['social.corvee', 'social.royal_pages_1680s'] },
  { word: 'หมายเกณฑ์', says: 'หนังสือเรียกคนตามบัญชีไปทำงานหลวงหรือไปทัพ', from: ['ritual.kathin_water_procession_rama4', 'event.annam_war_2376'] },
  { word: 'เจ้ากรม', says: 'หัวหน้ากรม ในกรมกองกระเวนอยู่เหนือขุนและหมื่น', from: ['social.patrol_department_ladder'] },
  { word: 'ถวายตัว', says: 'เข้าไปฝากตัวรับราชการ ชายหนุ่มลูกขุนนางเป็นมหาดเล็กรับใช้ใกล้พระองค์ก่อนได้ตำแหน่ง ขั้นตอนในเกมเป็นการอนุมาน', from: ['social.royal_pages_1680s'] },
  { word: 'ไข้ป่วง', says: 'ชื่อเก่าของอหิวาตกโรค', from: ['event.cholera_2363'] },
  { word: 'ไข้ทรพิษ', says: 'ฝีดาษ โรคร้ายที่มาทุกปีช่วงหน้าแล้ง', from: ['health.smallpox_endemic'] },
  { word: 'เมียกลางนอก', says: 'เมียน้อย หญิงที่ชายขอมาเลี้ยงเป็นอนุภรรยา กฎหมายเรียกไว้คู่กับเมียกลางเมือง (เมียหลวง) และเมียกลางทาษี', from: ['social.wife_categories'] },
  { word: 'ค่าตัว', says: 'เงินที่ทาสหรือญาติต้องส่งให้นายจึงจะพ้นจากการเป็นทาส', from: ['social.slave_types', 'social.slave_wife_leave_price'] },
  { word: 'ตำลึง', says: 'หน่วยเงิน 1 ตำลึงเท่ากับ 4 บาท', from: ['vocab.currency_units'] },
  { word: 'ขันหมาก', says: 'ขันใส่หมากพลูที่ฝ่ายชายยกไปขอหญิง พ่อแม่รับไว้ถือว่าตกลง', from: ['kinship.betrothal_khanmak_three_seals'] },
  { word: 'อยู่ไฟ', says: 'แม่ที่เพิ่งคลอดนอนข้างกองไฟหลายวันจนถึงหนึ่งเดือน ลูกคนแรกอยู่นานที่สุด', from: ['ritual.yu_fai_placenta'] },
  { word: 'ทำขวัญ', says: 'พิธีเรียกขวัญให้อยู่กับตัว ทำตอนเด็กครบเดือน โกนจุก หรือก่อนบวช', from: ['ritual.month_old_tham_khwan', 'psyche.khwan_doctor'] },
  { word: 'คาดเชือก', says: 'พันมือด้วยเชือกแทนนวมเวลาชกมวย', from: ['ritual.temple_festival_1680s', 'social.muay_gloves_undated'] },
  { word: 'เรือนเครื่องผูก', says: 'เรือนไม้ไผ่ ผูกด้วยหวายหรือตอก มุงจาก ปลูกเร็วแต่อยู่ได้ไม่กี่ปี', from: ['material.house_cluster_central', 'material.bamboo_house_quick_1680s'] },
  { word: 'ปั้นหยา', says: 'เรือนหลังคาเอียงลงทั้งสี่ด้าน ไม่มีหน้าจั่ว', from: ['material.panya_provincial_after_2435'] },
  { word: 'ห้องแถว', says: 'ห้องปลูกติดกันเป็นแถว ข้างหน้าขายของ ข้างหลังอยู่อาศัย', from: ['material.bangkok_census_1883'] },
  { word: 'ไต้', says: 'เชื้อไฟมัดเป็นท่อนสำหรับจุดให้แสง ใช้กันจนมีน้ำมันก๊าด', from: ['material.kerosene_lamps_1880s'] },
  { word: 'สำเภา', says: 'เรือใบใหญ่ที่แล่นค้าขายกับเมืองจีน เข้ามาต้นปีและออกกลางปีตามลมมรสุม', from: ['social.junk_monsoon_cycle_2365'] },
];

/** คำเก่าที่อยู่ในข้อความ — ตัดคำที่เจอแล้วออกก่อน "ไพร่หลวง" จึงไม่นับเป็น "ไพร่" ซ้ำ · ตำลึงมีแทบทุกเรื่อง ดูได้ในเมนู */
export function termsIn(text: string): Term[] {
  let rest = text.replaceAll('ไพร่พล', ' '); // กองทหาร ไม่ใช่ไพร่ในสังกัด
  return TERMS.filter((t) => {
    if (t.word === 'ตำลึง' || !rest.includes(t.word)) return false;
    rest = rest.replaceAll(t.word, ' ');
    return true;
  });
}

/** แบ่งข้อความเป็นช่วงๆ ช่วงที่เป็นศัพท์เก่าคืนเป็น Term — คำเดียวกันทำสีแค่ครั้งแรกของข้อความ */
export function splitTerms(text: string): Array<string | Term> {
  const out: Array<string | Term> = [];
  const left = new Set(termsIn(text));
  let from = 0;
  let at = 0;
  while (at < text.length) {
    if (text.startsWith('ไพร่พล', at)) { at += 'ไพร่พล'.length; continue; }
    const t = TERMS.find((x) => text.startsWith(x.word, at)); // คำยาวอยู่ก่อน จึงไม่ตัด "ไพร่หลวง" เป็น "ไพร่"
    if (!t) { at++; continue; }
    if (left.delete(t)) {
      if (at > from) out.push(text.slice(from, at));
      out.push(t);
      from = at + t.word.length;
    }
    at += t.word.length;
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}

let tips = 0;
/** ย่อหน้าเรื่องที่คำเก่ากดดูความหมายได้ในที่ — ปุ่มจริง จึงใช้ Tab, Enter และโปรแกรมอ่านจอได้ */
export function storyText(text: string, cls: string): HTMLElement {
  const parts = splitTerms(text);
  if (parts.every((p) => typeof p === 'string')) return el('p', text, cls);
  const box = el('div', undefined, 'glossed');
  const p = el('p', undefined, cls);
  const tip = el('span', undefined, 'tip');
  tip.id = `tip-${++tips}`;
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  let pinned: HTMLElement | null = null; // แตะค้างไว้ (โทรศัพท์ไม่มีการชี้)
  const show = (b: HTMLElement, t: Term) => {
    tip.replaceChildren(el('b', t.word), ` ${t.says}`);
    tip.style.top = `${b.offsetTop + b.offsetHeight + 4}px`;
    tip.hidden = false;
  };
  const hide = () => { pinned = null; tip.hidden = true; };
  for (const part of parts) {
    if (typeof part === 'string') { p.append(part); continue; }
    const b = button(part.word, () => {
      if (pinned === b) return hide();
      show(b, part);
      pinned = b;
    }, 'word');
    b.setAttribute('aria-describedby', tip.id);
    b.onmouseenter = b.onfocus = () => { if (pinned !== b) pinned = null; show(b, part); };
    b.onmouseleave = () => { if (!pinned) tip.hidden = true; };
    b.onblur = hide;
    b.onkeydown = (e) => { if (e.key === 'Escape' && !tip.hidden) { e.stopPropagation(); hide(); } };
    p.append(b);
  }
  box.append(p, tip);
  return box;
}

/** แถวปุ่ม ? — กดแล้วคำอธิบายขึ้นใต้แถว กดซ้ำปิด */
export function termRow(text: string, shown = ''): HTMLElement[] {
  const above = termsIn(shown); // คำที่กดได้ในเนื้อเรื่องแล้ว
  const terms = termsIn(text).filter((t) => !above.includes(t));
  if (!terms.length) return [];
  const box = el('div', undefined, 'terms');
  const says = el('p', undefined, 'muted');
  says.setAttribute('role', 'status');
  let open: Term | null = null;
  const all = terms.map((t) => {
    const b = button('', () => {
      open = open === t ? null : t;
      says.textContent = open ? `${open.word}: ${open.says}` : '';
      all.forEach((x, i) => x.setAttribute('aria-expanded', String(terms[i] === open)));
    });
    b.append(icon('help'), t.word);
    b.setAttribute('aria-label', `${t.word} คืออะไร`);
    b.setAttribute('aria-expanded', 'false');
    return b;
  });
  box.append(...all, says);
  return [box];
}

export function termList(): HTMLElement {
  const list = el('dl');
  for (const t of TERMS) list.append(el('dt', t.word), el('dd', t.says));
  return list;
}
