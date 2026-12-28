import { createHash } from 'node:crypto';

// ตำแหน่งหน้าในภาพคนแต่ละภาพ — ใช้ตัดหน้าวงกลม (แถบสภาพ แผงตัวเรา คนในเหตุการณ์)
//  [กลางหน้าแนวนอน %, กลางหน้าแนวตั้ง %, ขนาดช่องตัด % ของความสูงภาพ]
//  เพิ่มภาพคนใหม่ต้องเพิ่มบรรทัดที่นี่ด้วย (faces.test.ts เช็ก) แล้วรัน npm run art:faces ตัดเป็นไฟล์ (เครื่องมือเท่านั้น เกมไม่โหลดไฟล์นี้)
export type FaceSpot = readonly [x: number, y: number, size: number];

const PALACE: FaceSpot = [48, 22, 40];
const PATROL: FaceSpot = [23.5, 24, 38];
const SCHOLAR: FaceSpot = [26, 23, 38];
const ELDER_HAT: FaceSpot = [50, 24, 40];

/** ภาพชุดหลายแบบหน้า (art:sheet) วางหน้าตำแหน่งเดียวกันทั้งแผ่น: ".1" ถึง ".4" ต่อท้าย id เดิม */
const sheet = (id: string, spot: FaceSpot): Record<string, FaceSpot> => Object.fromEntries([1, 2, 3, 4].map((n) => [`${id}.${n}`, spot]));
const SHEETS = ['m', 'f'].flatMap((sex) => ['noble', 'commoner'].flatMap((estate) => ['child', 'youth', 'adult', 'elder'].map((age) => sheet(`portrait.${sex}.${age}.${estate}`, [50, 39, 76]))));

const LATE = ['m', 'f'].flatMap((sex) => ['youth', 'adult.commoner', 'adult.noble', 'elder.commoner', 'elder.noble'].map((who) => sheet(`portrait.${sex}.${who}_late`, [50, 43, 80])));

/** บทบาทที่มีครบทุกแบบหน้า — ขุนนางสวมลอมพอกตัวเล็กกว่า จึงตัดชิดหน้าและเห็นวงบนหมวก */
const ROLES = ['m.youth.page', 'm.child.novice', 'm.youth.monk', 'm.elder.monk', 'm.adult.official_late', 'm.elder.official_late', 'f.youth.head', 'f.adult.head', 'f.adult.minor_wife', 'f.elder.head'].map((id) => sheet(`portrait.${id}`, [50, 39, 76]));
const HATS = ['adult.official_low', 'adult.official_mid', 'adult.official_high', 'adult.official_head', 'elder.official'].map((id) => sheet(`portrait.m.${id}`, [50, 38, 50]));
/** แผ่นขุนนางชราขั้นหมื่นและขั้นสูงวาดไกลกว่าแผ่นอื่น */
const ELDER_RANKS = ['low', 'high'].map((r) => sheet(`portrait.m.elder.official_${r}`, [50, 37, 38]));

export const FACES: Record<string, FaceSpot> = {
  ...Object.assign({}, ...SHEETS, ...LATE, ...ROLES, ...HATS, ...ELDER_RANKS),
  ...sheet('portrait.f.pregnant.noble', [50, 27, 46]),
  ...sheet('portrait.f.pregnant.commoner', [50, 25, 46]),
  'portrait.f.adult.commoner': [50, 34, 64],
  'portrait.f.adult.commoner_late': [50, 28, 48],
  'portrait.f.adult.head': [50, 26, 40],
  'portrait.f.adult.minor_wife': [50, 23, 40],
  'portrait.f.adult.noble': [50, 26, 40],
  'portrait.f.adult.noble_late': [49, 28, 48],
  'portrait.f.child.commoner': [50, 32, 66],
  'portrait.f.child.noble': [50, 32, 66],
  'portrait.f.elder.commoner': [51, 41, 82],
  'portrait.f.elder.commoner_late': [49, 28, 46],
  'portrait.f.elder.head': [63, 25, 32],
  'portrait.f.elder.noble': [50, 22, 36],
  'portrait.f.elder.noble_late': [50, 27, 50],
  'portrait.f.pregnant.commoner': [50, 21, 42],
  'portrait.f.pregnant.noble': [50, 21, 40],
  'portrait.f.youth.commoner': [49, 33, 66],
  'portrait.f.youth.head': [61, 25, 30],
  'portrait.f.youth.noble': [50, 25, 42],
  'portrait.f.youth_late': [50, 29, 48],
  'portrait.m.adult.commoner': [49, 23, 42],
  'portrait.m.adult.commoner_late': [49, 27, 46],
  'portrait.m.adult.noble': [73, 23, 34],
  'portrait.m.adult.noble_late': [51, 28, 46],
  'portrait.m.adult.official_late': [50, 28, 52],
  'portrait.m.adult.official_palace': [50, 21, 42],
  'portrait.m.adult.official_palace_head': PALACE,
  'portrait.m.adult.official_palace_high': PALACE,
  'portrait.m.adult.official_palace_low': PALACE,
  'portrait.m.adult.official_palace_mid': PALACE,
  'portrait.m.adult.official_patrol': [49, 21, 42],
  'portrait.m.adult.official_patrol_head': PATROL,
  'portrait.m.adult.official_patrol_low': PATROL,
  'portrait.m.adult.official_patrol_mid': PATROL,
  'portrait.m.adult.official_scholar': [50, 21, 42],
  'portrait.m.adult.official_scholar_head': SCHOLAR,
  'portrait.m.adult.official_scholar_high': SCHOLAR,
  'portrait.m.adult.official_scholar_low': SCHOLAR,
  'portrait.m.adult.official_scholar_mid': SCHOLAR,
  'portrait.m.child.commoner': [50, 42, 80],
  'portrait.m.child.noble': [50, 42, 80],
  'portrait.m.child.novice': [50, 24, 36],
  'portrait.m.elder.commoner': [42, 25, 46],
  'portrait.m.elder.commoner_late': [49, 33, 52],
  'portrait.m.elder.monk': [67, 22, 34],
  'portrait.m.elder.noble': [72, 23, 36],
  'portrait.m.elder.noble_late': [51, 33, 52],
  'portrait.m.elder.official': [73, 21, 38],
  'portrait.m.elder.official_late': [51, 30, 54],
  'portrait.m.elder.official_palace': ELDER_HAT,
  'portrait.m.elder.official_patrol': ELDER_HAT,
  'portrait.m.elder.official_scholar': ELDER_HAT,
  'portrait.m.youth.commoner': [50, 23, 44],
  'portrait.m.youth.monk': [50, 22, 42],
  'portrait.m.youth.noble': [50, 22, 42],
  'portrait.m.youth.page': [50, 22, 42],
  'portrait.m.youth_late': [50, 32, 62],
};

/** ช่องสี่เหลี่ยมจัตุรัสที่ตัด เป็นพิกเซลของภาพ ไม่ล้นขอบภาพ */
export function faceBox(id: string, width: number, height: number): { left: number; top: number; side: number } {
  const [x, y, size] = FACES[id] ?? [50, 30, 60];
  const side = (height * size) / 100;
  const fit = (center: number, max: number) => Math.min(Math.max(center - side / 2, 0), max - side);
  return { left: fit((width * x) / 100, width), top: fit((height * y) / 100, height), side };
}

/** ลายนิ้วมือของหน้าที่ตัดแล้ว: ภาพต้นฉบับหรือจุดตัดเปลี่ยน = ต้องตัดใหม่ (art/faces.lock.json) */
export const faceKey = (id: string, source: Buffer): string => createHash('sha256').update(source).update(JSON.stringify(FACES[id] ?? null)).digest('hex').slice(0, 16);
