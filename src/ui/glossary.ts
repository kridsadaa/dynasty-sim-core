import { button, el } from './dom';
import { icon } from './icons';

// ============================================================================
// ศัพท์เก่า: ปุ่ม ? ใต้ข้อความที่มีคำนั้น — คำอธิบายสรุปจาก lore/entries (id ใน from, เทสต์เช็กว่ามีจริง)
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
  { word: 'ตำลึง', says: 'หน่วยเงิน 1 ตำลึงเท่ากับ 4 บาท', from: ['vocab.currency_units'] },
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

/** แถวปุ่ม ? — กดแล้วคำอธิบายขึ้นใต้แถว กดซ้ำปิด */
export function termRow(text: string): HTMLElement[] {
  const terms = termsIn(text);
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
