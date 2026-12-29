import { el } from './dom';
import { icon, type IconId } from './icons';

// ============================================================================
// เหรียญวาด 67 ภาพ (public/art/icon.*.webp จาก npm run art:cut + art:ingest)
//  โหลดเมื่อเลื่อนมาเห็น ระหว่างรอหรือไม่มีไฟล์ใช้ไอคอน SVG ในวงกลมขนาดเดียวกัน เกมจึงเล่นได้ครบแม้ไม่มีภาพ
//  เป็นภาพประกอบคำที่อยู่ข้างๆ เสมอ จึงซ่อนจากโปรแกรมอ่านหน้าจอ
// ============================================================================

/** id เหรียญ (ต่อจาก "icon.") → ไอคอนสำรอง */
export const MEDALS = {
  'page.log': 'log', 'page.me': 'me', 'page.people': 'family', 'page.house': 'house',
  'page.skill': 'skill', 'page.legacy': 'legacy', 'page.tree': 'tree', 'page.save': 'save',
  'state.birth': 'baby', 'state.wedding': 'marry', 'state.illness': 'ill', 'state.funeral': 'death',
  'event.career': 'office', 'event.war': 'war', 'event.festival': 'star', 'event.temple': 'merit',
  'event.trade': 'scale', 'event.farm': 'rice', 'event.court': 'letter', 'event.journey': 'boat',
  'event.feud': 'risk', 'event.secret': 'secret', 'event.plague': 'plague', 'event.flood': 'flood',
  'era.01': 'city', 'era.02': 'city', 'era.03': 'city', 'era.04': 'city', 'era.05': 'city', 'era.06': 'city',
  'era.07': 'city', 'era.08': 'city', 'era.09': 'city', 'era.10': 'city', 'era.11': 'city', 'era.12': 'city',
  // ความสำเร็จ: ach.<id ใน systems/achievements.ts> · ach.closed = เหรียญปิดของอันลับ
  'ach.fall_2310': 'city', 'ach.cholera_2363': 'plague', 'ach.first_heir': 'key', 'ach.five_generations': 'tree', 'ach.official': 'office',
  'ach.dept_head': 'star', 'ach.rich': 'money', 'ach.big_house': 'house', 'ach.full_wives': 'marry', 'ach.close_calls': 'wound',
  'ach.elder_80': 'me', 'ach.elder_100': 'sun', 'ach.merit': 'merit', 'ach.prestige': 'legacy', 'ach.legacy_top': 'skill',
  'ach.era_end': 'boat', 'ach.free_house': 'chain', 'ach.dark_kept': 'lock', 'ach.dark_confessed': 'talk', 'ach.dark_one_ledger': 'scale',
  'ach.era_end_2453': 'sun', 'ach.era_end_2484': 'war', 'ach.era_end_2489': 'log', 'ach.river_dive': 'flood', 'ach.life_monk': 'merit',
  'ach.built_house': 'house', 'ach.buried_jar': 'secret', 'ach.temple_child': 'baby', 'ach.light_again': 'mind', 'ach.raid_2487': 'risk',
  'ach.closed': 'secret',
} as const satisfies Record<string, IconId>;
export type MedalId = keyof typeof MEDALS;

/** โหลดได้แล้ว — วาดซ้ำไม่ต้องขึ้นไอคอนสำรองให้กะพริบ */
const loaded = new Set<MedalId>();
/** ไม่มีไฟล์ — ไม่ต้องขอซ้ำทุกครั้งที่วาด */
const absent = new Set<MedalId>();
// เน็ตหลุดตอนขอภาพดูเหมือนไม่มีไฟล์ — เน็ตกลับมาแล้วให้ลองใหม่
if (typeof window !== 'undefined') window.addEventListener('online', () => absent.clear());

export function medal(id: MedalId): HTMLElement {
  const box = el('span', undefined, 'medal');
  box.setAttribute('aria-hidden', 'true');
  const spare = icon(MEDALS[id]);
  if (!loaded.has(id)) box.append(spare);
  if (absent.has(id)) return box;
  const img = el('img') as HTMLImageElement;
  Object.assign(img, { alt: '', width: 256, height: 256, loading: loaded.has(id) ? 'eager' : 'lazy', decoding: loaded.has(id) ? 'sync' : 'async' });
  img.onload = () => {
    loaded.add(id);
    spare.remove();
  };
  img.onerror = () => {
    // เคยโหลดได้แล้วแต่รอบนี้ไม่ได้ (เน็ตหลุด) ลองใหม่ครั้งหน้า
    if (!loaded.delete(id)) absent.add(id);
    img.remove();
    box.append(spare);
  };
  img.src = `art/icon.${id}.webp`;
  box.append(img);
  return box;
}

/** หัวหน้าจอที่มีเหรียญนำ */
export function medalHead(id: MedalId, text: string): HTMLElement {
  const h = el('h2', undefined, 'medal-head');
  h.append(medal(id), el('span', text));
  return h;
}

export const eraMedal = (index: number): MedalId | null => {
  const id = `era.${String(index + 1).padStart(2, '0')}`;
  return id in MEDALS ? (id as MedalId) : null;
};

/** ความสำเร็จที่ไม่มีภาพได้เหรียญปิด (achieve.test.ts บังคับให้มีครบ) */
export const achMedal = (id: string): MedalId => (`ach.${id}` in MEDALS ? (`ach.${id}` as MedalId) : 'ach.closed');

/** หมวดเหตุการณ์ (ส่วนหน้าของ id) → เหรียญ เรียงจากเจาะจงไปกว้าง · เรื่องที่ไม่มีเหรียญตรงไม่แสดง ดีกว่าแสดงผิดเรื่อง */
const EVENT_MEDALS: ReadonlyArray<[RegExp, MedalId]> = [
  [/^family\.(newborn|grandchild_naming|adopt_child)$/, 'state.birth'],
  [/^(family\.child_wedding$|marriage\.wedding|marriage2478\.)/, 'state.wedding'],
  [/^(family\.(parent_illness|kin_illness_away|parent_illness_away|child_grave_illness|hard_to_raise)$|body\.|health\.)/, 'state.illness'],
  [/^family\.(death|death_bad)$/, 'state.funeral'], // เฉพาะเรื่องที่มีคนตายจริง (life.drowning ช่วยขึ้นมาได้)
  [/^study\./, 'page.skill'],
  [/^(plague|cholera2416|flu2461)\./, 'event.plague'],
  [/^flood2485\./, 'event.flood'],
  [/^(siren2485|raid2487)\./, 'era.12'], // ยุคพรางไฟหนีเครื่องบิน
  [/^retrench\./, 'era.10'], // โต๊ะทำงานว่าง
  [/^(war\d*|paknam2436)\./, 'event.war'],
  [/^(career|reform2435)\.|^family\.(promoted|demoted)_home$|^husband\.(office_offer|promoted|superior_visits|punished)$/, 'event.career'],
  [/^(festival\.holy_day$|(temple|ritual|novice|monk)\.)/, 'event.temple'],
  [/^(festival|newyear2484|barge)\./, 'event.festival'],
  [/^(trade\.|goal\.trade_done$|goal\.shop_done$|women\.(market_credit|embroidery_order|cargo_boat|kin_loan)$|cloth2486\.)/, 'event.trade'],
  [/^(women\.neighbour_fields$|thonburi\.rice_dole$)/, 'event.farm'],
  [/^(court2394|court2416|rama3|rama5|rama8|slaves2417|slaves2448|surname2456|draft|coup2475|dress2484|princes2301|city2326)\.|^thonburi\.succession_side$/, 'event.court'],
  [/^(rail2440|outing)\.|^intent\.called_home$/, 'event.journey'],
  [/^(feud|riot2391|boworadet2476)\.|^family\.(heir_slighted|inlaw_friction)$/, 'event.feud'],
  [/^(dark|scheme)\.|^family\.(legend_truth|hidden_estate)$/, 'event.secret'],
];
/** ตอบว่าไม่แต่ง (marriage.wedding, wedding_f, family.child_wedding, marriage2478.register) */
const NO_WEDDING = new Set(['break', 'refuse', 'fine']);
/** option = ตัวเลือกที่ผู้เล่นตอบ (ยังไม่ตอบไม่ต้องส่ง) */
export const eventMedal = (artTags: readonly string[] | undefined, year: number, option?: string): MedalId | null => {
  const id = artTags?.find((t) => t.startsWith('event:'))?.slice(6);
  const m = (id && EVENT_MEDALS.find(([re]) => re.test(id))?.[1]) || null;
  if (m === 'state.wedding' && option && NO_WEDDING.has(option)) return null;
  return m === 'event.career' && year >= 2454 ? 'event.court' : m; // ข้าราชการแต่งชุดขาวแล้ว ไม่ใช้ลอมพอก
};
