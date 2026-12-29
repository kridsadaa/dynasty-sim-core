// เลือกภาพจากคลังภาพสร้างล่วงหน้าด้วย tag (art/README.md ข้อ 7.4)
//   ภาพแต่ละภาพมี tag; สถานการณ์ส่ง tag ที่อยากได้มา → ให้คะแนนตาม tag ที่ตรง เลือกคะแนนสูงสุด
//   ไม่มีภาพที่ตรงเลย → null (UI ไม่แสดงช่องภาพ) — เกมต้องเล่นได้ครบแม้ไม่มีภาพสักภาพ

/** icon = เหรียญวาด (src/ui/medal.ts เรียกตาม id ไม่ผ่าน pickArt) */
export type ArtStyle = 'reality' | 'chronicle' | 'portrait' | 'icon';

export interface ArtImage {
  id: string;
  /** path ใต้ public/ เช่น "art/scene.kitchen.webp" */
  file: string;
  style: ArtStyle;
  tags: string[];
  alt: string;
  width: number;
  height: number;
}

export interface ArtManifest {
  styleVersion: string;
  images: ArtImage[];
}

/** tag ที่บอกว่าภาพสร้างมาเพื่อ event หรือ role นั้นโดยตรง มีน้ำหนักกว่า tag ฉาก/ฐานะ/หมวด */
const weightOf = (tag: string) =>
  tag === 'dress:late' ? 20 // ช่วง 2454 เป็นต้นไป การแต่งกายตามยุคสำคัญกว่าบทบาทย่อย (เมียเอก ขั้นยศ)
    : tag === 'role:pregnant' ? 8
    : tag.startsWith('period:') ? 0 // ใช้คัดออกอย่างเดียว ไม่ทำให้ภาพผิดเรื่องได้คะแนน
    : tag.startsWith('now:') ? 40 // จังหวะนี้ของบทสนทนา มาก่อนภาพของฉากเปิด
    : tag.startsWith('history:') || tag.startsWith('fiction:') ? 4 // ภาพของเหตุการณ์นั้นมาก่อนภาพกลางของชนิดเดียวกัน (historykind:)
    : tag.startsWith('text:') ? 20 // ภาพของข้อความแบบนั้นโดยเฉพาะ มาก่อนภาพกลางของ event เดียวกัน
    : tag.startsWith('look:') ? 0.5 // แบบหน้าใช้ตัดสินเฉพาะภาพที่ตรงอย่างอื่นเท่ากัน
    : tag.startsWith('role:') ? 6
      : tag.startsWith('rank:') ? 5
      : tag.startsWith('event:') || tag.startsWith('age:') ? 4
        : tag.startsWith('estate:') ? 3
          : tag.startsWith('group:') ? 1
            : 2;

/** seed: ใช้สลับภาพที่คะแนนเท่ากัน เช่น instanceId ของ event (portrait ไม่ส่ง → คนเดิมได้ภาพเดิมเสมอ) */
export function pickArt(manifest: ArtManifest | null, style: ArtStyle, wanted: readonly string[], seed?: string): ArtImage | null {
  if (!manifest || !wanted.length) return null;
  const want = new Set(wanted);
  const wantSex = wanted.find((t) => t.startsWith('sex:'));
  const wantAge = wanted.find((t) => t.startsWith('age:'));
  let best: ArtImage[] = [];
  let bestScore = 0;
  for (const img of manifest.images) {
    if (img.style !== style) continue;
    // ภาพตัวละครต้องตรงเพศและช่วงวัยเสมอ (ภาพที่ใช้ได้หลายวัยใส่ age:* หลายค่าได้)
    if (wantSex && img.tags.some((t) => t.startsWith('sex:')) && !img.tags.includes(wantSex)) continue;
    if (wantAge && img.tags.some((t) => t.startsWith('age:')) && !img.tags.includes(wantAge)) continue;
    if (style === 'portrait' && !portraitFits(img, want)) continue;
    // ภาพฉากที่ติด period: (ทรงผม เสื้อผ้า ตะเกียงของช่วงนั้น) ขึ้นเฉพาะช่วงของมัน
    const imgPeriods = img.tags.filter((t) => t.startsWith('period:'));
    if (imgPeriods.length && !imgPeriods.some((t) => want.has(t))) continue;
    // ภาพที่ติดขั้นยศใช้เฉพาะคนที่ยศขั้นนั้น — ไม่มีภาพขั้นนั้นก็ถอยไปใช้ภาพของบทบาทเดียวกันที่ไม่ติดขั้นยศ
    const imgRanks = img.tags.filter((t) => t.startsWith('rank:'));
    if (imgRanks.length && !imgRanks.some((t) => want.has(t))) continue;
    let score = img.tags.reduce((s, t) => s + (want.has(t) ? weightOf(t) : 0), 0);
    // ภาพฉากที่ติดเพศตัวเอกต้องตรงเรื่องด้วย (เพศอย่างเดียวไม่นับ) ตรงแล้วมาก่อนภาพกลางของเรื่องเดียวกัน
    if (style !== 'portrait' && wantSex && img.tags.includes(wantSex)) score = score > weightOf(wantSex) ? score + 20 : 0;
    if (score > bestScore) [best, bestScore] = [[img], score];
    else if (score && score === bestScore) best.push(img);
  }
  // หลายภาพคะแนนเท่ากัน (ภาพแบบที่สองของฉากเดียวกัน) → สลับตาม seed แต่คงที่ต่อ seed; ไม่มี seed ใช้ภาพแรกเสมอ
  return best.length ? best[seed === undefined ? 0 : hashSeed(seed) % best.length]! : null;
}

/** FNV-1a 32 บิต — ไม่ใช้ RNG ของเกม เพราะการเลือกภาพต้องไม่กระทบผลจำลอง */
function hashSeed(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/**
 * ภาพตัวละครต้องตรงชนชั้น (ไพร่ไม่ได้ภาพนางขุนนาง) และภาพที่ติดบทบาทใช้ได้เฉพาะคนที่มีบทบาทนั้น
 * (ขุนนางไม่มีตำแหน่งไม่ได้ภาพมหาดเล็ก) — ไม่มีภาพที่ตรงก็ไม่แสดง ดีกว่าแสดงภาพผิดคน
 */
function portraitFits(img: ArtImage, want: ReadonlySet<string>): boolean {
  if (img.tags.includes('dress:late') && !want.has('dress:late')) return false;
  const estates = img.tags.filter((t) => t.startsWith('estate:'));
  if (estates.length && !estates.some((t) => want.has(t))) return false;
  const roles = img.tags.filter((t) => t.startsWith('role:'));
  return !roles.length || roles.some((t) => want.has(t));
}

/** tag ภาพของ event: id ของ event, หมวด (ส่วนหน้าของ id) และ tag ฉากที่ event ใช้ (รวมบรรพบุรุษของ tag)
 *  textKey = ข้อความแบบที่ขึ้นจริง, sex = เพศของตัวเอก (ภาพที่ติด sex: ใช้เฉพาะเพศนั้น) */
export function eventArtTags(defId: string, contextTags: Iterable<string>, textKey?: string, sex?: 'm' | 'f'): string[] {
  return [`event:${defId}`, `group:${defId.split('.')[0]}`, ...(textKey ? [`text:${textKey}`] : []), ...(sex ? [`sex:${sex}`] : []), ...contextTags];
}

/** ขั้นยศเชิงภาพ: มหาดเล็ก → หมื่น (low) → ขุน (mid) → ขั้นระหว่างขุนกับเจ้ากรม (high) → เจ้ากรม (head) */
export type OfficeTier = 'page' | 'low' | 'mid' | 'high' | 'head';

export interface PortraitSpec {
  sex: 'm' | 'f';
  age: number;
  topknotCut?: boolean;
  estate: string;
  roles?: readonly string[];
  /** ขั้นยศของคนมีตำแหน่ง (career.officeTier) — ไม่ระบุ = ไม่มีตำแหน่ง */
  rank?: OfficeTier;
  /** ปีที่เห็นคนนี้ (คนตาย = ปีที่ตาย) — ตั้งแต่ 2454 ใช้ภาพที่แต่งกายตามยุค (lore: attire.late_siam_1911_1946) */
  year?: number;
  /** แบบหน้า (systems/looks.ts) — คนเดิมใช้แบบเดิมทุกวัย */
  look?: number;
}

export const LATE_DRESS_FROM = 2454;

/** tag ภาพตัวละคร: เพศ + ช่วงวัย + ชนชั้น + บทบาท (มหาดเล็ก/ขุนนางแต่ละกรม/พระ/เมียเอก/เมียน้อย/เจ้าเรือน) */
export function portraitArtTags(p: PortraitSpec): string[] {
  // ขุนนางมีภาพเฉพาะวัยผู้ใหญ่ขึ้นไป — คนหนุ่มที่เข้ากรมแล้วใช้ภาพผู้ใหญ่ ไม่ถอยไปเป็นภาพคนไม่มีตำแหน่ง
  const ageTag = p.age < 13 && !p.topknotCut ? 'age:child' : p.age < 25 && !p.roles?.includes('official') ? 'age:youth' : p.age < 50 ? 'age:adult' : 'age:elder';
  // ยังไม่มีภาพเจ้านาย — ใช้ภาพขุนนางซึ่งแต่งกายใกล้ที่สุด
  const estate = p.estate === 'royal' ? 'noble' : p.estate;
  // พระเณรนุ่งห่มเหมือนเดิมทุกยุค และเด็กยังใช้ภาพชุดเดิม
  const late = (p.year ?? 0) >= LATE_DRESS_FROM && ageTag !== 'age:child' && !p.roles?.some((r) => r === 'monk' || r === 'novice');
  // ต่ำกว่า 3 ขวบไม่มีภาพของวัยนี้ — หน้าวงกลมใช้ไอคอนเปลแทนหน้าเด็กโต
  return [...(late ? ['dress:late'] : []), `sex:${p.sex}`, ageTag, ...(p.age < 3 ? ['age:baby'] : []), `estate:${estate}`, ...(p.roles ?? []).map((r) => `role:${r}`), ...(p.rank ? [`rank:${p.rank}`] : []), ...(p.look !== undefined ? [`look:${p.look}`] : [])];
}
