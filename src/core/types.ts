// ============================================================================
// Core Schema — Flat / Normalized State
//
// หลักการ
// 1. State (เซฟลง IndexedDB) แยกขาดจาก Content (JSON read-only ที่ modder แก้ได้)
// 2. Entity อ้างอิงกันด้วย ID เท่านั้น ห้าม nest entity ซ้อน entity
//    (value object เล็กๆ ที่ไม่มีตัวตนแยก เช่น Scar, Percept, Modifier ฝังได้)
// 3. ทุกตารางเป็น Record<Id, T> → 1 ตาราง = 1 object store ใน IndexedDB
// 4. ทุก record ต้อง "อยู่ได้ด้วยตัวเอง" หลัง record ที่อ้างถึงถูก prune
//    (เช่น Memory เก็บ percepts ไว้เอง ไม่ต้องพึ่ง EventInstance)
// ============================================================================

declare const __brand: unique symbol;
export type Brand<T, K extends string> = T & { readonly [__brand]: K };

export type CharacterId = Brand<string, 'Character'>;
export type BodyPartId = Brand<string, 'BodyPart'>;
export type WoundId = Brand<string, 'Wound'>;
export type MemoryId = Brand<string, 'Memory'>;
export type TraitId = Brand<string, 'Trait'>;
export type FamilyNodeId = Brand<string, 'FamilyNode'>;
export type DynastyId = Brand<string, 'Dynasty'>;
export type HouseholdId = Brand<string, 'Household'>;
export type LegendId = Brand<string, 'Legend'>;
export type ItemId = Brand<string, 'Item'>;
export type EventInstanceId = Brand<string, 'EventInstance'>;
export type IntentId = Brand<string, 'Intent'>;

/** Content keys — มาจาก JSON จึงไม่ brand */
export type TagId = `${string}:${string}`; // "food:cucumber", "tool:kitchen_knife"
export type VarRef = `$${string}`;          // "$target_food" — ตัวแปรใน event def
export type PartDefId = string;             // "finger.index.l"
export type EventDefId = string;
export type TraitKindId = string;           // "phobia" | "aversion" | ... (ประกาศใน content)
export type IntentKindId = string;          // "befriend" | "court" (ประกาศใน intents.json)

export type Day = number;    // วันนับจาก epoch ของเกม
export type Unit = number;   // 0..1
export type Signed = number; // -1..1

export type Table<T> = Record<string, T>;

// ============================================================================
// Tag Ontology (content) — DAG ไม่ใช่ tree: มีดทำครัวเป็นทั้ง tool:sharp และ property:bladed
// ============================================================================

export type ClaimSlot = 'instrument' | 'target' | 'place' | 'adversary' | 'era_event';

export interface TagDef {
  id: TagId;
  parents: TagId[];
  label: { th: string; en?: string };
  /** ความสะดุดตา/สะดุดใจต่อสมองเด็ก (สีสด รูปทรงแปลก) → ยิ่งสูงยิ่งถูก "จำผิด" ว่าเป็นต้นเหตุ */
  salience?: Unit;
  /** ความยิ่งใหญ่เมื่อถูกเล่าเป็นตำนาน (-1 น่าอาย .. 1 วีรกรรม) */
  prestige?: Signed;
  /** ปมจิตใจห้าม generalize ขึ้นมาถึง tag นี้ (กลัว food:any = เล่นต่อไม่ได้) */
  generalizeStop?: boolean;
  /** เมื่อตำนานบิดเบือน tag นี้มักกลายเป็นอะไร (มีดทำครัว → ดาบ) */
  narrativeUpgrades?: TagId[];
  /** ถ้า tag นี้โผล่ในเรื่องเล่า ต้องเติม slot อื่นให้เข้าเค้า (ดาบ → ต้องมีคู่ต่อสู้) */
  narrativeImplies?: Partial<Record<ClaimSlot, TagId>>;
  /** id ใน lore/entries — หลักฐานทางประวัติศาสตร์ของสิ่งนี้ (ตรวจโดย npm run lore:check) */
  loreRefs?: string[];
}

// ============================================================================
// Anatomy — Def อยู่ใน content, State เก็บแบบ sparse (เฉพาะอวัยวะที่ "ไม่ปกติ")
// NPC ร่างกายครบ 100% มี bodyPartIds = [] → เซฟเล็กมาก
// ============================================================================

export type CapabilityId =
  | 'manipulation.fine' | 'manipulation.gross' | 'mobility'
  | 'sight' | 'hearing' | 'speech';

export type Visibility = 'face' | 'exposed' | 'covered' | 'internal';

export interface BodyPartDef {
  id: PartDefId;
  parent: PartDefId | null;
  label: { th: string };
  tags: TagId[];
  side?: 'l' | 'r';
  visibility: Visibility;
  vital: boolean;
  /** น้ำหนักในการถูกเลือกเมื่อสุ่มตำแหน่งบาดแผล */
  hitWeight: number;
  /** อวัยวะนี้มีส่วนต่อความสามารถใดเท่าไร (นิ้วชี้ = manipulation.fine 0.15) */
  capabilities: Partial<Record<CapabilityId, number>>;
}

export interface AnatomyTemplate {
  id: string;
  parts: Record<PartDefId, BodyPartDef>;
}

export type StatKey = CapabilityId | 'stress' | `skill:${string}` | `social:${string}`;

export interface Modifier {
  stat: StatKey;
  op: 'add' | 'mul';
  value: number;
  /** มีผลเฉพาะเมื่อ context ของเหตุการณ์มี tag เหล่านี้ (แผลหน้า → น่าเกรงขามเฉพาะ situation:combat) */
  when?: TagId[];
}

export type WoundKind = 'cut' | 'stab' | 'burn' | 'blunt' | 'fracture' | 'bite';
export type WoundStage = 'bleeding' | 'open' | 'infected' | 'festering' | 'healing';

/** แผลสด — entity ชั่วคราว ถูกลบเมื่อหาย แล้วทิ้งร่องรอยเป็น Scar / integrity ที่ลดลง */
export interface Wound {
  id: WoundId;
  characterId: CharacterId;
  partDefId: PartDefId;
  kind: WoundKind;
  severity: Unit;
  stage: WoundStage;
  inflictedDay: Day;
  stageSinceDay: Day;
  treatment: { quality: Unit; by: CharacterId | null; remedy: TagId | null } | null;
  complications: Array<'infected' | 'festered'>;
  /** ผู้เล่นถูกถามเรื่องรักษาแผลนี้แล้ว (body.wound_infected) — กันถามซ้ำ */
  consulted?: boolean;
  sourceEventId: EventInstanceId | null;
  memoryId: MemoryId | null;
}

/** value object — ร่องรอยถาวร */
export interface Scar {
  /** pox = รอยไข้ทรพิษ (ไม่ได้มาจากบาดแผล) */
  kind: WoundKind | 'stump' | 'pox';
  severity: Unit;
  acquiredDay: Day;
  ageAtTime: number;
  originMemoryId: MemoryId | null;
  modifiers: Modifier[];
}

/** สถานะอวัยวะ (sparse) — id = `${characterId}/${partDefId}` เพื่อ lookup ได้โดยไม่ต้องมี index */
export interface BodyPart {
  id: BodyPartId;
  characterId: CharacterId;
  partDefId: PartDefId;
  integrity: Unit; // 1 = ปกติ, 0 = ใช้การไม่ได้
  status: 'intact' | 'impaired' | 'missing' | 'prosthetic';
  scars: Scar[];
}

export interface ScarRule {
  match: { kind?: Array<Scar['kind']>; visibility?: Visibility[]; partTag?: TagId; minSeverity?: Unit };
  modifiers: Modifier[];
}

// ============================================================================
// Character
// ============================================================================

export type Estate =
  | 'royal' | 'noble' | 'phrai_luang' | 'phrai_som' | 'that'
  | 'monk' | 'merchant' | 'foreigner';

export interface Personality {
  neuroticism: Unit;   // หวั่นไหว — ฝังใจง่าย, ปมลามกว้าง
  imagination: Unit;   // จินตนาการ — สมองเชื่อมโยงผิดๆ (misattribution) ง่าย
  boldness: Unit;      // ใจกล้า — แปลงความกลัวเป็นความหมกมุ่น (counter-phobic)
  agreeableness: Unit; // ว่านอนสอนง่าย — ซึมซับปมพ่อแม่ง่าย
  piety: Unit;         // ศรัทธา/ถือโชคลาง — ตีความเหตุร้ายเป็นลาง
  pride: Unit;         // ทะนงตัว — ชอบเสริมแต่งตำนานตระกูล
  resilience: Unit;    // ใจฟื้นเร็ว
}

export interface Character {
  id: CharacterId;
  familyNodeId: FamilyNodeId;
  dynastyId: DynastyId | null;
  householdId: HouseholdId | null;
  name: string;
  sex: 'm' | 'f';
  handedness: 'l' | 'r';
  birthDay: Day;
  deathDay: Day | null;
  deathCause: TagId | null;

  anatomyId: string;
  bodyPartIds: BodyPartId[]; // sparse
  woundIds: WoundId[];
  memoryIds: MemoryId[];
  traitIds: TraitId[];
  caregiverIds: CharacterId[]; // ผู้เลี้ยงดูจริง (แม่นม พี่เลี้ยง) — ช่องทาง social learning

  personality: Personality;
  skills: Record<string, number>; // 0..100
  stress: Unit;
  /** เรื่องที่ทำให้หนักใจอยู่ตอนนี้ หนักสุดก่อน (systems/stress.ts) — จางตามใจที่คลาย · เซฟเก่าไม่มี = ไม่รู้ว่าเพราะอะไร */
  troubles?: Trouble[];
  merit: number; // บุญ-บาปสะสม

  social: {
    estate: Estate;
    sakdina: number;
    title: string | null;          // บรรดาศักดิ์ — ไม่สืบทอดอัตโนมัติ
    patronId: CharacterId | null;  // มูลนาย
    wealth: number;                // เงินสด (ตำลึง)
    debt: number;
  };
  horoscope: { weekday: number; yearAnimal: number; omenTags: TagId[] };

  /** Level-of-detail: NPC ไกลตัวเก็บเฉพาะความทรงจำฝังใจ */
  lod: 'full' | 'light';

  /** วันแต่งงาน — นับปีสำหรับการมีบุตรและการแยกเรือน (optional: เซฟเก่าไม่มี) */
  marriedDay?: Day;
  /**
   * ร่างกายแต่กำเนิด (ซ่อน ผู้เล่นไม่เห็นตัวเลข): ค่ามาตรฐาน กลาง 0 ส่วนเบี่ยงเบน 1 — ต่ำ = ขี้โรค สูง = แข็งแรง
   * ได้จากพ่อแม่บางส่วน ปรับความเสี่ยงตายรายปี (systems/mortality.ts) ไม่มี = 0 (เซฟเก่า)
   */
  constitution?: number;
  /** มีลูกง่ายหรือยากแต่กำเนิด (ซ่อน): ค่ามาตรฐานเหมือน constitution ได้จากพ่อแม่บางส่วน — ปรับโอกาสตั้งครรภ์รายปี; เซฟเก่าไม่มี = 0 */
  fecundity?: number;
  /** ตัวเลือกสำคัญที่เคยเลือก (op mark) → วันที่เลือก */
  marks?: Record<string, number>;
  /** เป็นทหารประจำการถึงวันนี้ (systems/draft.ts) */
  draftUntilDay?: number;
  /** ฐานะและเรือนก่อนบวชไม่สึก — ใช้ตอนลาสิกขา (systems/monk.ts) */
  layLife?: { estate: Estate; householdId: HouseholdId | null; /** เป็นหัวเรือนอยู่ตอนบวช */ head?: true; /** เมียที่อยู่ด้วยกันตอนบวช */ wifeId?: CharacterId; /** สินที่ตกแก่เมียตอนบวช (ม.37) — สึกแล้วนางยังครองตัวอยู่ ได้คืน */ kept?: { by: CharacterId; amount: number } };
  /** ปีที่ลาสิกขาหลังอยู่วัดโดยไม่กำหนดวันสึก — นับช่วงเว้นก่อนขอบวชอีก */
  disrobedYear?: number;
  /** ปีที่นึกถึงเรื่องบวชตอนบั้นปลายครั้งล่าสุด */
  askedOrdainYear?: number;
  /** อายุเกินร้อยอยู่แล้วในเซฟก่อนมีพื้นความเสี่ยงวัยเกินร้อย (balance.mortality.centuryFrom) → ใช้กฎเดิมจนตาย — ตั้งที่ migration ใน engine/persistence.ts ที่เดียว */
  centuryExempt?: true;
  /** เคยถูกทักว่าเลี้ยงยากแล้ว — event ขึ้นครั้งเดียว (lore: psyche.hard_to_raise_child) */
  hardToRaise?: true;
  /** เคยเป็นไข้ทรพิษแล้วรอด — ไม่เป็นซ้ำ (lore: health.smallpox_endemic) */
  hadSmallpox?: boolean;
  /** ถูกเสนอให้ปลูกฝีแล้ว (health.inoculation) — เสนอครั้งเดียวต่อเด็ก เว้นแต่ไปแล้วหมอไม่มีเชื้อ (effect inoculateRetry) */
  inoculationOffered?: boolean;
  /** ก่อนวันนี้ไม่ตายด้วยโรค/ความชรา/โรคระบาด — ใช้กับตัวละครแรกของผู้เล่น (ความสะดวกของเกม ไม่ใช่ประวัติศาสตร์) */
  deathGraceUntil?: Day;
  /** วันที่คู่นี้จะแยกเรือนออกจากบ้านพ่อแม่ (ยกเว้นลูกที่อยู่ดูแลพ่อแม่) */
  moveOutDay?: Day;
  /** ผู้เล่นขอให้อยู่ต่อมาแล้วกี่ครั้ง (branching.ts) */
  askedStay?: number;
  /** แยกเรือนแล้วไปอยู่เมืองของคู่ครอง (คู่มาจากต่างเมือง) */
  moveOutTown?: PlaceId;
  /**
   * คนนอกตระกูลที่ผู้เล่นรู้จัก (เพื่อนบ้าน คนต่างตำบล) — ไม่มีเรือน/ตระกูลในฉาก ครอบครัวของเขาไม่ได้จำลอง
   * wed: ออกเรือนไปกับคนนอกฉากแล้ว · หายไปเมื่อแต่งเข้าตระกูลผู้เล่น
   */
  local?: { distance: Distance; trade: string; wed?: true };
  /** ญาติรุ่นแรกที่อยู่เรือนของตัวเอง (meta.origin.homes) · wed: ออกเรือนแล้ว คู่ครองกับลูกไม่ได้จำลอง */
  kinHome?: { id: string; wed?: true };
  /** โตมาในเรือนแบบไหน — จดจากนิสัยพ่อแม่จริงตอนเริ่มเกมหรือตอนอายุครบ 15 · warmth = ความผูกพันที่ต่างจากค่ากลาง (เฉพาะลูกในฉากเริ่ม) */
  raisedIn?: { manner: Manner; warmth?: number };

  // ---- ขั้นตอนแต่งงานที่ค้างอยู่ (ดู systems/marriage.ts) — มีแต่ของผู้เล่น ----
  /** หมั้นแล้ว (ขันหมากสามขัน) รอยกขันหมากใหญ่ไปแต่งตามวันนัด — ผิดนัดเสียขันหมาก (lore: kinship.betrothal_khanmak_three_seals) */
  betrothal?: { toId: CharacterId; weddingDay: Day; sinsot: number; called?: true };
  /** ไปช่วยงานบ้านพ่อตาแม่ยายชดใช้สินสอด/ค่าน้ำนมที่จ่ายไม่ครบ */
  service?: { hostId: CharacterId; untilDay: Day; labor: Unit };
  /**
   * พาลูกสาวเขาหนีมาอยู่ด้วยกัน — ตามตัวบทยังไม่เป็นผัวเมีย (ลักษณผัวเมีย ม.123–135) จนพ่อแม่ฝ่ายหญิงตามมา (dueDay)
   * แล้วจ่ายค่าน้ำนมค่าเลี้ยงดู + ค่าปรับ (amount) แต่งตามประเพณี หรือส่งตัวคืน (lore: kinship.elopement_three_seals)
   */
  eloped?: { withId: CharacterId; sinceDay: Day; amount: number; dueDay: Day; called?: true };
  /**
   * ตำแหน่งราชการ (ดู systems/career.ts) — ชื่อตำแหน่งจริงอยู่ใน social.title, ศักดินาใน social.sakdina
   * favor: ความโปรดปรานของเจ้ากรม/ในหลวง (-1..1) ขึ้นจากงาน ลงจากความผิดและการถูกฟ้อง ค่อยๆ คลายกลับหา 0
   * name: ราชทินนามที่ได้ (ใช้ซ้ำตอนเลื่อนจากหมื่นเป็นขุนชื่อเดียวกัน)
   */
  /** deptId: กรมที่สังกัด — ไม่มี = ยังเป็นมหาดเล็ก (หรือเซฟเก่า = กรมแรก) */
  office?: { postId: string; deptId?: string; name?: string; sinceDay: Day; favor: Signed };
  /** ตำแหน่งที่หมดไปเพราะราชสำนักล่ม (เสียกรุง 2310) — แผ่นดินใหม่อาจให้คงยศเดิม (career.recall) */
  /** ถูกลดจนหลุดจากราชการเพราะความผิด — ไม่ฝากตัวเข้ากรมเองได้จนกว่าจะได้รับอภัย/ผลัดแผ่นดิน/ครบ disgraceYears (career.ts) */
  disgrace?: { year: number; deptId?: string; /** ติดเพราะพ่อหนีศึก (campaign forfeit) ไม่เคยถูกถอดเอง — พ้นโทษแล้วยังไม่มีตำแหน่ง */ kin?: true };
  /** ต้องโทษในราชการมาแล้วกี่ครั้ง (รวมภาคทัณฑ์) — ครั้งแรกตอนหนุ่มได้ภาคทัณฑ์ ค่าปรับเพิ่มทีละเท่า ครั้งที่ removeAtOffence ถูกถอด (career.ts) */
  offences?: number;
  /** รับราชการมาแล้วกี่ปี (นับทุกตำแหน่ง) — ใช้คิดเบี้ยบำนาญ */
  serviceYears?: number;
  /** ได้ต่ออายุราชการถึงอายุนี้ (พ.ร.บ. เบี้ยบำนาญ ร.ศ. 120 ต่อคราวละ 5 ปี) */
  serviceUntilAge?: number;
  /** ออกจากราชการเพราะชรา: คงยศเดิม ไม่กลับเข้ารับราชการอีก · pension = เบี้ยบำนาญต่อปี (ตำลึง, 0 = ไม่มี) */
  retired?: { year: number; pension: number };
  formerOffice?: { postId: string; deptId?: string; name?: string; title: string | null };
  /** ปีที่บวชเรียน (อย่างน้อยหนึ่งพรรษาแล้วลาสิกขา) — ไม่มี = ยังไม่บวช */
  ordainedYear?: number;
  /** ขอบวชไว้แล้ว รอวันเข้าวัด (systems/vassa.ts) · payerId = ผู้ใหญ่ที่ออกเงินงานใหญ่ */
  robeWish?: { asked: Day; day: Day; size: RobeSize; payerId?: CharacterId; /** ตั้งใจว่าจะไม่สึก */ life?: true; /** วันที่ขึ้นเรื่องคืนก่อนบวช */ eve?: Day };
  /** บอกผู้เล่นแล้วว่าขอบวชได้ */
  toldRobe?: true;
  /** บวชอยู่หนึ่งพรรษา ยังไม่ได้ตั้งใจอยู่ยาว (อยู่ยาว = social.estate 'monk') — ผู้เล่นเท่านั้น */
  robe?: {
    from: Day; until: Day; size: RobeSize;
    /** วันที่ขึ้นเรื่องออกพรรษา */
    ended?: Day;
    mentorId: CharacterId; peerId: CharacterId;
    /** ฐานะของเพื่อนร่วมพรรษาก่อนบวช คืนให้ตอนเขาสึก */
    peerEstate: Estate;
    /** วันของฉากถัดไป และฉากที่เกิดแล้ว (event id) */
    next: Day; done: string[];
    /** ไม่เคยเป็นเณรและไม่เคยบวชมาก่อนแน่ๆ — คนที่เรือนยังไม่เคยไหว้เขา */
    first?: true;
    leans: Partial<Record<RobeLean, number>>;
  };
  /** พรรษาล่าสุดที่จบไปแล้ว: อยู่กับใคร อยู่ครบไหม เอนไปทางไหน · met = คนที่กลับมาหาแล้ว */
  rains?: { year: number; full: boolean; mentorId: CharacterId; peerId: CharacterId; lean?: RobeLean; met?: Array<'peer' | 'mentor'> };
  /**
   * อยู่วัดโดยไม่กำหนดวันสึก (systems/cloister.ts) — มีคู่กับ social.estate 'monk' ของคนที่ผู้เล่นคุมหรือเคยคุม
   * สามค่าเป็นของเกม แสดงเป็นคำ: วัตร / ความรู้ / คนนับถือ
   */
  cloister?: Cloister;
  /** เพิ่งสึกหลังอยู่ยาว เมียเดิมยังครองตัวอยู่ — รุ่งขึ้นถามว่าจะอยู่กับใคร (leave.home) */
  homecoming?: { wifeId: CharacterId };
  /** เคยเป็นเณร */
  wasNovice?: true;
  /** ชีวิตเณรและทางเรียนบาลี ติดตัวไปแม้บวชพระหรือสึกแล้ว (systems/study.ts) */
  temple?: TempleLife;
  /** เมียที่แบ่งสินกันไว้แล้วก่อนบวช — บวชต่อแล้วส่วนที่เหลือไม่ตกแก่นาง */
  splitWith?: CharacterId;
  /** เป็นเณรอยู่ที่วัดจนถึงปีนี้ (1 ม.ค. ปีนี้สึกกลับเรือน) — ไม่มี = ไม่ได้เป็นเณรอยู่ (isNovice ใน core/ctx) */
  noviceUntilYear?: number;
  /** ปีล่าสุดที่ผู้เล่นได้สอนวิชาให้ (family.teach_child) */
  taughtYear?: number;
  /** เรื่องที่ผู้ใหญ่ให้ทำอยู่ ทีละเรื่อง (systems/raising.ts) */
  raising?: Raising;
  /** ผู้ใหญ่เลี้ยงมาอย่างไร — 8 เรื่องล่าสุด */
  raised?: RaisedNote[];
  /** ค่านิสัยแต่เกิดของข้อที่เคยถูกฝึก — ฝึกแล้วขยับได้ไม่ไกลจากนี้ */
  bornNature?: Partial<Personality>;
  /** วิชาที่เรียนครบแล้วฝึกต่อเองได้ นอกจากวิชาที่ถนัด (homelife.ts kinSkillsYearTick) */
  secondSkill?: string;
  /** ผู้ใหญ่สองบ้านหมั้นไว้ให้ (systems/promise.ts) — มีทั้งสองฝ่าย คนละเรื่องกับ betrothal ซึ่งเป็นของผู้เล่น */
  promise?: FamilyPromise;
  /** บ้านที่ไปถามมาแล้วยังไม่ได้เลือก */
  promiseOffers?: { day: Day; ids: CharacterId[] };
  /** ปีที่ขึ้นมาสืบตระกูลแทนผู้เล่นคนก่อน — พี่น้องอาจน้อยใจในปีถัดไป (homelife.ts) */
  succeededYear?: number;
  /** อาชีพนอกราชการ (TradeDef.id ที่มี work) — systems/livelihood.ts; เซฟเก่าไม่มี */
  occupation?: string;
  /** เป้าหมายชีวิตที่ใช้เวลาหลายปี (ผู้เล่น) */
  goal?: LifeGoal;
  /** เคยเป็นทาสในเรือนของคนนี้ก่อนถูกยกเป็นเมีย (interactions.ts takeSlaveConcubine) — เซฟเก่าไม่มี: ดูจากฐานะและลูก (facts.ts raisedFromSlave) */
  raisedBy?: CharacterId;
  /** minor = เมียกลางนอก (เมียน้อย) — ลูกเป็นบุตรภรรยาน้อย; ไม่มี = เมียหลวง/ไม่ใช่เมียใคร */
  wifeRank?: 'minor';
  /** วันครบกำหนดคลอด (ถ้ากำลังตั้งครรภ์) */
  pregnantUntilDay?: Day;
  /** ตั้งครรภ์อยู่ (systems/world.ts deliverBirths): คนในตระกูลฝั่งไหน คู่คือใคร คลอดวันไหน */
  pregnancy?: { memberId: CharacterId; partnerId: CharacterId; dueDay: Day };
  /**
   * งานบุญที่ทำเหมือนเดิมจนเป็นนิสัย (ดู systems/festivals.ts) ต่อ event: เลือกแบบเดิมติดกัน streak ครั้ง
   * ครั้งต่อไปทำเองไม่ถามจนถึง until — ข้ามช่วงวัย (stage) หรือคนที่เกี่ยวข้องเปลี่ยน (with) ก็ถามใหม่
   */
  habits?: Record<string, {
    optionId: string; streak: number; stage: string; with: string; until?: Day;
    /** ครั้งล่าสุดที่ผู้เล่นเลือกเอง และสิ่งที่ต่างได้ในปีนั้น (routineOption) — เซฟก่อน 0.13 ไม่มี จะถามใหม่หนึ่งครั้ง */
    asked?: { day: Day; beloved?: CharacterId; child?: boolean; boat?: string };
  }>;
  /** วันที่ทำแต่ละอย่างจากเมนูตัวละครครั้งล่าสุด — key "<action>@<characterId>" (systems/interactions.ts) */
  lastActs?: Record<string, Day>;
  /** ผัวมาค้างด้วย/ได้รับการเอาใจ — ก่อนวันนี้มีลูกง่ายขึ้น (conceives) */
  favoredUntil?: Day;
  /** วันที่ถามหาคู่ครั้งล่าสุด (systems/matchmaking.ts) */
  matchSearchDay?: Day;
  /**
   * ประวัติการเลือกที่ไม่ถูกล้าง (eventLog ถูกตัดทิ้งเมื่อเก่า) — นับต่อ "event", "event.option",
   * "event@คน" และ "event.option@คน" (คนใน role อื่นนอกจาก actor) ดู Condition 'seen'
   */
  seen?: Record<string, number>;
  /** เรื่องที่จำได้ว่าคุยกับใครไว้ → ปี (systems/talk.ts) จำนวนคนและเรื่องจำกัด */
  talks?: Record<CharacterId, Record<string, number>>;
  /** ปีที่โกนจุก (lore: ritual.topknot_cutting) */
  topknotCutYear?: number;
  /** ปีที่ป่วยหนักล่าสุด (event family.parent_illness) — ไม่ถามซ้ำในปีเดียวกัน */
  illYear?: number;
  /** จำนวนครั้งที่รอดตายมาได้ (ทอยตายจากตัวเลือก/แผลเน่าแล้วรอด) — แสดงเป็นป้ายให้ผู้เล่น */
  closeCalls?: number;
  /** ลูกที่ไม่ได้รักษาไข้คนนี้ — ไม่ได้ส่วนมรดกจากคนนี้ (lore: social.nursing_cremation_condition) */
  neglectedBy?: CharacterId[];
  /**
   * งานบ้านต่อหมวด (ดู systems/chores.ts): joined = เคยตกลงเข้าไปช่วยแล้ว (ครั้งต่อไปไม่ถามซ้ำ ข้ามไปหัดขั้นใหม่),
   * tasks = ขั้นที่หัดได้แล้ว, askAfter = ไม่ยอมช่วย — จะถูกเรียกอีกหลังวันนี้
   */
  chores?: Record<string, { joined: boolean; tasks: string[]; askAfter?: Day }>;
  /** สายวิชาที่กำลังฝึกยามว่าง (ดู systems/skills.ts) */
  focus?: SkillTrackId;
  /** ความชำนาญในหลอดต่อสายวิชา — ครบราคาแล้วเป็นแต้ม (systems/skillxp.ts) */
  skillXp?: Partial<Record<SkillTrackId, number>>;
  /** แต้มวิชาที่เก็บไว้ยังไม่ได้ใช้ต่อสาย */
  skillPoints?: Partial<Record<SkillTrackId, number>>;
  /** ความชำนาญจากการกระทำที่ตรงสายในปีนี้ (มีเพดานต่อปี) */
  practice?: { year: number; xp: Partial<Record<SkillTrackId, number>> };
  /** สายที่เพิ่งได้แต้มนอกรอบฝึก ยังไม่ได้ขึ้นบันทึก */
  skillNews?: SkillTrackId[];
  /** ขั้นวิชาที่ปลดล็อกแล้ว (เช่น 'martial_1', 'diplomacy_2') */
  perks?: string[];
}

export type SkillTrackId = 'martial' | 'diplomacy' | 'stewardship' | 'learning';
export type LegacyTrackId = 'court' | 'warrior' | 'wealth' | 'kin' | 'wisdom';
export type SlaveTask = 'farm' | 'house' | 'guard';

/** ระยะจากเรือนของผู้เล่น — กำหนดว่าความตั้งใจต่อคนนี้กินแรงงานที่บ้านแค่ไหน */
export type Distance = 'near' | 'town' | 'far';
/** เรือนของญาติไปมาหาสู่กับเรือนที่ตัวเอกเกิดบ่อยแค่ไหน */
export type Visits = 'often' | 'feast' | 'seldom';
/** เรือนที่โตมาเลี้ยงลูกอย่างไร: ใจดี เข้มงวด ห่างเหิน ปล่อยตามใจ (systems/kinfolk.ts) */
export type Manner = 'kind' | 'strict' | 'distant' | 'easy';
/** เรือนของปู่ย่าตายายลุงป้าน้าอาตอนเริ่มเรื่อง — มีแค่ที่ตั้งและความใกล้ ไม่มีเงิน ไม่มีตัวเรือน ไม่เดินระบบเรือน */
export interface KinHome { placeId: PlaceId; distance: Distance; visits: Visits }

// ============================================================================
// Memory — ความทรงจำเชิงเหตุผล (causal) แยก "สิ่งที่รับรู้" ออกจาก "สิ่งที่โทษ"
// ============================================================================

export type PerceptRole =
  | 'instrument' | 'agent' | 'target' | 'place' | 'environment' | 'witness' | 'sensation';

export interface Percept {
  tag: TagId;
  role: PerceptRole;
  salience: Unit;
  entityId?: CharacterId; // ถ้า percept เป็นคน (แม่ที่กรีดร้อง)
}

export interface Memory {
  id: MemoryId;
  ownerId: CharacterId;
  eventInstanceId: EventInstanceId | null; // อาจเป็น null หลัง prune event log
  eventDefId: EventDefId;
  day: Day;
  ageAtTime: number;
  valence: Signed;
  intensity: Unit;
  /** สิ่งที่เกิดขึ้น "จริง" ในมุมรับรู้ของตัวละคร */
  percepts: Percept[];
  /** สิ่งที่สมอง "โทษ" ว่าเป็นต้นเหตุ — กระจายน้ำหนัก, อาจผิด */
  attribution: Array<{ tag: TagId; role: PerceptRole; weight: Unit }>;
  fidelity: Unit;   // ลดตามเวลา; ใช้ตอนสร้างตำนาน/เล่าซ้ำ
  rehearsals: number;
  formative: boolean;
  notability: Unit; // ความน่าเล่าขาน → seed ของ Legend
  woundIds: WoundId[];
  spawnedTraitIds: TraitId[];
}

// ============================================================================
// Trait — Parameterized: Kind(target). ไม่มี trait hardcode
// "กลัวแตงกวา" = { kind: 'phobia', target: 'food:cucumber' }
// ============================================================================

export interface TraitKindDef {
  id: TraitKindId;
  label: { th: string };
  /** score = bias + Σ weight×personality (+ misattributionBias ถ้าปมมาจากการจำผิด) → softmax */
  bias: number;
  personalityWeights: Partial<Record<keyof Personality, number>>;
  misattributionBias?: number;
  /** แนวโน้มลามขึ้น ontology (phobia สูง, obsession ต่ำ) */
  generalize: Unit;
  /** โอกาสส่งต่อทางการเลี้ยงดู และความ "เห็นชัด" ต่อคนรอบตัว */
  heritability: Unit;
  visibility: Unit;
  /** หัวหน้าเรือนที่มีปมนี้แรงพอจะตั้งกฎในเรือน */
  imposesRule?: 'ban' | 'ritual';
  /** เมื่อส่งต่อรุ่นลูก kind อาจกลายพันธุ์เป็นอะไร */
  mutatesTo?: TraitKindId[];
}

export type TraitOrigin =
  | { type: 'experience'; memoryId: MemoryId }
  | { type: 'social'; fromNodeId: FamilyNodeId; fromKind: TraitKindId; fromTarget: TagId | null }
  | { type: 'taboo'; dynastyId: DynastyId; tabooId: string }
  | { type: 'innate'; source: 'horoscope' | 'temperament' };

export interface Trait {
  id: TraitId;
  ownerId: CharacterId;
  kind: TraitKindId;
  target: TagId | null;
  intensity: Unit;
  /** ฝังใต้สำนึก ยังไม่แสดงอาการ — "ตื่น" เมื่อเจอ trigger ครั้งแรก */
  latent: boolean;
  awareness: 'knows_cause' | 'misremembers' | 'unknown';
  origin: TraitOrigin;
  acquiredDay: Day;
  lastTriggeredDay: Day | null;
  triggerCount: number;
}

export type Phobia = Trait & { kind: 'phobia'; target: TagId };

// ============================================================================
// Household — หน่วยที่ "ปมกลายเป็นกฎ" (พ่อกลัวแตงกวา → ห้ามมีแตงกวาในเรือน)
// ============================================================================

export interface HouseholdRule {
  id: string;
  kind: 'ban' | 'ritual';
  target: TagId;
  sinceDay: Day;
  imposedBy: CharacterId;
  originTraitId: TraitId | null;
  /** เหตุผลที่ "บอกต่อ" — มักไม่ใช่เหตุผลจริง */
  statedReason: 'true_cause' | 'false_cause' | 'inauspicious';
}

export type TroubleCause = 'grief' | 'money' | 'spouse' | 'crowded' | 'house' | 'ill' | 'kin_ill' | 'wound' | 'history' | 'labor' | 'listen' | 'strain' | 'event';
/** ref = event ต้นเรื่อง (สาเหตุ event และ strain) */
export interface Trouble { cause: TroubleCause; amount: number; day: Day; ref?: string }

export interface Household {
  id: HouseholdId;
  headId: CharacterId;
  memberIds: CharacterId[];
  dynastyId: DynastyId | null;
  /** เมืองที่เรือนตั้งอยู่ (places.json) — เรือนใหม่อยู่เมืองเดียวกับเรือนเดิมของหัวเรือน */
  placeId: PlaceId;
  rules: HouseholdRule[];
  /** แยกมาจากเรือนไหน เมื่อไร และใครปลูกให้ (systems/branching.ts) */
  branchOf?: HouseholdId;
  foundedDay?: Day;
  builtBy?: CharacterId;
  /** คนที่ผู้เล่นเลือกให้อยู่ดูแลหัวเรือน — ไม่มี = ตามกติกา (keeperOf) */
  keeperId?: CharacterId;
  /** คนล้นมาตั้งแต่เซฟก่อน schema 10 — ใช้ผลของเรือนแน่นแบบเดิมจนกว่าคนจะพอดีเรือน */
  oldCrowd?: true;
  /** บ่าวไพร่ (systems/servants.ts) — loyalty 0..1 ใจของทาสต่อนาย · เซฟเก่าไม่มี = ยังไม่มีใคร */
  retainers?: { that: number; phrai: number; loyalty: Unit };
  /** หัวเรือน/แม่เรือนเลือกว่าจะเลี้ยงดูทาสอย่างไร — ไม่มี = ตามสมควร */
  care?: SlaveCare;
  /** ระดับขนาดเรือน (1..4) กำหนดความจุคนในเรือน */
  tier?: number;
  /** แบบและสภาพเรือน (systems/house.ts) — ไม่มี = เรือนไม้ที่คำนวณสภาพเอาตอนต้องใช้ */
  house?: HouseState;
  /** เรือนที่เสียไปกับกรุง — กลับไปปลูกที่เดิมได้ถูกลงจนถึงขนาดนี้ */
  lostHouse?: { tier: number; style: HouseStyle; placeId: PlaceId; year: number };
  /** เรือนแบบใหม่ที่ช่างกำลังปลูก จ่ายเงินแล้ว ย้ายเข้าวันที่ ready (systems/houseStyle.ts) */
  building?: { style: HouseStyle; tier: number; ready: Day; by: CharacterId; cost: number };
  /** ถามผู้เล่นเรื่องตั้งเรือนครั้งหลังเมื่อปีไหน กี่ครั้งแล้ว · heard = ตอนนั้นได้แต่ออกความเห็น หัวเรือนเป็นคนอื่น */
  resettle?: { year: number; times: number; heard?: true };
  /** ผ่อนผันคนล้นและนาที่เกินขนาดเรือนถึงวันนี้ หลังเสียเรือนหรือย้ายเมือง */
  shelterUntil?: Day;
  /** คนในเรือนที่รับเย็บผ้าด้วยจักร (systems/goods.ts) */
  sewerId?: CharacterId;
  /** จำนวนแปลงที่นาและสวนของเรือน */
  land?: number;
  /** แปลงที่เกินแรงคนแต่ยังได้ผลเต็มตามข้อตกลงเก่า (เซฟก่อน schema 9) — ลดปีละแปลง (servants.ts) */
  oldDealPlots?: number;
  /** งานหลักที่มอบหมายให้ทาสทำ (ทำนาสวน / รับใช้ในเรือน / เฝ้ายามคุ้มเรือน) */
  slaveTask?: SlaveTask;
  /** วันที่ปล่อยทาสครั้งล่าสุด — จำกัดการเก็บบุญจากการปล่อยทาสและกันการซื้อทาสคืนอัตโนมัติทันที */
  lastFreedDay?: number;
}

export type RaisingKind = 'skill' | 'habit' | 'temple' | 'palace';
/** เรื่องที่เด็กคนหนึ่งกำลังทำตามที่ผู้ใหญ่จัดให้ (systems/raising.ts) */
export interface Raising {
  kind: RaisingKind;
  /** วิชาหรือนิสัยที่ฝึก */
  what?: string;
  /** ไม่มี = ตำราประจำตระกูล วัด หรือวัง */
  teacherId?: CharacterId;
  byId: CharacterId;
  startDay: Day;
  years: number;
  /** ปีที่นับแล้ว ไม่รวมปีที่ต้องหยุด */
  done: number;
  gained: number;
  /** ปีที่ไม่ได้ผล */
  poor: number;
  /** ปีติดกันที่ไม่มีเงินจ่าย */
  unpaid?: number;
  /** ไม่อยากทำแต่ถูกสั่ง */
  forced?: true;
  /** ปีที่แล้วไม่ได้ผลทั้งที่ถูกสั่ง — ยังไม่ได้ถามผู้เล่น (raise.tired) */
  tired?: true;
  /** ระดับหนังสือก่อนไปวัด */
  from?: number;
}
export interface RaisedNote {
  year: number;
  to: number;
  kind: RaisingKind | 'office' | 'promise';
  what?: string;
  /** ชื่อครูหรือคู่หมั้น เก็บเป็นคำ คนนั้นหายจากเซฟแล้วยังอ่านได้ */
  with?: string;
  result: 'done' | 'partly' | 'stopped' | 'failed';
  gained?: number;
  forced?: true;
  /** คนที่จัดให้ — ไม่มีในเซฟก่อน 0.19.0 */
  byId?: CharacterId;
}
export interface FamilyPromise { toId: CharacterId; byId: CharacterId; madeDay: Day; weddingDay: Day; /** กี่หนที่ฝ่ายเราขอเลื่อน */ delays: number; /** ฐานะของอีกฝ่ายวันที่หมั้น */ estate?: Estate; /** ถามแล้วรอคำตอบอยู่ */ asked?: true }
/** ตัวเลือกใน event raise.* (systems/raising.ts raiseActProblem / raiseAct) */
export type RaiseAction = 'stop' | 'goOn' | 'swap' | 'leaveOffice' | 'feast' | 'quiet' | 'wed' | 'delay' | 'breakOff';

export type HouseAction = 'build' | 'go' | 'wait' | 'expand';
/** เรื่องตัวเรือน: จ้างช่างซ่อม / ลงแรงกันเอง / กลับไปปลูกที่เดิมหลังกรุงแตก / ปลูกเรือนไม้แทนเรือนเครื่องผูก / อยู่อย่างเดิมไปก่อน */
export type HomeAction = 'hire' | 'hands' | 'return' | 'send' | 'board' | 'wait';
/** แบบเรือน — bamboo = เรือนเครื่องผูก (ผูกด้วยตอก มุงจาก) thai = เรือนเครื่องสับ (ไม้จริง) raft = เรือนแพ shop = ห้องแถว panya = เรือนปั้นหยา brick = ตึก */
export type HouseStyle = 'bamboo' | 'thai' | 'raft' | 'shop' | 'panya' | 'brick';
/** กติกาของแบบเรือน (balance.house.styles) — ทุกตัวเลขเป็นของเกม */
export interface HouseStyleDef {
  /** ราคาและค่าซ่อมเทียบกับเรือนไทยขนาดเดียวกัน · เดือนที่รอช่าง · ขั้นเล็กสุดและใหญ่สุด */
  price: number; care: number; months: number; tiers: [number, number];
  /** ปีที่ปลูกได้ในเมืองหลวง นอกเมืองหลวง (ไม่มี = ปีเดียวกัน) และปีสุดท้าย */
  from?: number; away?: number; until?: number;
  /** บารมีหลังแรกของตระกูล */
  prestige: number; prestigeAway?: number;
  /** รายได้คนค้าขายที่เพิ่ม · แปลงที่คนในเรือนทำเองได้น้อยลง · คนที่จุได้น้อยลง */
  trade?: number; plots?: number; room?: number;
  /** ตึก: ก่อนปี open ต้องมีตำแหน่งขั้น rankOld จากนั้นขั้น rank หรือมีเงิน money */
  open?: number; rankOld?: number; rank?: number; money?: number;
}
export type HouseCare = 'leave' | 'mend' | 'keep';
/** สภาพเรือน (systems/house.ts) — เรือนผู้เล่นเดินทุกปี เรือนอื่นคำนวณตอนต้องใช้จากค่าที่จดไว้ครั้งหลัง */
export interface HouseState {
  style: HouseStyle;
  /** 0 ใหม่ … 1 พัง ณ ปี at */
  wear: Unit;
  at: number;
  /** ปีที่ปลูกหรือซ่อมใหญ่ครั้งหลัง */
  since: number;
  /** ไม่มี = ซ่อมตามควร */
  care?: HouseCare;
  /** ปีที่เตือนว่าจะอยู่ไม่ได้ · unsafe = บางห้องอยู่ไม่ได้แล้ว */
  warned?: number;
  /** ปีที่หลังคาเปิดตอนหน้าฝน */
  stormed?: number;
  /** ขั้นที่ปลูกขึ้นใหม่ในราคาถูกเพราะเก็บไม้บนที่เดิม — ขายต่อได้ตามที่จ่าย */
  salvaged?: number;
  unsafe?: true;
  /** ไม่มีเงินซ่อม บอกไปแล้ว */
  short?: true;
  /** ปีที่ลงแรงซ่อมกันเอง และปีที่ถามเรื่องซ่อมใหญ่ */
  worked?: number;
  asked?: number;
  /** คนที่เลือกปลูกแบบนี้ — มีเฉพาะเรือนที่ผู้เล่นเลือกแบบเอง คนอื่นจึงมีความเห็น (systems/houseStyle.ts) */
  by?: CharacterId;
}
export type SlaveCare = 'stingy' | 'normal' | 'generous';

// ============================================================================
// Family / Dynasty — FamilyNode อยู่รอดหลัง Character ถูก prune (เหลือแค่ชื่อในผังตระกูล)
// ============================================================================

/** สถานะของแม่ มีผลต่อส่วนแบ่งมรดก (ตามแนวกฎหมายลักษณะมรดก — ปรับน้ำหนักใน content) */
/** ญาติที่รับมรดกเมื่อผู้ตายไม่มีบุตรที่ยังมีชีวิต (lore: social.inheritance_kin_shares) */
export type KinRelation =
  | 'grandchild' | 'greatGrandchild' | 'fullSibling' | 'paternalHalfSibling' | 'maternalHalfSibling'
  | 'nibling' | 'grandNibling' | 'grandparent' | 'uncleAunt' | 'cousin';

export type Parentage = 'principal_wife' | 'minor_wife' | 'slave_wife' | 'adopted' | 'unknown';

export interface FamilyNode {
  id: FamilyNodeId;
  characterId: CharacterId | null; // null = pruned
  dynastyId: DynastyId | null;
  name: string;
  sex: 'm' | 'f';
  birthYear: number;
  deathYear: number | null;
  fatherId: FamilyNodeId | null;
  motherId: FamilyNodeId | null;
  spouseIds: FamilyNodeId[];
  childIds: FamilyNodeId[];
  parentage: Parentage;
  generation: number;
  /** snapshot ตอนตาย — ข้อมูลขั้นต่ำที่ยังต้องใช้หลัง Character ถูกลบ */
  summary: {
    estate: Estate;
    title: string | null;
    notableTraits: Array<{ kind: TraitKindId; target: TagId | null }>;
    scars: Array<{ partDefId: PartDefId; kind: Scar['kind'] }>;
    causeOfDeath: TagId | null;
    /** บุญตอนตาย รวมบุญจากงานศพ (เซฟเก่าไม่มี) */
    merit?: number;
  } | null;
  legendIds: LegendId[];
  pruneLevel: 0 | 1; // 0 = มี Character เต็ม, 1 = เหลือ node อย่างเดียว
  /** ปีที่แยกไปอยู่ที่อื่นทั้งที่ยังมีชีวิต (prune: driftKinDistance) — ไม่มี = ตายในฉาก */
  driftedYear?: number;
  /** แบบหน้าในภาพ 0–4 (systems/looks.ts) — ไม่มี = เลือกจาก id */
  look?: number;
}

export interface FamilyTaboo {
  id: string;
  kind: 'ban' | 'ritual';
  target: TagId;
  strength: Unit;
  originNodeId: FamilyNodeId;
  /** รุ่นปัจจุบันยังรู้ต้นเหตุจริงไหม */
  originKnown: boolean;
  sinceGeneration: number;
}

/** สายรองที่ถูกยุบเหลือบรรทัดเดียว */
export interface BranchSummary {
  rootNodeId: FamilyNodeId;
  label: string;
  memberCount: number;
  generations: number;
  /** ชื่อต้นสายที่รวมอยู่ในบรรทัดนี้ (ลูกหลายคนของคนเดียวกันรวมเป็นบรรทัดเดียว) — เซฟเก่าไม่มี */
  names?: string[];
  /** มีคนในสายที่แยกไปอยู่ที่อื่นทั้งที่ยังมีชีวิต */
  drifted?: boolean;
}

/** ที่มาของบารมีตระกูล (systems/prestige.ts) */
export type PrestigeSource = 'post' | 'kin' | 'funeral' | 'deed' | 'home' | 'house' | 'skill' | 'purge' | 'legacy' | 'decay';
export interface PrestigeEntry { year: number; source: PrestigeSource; amount: number; what?: string; event?: EventDefId }
export interface PrestigeLog {
  /** ปีที่เริ่มนับยอดนี้: ปีที่ตัวที่เล่นรับช่วง หรือปีแรกที่จดในเซฟเก่า */
  since: number;
  sum: Partial<Record<PrestigeSource, number>>;
  /** ใหม่สุดก่อน */
  recent: PrestigeEntry[];
  year?: { at: number; sum: number };
  /** ที่เสียไปเพราะญาติในปีนั้น (มีเพดานต่อปี) */
  kinLost?: { year: number; sum: number };
}

export interface Dynasty {
  id: DynastyId;
  name: string;
  /** นามสกุลที่จดหลัง พ.ร.บ. 2456 (systems/surname.ts) */
  surname?: string;
  founderNodeId: FamilyNodeId;
  headNodeId: FamilyNodeId;
  /** แก้ผ่าน addPrestige เท่านั้น (systems/prestige.ts) */
  prestige: number;
  /** ที่มาของบารมีในรุ่นนี้ — เซฟเก่าไม่มี เริ่มจดเมื่อบารมีเปลี่ยนครั้งแรก */
  prestigeLog?: PrestigeLog;
  karma: number;
  faction: string | null; // ฝักฝ่ายในราชสำนัก — เป้าของการริบราชบาดาลตอนผลัดแผ่นดิน
  taboos: FamilyTaboo[];
  legendIds: LegendId[];
  branchSummaries: BranchSummary[];
  /** แบบเรือนที่ตระกูลเคยได้บารมีแล้ว — ได้ครั้งเดียวต่อแบบ */
  homeStyles?: HouseStyle[];
  /** ผู้นำตระกูลแต่ละคนตามลำดับ — ใช้ในหน้าสรุปตอนจบ (เซฟเก่าไม่มี / มีแค่ช่วงหลัง) */
  headHistory?: Array<{ nodeId: FamilyNodeId; name: string; fromYear: number }>;
  /** ฉายาของตัวละครที่ผู้เล่นเคยเล่นและตายไปแล้ว (lifeEpithet) — ใช้ในหน้าสรุปและการ์ด */
  lives?: Array<{ name: string; fromYear: number; toYear: number; epithet: string }>;
  /** รุ่นของทายาทใน handover ล่าสุดที่เล่าตำนานต่อ/ข้อห้ามเสื่อมแล้ว — handover ซ้ำในรุ่นเดียวกันไม่บิดเบือนซ้ำ (เซฟเก่าไม่มี) */
  agedGeneration?: number;
  /** มรดกตระกูลที่ปลดล็อกแล้ว (สายละ 0..4 ขั้น สืบทอดถาวรทุกรุ่น) */
  legacies?: Partial<Record<LegacyTrackId, number>>;
}

// ============================================================================
// Legend — Unreliable family history: เก็บ truth (แช่แข็ง) คู่กับ current (บิดเบือนได้)
// ทั้งคู่เป็นโครงสร้าง slot ไม่ใช่ข้อความ → render ด้วย template, drift ด้วย ontology
// ============================================================================

export interface Claim {
  template: string; // key ใน content.claimTemplates
  subjectNodeId: FamilyNodeId;
  slots: Partial<Record<ClaimSlot, TagId>>;
  magnitude: number; // 1 = ตามจริง, 7 = "ฟันข้าศึกเจ็ดคน"
  heroism: Signed;
  supernatural: TagId[];
  year: number;
}

export interface Legend {
  id: LegendId;
  dynastyId: DynastyId;
  truth: Claim;
  current: Claim;
  generationsRetold: number;
  divergence: Unit;
  writtenRecord: boolean; // จดลงสมุดข่อยแล้ว → บิดเบือนช้าลง
  physicalEvidence: { partDefId: PartDefId; kind: Scar['kind'] } | null;
  /** ปีที่มีคนทันเห็นเล่าเรื่องจริงให้ผู้เล่นฟัง (event ความลับตำนานแตก) — เกิดได้ครั้งเดียวต่อเรื่อง */
  truthToldYear?: number;
}

// ============================================================================
// Items / Relations
// ============================================================================

export interface Item {
  id: ItemId;
  tag: TagId;
  kind: 'land' | 'house' | 'gold' | 'heirloom' | 'manual';
  value: number;
  ownerCharacterId: CharacterId | null;
  ownerDynastyId: DynastyId | null;
  condition: Unit;
  hidden: boolean; // ฝังดิน/ซ่อน — รอดจากการปล้นตอนเสียกรุง
  teaches?: { skill: string; learnBonus: number }; // ตำราประจำตระกูล
}

/**
 * affection / awe คือความรู้สึกของ from ที่มีต่อ to (ส่วนใหญ่ลูก → พ่อแม่) — ดู systems/will.ts
 *  affection: รัก/ผูกพัน (-1 เกลียดชัง .. 1 รักมาก), awe: เกรง/ยำเกรง (0..1)
 *  acquaintance: from รู้จัก to แค่ไหน (0 แค่เคยเห็นหน้า .. 1 สนิท) — "คนที่รู้จัก" ของผู้เล่น
 */
export type RelationKind =
  | 'caregiver' | 'spouse' | 'patron' | 'friend' | 'rival' | 'gratitude' | 'grudge' | 'affection' | 'awe' | 'acquaintance';

export interface Relation {
  id: string;
  from: CharacterId;
  to: CharacterId;
  kind: RelationKind;
  strength: Signed;
  sinceDay: Day;
}

// ============================================================================
// Events
// ============================================================================

export interface RoleFilter {
  ageRange?: [number, number];
  /** elder_acquaintance = คนนอกอายุ 50 ขึ้นไปที่ actor รู้จักพอสมควร (เช่น ผู้ใหญ่ที่เคยไหว้ที่วัด) */
  relationToActor?: RelationKind | 'parent' | 'elder_acquaintance';
}

export interface PerceptTemplate {
  tag: TagId | VarRef;
  role: PerceptRole;
  salience: Unit;
  /** ผูก percept กับคนที่เล่น role นี้ (เช่น 'caregiver' → พยาน) */
  bindRole?: string;
}

export interface PartSelector {
  tag: TagId;
  side?: 'dominant' | 'nondominant' | 'any';
}

export interface EpidemicState {
  tag: TagId;
  /** สัดส่วนของเมือง: i = ป่วยอยู่, r = หายหรือตายแล้ว */
  places: Record<PlaceId, { i: Unit; r: Unit; arrivedDay?: Day; over?: boolean }>;
  /** คนในเรือนที่ผู้เล่นเตรียมรับโรคไว้ซึ่งตายไปแล้ว */
  houseLost?: number;
  /** ความใกล้ของญาติที่ใกล้ที่สุดซึ่งจัดงานศพไปแล้วในรอบนี้ (0 = ใกล้สุด) — ญาติที่ไกลกว่าไม่ขึ้นงานศพซ้ำ */
  mournedRank?: number;
}

/** id ของเมืองใน places.json */
export type PlaceId = string;

/** เมือง/ตำบลบนแผนที่ (docs/design-travel.md) */
export interface PlaceDef {
  id: PlaceId;
  name: string;
  /** ชื่อที่เปลี่ยนไปตั้งแต่ปี from เรียงตามปี */
  laterNames?: Array<{ from: number; name: string }>;
  /** หัวเมือง / ตำบลริมน้ำ / ด่าน — ความเป็นเมืองหลวงดูจาก capitals */
  kind: 'town' | 'riverside' | 'checkpoint';
  /** ขนาดประชากร 1–5 ตอนไม่ได้เป็นเมืองหลวง (ตัวเลขของเกม) */
  population: number;
  /** หนีโรคไปอาศัยได้ / เป็นเมืองของครอบครัวเมียได้ (systems/travel.ts, places.ts — กติกาของเกม) */
  refuge?: true;
  inLaws?: true;
  loreRefs: string[];
}

export interface RouteDef {
  a: PlaceId;
  b: PlaceId;
  kind: 'river' | 'canal' | 'sea' | 'land';
  /** วันเดินทางหน้าน้ำ/หน้าแล้ง */
  days: { flood: number; dry: number };
  /** ระยะวันมาจากหลักฐานหรือเป็นตัวเลขของเกม */
  basis: 'lore' | 'game';
  note?: string;
  /** โอกาสต่อเที่ยว 0..1 (ตัวเลขของเกม) */
  risk: { robbery: number; drowning: number };
  loreRefs: string[];
}

/** เมืองหลวงตามลำดับเวลา — since = tag ใน history ที่ทำให้ย้าย (ไม่มี = ตั้งแต่ต้น) */
export interface CapitalDef {
  place: PlaceId;
  since?: TagId;
}

/** ยุคของเกม — ขอบยุคเป็นการแบ่งของเกม ตรงกับเหตุการณ์ใน history (docs/design-eras.md) */
export interface EraDef {
  id: string;
  name: string;
  /** ปีแรกของยุค (รวม) */
  from: number;
  /** ปีแรกของยุคถัดไป (ไม่รวม) */
  to: number;
  /** เมืองหลวงหลักของยุค (สำหรับผู้เขียนเนื้อหา) — เมืองหลวง ณ วันใดวันหนึ่งให้ถาม capitalAt() ใน systems/places.ts */
  capital: PlaceId;
  /** ธีมการเล่นของยุค (สำหรับผู้เขียนเนื้อหา ไม่แสดงต่อผู้เล่น) */
  theme?: string;
  loreRefs?: string[];
}

export type InstitutionId = 'slavery' | 'corvee' | 'conscription' | 'sakdinaIncome' | 'salary' | 'minorWives' | 'surnames' | 'inoculation' | 'royalBargeProcession' | 'pension';
/** มีผลตั้งแต่ปี from ถึงปี until (รวมทั้งสองข้าง) — ไม่มี = ไม่จำกัดด้านนั้น */
export interface InstitutionDef {
  from?: number;
  until?: number;
  /** ปีแรก/ปีสุดท้ายมีผลไม่เต็มปี: เริ่มวันที่ fromDay ของปี from · เลิกตั้งแต่วันที่ untilDay ของปี until (0 = 1 ม.ค.) */
  fromDay?: number;
  untilDay?: number;
  /** ช่วงปีที่งด (รวมทั้งสองข้าง) — เช่น ขบวนเรือหลวงงด 2308–2324 */
  gaps?: Array<[number, number]>;
  note?: string;
  loreRefs?: string[];
}

/** ข้อเท็จจริงเรื่องคนในเรือน (systems/facts.ts): child = เด็กในเรือน · ownChild = ลูกของเราในเรือน · elder = คนแก่ · servant = ทาสหรือไพร่ · others = มีใครอยู่ด้วย (รวมบ่าว) */
/** runner = เด็กที่วิ่งเล่นได้แล้ว ไม่ใช่ทารก */
export type HouseholdFact = 'child' | 'runner' | 'ownChild' | 'elder' | 'servant' | 'others';
/** ช่วงของคำประจำยุค (docs/design-era-life.md ข2): old –2324 · early 2325–2410 · turn 2411–2453 · modern 2454– */
export type Period = 'old' | 'early' | 'turn' | 'modern';

/** not = กลับคำตอบ ("ยังไม่เคย" "ไม่มี") ใช้ได้กับทุกข้อ */
/** งานบวช: แห่ใหญ่ / เงียบๆ / ไม่มีเงิน ขอผ้าที่วัด */
export type RobeSize = 'grand' | 'quiet' | 'bare';
/** สิ่งที่พระใหม่เอนไป: เรียนหนังสือ / อยู่กับความเงียบ / อยู่กับคนที่มาวัด */
export type RobeLean = 'study' | 'still' | 'people';
/** สิ่งที่บทในวัดถามได้ (systems/vassa.ts robeHolds) */
export type RobeFact = 'first' | 'novice' | 'again' | 'grief' | 'early' | RobeSize | RobeLean | 'cannot_stay' | 'split' | 'own_money' | 'no_heir' | 'leave_used';

export type Condition = ConditionFact & { not?: true };
export type ConditionFact =
  /** อายุของ actor หรือของคนใน role */
  | { type: 'age'; min?: number; max?: number; role?: string }
  | { type: 'capability'; capability: CapabilityId; min: Unit }
  | { type: 'estate'; in: Estate[] }
  /** มีคนผูกกับ role นี้ใน event (เช่น ยังมีคู่ครอง/พ่อแม่ที่มีชีวิต) */
  | { type: 'hasRole'; role: string }
  /** role = เช็กคนใน role นั้นแทน actor */
  | { type: 'sex'; is: 'm' | 'f'; role?: string }
  /** เงินพอจ่ายสินสอดที่ตกลงไว้ / ค่าน้ำนมที่ถูกทวง (เงินตัวเองหรือพ่อแม่ในเรือนเดียวกัน) */
  | { type: 'canPay'; what: 'sinsot' | 'elope' }
  /** มีเงินที่ใช้ได้ (ตัวเอง + เรือน) อย่างน้อย min ตำลึง */
  | { type: 'purse'; min: number }
  /** เป็นหัวเรือนของเรือนที่อยู่ */
  | { type: 'householdHead' }
  /** ยังอยู่ในกรุง (ไม่ได้พาตัวออกไปตอนศึกพม่า) */
  | { type: 'inCity' }
  /** สถานะการเกณฑ์ศึก key: self = ผู้เล่นเองไปทัพ · other = คนอื่นไปแทน · none = ไม่มีใครไป · stocked = ตุนข้าวไว้ · retainers = มีบ่าวไพร่ในเรือนอย่างน้อย min */
  | { type: 'campaign'; key: string; is: 'self' | 'other' | 'none' | 'stocked' | 'retainers' | 'unset'; min?: number }
  /** เตรียมรับศึกสะสมถึง min (meta.war.prep) */
  | { type: 'warPrep'; min: number }
  /** มีตำแหน่งราชการระดับ minRank..maxRank (0 = มหาดเล็ก) */
  | { type: 'office'; minRank?: number; maxRank?: number }
  /** ในเรือนมีทาสอย่างน้อย min คน (ไม่ใส่ = 1) */
  | { type: 'slaves'; min?: number }
  /** มีคู่ครองที่ยังมีชีวิต */
  | { type: 'married' }
  /** ไม่มีตำแหน่งราชการ (ไพร่ได้หมายเกณฑ์แรงงาน ขุนนางได้หน้าที่คุมแทน — เช่น ก่อกำแพงพระนคร 2326) */
  | { type: 'noOffice' }
  /** เคยเลือกตัวเลือกที่จด op 'mark' คีย์นี้ (absent = ต้องยังไม่เคย) — ผูกกับตัวผู้เล่นคนที่เลือก */
  | { type: 'mark'; key: string; absent?: true }
  /** ทักษะอยู่ในช่วงนี้ (เช่น อ่านออกเขียนได้ literacy) */
  | { type: 'skill'; skill: string; min?: number; max?: number; /** ไม่ระบุ = ผู้เล่น */ role?: string }
  /** กำลังเรียนวิชาสายนี้ และยังสะสมแต้มในสายได้ (systems/skillxp.ts) */
  | { type: 'studying'; track: SkillTrackId }
  /** เรื่องบวชของ actor (systems/vassa.ts) */
  | { type: 'robe'; is: RobeFact }
  /** เณรและธุระเรียนของ actor (systems/study.ts) */
  | { type: 'temple'; is: TempleFact }
  /** พระที่อยู่ยาว: ข้อเท็จจริง (is) หรือค่าหนึ่งในสามอยู่ในช่วง */
  | { type: 'cloister'; is: CloisterFact }
  | { type: 'cloister'; value: CloisterValue; min?: Unit; max?: Unit }
  /** มีโรคระบาดอยู่ในเมืองที่ actor อยู่ */
  | { type: 'epidemic' }
  /** ลงแรงได้: ไม่ท้อง ปีนี้ไม่ได้ป่วยหนัก ไม่มีแผลหนัก แขนขาใช้การได้ */
  | { type: 'fit'; /** ไม่ระบุ = ผู้เล่น */ role?: string }
  /** ทำเรื่องเรือนนี้ได้ตอนนี้ (systems/branching.ts) — ถามกติกาเดียวกับปุ่มในหน้าเรือน */
  | { type: 'house'; action: HouseAction; role: string }
  /** ทำเรื่องตัวเรือนข้อนี้ได้ตอนนี้ (systems/house.ts) — ถามกติกาเดียวกับปุ่มในหน้าเรือน */
  | { type: 'home'; action: HomeAction }
  /** สภาพเรือนที่อยู่จริง: แบบ ความทรุด (min/max) ขนาดเรือนที่เสียไปกับกรุง หัวเรือนคิดจะตั้งเรือนทางไหน (lean) เคยถามแล้วยังรออยู่ (waited) หลังคาเพิ่งเปิดปีนี้ (stormed) */
  | { type: 'homeIs'; style?: HouseStyle; min?: Unit; max?: Unit; lostTier?: number; lean?: HomeAction; waited?: boolean; stormed?: boolean }
  /** ตัวเลือกนี้ทำกับลูกหลานใน role ได้ตอนนี้ (raising.ts) · dept = ให้อยู่กรมนี้ */
  | { type: 'raise'; action: RaiseAction | 'dept'; role: string; dept?: string }
  /** เรื่องที่ role หนักใจอยู่มีข้อใดข้อหนึ่งในนี้ (Character.troubles) */
  | { type: 'trouble'; role: string; in: TroubleCause[]; /** ต้นเหตุยังอยู่ตอนนี้ (worries.ts troubleNow) */ now?: true }
  /** (role = เช็กคนนั้นแทน actor) ไปนอนวัดได้: กรุงไม่ถูกล้อม ไม่ท้อง ไม่ป่วยหนัก ไม่มีแผลหนัก (worries.ts templeStayProblem) */
  | { type: 'templeStay'; role?: string; /** ผู้เล่นใช้ทางคลายใจของปีนี้ไปแล้ว = ไปอีกไม่ได้ */ spaced?: true }
  /** เรือนที่อยู่มีที่นา */
  | { type: 'land' }
  /** หน้าฝน (เดือน 7–11 ทางจันทรคติ — ช่วงของเกม) */
  | { type: 'rainy' }
  /** ตระกูลมีตำราประจำตระกูล (Item.teaches) */
  | { type: 'manual' }
  /** ความหนักใจของ actor อยู่ในช่วงนี้ (0..1) */
  | { type: 'stress'; min?: number; max?: number }
  /**
   * เคยเลือกใน event นี้มาแล้วกี่ครั้ง (Character.seen) — option: นับเฉพาะตัวเลือกนั้น (หลายข้อ = รวมกัน), withRole: นับเฉพาะครั้งที่คนใน role
   * นั้นเป็นคนเดียวกับครั้งนี้ — max 0 = ยังไม่เคย (event ครั้งเดียว / ครั้งเดียวต่อคน)
   */
  | { type: 'seen'; event: EventDefId; option?: string | string[]; withRole?: string; min?: number; max?: number }
  /** ปีปัจจุบันอยู่ในช่วงนี้ (พ.ศ., รวมปลายทั้งสองข้าง) — ชั้นยุค docs/design-eras.md */
  | { type: 'year'; min?: number; max?: number }
  /** ปีปัจจุบันอยู่ในยุคใดยุคหนึ่ง (id ใน rules.json › eras) */
  | { type: 'era'; in: string[] }
  // ---- ข้อเท็จจริงจากชีวิตจริงของตัวละคร (systems/facts.ts) ใช้เลือกบทเป็นหลัก — role ไม่ใส่ = actor ----
  | { type: 'period'; in: Period[] }
  /** โตมาในเรือนแบบไหน (Character.raisedIn) */
  | { type: 'raisedIn'; in: Manner[]; role?: string }
  /** อยู่ในเมืองหลวงตอนนี้ (รวมวันที่เดินทางเข้าไปดูเอง) */
  | { type: 'place'; in: 'capital'; /** true = มาจากต่างเมือง · false = เรือนอยู่ที่นั่น */ visiting?: boolean }
  /** ที่อยู่ของ actor ตอนนี้ (systems/whereabouts.ts) — บทของคนในทัพกับคนที่เรือนต่างกัน */
  | { type: 'at'; in: Whereabouts[] }
  /** พ่อ/แม่/คู่ครองยังอยู่ (home = อยู่เรือนเดียวกันด้วย) */
  | { type: 'kin'; who: 'mother' | 'father' | 'spouse'; home?: true; role?: string }
  | { type: 'household'; has: HouseholdFact }
  /** ท้องของคนใน role: early = ยังเหลือเกิน 150 วัน · mid 91–150 · late ไม่เกิน 90 (balance.facts) */
  | { type: 'pregnancy'; role?: string; stage: Array<'early' | 'mid' | 'late'> }
  /** อ่านหนังสือออก (balance.facts.readsAt) */
  | { type: 'reads'; role?: string }
  /** คนใน role เคยเป็นทาสในเรือนนี้ก่อนยกเป็นเมีย · bound = วันนี้ยังมีค่าตัวอยู่ */
  | { type: 'raisedWife'; role: string; bound?: true }
  /** actor เป็นแม่ของคนใน role */
  | { type: 'motherOf'; role: string }
  /** actor กับคนใน role มีลูกด้วยกันที่ยังอยู่ (under = มีคนอายุต่ำกว่านี้) */
  | { type: 'sharedChild'; role: string; under?: number }
  /** คนใน role เป็นอะไรกับ actor ตามผังตระกูล — ใช้กับคนที่ตายแล้วได้ */
  | { type: 'tie'; role: string; in: TieClass[]; /** อายุห่างกันไม่เกินกี่ปี (โตมาด้วยกัน) */ within?: number }
  /** คนใน role อยู่เรือนเดียวกับ actor */
  | { type: 'sameHome'; role: string }
  /** ความรักที่ actor มีต่อคนใน role (-1..1) */
  | { type: 'bond'; role: string; min?: number; max?: number }
  /** แต่งกับคนใน role มาแล้วกี่ปี — ไม่รู้วันแต่ง = เงื่อนไขไม่จริง */
  | { type: 'wedYears'; role: string; min?: number; max?: number }
  /** actor มีลูก/หลานมาแล้วกี่คน นับคนล่าสุดและคนที่ตายแล้ว */
  | { type: 'offspring'; of: 'child' | 'grandchild'; min?: number; max?: number; /** มีคนที่ตายไปแล้วจริง */ lost?: true }
  // ---- บทสนทนา (systems/talk.ts) ----
  /** นิสัยของ actor หรือคนใน role (0..1) */
  | { type: 'nature'; role?: string; trait: keyof Personality; min?: number; max?: number }
  /** ความสัมพันธ์ที่จดไว้ (0 = ไม่มี) จาก actor ไปหา role · by: 'role' = ที่คนใน role มีต่อ actor */
  | { type: 'relation'; role: string; kind: RelationKind; by?: 'role'; min?: number; max?: number }
  /** คนใน role อยากคุยกับ actor แค่ไหน (0..1) คิดจากความสัมพันธ์ นิสัย และฐานะ — talk.ts leaning */
  | { type: 'leaning'; role: string; min?: number; max?: number }
  /** actor จำเรื่องนี้เกี่ยวกับคนใน role ได้ ('wish' ตรงกับ 'wish.far' ด้วย) · within = ไม่เกินกี่ปี */
  | { type: 'recall'; role: string; topic: string; within?: number }
  /** actor กำลังเกี้ยวหรือหมั้นอยู่กับคนใน role */
  | { type: 'courting'; role: string }
  /** บ้านของคนนอกใน role: อาชีพและระยะทาง */
  | { type: 'local'; role: string; trade?: string[]; distance?: Distance[] };

export type TieClass = 'spouse' | 'child' | 'parent' | 'sibling' | 'grandchild' | 'grandparent';

/** ค่าของพระที่อยู่ยาว: วัตร ความรู้ คนนับถือ */
/** เณรและธุระเรียน (systems/study.ts) */
export interface TempleLife {
  /** เป็นเณรที่ไหน */
  place: 'near' | 'city';
  since: number;
  next: Day; recent: string[];
  masterId?: CharacterId; friendId?: CharacterId; friendName?: string;
  /** ครบสามปีแล้วเลือกอยู่ต่อ */
  stayAsked?: true; stay?: true;
  /** ผัดบวชพระมาแล้วกี่หน และปีที่ถามล่าสุด */
  put?: number; grownYear?: number;
  /** ความรู้ตอนเป็นเณร (บวชพระแล้วใช้ cloister.learning) และปีที่คิดล่าสุด */
  learn: Unit; learnYear?: number;
  book?: 'slow' | 'fast' | 'copy' | 'none'; bookYear?: number;
  /** ชั้นที่สอบได้: old = ตรี โท เอก (1–3) ไม่งั้นเป็นจำนวนประโยค (3–9) */
  grade: number; old?: true; passYear?: number;
  /** คนนับถือที่ได้ตั้งแต่เป็นเณร ใช้ต่อตอนบวชพระ */
  respect?: number;
  calledYear?: number;
  /** กำลังสอบอยู่ เริ่มจากชั้นนี้ */
  examFrom?: number;
  rivalYear?: number; helped?: true;
  eyes?: 'hurt' | 'rest' | 'reader';
  maha?: 'home' | 'capital' | 'teach';
  royalAsked?: true;
  /** ถามเรื่องหลังสึกของคนเป็นเปรียญแล้ว */
  left?: true;
}
/** สิ่งที่บทถามได้ (study.ts templeHolds) */
export type TempleFact = 'novice' | 'city' | 'student' | 'rival' | 'old_friend' | 'nine' | 'passing' | 'ready' | 'hurt' | 'may_wait' | 'strict' | 'graded' | 'writing';
export type CloisterValue = 'discipline' | 'learning' | 'following';
/** บทที่เลือกไว้ตอนใกล้สิ้นชีวิต — คำสรุปชีวิตอ่านจากข้อนี้ */
export type LastWord = 'pupils' | 'kids' | 'silent';
export interface Cloister {
  since: Day;
  /** พรรษาที่อยู่ครบ และปีล่าสุดที่นับแล้ว */
  rains: number;
  counted: number;
  discipline: Unit; learning: Unit; following: Unit;
  /** วันของฉากถัดไป และฉากล่าสุด (event id) ไม่ให้ซ้ำติดกัน */
  next: Day; recent: string[];
  mentorId?: CharacterId; peerId?: CharacterId; pupilId?: CharacterId;
  /** วันที่เริ่มอยู่กับครูคนนี้ (ไม่มี = ตั้งแต่บวช) */
  mentorSince?: Day;
  /** บวชหลังอายุ lateAge */
  late?: true;
  /** วัดใกล้เรือน / วัดของครูต่างตำบล / วัดร้างที่เข้าไปซ่อม และปีที่เลือกที่จำพรรษาครั้งล่าสุด */
  place: 'near' | 'teacher' | 'ruin';
  placeYear: number;
  /** ไม่ได้ลงบัญชีไว้ตอนมีกฎ 2326 — ไปวัดต่างเมืองไม่ได้จนกว่าจะลง */
  unlisted?: true;
  /** ครูเพิ่งตาย: new = ยังไม่ได้ถามว่าจะอยู่ต่อไหม · asked = ถามแล้ว เก็บไว้จนถึงฉากถัดไปให้คำตอบตรงเรื่อง */
  teacherGone?: 'new' | 'asked';
  /** ส่งเรือนให้คนสืบแล้ว ผู้เล่นไปเล่นคนอื่น — ตายเมื่อไรจึงจดลงชีวิตที่ผ่านมาของตระกูล */
  passed?: true;
  /** ปีที่ถามเรื่องสึกครั้งล่าสุด */
  leaveYear?: number;
  /** ถามเรื่องคนถือกุญแจเรือนแล้ว */
  keysAsked?: true;
  last?: LastWord;
}
/** สิ่งที่บทถามได้เกี่ยวกับพระที่อยู่ยาว (systems/cloister.ts cloisterHolds) */
export type CloisterFact = 'papers' | 'late' | Cloister['place'] | 'has_pupil' | 'poor_home' | 'heavy_home' | 'new_child' | 'keen' | 'old_love' | 'teacher_gone' | 'home_trouble';

/** บทหนึ่งฉบับของเรื่อง — ฉบับท้ายสุดของรายการเป็นบทกลาง ไม่มี when (systems/events.ts tellingOf) */
export interface EventText {
  key: string;
  /** ขึ้นได้เมื่อทุกข้อจริง */
  when?: Condition[];
  /** สิ่งที่บทนี้เชื่อว่าจริง — บทกลางที่ข้อนี้ไม่จริงถูกข้ามถ้ามีฉบับอื่นที่ใช้ได้ */
  claims?: Condition[];
}

/** pardon = ได้พระราชทานอภัยโทษ กลับเข้ากรมเดิม · absolve = ไถ่โทษพ้นความผิด แต่ยังไม่ได้ตำแหน่ง (ดู career.ts) */
export type CareerAction = 'enter' | 'assign' | 'enter_dept' | 'promote' | 'demote' | 'dismiss' | 'resign' | 'remove' | 'restore' | 'decline' | 'pardon' | 'absolve' | 'retire' | 'extend';

export type Effect =
  /** ตระกูลของ role ถูกนับเป็นฝ่ายนี้ (Dynasty.faction) — ใช้กับ shock.purgeFactions เช่น เลือกข้างตอนผลัดแผ่นดิน 2325 */
  | { op: 'faction'; role: string; set: TagId }
  | {
      op: 'wound'; role: string; part: PartSelector; kind: WoundKind;
      severity: [number, number]; treatedByRole?: string; treatmentQuality?: Unit;
    }
  | {
      op: 'trauma'; role: string; baseImpact: Unit;
      comfortRole?: string;
      /** ความตื่นตระหนกของพยาน = neuroticism ของคนใน role นี้ × witnessPanic */
      panicRole?: string; witnessPanic?: Unit;
    }
  | { op: 'stress'; role: string; delta: number }
  /** ครอบครัวของ role ในเรือนผู้เล่น: ปลูกเรือนให้ / ให้ไปตั้งเรือนเอง / ขอให้ทนไปก่อน / ขยายเรือน (branching.ts) */
  | { op: 'house'; role: string; action: HouseAction }
  /** ตัวเรือนของ role: ซ่อม ปลูกใหม่ กลับที่เดิม (systems/house.ts) */
  | { op: 'home'; role: string; action: HomeAction }
  /** เรือนของ role ทรุดลงหรือดีขึ้นเท่านี้ */
  | { op: 'wear'; role: string; delta: number }
  /** role รับเย็บผ้าด้วยจักรที่เรือน (systems/goods.ts) */
  | { op: 'sew'; role: string }
  /** เรื่องเลี้ยงดู ราชการ หรือการหมั้นของลูกหลานใน role (raising.ts) */
  | { op: 'raise'; role: string; action: RaiseAction | 'dept'; dept?: string }
  /** ความรู้สึกของ role ที่มีต่อ toward เปลี่ยน — ส่วนที่ติดลบ (ถูกดุ) แรงขึ้นตามความดุของ toward */
  | { op: 'bond'; role: string; toward: string; affection?: number; awe?: number }
  /** ต่อด้วย event ถัดไปทันที (ใช้ role/ตัวแปรชุดเดิม) ด้วยโอกาส chance */
  | { op: 'followUp'; event: EventDefId | `$${string}`; chance: Unit }
  /** ตั้งชื่อคนใน role: input = ชื่อที่ผู้เล่นพิมพ์ (ไม่ส่งมา = ใช้ชื่อเดิม), pick = สุ่มจากคลังชื่อใหม่ */
  | { op: 'name'; role: string; by: 'input' | 'pick' }
  | { op: 'merit'; role: string; delta: number }
  /** จดว่าผู้เล่นเลือกข้างนี้ไว้ ให้ event ที่นัดวันไว้ทีหลังถามกลับ (เงื่อนไข mark) */
  | { op: 'mark'; role: string; key: string }
  /** ปล่อยทาสทุกคนในเรือนของ role เป็นไทวันนี้ (systems/servants.ts) */
  | { op: 'freeSlaves'; role: string }
  /** รับเด็กกำพร้าเป็นลูกบุญธรรม (systems/adoption.ts) */
  | { op: 'adopt'; role: string }
  /** role เข้ากองประจำการ 2 ปี (systems/draft.ts) */
  | { op: 'draft'; role: string }
  /** จดนามสกุลของตระกูล role (systems/surname.ts) */
  | { op: 'surname'; role: string; style: 'ancestor' | 'place' | 'district' }
  /** ความตั้งใจที่ role กำลังทำอยู่: เดินหน้า/ถอยหลัง (progress) และโอกาสสำเร็จ (odds) */
  /** end: เลิกความตั้งใจนั้นเลย (เกี้ยวแล้วพูดผิดร้ายแรง) */
  | { op: 'intent'; role: string; progress?: number; odds?: number; end?: boolean; /** เฉพาะเมื่อความตั้งใจนั้นมีต่อคนใน role นี้ */ with?: string }
  /** role จำเรื่องที่คุยกับ with ไว้ (Character.talks) · forget = ลืมเรื่องนี้ (นัดที่จบแล้ว) */
  | { op: 'remember'; role: string; with: string; topic: string; forget?: true }
  /** ความสัมพันธ์ของ role ต่อ toward: delta บวกเข้าค่าเดิม, atLeast ยกขึ้นอย่างน้อยเท่านี้ */
  | { op: 'relation'; role: string; toward: string; kind: RelationKind; delta?: number; atLeast?: number }
  /** role แต่งงานกับ with — ที่อยู่หลังแต่งตามธรรมเนียม (ดู wed ใน factory.ts) */
  | { op: 'marry'; role: string; with: string }
  /** ขั้นตอนแต่งงานของ role กับ with (สู่ขอ หมั้น แต่ง หนีตามกัน ค่าน้ำนม) — ดู systems/marriage.ts */
  | { op: 'marriage'; role: string; with: string; step: MarriageStep }
  /**
   * ราชการ: enter = ถวายตัวเป็นมหาดเล็ก, assign = พ้นมหาดเล็กไปสังกัดกรม dept แล้วเลื่อนหนึ่งขั้น,
   * promote/demote = เลื่อน/ลดหนึ่งขั้น, dismiss = ถอดจากราชการ, resign = ออกเอง, remove = ถอดเพราะความผิด (ติด disgrace) — ดู systems/career.ts
   */
  | { op: 'career'; role: string; action: CareerAction; dept?: string }
  /** ความโปรดปรานในราชการ */
  | { op: 'favor'; role: string; delta: number }
  /** เงิน: delta ตำลึง และ/หรือ perSakdina × ศักดินาของคนนั้น (ปรับไหมตามบรรดาศักดิ์); perOffence = คูณครั้งที่ต้องโทษ (ทวีคูณ ตรีคูณ… ดู offenceMultiple ใน career.ts) */
  | { op: 'wealth'; role: string; delta?: number; perSakdina?: number; perOffence?: boolean }
  /**
   * งานบ้าน (หมวดและขั้นจากตัวแปร $chore / $task ของ event): join = ตกลงช่วยครั้งแรก teacher สอนขั้นแรก,
   * learn = หัดขั้นใหม่ได้ (factor คูณทักษะที่ได้), decline = ไม่ช่วย — ดู systems/chores.ts
   */
  | { op: 'chore'; role: string; action: 'join' | 'learn' | 'decline'; teacher?: string; factor?: number }
  | { op: 'skill'; role: string; skill: string; delta: number }
  /** เพิ่มหรือลดความชำนาญของสายที่กำลังเรียน — ใช้ได้เฉพาะ event ที่ requires studying สายเดียวกัน (content.ts ตรวจ) */
  | { op: 'train'; role: string; track: SkillTrackId; delta: number }
  /** สอนวิชาให้ role — ไม่เกินระดับที่ teacher มี หรือเรียนจากตำราประจำตระกูล (manual) — systems/homelife.ts */
  | { op: 'teach'; role: string; skill: string; teacher?: string; manual?: true }
  /** เป้าหมายหลายปี: ทุ่มเพิ่ม เลิก หรือขอเวลาอีกปี (systems/livelihood.ts) */
  | { op: 'goal'; role: string; action: 'push' | 'drop' | 'retry' }
  /** บวชไม่สึก / พระที่ตั้งใจไม่สึกลาสิกขา (systems/monk.ts) */
  | { op: 'ordain'; role: string; forLife?: true; leave?: true }
  /**
   * บวชหนึ่งพรรษา (systems/vassa.ts): wish = ขอบวช รอวัน (payer = role ที่ออกเงินงานใหญ่) · split = แบ่งสินให้เมียก่อน · drop = เปลี่ยนใจ · begin = บวชคืนนี้
   * lean = เอนไปทาง lean อีกนิด · leave = ลาสิกขาตอนออกพรรษา · stay = อยู่ต่อโดยไม่กำหนดวันสึก
   */
  | { op: 'robe'; role: string; action: 'wish' | 'split' | 'drop' | 'begin' | 'lean' | 'leave' | 'stay'; size?: RobeSize; payer?: string; lean?: RobeLean; /** wish: ตั้งใจว่าจะไม่สึก */ life?: true }
  /**
   * เณรและธุระเรียน (systems/study.ts): send = ส่งไปเป็นเณร (ไม่มี place = ไม่ส่ง) · stay = เป็นเณรต่อ · put = ผัดบวช · ordain = บวชเป็นพระ
   * book = เลือกทางเรียน · eyes = ทำอย่างไรกับสายตา · rival = ช่วยกันเรียนหรือไม่ · sit/answer/stop = เข้าสอบ แปลทีละชั้น หยุด · maha = ไปไหนหลังเป็นเปรียญ · royal = บวชเป็นนาคหลวง
   */
  | { op: 'temple'; role: string; action: 'send'; place?: TempleLife['place'] }
  | { op: 'temple'; role: string; action: 'stay' | 'put' | 'ordain' | 'sit' | 'stop' | 'royal' }
  | { op: 'temple'; role: string; action: 'book'; way: NonNullable<TempleLife['book']> }
  | { op: 'temple'; role: string; action: 'eyes'; how: NonNullable<TempleLife['eyes']> }
  | { op: 'temple'; role: string; action: 'rival'; help: boolean }
  | { op: 'temple'; role: string; action: 'answer'; how: 'literal' | 'taught' }
  | { op: 'temple'; role: string; action: 'maha'; to: NonNullable<TempleLife['maha']> }
  /** พระที่อยู่ยาว: ปรับค่าหนึ่งในสาม (systems/cloister.ts) · ความรู้ใช้กับเณรได้ด้วย */
  | { op: 'cloister'; role: string; value: CloisterValue; delta: number }
  /**
   * keys = ให้คนใน to ถือกุญแจเรือนเดิม · place = จำพรรษาที่ไหน · list/unlist = ลงบัญชีพระหรือไม่ลง · pupil = รับคนใน to เป็นศิษย์
   * war = สึกเพราะหมายเกณฑ์ (ทั้งพรรษาเดียวและอยู่ยาว) · last = สิ่งที่ทำตอนใกล้สิ้นชีวิต
   * home = สึกแล้วไปอยู่กับใคร (wife = คืนดีกับคนใน to, child = เรือนลูก, own = ตั้งเรือนเอง)
   */
  | { op: 'cloisterAct'; role: string; action: 'keys' | 'pupil'; to: string }
  | { op: 'cloisterAct'; role: string; action: 'place'; place: Cloister['place'] }
  | { op: 'cloisterAct'; role: string; action: 'list' | 'unlist' | 'war' }
  | { op: 'cloisterAct'; role: string; action: 'last'; word: LastWord }
  | { op: 'cloisterAct'; role: string; action: 'home'; with: 'wife' | 'child' | 'own'; to?: string }
  /**
   * ตำนานในตัวแปร $legend ของ event: reveal = เล่าเรื่องจริงให้ลูกหลาน (ตำนานกลับเป็นความจริง บารมีที่เคยได้จากการเสริมแต่งหายไป),
   * record = reveal แล้วจดลงสมุดข่อย, keep = ปล่อยไว้อย่างเดิม
   */
  | { op: 'legend'; role: string; action: 'reveal' | 'record' | 'keep' }
  /** role (ผู้ชาย) รับ with เป็นเมียน้อย — ดู systems/wives.ts */
  | { op: 'takeWife'; role: string; with: string }
  /** role ตาย (ลอบฆ่า) — เฉพาะคนนอกตระกูล คนในตระกูลต้องผ่านการแบ่งมรดก จึงไม่ใช้ op นี้ */
  /** ปกติฆ่าได้เฉพาะคนนอกตระกูล (local) — allowKin ให้ตายได้ทุกคน รวมผู้เล่น (ผลพลาดของตัวเลือกเสี่ยง) */
  /** chance = โอกาสตายเมื่อ effect นี้ทำงาน (ไม่ใส่ = ตายแน่) — ใช้คู่ allowKin ใน risk.fail ของตัวเลือกเสี่ยง (ดู docs/design-choice-risk.md) */
  | { op: 'kill'; role: string; cause: TagId; allowKin?: boolean; chance?: Unit }
  /** รักษาแผลที่กำลังอักเสบ (infected/festering) ของ role — quality สูงสุดที่เคยได้ใช้; ดู body.wound_infected */
  | { op: 'treat'; role: string; quality: Unit }
  /** ปลูกฝีให้ role: ไม่เป็นไข้ทรพิษอีก (hadSmallpox) โดยไม่มีแผลเป็น — ดู health.inoculation */
  | { op: 'inoculate'; role: string }
  /** พาไปแล้วหมอไม่มีเชื้อ → ปีหน้าเสนอให้ปลูกฝีได้อีก */
  | { op: 'inoculateRetry'; role: string }
  /** role สั่งลอบฆ่าสำเร็จ → ญาติเหยื่อสืบรู้และตามล้างแค้น 1–3 ปีต่อมา (event feud.revenge, ผ่าน meta.feuds) */
  | { op: 'feud'; role: string }
  /** role ล้มป่วยหนักปีนี้ (illYear) — ผู้เล่นที่ป่วยหนักเสี่ยงตายตอนทอยรายปีสูงขึ้น (balance.mortality.illMult) */
  | { op: 'ill'; role: string }
  /** เตรียมรับโรคระบาดที่จะมาปีหน้า (plague.news): ผลต่อโอกาสตายของคนในเรือนของ role ตอน applyHistoricalShocks (balance.plague.deathMult) */
  | { op: 'plague'; role: string; kind: 'flee' | 'home' | 'merit'; placeId?: PlaceId }
  /** เมียที่เคยเป็นทาสในเรือนของ role: ปล่อยไป / ให้หาค่าตัวมาคืน / ตามหาได้ตัวกลับ / หนีหายไป (systems/wives.ts) */
  | { op: 'raisedWife'; role: string; with: string; action: 'release' | 'releaseWithChild' | 'redeemed' | 'broughtBack' | 'gone' }
  /** เข้าเมืองหลวงไปดูงานใหญ่ (systems/historyEvents.ts) */
  | { op: 'visitCapital'; role: string }
  /** role หย่ากับ with: แบ่งลูกตามลำดับเกิด เมียได้ส่วนหนึ่งของเงิน */
  | { op: 'divorce'; role: string; with: string }
  /** โกนจุกคนใน role แล้ว (หรือปล่อยผ่าน) */
  | { op: 'topknot'; role: string }
  /** เณรขอลาสึกก่อนครบกำหนด (lore ritual.novice_schooling_1680s: ออกได้ไม่เสียหน้า) */
  | { op: 'disrobe'; role: string }
  /** role ดูแล toward ที่ป่วยหนักหรือไม่ — neglected = ไม่ได้รักษาไข้ */
  | { op: 'nurse'; role: string; toward: string; neglected: boolean }
  | { op: 'prestige'; role: string; delta: number }
  /** ศึกพม่า 2308–2310 (docs/design-war-2308.md): prep = เตรียมตัวรับศึก (เก็บข้าว ของมีค่า) สะสมใน meta.war */
  | { op: 'forfeit'; role: string }
  | { op: 'war'; role: string; action: 'prep'; delta: number }
  /** ย้ายเงินสด fraction ของเงินที่ใช้ได้ไปเป็นไหทองซ่อน (systems/war.ts) */
  | { op: 'war'; role: string; action: 'bury'; fraction: Unit }
  /** ปักหลักอยู่ในกรุง */
  | { op: 'war'; role: string; action: 'stay' }
  /** ศึกหลัง 2310 (systems/campaign.ts): serve/pay/dodge/servant = ตัดสินใจเรื่องหมายเกณฑ์ · send = ส่งคนใน role soldier ไปแทน · conduct = ท่าทีในสนามรบ · stock = ตุนข้าว */
  | { op: 'campaign'; role: string; key: string; action: 'serve' | 'pay' | 'dodge' | 'servant' | 'stock' }
  | { op: 'campaign'; role: string; key: string; action: 'send'; soldier: string }
  /** ถูกจับได้ว่าหนีศึก: ริบทรัพย์ครึ่งหนึ่งกับบ่าวเป็นของหลวง และลูกชายเข้ารับราชการไม่ได้จนพ้นโทษ (systems/campaign.ts) */
  | { op: 'campaign'; role: string; key: string; action: 'forfeit' }
  | { op: 'campaign'; role: string; key: string; action: 'conduct'; conduct: 'front' | 'orders' | 'fallback' }
  /** ออกจากกรุง: ทิศ + พาใคร (all = ทั้งเรือน, nuclear = คู่ครองและลูกในเรือน, alone = ไปคนเดียว) */
  | { op: 'war'; role: string; action: 'leave'; dir: 'east' | 'forest' | 'camp'; party: 'all' | 'nuclear' | 'alone' }
  /** ตามพระยาตากฝ่าวงล้อมออกไปทางตะวันออกคนเดียว — ตระกูลนับเป็นฝ่ายพระเจ้าตากแต่เนิ่น (ได้ความโปรดปรานในราชการ 2311–2324) */
  | { op: 'war'; role: string; action: 'taksin' }
  /** หมายฝีพายขบวนเรือหลวง (systems/barge.ts): serve/pay/dodge · send = ส่งคนใน role rower ไปพายแทน */
  | { op: 'barge'; role: string; action: 'serve' | 'pay' | 'dodge' }
  | { op: 'barge'; role: string; action: 'send'; rower: string }
  /** ลงหุ้นสำเภา / รับค้ำประกันผู้คุมสินค้า (systems/junk.ts) — ผลมาต้นปีถัดไป */
  | { op: 'junk'; role: string; action: 'big' | 'small' | 'guarantee' };

/**
 * แรงต้านในใจตัวละครต่อตัวเลือก — บวกกันทุกข้อ (เฉพาะส่วนที่เป็นบวก)
 * ค่า ≥ will.strainAt: เลือกได้แต่ฝืนใจ (เครียด) · ≥ will.lockAt: ล็อก พร้อมบอกเหตุผล
 *  bond: ความรู้สึกที่มีต่อคนใน role (weight ติดลบ = ยิ่งเกลียดยิ่งต้าน)
 *  personality: invert = ใช้ (1 − ค่า) เช่น boldness ต่ำ → ขี้อาย
 */
export type Resist =
  | { source: 'bond'; role: string; axis: 'affection' | 'awe'; weight: number; reasonKey: string }
  /** role: ดูนิสัยของคนใน role นั้นแทน actor (ใน risk เท่านั้น — เช่น คนที่เกี้ยวชอบเรื่องบุญไหม) */
  | { source: 'personality'; trait: keyof Personality; invert?: boolean; weight: number; reasonKey: string; role?: string }
  /** ความคาดหวังตามเพศ (ลูกผู้หญิงปฏิเสธงานครัวยากกว่า) — ค่าต่อเพศโดยตรง */
  | { source: 'sex'; f?: number; m?: number; reasonKey: string }
  /** ทักษะของ actor (0..100 → 0..1) เช่น การพูดจา — ใน risk ใส่ weight ติดลบ ทักษะสูงพลาดน้อยลง */
  | { source: 'skill'; skill: string; weight: number; reasonKey: string }
  /** (risk เท่านั้น) คนใน role รู้สึกต่อ actor อย่างไร / มีฐานะพูดกับ actor ได้แค่ไหน (standing.ts voice) */
  | { source: 'regard'; role: string; weight: number; reasonKey: string }
  | { source: 'standing'; role: string; weight: number; reasonKey: string }
  /** ความหนักใจของ actor (0..1) — ใจไม่อยู่กับตัว ทำเรื่องที่ต้องตั้งสติได้ยากขึ้น */
  | { source: 'stress'; weight: number; reasonKey: string };

/**
 * โอกาสพลาด = base + Σ (ค่าปัจจัย 0..1 × weight) ตัดไว้ที่ 5–95% — weight ติดลบ = ช่วยให้สำเร็จ
 * ตัวเลขทั้งหมดเป็นค่าของเกม ไม่ได้มาจากเอกสาร
 */
export interface OptionRisk {
  base: number;
  factors?: Resist[];
  /** ข้อความใต้ตัวเลือก เช่น "อาจถูกจับได้" — ระบบต่อท้ายด้วยโอกาสราวๆ */
  hintKey: string;
  /** บรรทัดในบันทึกเมื่อสำเร็จ (ไม่ใส่ = ไม่มีบรรทัดเพิ่ม) */
  successKey?: string;
  fail: { textKey: string; effects: Effect[] };
}

/**
 * คำตอบของอีกฝ่ายในบทสนทนา — อ่านจากบนลงล่าง ข้อแรกที่จริงคือคำตอบ (ไม่ทอยลูกเต๋า) ข้อสุดท้ายไม่มี when
 * เลือกก่อนที่ผลของตัวเลือกจะเกิด สิ่งที่บอกไว้ใต้ตัวเลือกจึงตรงกับที่ได้จริงเสมอ
 */
export interface Reply extends EventText {
  /** ท่าทีที่ตัวละครเห็น ขึ้นใต้คำพูด ("ไม่ค่อยสบตา") */
  why?: string;
  /** สิ่งที่พอเดาได้ก่อนพูด ขึ้นใต้ตัวเลือกที่พามาถึงคำตอบนี้ */
  sign?: string;
  /** เกิดพร้อมผลของตัวเลือก */
  effects?: Effect[];
  /** เคยเล่าในเกมนี้ไม่เกิน balance.talk.repeatYears ปี → ข้ามไปข้อถัดไป (ข้อสุดท้ายใส่ไม่ได้) */
  once?: true;
}

/** จังหวะหนึ่งของบทสนทนา: อีกฝ่ายพูด (replies) แล้วเราเลือก (options) */
export interface TalkNode {
  replies: Reply[];
  options: EventOption[];
}

export interface EventOption {
  id: string;
  /** พาไปจังหวะนี้ของเรื่องเดียวกัน (GameEventDef.nodes) — ไม่มี = จบ */
  talk?: string;
  /** ตัวเลือกที่จบบท: อีกฝ่ายตอบว่าอย่างไร */
  replies?: Reply[];
  /** ขึ้นเฉพาะหลังบทหรือคำตอบ key เหล่านี้ */
  after?: string[];
  /** ปิดไว้พร้อมเหตุผลที่อ่านได้ — ข้อแรกที่จริง */
  closed?: Array<{ when: Condition[]; reason: string }>;
  textKey: string;
  /** ถ้อยคำของตัวเลือกตามสถานะจริง (id และผลเท่าเดิม) — ฉบับแรกที่ใช้ได้ ไม่มีเลย = textKey */
  texts?: EventText[];
  tags?: Array<TagId | VarRef>;
  conditions?: Condition[];
  resist?: Resist[];
  /** ทำแล้วอาจไม่สำเร็จ — ทอยตอนเลือก พลาดแล้วใช้ fail.effects แทน effects */
  risk?: OptionRisk;
  /** 'name' = ผู้เล่นพิมพ์ชื่อเอง — UI ถามชื่อก่อนส่งตัวเลือกนี้ */
  input?: 'name';
  /** บทตอบ/ฉากต่อของตัวเลือกที่ไม่เสี่ยง (ใช้แทน risk.successKey) — แสดงเป็นบรรทัดผลเหมือน outcome */
  /** ลงท้าย .$tell = เลือกคำตอบตามเหตุที่เล่า (ตัวแปร tell) */
  replyKey?: string;
  /** คำใบ้ที่เขียนเอง ใช้แทนคำใบ้อัตโนมัติจาก effect (เช่น ภาคทัณฑ์: "เป็นที่พอใจ" อ่านแล้วผิดความหมาย) */
  hintKey?: string;
  effects: Effect[];
  /** ตัวเลือกที่ระบบ inject เข้ามา (ไม่ได้อยู่ใน def) */
  injectedBy?: string;
  params?: Record<string, string>;
}

/** ที่อยู่ตอนนี้ของตัวละคร (systems/whereabouts.ts) */
export type Whereabouts = 'home' | 'army' | 'temple' | 'palace';

export interface GameEventDef {
  id: EventDefId;
  textKey: string;
  /** บทหลายฉบับ (docs/design-event-context.md) — ไม่มี = เลือก .v2/.v3 แบบเดิม · ฉบับท้ายต้องเป็น textKey */
  texts?: EventText[];
  /** ช่องคำตามยุค: { light: 'era.light' } → {light} เติมจาก era.light.<period> */
  slots?: Record<string, string>;
  /** บอกผู้เล่นใต้บทว่าคนใน role นี้มีฐานะต่อเราอย่างไร (systems/standing.ts) */
  footing?: string;
  /** คำที่ตัวตรวจจับ (systems/claims.ts) แต่ตั้งใจใช้กว้างๆ: ข้อ → เหตุผล */
  loose?: Record<string, string>;
  contextTags: Array<TagId | VarRef>;
  variables?: Record<string, { oneOf: TagId[] }>;
  roles: Record<string, RoleFilter>;
  /** weight 0 = ไม่สุ่มขึ้นเอง เกิดได้เฉพาะเป็น followUp ของ event อื่น */
  /** สถานการณ์ที่อันตรายโดยตัวมันเอง ทุกตัวเลือกเสี่ยงตายได้ (เช่นไข้หนัก) — ยกเว้นกฎ "ต้องมีทางปลอดภัย" แต่ทุกตัวเลือกยังต้องมี risk.hintKey */
  perilous?: boolean;
  /** เติมตัวเลือกจากแผนที่ตอนเตรียม event (systems/travel.ts): flee = หนีโรคไปเมืองไหน, visit = ไปหา role elder ทางไหน */
  travel?: 'flee' | 'visit';
  trigger: {
    ageRange?: [number, number]; estates?: Estate[]; weight: number; cooldownDays?: number;
    /** เกิดเฉพาะคนที่รับราชการอยู่ในระดับนี้ (0 = มหาดเล็ก) */
    office?: { minRank?: number; maxRank?: number; dept?: string };
    /** ที่ที่ actor ต้องอยู่ถึงจะเกิดได้ (systems/whereabouts.ts) — ไม่ใส่ = เฉพาะที่เรือน */
    at?: Whereabouts[];
    /** เงื่อนไขที่ต้องผ่านก่อนเกิด (ตรวจกับ actor หลังได้คนครบทุก role) — ใช้ทำสายเรื่องและ event ครั้งเดียว */
    requires?: Condition[];
    /** false = เรื่องยามปกติที่เกิดในกรุงที่ถูกล้อมไม่ได้ (war.ts besieged) */
    siege?: false;
  };
  percepts: PerceptTemplate[];
  options: EventOption[];
  /** จังหวะต่อๆ ไปของบทสนทนา (docs/design-dialogue.md) — มีข้อนี้ = เป็นบทสนทนา */
  nodes?: Record<string, TalkNode>;
  /** เรื่องของคนสองคนที่อาจเป็นคู่กัน: actor กับ role นี้ต้อง 18 ขึ้นไปและไม่ใช่ญาติ ตรวจทุกจังหวะ */
  courting?: string;
}

/** Rule ที่ match ปม/ร่างกาย กับ context แล้ว inject ผลลัพธ์ — global, ไม่ผูกกับ event ใด */
export type InjectionMatch =
  | { type: 'trait'; kind: TraitKindId; minStrength: Unit }
  | { type: 'scar'; visibility: Visibility[]; minSeverity?: Unit }
  | { type: 'capability'; capability: CapabilityId; below: Unit };

export interface InjectionRule {
  id: string;
  match: InjectionMatch;
  requireContext?: TagId[];
  addOptions?: EventOption[];
  /** ล็อกตัวเลือกที่มี tag ตรงกับ target ของปม (กลัวของมีคม → ล็อก "ช่วยหั่นผัก") */
  lockOptionsMatchingTarget?: boolean;
  appendEffects?: Effect[];
}

export interface EventInstance {
  id: EventInstanceId;
  defId: EventDefId;
  day: Day;
  bindings: Record<string, CharacterId>;
  vars: Record<string, TagId>;
  resolvedTags: TagId[];
  optionId: string | null;
  injectedRuleIds: string[];
  /** บทฉบับที่เลือกตอนเตรียมเรื่อง (def.texts) — ไม่มี = เรื่องที่ยังใช้แบบเดิม หรือเซฟเก่า · ในบทสนทนา = คำตอบล่าสุด */
  textKey?: string;
  /** บทสนทนา: อยู่จังหวะไหน และที่พูดกันมาแล้ว (key ของบท key ของตัวเลือก) */
  node?: string;
  said?: Array<{ told: string; chose: string }>;
}

// ============================================================================
// Intent — ความตั้งใจระยะยาวต่อคนหนึ่งคน (ผูกมิตร เกี้ยว) ไม่ใช่การกระทำเล็กๆ ทีละครั้ง
// เลือกวิธีแล้วชีวิตประจำวันเปลี่ยน: ไปช่วยงานบ้านเขา = แรงงานหายจากเรือนตัวเองตามระยะทาง
// ครบเวลา → ทอยโอกาส → event สำเร็จ/ไม่สำเร็จ; ระหว่างทางมี event แทรก
// ============================================================================

export interface Intent {
  id: IntentId;
  kind: IntentKindId;
  approach: string;
  actorId: CharacterId;
  targetId: CharacterId;
  startDay: Day;
  /** 0..1 — เดินเดือนละ 1/months ครบ 1 แล้วทอยผล */
  progress: Unit;
  /** จำนวนเดือนที่ประเมินไว้ตอนเริ่ม */
  months: number;
  /** โอกาสที่ได้/เสียจาก event ระหว่างทาง */
  bonus: number;
}

export interface IntentApproachDef {
  id: string;
  textKey: string;
  /** ตามระยะทาง: labor = สัดส่วนแรงงานที่หายจากเรือน (1 = ไปอยู่ที่นั่นเลย), months = เวลาฐาน; null = ทำแบบนี้ไม่ได้ */
  by: Record<Distance, { labor: Unit; months: number } | null>;
  /** บวกโอกาสสำเร็จ */
  odds: number;
  /** ค่าใช้จ่ายครั้งเดียวตอนเริ่ม (ตำลึง) */
  cost?: number;
  minAge?: number;
  /** วิธีนี้ทำได้แต่เพศนี้ (เช่น ไปช่วยงานบ้านฝ่ายหญิงเป็นธรรมเนียมของชาย) */
  sex?: 'm' | 'f';
  /** ต้องมีพ่อหรือแม่ที่ยังมีชีวิตไปพูดให้ — ฐานะของบ้านเรามีผลมาก รู้จักกันมาก่อนมีผลน้อย */
  formal?: boolean;
  /** ระหว่างไปช่วยงานได้ทักษะอาชีพของบ้านเขา เดือนละเท่านี้ × แรงงานที่ไป */
  learnTrade?: number;
  /** event สำเร็จของวิธีนี้ (แทน IntentDef.success) — ฝากผู้ใหญ่ทาบทามสำเร็จ = ผู้ใหญ่ตกลงกันแล้ว */
  success?: EventDefId;
}

/**
 * propose: ให้ผู้ใหญ่ยกขันหมากไปสู่ขอ (ผู้ใหญ่ฝ่ายหญิงอาจไม่ยอม) · betroth: ผู้ใหญ่ตกลงกันแล้ว นัดวันแต่ง
 * wed / wedService: ถึงวันนัด จ่ายสินสอดเต็ม / จ่ายบางส่วนแล้วไปช่วยงานบ้านพ่อตาแม่ยายแทน · breakOff: ผิดนัด
 * elope: พาหนีมาอยู่ด้วยกัน (ยังไม่เป็นผัวเมีย) · ตอนพ่อแม่ฝ่ายหญิงตามมา: settleElope (จ่ายครบแล้วแต่ง)
 * / serveElope (จ่ายบางส่วน ช่วยงานบ้านเขา แล้วแต่ง) / returnBride (ส่งตัวคืน เสียค่าปรับ)
 */
export type MarriageStep =
  | 'propose' | 'betroth' | 'wed' | 'wedService' | 'breakOff' | 'elope' | 'settleElope' | 'serveElope' | 'returnBride';

export interface IntentDef {
  id: IntentKindId;
  textKey: string;
  /** befriend: ใครก็ได้ที่ยังไม่สนิท · court: ต่างเพศ ยังไม่มีคู่ ทั้งสองฝ่ายถึงวัย */
  target: 'befriend' | 'court';
  minAge: number;
  baseOdds: number;
  approaches: IntentApproachDef[];
  /** event ที่เปิดเมื่อครบเวลา — bindings: actor, target, elder (ถ้ามี) */
  success: EventDefId;
  failure: EventDefId;
  /** event แทรกระหว่างทาง (สุ่มเดือนละ balance.intent.midEventChance) */
  midEvents: Array<{ event: EventDefId; approaches?: string[]; needsElder?: boolean; minLabor?: number; maxAge?: number; /** เกิดเฉพาะตอนผู้เกี้ยวมีเมียอยู่แล้ว */ married?: boolean }>;
}

/** ตำแหน่งในกรม — บันไดจากทำเนียบศักดินา (lore: social.patrol_department_ladder, social.royal_pages_1680s) */
export interface OfficePostDef {
  id: string;
  rank: number;
  label: { th: string };
  /** ชื่อตำแหน่งที่ได้ — {name} = ราชทินนาม; ไม่มี = ใช้ label (มหาดเล็กไม่มีบรรดาศักดิ์) */
  title?: string;
  sakdina: number;
  /** อยู่ในตำแหน่งอย่างน้อยกี่ปีจึงเลื่อนได้ */
  minYears: number;
  /** มีคนเดียวในกรม — เลื่อนได้เมื่อตำแหน่งว่าง (สุ่ม) */
  unique?: boolean;
  /** ราชทินนามของขั้นนี้ — ไม่มี = ใช้ names ของกรม; ชื่อเดิมอยู่ในรายการของขั้นถัดไป → ใช้ชื่อเดิมต่อ */
  names?: string[];
  loreRefs?: string[];
}

export interface DepartmentDef {
  id: string;
  label: { th: string };
  loreRefs?: string[];
  /** ต้องมีคุณสมบัตินี้ถึงเลือกกรมนี้ได้ตอนพ้นมหาดเล็ก (เช่น อ่านออกเขียนได้) */
  requires?: Condition[];
  /** สายวิชาที่ช่วยให้เลื่อนยศในกรมนี้ (career.skillFavorPerTier) — ไม่ระบุ = diplomacy; จับคู่เองของเกม ไม่ใช่ข้อมูลประวัติศาสตร์ */
  skillTrack?: SkillTrackId;
  /** ขั้น 0 = มหาดเล็ก (เหมือนกันทุกกรม — ยังไม่สังกัดกรม) */
  posts: OfficePostDef[];
  /** ราชทินนามของหมื่น/ขุนในกรมที่ใช้ชุดเดียวกันทั้งสองระดับ (กรมกองกระเวน) */
  names: string[];
}

export interface OfficesDef {
  /** กรมแรกเป็นค่าตั้งต้นของเซฟเก่าที่ยังไม่มี office.deptId */
  departments: DepartmentDef[];
}

/** งานบ้านขั้นหนึ่ง — ไล่ตามทักษะและอายุ (lore: kinship.child_chores_by_strength) */
export interface ChoreTaskDef {
  id: string;
  /** tag ป้ายชื่องาน (task:*) — ใช้แสดงในข้อความ */
  tag: TagId;
  minSkill: number;
  minAge: number;
  gain: number;
  /** event เฉพาะของขั้นนี้ (เช่นหั่นผัก = จับมีด อาจโดนบาด) แทน chore.learn */
  event?: EventDefId;
  /** บุญที่ได้เมื่อหัดขั้นนี้ (ใส่บาตร) */
  merit?: number;
}

export interface ChoreDomainDef {
  id: string;
  tag: TagId;
  skill: string;
  /** โอกาสที่ถูกเรียกไปช่วยงานหมวดนี้ ตามเพศ */
  weight: { f: number; m: number };
  /** แรงคาดหวังตามเพศ: สูง = ปฏิเสธยาก และคนว่านอนสอนง่ายเข้าไปช่วยเอง */
  expect: { f: number; m: number };
  tasks: ChoreTaskDef[];
  /** ทำซ้ำหลังหัดครบแล้วได้บุญทีละเท่านี้ (งานบุญ) */
  practiceMerit?: number;
  loreRefs?: string[];
}

export interface ChoresDef {
  domains: ChoreDomainDef[];
  skillLabels: Record<string, string>;
}

/** บ้านของคนนอกตระกูล — อาชีพกำหนดฐานะและทักษะที่ได้เมื่อไปช่วยงาน */
export interface LifeGoal {
  kind: 'trade' | 'school' | 'shop';
  trade?: string;
  childId?: CharacterId;
  startDay: Day;
  dueDay: Day;
  /** โอกาสที่เพิ่มจากการทุ่มระหว่างทาง */
  push: number;
  /** ขอเวลาเพิ่มไปแล้วครั้งหนึ่ง */
  asked?: true;
}

export interface TradeDef {
  id: string;
  label: { th: string };
  estate: Estate;
  skill: string;
  weight: number;
  /** ทำเป็นอาชีพของผู้เล่นได้ (systems/livelihood.ts) — rice: ปลูกข้าวเอง / ซื้อข้าวกิน / ค้าข้ามเมือง ใช้คิดผลของราคาข้าว */
  work?: { yearly: number; minSkill: number; rice: 'grows' | 'buys' | 'trades'; sex?: 'm' | 'f' };
}

// ============================================================================
// History (Anti-snowball shocks)
// ============================================================================

/**
 * การเกณฑ์ทัพของเรือนผู้เล่นในศึกหนึ่ง — mode ตั้งเมื่อหมายเกณฑ์มาถึงและผู้เล่นตัดสินใจแล้ว (ไม่มี mode = เรือนนี้ไม่ได้ถูกเกณฑ์ → คนในเรือนยังเสี่ยงตามสุ่มเดิม)
 *  self = ผู้เล่นไปเอง · send = ส่งญาติชาย (soldier) · servant = ส่งบ่าวชาย · pay = จ่ายเงินแทน · dodge = หลบ
 */
/** หมายฝีพายขบวนเรือหลวงของปีหนึ่ง (docs/design-barge-procession.md) */
export interface BargeState {
  year: number;
  mode?: 'self' | 'send' | 'pay' | 'dodge';
  rower?: CharacterId;
}

export interface JunkState {
  year: number;
  action: 'big' | 'small' | 'guarantee';
  stake: number;
  /** ชื่อคนที่ลงหุ้น — ผลมาถึงตอนผู้สืบรับช่วงแล้วก็ยังบอกถูกคน; เซฟเก่าไม่มี */
  by?: string;
}

export interface CampaignState {
  mode?: 'self' | 'send' | 'servant' | 'pay' | 'dodge';
  soldier?: CharacterId;
  conduct?: 'front' | 'orders' | 'fallback';
  /** ตุนข้าวไว้ก่อนข้าวแพง (event ข่าวศึก) */
  stocked?: boolean;
}

/** วันที่ (นับจาก 1 ม.ค. = 0) ของปีหนึ่ง ที่ผู้เล่นอายุถึง minAge จะได้ event นี้ — ไม่ซ้ำเพราะวันตรงครั้งเดียวต่อปี */
export interface HistoryEventSchedule {
  year: number;
  day: number;
  /** event ที่ส่งให้ผู้เล่น — ไม่ใส่ได้ถ้ามี resolve */
  event?: EventDefId;
  /** สรุปผลศึกที่ผู้เล่นถูกเกณฑ์ไว้ (คีย์ใน meta.campaigns เช่น nine_armies) — ไม่ต้องมีผู้เล่นมีชีวิต (systems/campaign.ts) */
  resolve?: string;
  minAge?: number;
  /** 'capital' = เกิดในเมืองหลวง — เรือนที่อยู่เมืองอื่นได้แค่ข่าว (awayNews) ไม่ได้ event */
  place?: 'capital';
  awayNews?: string;
  /** งานใหญ่ที่คนต่างเมืองเลือกเดินทางไปดูได้ (event visit.capital) — awayNews เป็นเนื้อข่าวในเรื่องนั้น */
  travel?: true;
}

/** เหตุการณ์ในสำรับเรื่องสมมติหลัง 2489 (rules.json › fiction.deck) — เหมือน HistoricalEvent แต่ไม่ผูกปี และมีบรรทัดเล่าเรื่อง */
export type FictionEntry = Omit<HistoricalEvent, 'year'> & { note?: string };

export interface FictionRules {
  /** ปีแรกที่เข้าสู่ยุคสมมติ */
  startYear: number;
  /** จั่วเหตุการณ์ทุกกี่ปี (สุ่มในช่วงนี้) */
  gap: [number, number];
  deck: FictionEntry[];
}

export interface HistoricalEvent {
  tag: TagId;
  year: number;
  /** boon = ปีดี (ทรัพย์เพิ่ม ใจเบาลง) — มีเฉพาะเหตุการณ์สมมติหลัง 2489 */
  kind: 'war' | 'plague' | 'succession' | 'famine' | 'boon';
  /** วันของปีที่ shock ลง (นับจาก 1 ม.ค. = 0; ไม่ระบุ = 1 ม.ค.) — ให้ event ที่นัดไว้ก่อนวันนั้นได้ตัดสินใจก่อน (เช่น เลือกข้างตอนผลัดแผ่นดิน 2325) */
  day?: number;
  /** กี่ปีที่ป้าย "สภาวะบ้านเมือง" ค้างบน UI นับจาก year (ไม่ระบุ = 1 ปี) — ไม่มีผลต่อ shock */
  lasts?: number;
  /** โรคที่ลามจากเมืองนี้ไปตามแผนที่ (systems/epidemic.ts) เริ่มวันที่ day — แทนการลงพร้อมกันทั้งแผ่นดิน; ใช้แค่ความเสี่ยงตายของ shock (ไม่ใช้ wealthLoss) */
  spread?: { from: PlaceId };
  shock: {
    /** สัดส่วนทรัพย์ที่ไม่ได้ซ่อนซึ่งสูญเสีย */
    wealthLoss: [Unit, Unit];
    deathRisk: Unit;
    /** ความเสี่ยงตายแยกเพศ (แทน deathRisk) — อหิวาต์ 2363 ผู้หญิงตายมากกว่า */
    deathRiskBySex?: { m: Unit; f: Unit };
    /** ความเสี่ยงถูกกวาดต้อนไปเป็นเชลย (ทอยหลังทอยตายรอบเดียวกัน) — ผู้ถูกกวาดต้อนหายจากเกมด้วย deathCause history:captive_after_fall (เสียกรุง 2310) */
    captureRisk?: Unit;
    /** โรคระบาด/ข้าวยาก: ตายได้ทุกคนในฉาก (คนนอกด้วย) ไม่ใช่แค่คนในตระกูล */
    everyone?: boolean;
    /** ฝักฝ่ายที่โดนริบราชบาดาล */
    purgeFactions?: string[];
    /** ตระกูลในฝักฝ่ายนั้นโดนจริงด้วยโอกาสนี้ (ไม่ระบุ = ทุกตระกูล) — การกวาดล้างจริงมักแคบกว่าทั้งฝ่าย */
    purgeChance?: Unit;
    /** ความเสี่ยงตายเฉพาะคนอายุช่วงนี้ (ศึก: ชายในวัยถูกเกณฑ์) — ไม่ระบุ = ทุกวัย */
    ages?: [number, number];
    /** ราชสำนักล่ม — ทุกคนที่มีตำแหน่งราชการหมดตำแหน่ง (เสียกรุง 2310) */
    endsOffices?: boolean;
  };
}

// ============================================================================
// Balance (ทุกค่าปรับใน JSON ได้)
// ============================================================================

export interface Balance {
  /** เรื่องในเรือน (systems/homelife.ts) — ราชการของผัว สอนลูก วิชาของญาติ รอยร้าวในเรือน ตัวเลขของเกม */
  livelihood: {
    price: Partial<Record<HistoricalEvent['kind'], number>>; swing: Unit; townSwing: Unit; foodShare: Unit; famineHarvest: Unit;
    craftDrop: number; tradeSpread: number; practice: number; practiceCap: number; minAge: number;
    schoolLiteracy: number; goalSkillBonus: number; shopReturn: number; push: Unit; setbackChance: Unit; newsMaxDays: number;
    goals: Record<LifeGoal['kind'], { years: number; cost: number; odds: Unit; perSkill: number }>;
  };
  homelife: {
    husbandFavor: number; husbandDutyChance: Unit; inlawChance: Unit;
    kinSkillAges: [number, number]; kinSkillGain: number; kinSkillCap: [number, number];
    parentGain: number; teachMin: number; teachAges: [number, number]; teachEveryYears: number; teachChance: Unit; teachGain: number; manualCap: number;
  };
  epochYear: number;
  /** เลี้ยงและส่งเสริมลูกหลาน (systems/raising.ts, sonCareer.ts, promise.ts) — ตัวเลขทั้งหมดเป็นของเกม */
  raising: {
    minGuardianAge: number; ages: [number, number]; years: number;
    /** เริ่มมาไม่ถึงเท่านี้ในวันขึ้นปีใหม่ ยังไม่นับเป็นปี */
    minDays: number; keepNotes: number;
    skill: { cost: number; gain: number; halfFrom: number; teacherMin: number; teacherLead: number; pupils: number; poor: Unit; affection: number; aptitude: number; heavy: number; fit: [number, number] };
    second: { gain: number; ages: [number, number]; cap: number };
    habit: { gain: number; olderFrom: number; older: number; same: number; opposite: number; poor: Unit; maxShift: number; range: [number, number]; firmHurt: number };
    temple: { ages: [number, number]; years: number; cost: number; literacy: number };
    palace: { ages: [number, number]; leaveAge: number; period: [number, number]; entryCost: number; cost: number; craft: number; literacy: number; prestige: number; sinsot: number; missHome: number; wealth: number; feastCost: number };
    refuse: { base: number; affection: number; agree: number; heavy: number; recent: number; recentYears: number; fear: number; still: number; bow: number; mother: number; choose: number; orderAt: number; refuseAt: number };
    order: { affection: number; awe: number; stress: number; poor: Unit };
    office: { pageAges: [number, number]; deptAges: [number, number]; page: Unit; dept: Unit; mine: Unit; patron: Unit; /** [ตำลึง, โอกาสที่เพิ่ม] */ gifts: Array<[number, number]>; per10: number; skillMax: number; skillBase: number; cap: Unit; retryYears: number; /** ส่วนของรายได้ที่ลูกเหลือเก็บต่อปี */ keep: Unit; atOnce: number; pageYears: number; deptAge: number; promote: Unit; habit: [number, number]; offence: Unit; prestige: number };
    promise: { minAge: number; gap: number; candidates: number; offerDays: number; minDays: number; retryDays: number; delayDays: number; maxDelays: number; breakPrestige: number };
  };
  /** บารมีจากญาติ (systems/prestige.ts): perYear ตามขั้นตำแหน่ง · near [ใกล้, กลาง, ห่าง] · luang = ญาติขึ้นขั้น 3 ได้ครั้งละคน */
  kinPrestige: { perYear: number[]; near: [number, number, number]; top: number; cap: number; halfAbove: number; removed: number; trial: number; lossCap: number; recent: number; /** ปีที่ญาติคนเดียวให้ถึงเท่านี้ บันทึกบอกชื่อ */ tell: number; luang: { skill: number; years: number; clean: number; chance: Unit }; trialChance: Unit };
  /** แต้มวิชา (systems/skillxp.ts): แต้มแรกของสาย แต้มถัดไปแพงขึ้นทีละ pointStep · practice = ความชำนาญจากการกระทำที่ตรงสาย */
  skills: { firstPoint: number; pointStep: number; practiceShare: number; practiceYearCap: number; practiceAct: number };
  trauma: {
    memoryThreshold: Unit;
    formativeThreshold: Unit;
    traitThreshold: Unit;
    secondTraitThreshold: Unit;
    causalWeight: Record<PerceptRole, number>;
    maxGeneralizeSteps: number;
    comfortFactor: Unit;
    /** โอกาสที่ปม "เพี้ยน" (โทษสิ่งที่ไม่ใช่ต้นเหตุ เช่น ฟักทอง) จะฝังจริง — ที่เหลือฝังกับต้นเหตุจริงแทน */
    misattributionKeep: Unit;
  };
  will: {
    strainAt: Unit;
    lockAt: Unit;
    /** ความเครียดที่เพิ่มต่อแรงต้าน 1.0 เมื่อฝืนใจเลือก */
    stressPerResist: number;
  };
  /** ญาติตอนเริ่มเกมและวิชาของคนที่ไม่ได้เล่น (systems/origin.ts, kinfolk.ts, learned.ts) — ทั้งหมดเป็นตัวเลขของเกม */
  kinfolk: {
    /** พี่น้องพ่อแม่ที่ยังอยู่ไม่เกินกี่คนต่อฝ่าย และแต่งก่อนพ่อ/แม่เกิดได้มากสุดกี่ปี */
    maxSiblings: number; earlyYears: number;
    distance: Record<Distance, number>;
    visits: Record<Distance, Record<Visits, number>>;
    /** ความผูกพันตั้งต้นตามความใกล้ (0..1) แล้วบวกตามการไปมาหาสู่ */
    sibling: number;
    grand: Record<'home' | Distance, number>;
    uncle: Record<'home' | Distance, number>;
    visitBond: Record<Visits, number>;
    /** ความผูกพันในเรือน: สุ่ม ±spread และโน้มตามนิสัยพ่อแม่ · ต่ำกว่า distantAt = ห่างเหิน · easyBelow = พ่อแม่ไม่ค่อยกังวล */
    warmth: { spread: number; fromNature: number; distantAt: number; easyBelow: number };
    /** นิสัยลูกโน้มตามแบบบ้าน คูณด้วย 0..leanMax */
    lean: Record<Manner, Partial<Record<keyof Personality, number>>>; leanMax: number;
    visitLineChance: number;
    /** วิชาของคนที่ไม่ได้เล่น: ทักษะต้องถึงเท่าไรจึงได้วิชาที่ 1, 2, 3 · โอกาสต่อปี · อายุต่ำสุด · แถวลึกสุดในผัง */
    learnAt: number[]; learnChance: number; learnAges: [number, number]; learnTier: number;
    /** คนที่เข้าฉากมาตอนโตแล้ว: อายุเท่านี้ได้วิชาที่ 1, 2 มาก่อนแล้ว */
    knewAt: number[];
    /** คนใกล้ชิดที่รู้วิชาสายนั้นช่วยแนะ: ผู้เล่นฝึกเร็วขึ้นเท่าไร */
    guide: number; guideOpinion: number; guideFriend: Unit;
    /** ลูกทำผิด (family.child_wrong) */
    wrongChance: Unit; wrongAges: [number, number];
  };
  bond: {
    /** ค่าเริ่มต้นของลูกต่อพ่อแม่ — awe = aweBase + aweFromHarshness × (1 − agreeableness ของพ่อแม่) */
    affection: Signed;
    aweBase: Unit;
    aweFromHarshness: Unit;
  };
  /** ตัวคูณโอกาสตายจากโรคระบาดของคนในเรือนผู้เล่น ตามที่เตรียมตัว (ของเกม ไม่ใช่ข้อมูลประวัติศาสตร์) */
  plague: {
    /** flee = หนีแบบไม่เลือกเมือง (เซฟเก่า), refuge = หนีไปเมืองที่เลือก */
    deathMult: Record<'flee' | 'refuge' | 'home' | 'merit', Unit>;
    /** โรคที่ลามตามแผนที่ (systems/epidemic.ts) — ทุกค่าเป็นของเกม ปรับให้ถึงกรุงราว 15 วันหลังเริ่ม */
    spread: {
      /** คนป่วยหนึ่งคนแพร่ต่อกี่คนในเมืองที่ยังไม่มีใครเคยเป็น */
      r0: number;
      infectiousDays: number;
      /** แรงลามข้ามเมืองต่อวัน (คูณขนาดเมืองต้นทาง หารด้วยวันเดินทาง) */
      coupling: number;
      /** สัดส่วนคนป่วยในเมืองแรกวันที่เริ่ม */
      seed: Unit;
      /** ติดไปเท่านี้ของเมืองแล้วถือว่า "โรคลง" (ขึ้นข่าว) / คนป่วยเหลือน้อยกว่านี้ถือว่าซา */
      arrivalShare: Unit;
      overShare: Unit;
      /** ส่วนของยอดตายต่อวันที่ถือว่า "เบาบางแล้ว" — คนที่หนีไปพากันกลับ */
      calmShare: Unit;
    };
  };
  /** การเดินทางและเส้นทาง (systems/travel.ts) — ตัวเลขของเกมทั้งหมด */
  travel: {
    /** โอกาสติดโรคต่อเมืองที่มีโรคซึ่งผ่านไป */
    contagion: Unit;
    /** วันที่ยอมเสียเพื่อเลี่ยงความเสี่ยง 1.0 */
    riskWeight: number;
    /** ทางอ้อมนานเกินกี่เท่าของทางเร็วสุดแล้วไม่เสนอ */
    detourMax: number;
    /** ใช้ช่วงทางร่วมกับทางอื่นเกินสัดส่วนนี้ = นับเป็นทางเดียวกัน */
    overlapMax: Unit;
    /** ตำลึงที่เสียเมื่อถูกปล้น */
    robbed: number;
    drownDeath: Unit;
    diseaseDeath: Unit;
    /** ไปถึงภายในกี่วันจึงนับว่าทันเฝ้าไข้ */
    soonDays: number;
    visitCostPerDay: number;
    /** ค่าหนีโรคทั้งเรือน: ฐาน + ต่อวันเดินทาง */
    fleeCost: [number, number];
    /** โอกาสที่คู่ที่เกมจัดให้ลูกชายมีบ้านอยู่ต่างเมือง */
    awayInLawChance: Unit;
    /** โอกาสต่อปีที่ลูกหรือพี่น้องซึ่งอยู่ต่างเมืองล้มป่วยแล้วส่งข่าวมา */
    kinIllnessChance: Unit;
    pace: Record<'night' | 'plain' | 'rest', { days: number; risk: number }>;
  };
  wound: {
    infection: Record<WoundKind, Unit>;
    scarChance: Record<WoundKind, Unit>;
    healDaysBase: number;
    healDaysPerSeverity: number;
    rainySeason: [number, number]; // วันที่เท่าไรของปีสุริยคติ (0 = 1 ม.ค.)
    festerLossChance: Unit;
    /** แผลหนองเน่า (festering) ของผู้เล่น: โอกาสตายพื้นฐาน × (0.5 + ความรุนแรง) × (1 − festerDeathTreatCut × คุณภาพการรักษา) — เฉพาะผู้เล่น (docs/design-choice-risk.md 1d) */
    festerDeathChance: Unit;
    /** แผลของผู้เล่นที่รุนแรงต่ำกว่านี้คนในเรือนพอกยาให้เอง (คุณภาพ lightCareQuality) ไม่ถาม และไม่ถึงตาย */
    lightBelow: Unit;
    lightCareQuality: Unit;
    festerDeathTreatCut: Unit;
  };
  social: {
    ruleThreshold: Unit;
    transmitBase: Unit;
    ruleTransmitBase: Unit;
    targetDriftChance: Unit;
    kindMutateChance: Unit;
    susceptibleAge: [number, number];
    /** ผู้ใหญ่ขู่เด็กด้วยผี (lore: psyche.frightening_children_with_ghosts) */
    ghostScareBase: Unit;
    ghostScareMaxAge: number;
  };
  legend: {
    baseDrift: number;
    writtenRecordDamp: Unit;
    maxOpsPerGeneration: number;
    /** ต่อปี: โอกาสที่ญาติซึ่งทันเห็นเรื่องจริงจะเล่าให้ผู้เล่นฟัง (ความลับตำนานแตก) */
    truthChance: Unit;
    /** ตำนานต้องคลาดจากความจริงอย่างน้อยเท่านี้ถึงจะเป็น "ความลับ" */
    truthMinDivergence: Unit;
  };
  inheritance: {
    shareByParentage: Record<Parentage, number>;
    /** น้ำหนักของญาติเมื่อผู้ตายไม่มีบุตรที่ยังมีชีวิต (lore: social.inheritance_kin_shares, social.estate_without_heirs) */
    kinShares: Record<KinRelation, number>;
    mainHeirBonus: number;
    funeralCostRate: Record<Estate, Unit>;
    funeralPrestigePerTamlueng: number;
    /** ตายจากการกระทำกล้าที่ผู้เล่นเลือกเอง (จมน้ำตอนช่วยคน ถูกฟันตอนนำจับโจร) → ตระกูลได้บารมีเพิ่มตอนส่งต่อ (docs/design-choice-risk.md ข้อ 5) */
    heroicDeathCauses: TagId[];
    heroicDeathPrestige: number;
    prestigeDecay: Unit;
    relationCarry: Partial<Record<RelationKind, Unit>>;
    tabooMinYears: number;
    tabooDecay: Unit;
    tabooForgetBelow: Unit;
    tabooMutateChance: Unit;
  };
  /**
   * ความเสี่ยงตายรายปีตามอายุ (systems/mortality.ts) — ทอยทุก 1 ม.ค. ด้วยอายุของปีที่เพิ่งผ่านไป
   * ทิศทางจาก lore หมวด health; ตัวเลขเป็นของเกม ปรับให้ตารางชีพใน sim:check อยู่ในเป้า
   */
  mortality: {
    /** ขวบปีแรก (lore: health.children_dying_young — ทะเบียนทศวรรษ 2470 ทารกตายราว 1 ใน 4–3) */
    infant: Unit;
    /** อายุ 1–4 ต่อปี */
    young: Unit;
    /** อายุ 5–14 ต่อปี */
    child: Unit;
    /** อายุ 15 ถึง oldFrom ต่อปี: ไข้ โรคบิด (lore: health.longevity_old_age) */
    adult: Unit;
    /** ตั้งแต่อายุนี้ความเสี่ยงเพิ่มเท่าตัวทุก oldDoublingYears ปี เริ่มจาก oldBase */
    oldFrom: number;
    oldBase: Unit;
    oldDoublingYears: number;
    /** เพดานความเสี่ยงฐานต่อปีของวัยชรา — ไม่ให้ชน 100% จนไม่มีใครอายุถึงร้อย */
    oldMax: Unit;
    /** วิชา/มรดกที่ช่วยให้อายุยืนมีน้ำหนักเพิ่มตั้งแต่อายุ oldShieldFrom จนเต็ม (ยกกำลัง oldShieldPower) ที่ oldShieldFull */
    oldShieldFrom: number;
    oldShieldFull: number;
    oldShieldPower: number;
    /** ตั้งแต่อายุ centuryFrom ความเสี่ยงตายต่อปีไม่ต่ำกว่า centuryBase + centuryStep × (อายุ − centuryFrom) ไม่ว่ามีวิชา มรดก หรือตัวคูณใด (ตัวเลขของเกม) */
    centuryFrom: number;
    centuryBase: Unit;
    centuryStep: Unit;
    /** ตัวคูณลูกเต๋ารายปีของผู้เล่นอายุ 15 ขึ้นไป — ชดเชยความเสี่ยงที่ผูกกับตัวเลือก (docs/design-choice-risk.md ข้อ 5); 1 = ไม่ปรับ */
    playerAdultScale: number;
    /** ผู้เล่นที่ป่วยหนัก (illYear) ในปีที่ผ่านไป: ตัวคูณความเสี่ยงตายรายปี */
    illMult: number;
    /** ผู้เล่นอายุ 15–59 ที่ทอยตายด้วยไข้: ตายด้วยลูกเต๋าล้วนที่ความเสี่ยง × d และกลายเป็น event ไข้หนัก (body.grave_illness) ที่ความเสี่ยง × 2(1−d) เพราะวิธีรักษาตายเฉลี่ยครึ่งหนึ่ง (0.3/0.5/0.7) — ตายรวมของผู้เล่นสุ่มจึงคงเดิมทุกค่า d (docs/design-choice-risk.md) */
    graveIllnessDiceShare: Unit;
    /** อายุตั้งแต่นี้ขึ้นไปนับว่าตายเพราะชรา (ต่ำกว่านี้ = ป่วยตาย) */
    oldAgeCause: number;
    /**
     * ไข้ทรพิษ (lore: health.smallpox_endemic): ระบาดหนักปีละกี่ส่วน; ปีนั้นเด็กอายุต่ำกว่า 15 ที่ยังไม่เคยเป็นติดเท่าไร
     * ติดแล้วตายเท่าไร รอดแล้วมีรอยบนหน้าเท่าไร — รอดแล้วไม่เป็นซ้ำ; ตัวเลขเป็นของเกม
     */
    smallpoxYearChance: Unit;
    smallpoxAttack: Unit;
    smallpoxFatality: Unit;
    smallpoxScarChance: Unit;
  };
  /**
   * ร่างกายแต่กำเนิด (Character.constitution) — ตัวเลขเป็นของเกม ไม่มีหลักฐานสมัยนั้น
   * ลูก = inherit × ค่าเฉลี่ยพ่อแม่ + ส่วนสุ่ม (ปรับให้ทั้งประชากรยังกระจาย 0 ± 1 ทุกรุ่น ไม่แข็งแรงขึ้นเรื่อยๆ)
   */
  constitution: {
    inherit: number;
    /** ความเสี่ยงตาย × e^(−riskPerSD × ค่า) หารค่าเฉลี่ยของตัวคูณ → อัตราตายรวมของเด็กแรกเกิดเท่าเดิม */
    riskPerSD: number;
    /** โอกาสตั้งครรภ์ × e^(fecundPerSD × ค่าเฉลี่ยของคู่) */
    fecundPerSD: number;
    /** คำชาวบ้านเรื่องร่างกาย/ลูกของบ้านนั้น ขึ้นเมื่อค่าห่างจากกลางเกินนี้ */
    talkAt: number;
    /** ลูกผู้เล่นที่ค่าต่ำกว่านี้ ถูกทักว่าเลี้ยงยากเมื่ออายุ hardToRaiseAge */
    hardToRaiseBelow: number;
    hardToRaiseAge: number;
  };
  world: {
    eventsPerYear: number;
    /** น้ำหนักของ event คูณค่านี้ทุกครั้งที่เคยเกิดกับคนนี้ในบันทึก (กันเรื่องเดิมวนซ้ำ) */
    repeatDamp: Unit;
    /**
     * ช่วงอายุออกเรือนตามเพศ — แต่ละปีในช่วงมีโอกาสเท่ากัน (lore: kinship.marry_young_1680s)
     * ตัวเลขเป็นของเกม: ลา ลูแบร์บอกแค่ว่าแต่งกันอายุน้อยมาก
     */
    marriageAge: { f: [number, number]; m: [number, number] };
    /** ส่วนที่ครบช่วงอายุแล้วไม่ออกเรือนเลยตลอดชีวิต */
    neverMarryChance: Unit;
    /**
     * การมีบุตร (lore: health.population_stationary): ให้นมลูก 2–3 ปีจึงเว้นอย่างน้อย minGapYears หลังลูกคนก่อน
     * แล้วมีโอกาสปีละ yearlyChance จนแม่อายุ maxMotherAge — ตัวเลขเป็นของเกม ตั้งให้แต่ละรุ่นราวคงที่เมื่อรวมเด็กตาย
     */
    /** dueDays: ตั้งครรภ์ตอนต้นปีแล้วคลอดหลังจากนั้นกี่วัน (สุ่มในช่วงนี้) */
    births: { minGapYears: number; yearlyChance: Unit; maxMotherAge: number; dueDays: [number, number] };
    /** แม่ตายตอนคลอดต่อการคลอดหนึ่งครั้ง (lore: health.childbirth_deaths — ไม่มีอัตราในเอกสาร ตัวเลขเป็นของเกม) */
    childbirthDeathRisk: Unit;
    /** โอกาสที่ลูกของผู้เล่นพาหลานมาให้ผู้เล่นตั้งชื่อ */
    grandchildNamingChance: Unit;
    /** อยู่บ้านพ่อแม่ (ฝ่ายหญิงหรือฝ่ายชาย) กี่ปีก่อนแยกเรือน (lore: kinship.uxorilocal_then_neolocal_1680s) */
    stayYears: [number, number];
    /** โอกาสที่ลูกชายพาภรรยามาอยู่บ้านพ่อแม่ตัวเอง แทนไปอยู่บ้านฝ่ายหญิง (lore: kinship.residence_mixed_census) */
    patrilocalChance: Unit;
    /** เด็กชายไปเป็นเณรเรียนหนังสือที่วัด (lore: ritual.novice_schooling_1680s) */
    noviceAge: number;
    noviceChance: Unit;
    /** อยู่วัดกี่ปีก่อนสึก — lore ไม่บอกระยะเวลา ตัวเลขของเกม */
    noviceYears: number;
    noviceLiteracy: number;
  };
  /** งานบ้านของเด็ก — ตัวเลขเป็นของเกม */
  chores: {
    ageRange: [number, number];
    /** ต่อปี: ครั้งที่ถูกเรียกไปช่วยงาน */
    sessionsPerYear: number;
    /** แนวโน้มนิสัยถึงค่านี้ → ทำเองโดยไม่ถามผู้เล่น / ต่ำกว่า autoNoAt → ไม่สนใจและไม่มีใครบังคับ */
    autoYesAt: number;
    autoNoAt: number;
    /** ไม่ยอมช่วยแล้วกี่ปีจึงถูกเรียกอีก */
    askAgainYears: number;
    /** ทำงานที่หัดได้แล้วซ้ำ — ทักษะเพิ่มทีละเท่านี้ (เงียบ ไม่ขึ้น log) */
    practiceGain: number;
    /** วัยรุ่นที่ยังไม่มีคู่ ไปเที่ยวพายเรือเก็บดอกบัวเอง — ช่วงอายุ และครั้งต่อปี */
    outingAge: [number, number];
    outingsPerYear: number;
  };
  /**
   * งานบุญ/งานประจำปีของผู้เล่น — เดือนและวันพระตามปฏิทินจันทรคติ (core/calendar.ts)
   * (lore: ritual.holy_days_1680s, ritual.temple_festival_1680s, ritual.floating_lanterns_1680s, ritual.fifth_month_bathing_1680s)
   */
  /**
   * ลงหุ้นสำเภา (systems/junk.ts, lore social.junk_venture_options — invented): ช่วงปี years, ชวนวันที่ offerDay ของปี (โอกาส offerChance)
   * ผลวันที่ resolveDay ของปีถัดไป: loss = เสียหายหมด, even = เท่าทุน, ที่เหลือ = กำไร × profitMult · stake = ทุนต่อหุ้น
   * ค้ำประกัน: ได้ค่าค้ำทันที (ในตัวเลือก) ถ้าเรือเสียหายต้องเสีย guaranteeFine และหนักใจ guaranteeStress
   */
  junk: {
    years: [number, number]; offerDay: number; offerChance: Unit; minAge: number; resolveDay: number;
    stake: { big: number; small: number }; loss: Unit; even: Unit; profitMult: number;
    guaranteeFine: number; guaranteeStress: Unit;
  };
  /** ขบวนเรือหลวงเดือน 12 (docs/design-barge-procession.md) — ตัวเลขทุกตัวเป็นของเกม */
  barge: {
    /** หมายฝีพายมาวันแรม levyDay ค่ำ เดือน levyMonth · ขบวนวันขึ้น day ค่ำ เดือน month */
    levyMonth: number;
    levyDay: number;
    month: number;
    day: number;
    levyAge: [number, number];
    levyChance: number;
    watchMinAge: number;
    watchChance: number;
  };
  festivals: {
    minAge: number;
    /** ต่อปี: วันพระที่ขึ้นเป็น event (จากวันเพ็ญและวันดับราว 25 วัน) */
    holyDaysPerYear: number;
    templeFairsPerYear: number;
    /** งานวัดเฉพาะหน้าแล้ง: เดือนจันทรคติแรก..สุดท้าย (1 = เดือนอ้าย) */
    fairMonths: [number, number];
    lanternMonth: number;
    lanternChance: number;
    bathingMonth: number;
    bathingChance: number;
    /** ช่วงอายุที่อาจมีคนต่างเพศที่ยังไม่มีคู่ในงาน (แอบมอง ชวนไปลอยโคม) */
    peerAge: [number, number];
    /** เลือกแบบเดิมติดกันกี่ครั้งจึงเป็นนิสัย แล้วทำเองไปกี่ปีก่อนถามใหม่ */
    habitStreak: number;
    habitYears: number;
    /** งานประจำปีที่ไม่มีอะไรต่างจากคราวก่อน: ถามใหม่ทุกกี่ปี และเมื่อมีคนให้แอบมองเว้นกี่ปี */
    routineYears: number;
    strangerYears: number;
    /** วันพระที่ผ่านเงื่อนไขสายเรื่องวัดแล้ว มีโอกาสเท่านี้ที่จะเป็นวันที่พาไปไหว้ผู้ใหญ่ */
    elderGreetChance: Unit;
  };
  /** ราชการ — ตัวเลขทั้งหมดเป็นค่าของเกม (lore: social.officers_no_salary_1680s, social.court_punishments_1680s) */
  /** เมียน้อยและการหย่า (lore: social.wife_categories, kinship.inheritance_divorce_1680s) — ตัวเลขเป็นของเกม */
  /** เมนูตัวละคร (systems/interactions.ts) — ค่าของเกม */
  interactions: {
    giftCost: number; giftDays: number; giftGratitude: number;
    visitDays: number; visitAffection: number; visitJealousy: number; favoredBirthFactor: number;
    minorWifeFamiliarity: Unit; slaveConcubineHurt: number; /** ฐานะต่างกันเกินนี้เมียหลวงกีดกันบ่อยขึ้น จนเต็ม jealousySlaveFactor เมื่อต่างอีกเท่านี้ */ jealousyGap: number; jealousyGapFull: number;
    /** ต่อปี: โอกาสที่เมียหลวงกีดกันเมียน้อย (คูณเพิ่มถ้าเมียน้อยเป็นทาส) */
    jealousyChance: Unit; jealousySlaveFactor: number;
    /** ไปค้างเรือนเมียที่ความรักต่อผู้เล่นต่ำกว่านี้ (0..1) → ขึ้น event เมียน้อยใจ */
    visitColdAt: Unit;
    /** ฉากคืนแรกขึ้นได้เฉพาะเมื่อแต่งกับเมียคนนั้นมาไม่เกินกี่วัน */
    visitFirstDays: number;
  };
  /** ปุ่มหาคู่ (systems/matchmaking.ts) — ค่าของเกม */
  /** บ่าวไพร่ในเรือน (systems/servants.ts) — ค่าของเกม */
  /** คนในเรือนและการแยกเรือน (systems/branching.ts) — ตัวเลขทั้งหมดเป็นของเกม */
  household: {
    /** แยกปีละกี่ครอบครัว · เกินความจุมากกว่า packed เท่า: หนึ่งในกี่ส่วนของครอบครัวในเรือน · เกินกว่า leaveEarly คู่ใหม่ไม่รอครบกำหนด */
    perYear: number; packed: number; packedShare: number; leaveEarly: number;
    /** หัวเรือนถึงวัยนี้ต้องมีลูกหลานอยู่ดูแล · ญาติห่างไม่เกินกี่ขั้นที่กลับมาดูแล / รับเด็กไปเลี้ยง */
    elderAge: number; careDistance: number; orphanDistance: number; careBond: number;
    /** เรือนที่ตั้งใหม่มีทาสมาด้วยได้ไม่เกินกี่คน — ไม่ได้มาตามเงินที่ถืออยู่ */
    startSlaves: number;
    /** หนักใจต่อปี = base + per × ส่วนที่เกิน ไม่เกิน max · oldStress = ของเซฟเก่าที่ล้นมาก่อน */
    stressBase: Unit; stressPer: number; stressMax: Unit; oldStress: Unit;
    /** โอกาสป่วยหนักต่อปี และตัวคูณความเสี่ยงตาย ตามส่วนที่เกิน */
    sickPer: number; sickMax: Unit; deathPer: number; deathMax: number;
    /** ผู้ใหญ่วัยทำงานเกิน handsFree คน ทุก handsPerPlot คนทำนาเองได้อีกแปลง ไม่เกิน handsMax */
    handsFree: number; handsPerPlot: number; handsMax: number;
    /** ปลูกเรือนให้: ฐาน (ตำลึง) + ค่าขยายถึงขนาดที่เลือก */
    buildCost: number; buildTierMax: number; buildBond: number; buildBondTier: number; landBond: number; buildGratitude: number; buildPrestige: number[];
    giveLandMax: number; keepLand: number;
    stayYears: number; stayBond: Unit; stayAgainHurt: number; sendHurt: number; waitHurt: number; waitYears: number;
    visitCost: number; visitBond: number; helpMax: number; helpShare: Unit; helpBelow: number; helpBond: Unit; helpHurt: number; helpYears: number;
    gatherEase: Unit; gatherMax: Unit; npcSpare: number; branchKeep: number;
    /** เหตุการณ์ทะเลาะเพราะเรือนแน่นและขอแยกเรือน: เว้นกี่ปี ต่อผู้เล่นไม่เกินกี่ครั้ง */
    eventYears: number; eventMax: number;
  };
  /** ตัวเรือน (systems/house.ts) — ตัวเลขของเกมทั้งหมด */
  house: {
    /** ความทรุดที่เพิ่มต่อปีตามแบบเรือน */
    wear: Record<HouseStyle, Unit>;
    styles: Record<HouseStyle, HouseStyleDef>;
    /** ใจหนักของผู้ใหญ่ในเรือนเมื่อปลูกเรือนแบบใหม่เสร็จและขนย้าย */
    buildStress: Unit;
    /** คนมองเรือน: ผู้เฒ่าถืออย่างเดิมถึงปีไหน · คนราชการนิยมแบบใหม่ตั้งแต่ปีไหน · เรือนเรามีเงินเท่าไรคนจนจึงเกรง · นิสัยมาก/น้อย */
    eyes: { elderUntil: number; officeFrom: number; richFrom: number; much: Unit; little: Unit };
    /** มูลค่า (ตำลึง): เรือนเครื่องผูก · เรือนไม้หลังแรก (ขั้นต่อไปบวกราคาขยาย) */
    hutValue: number; boardValue: number;
    /** ค่าซ่อม = มูลค่า × ความทรุดที่ซ่อม × repairRate · ลงแรงกันเองจ่ายส่วน materialShare */
    repairRate: Unit; materialShare: Unit;
    /** การดูแลประจำปี: รักษาไว้ที่ to · จ่าย price เท่า · ตามซ่อมของเก่าได้ปีละ catchUp · ห่างซ่อมใหญ่ปีหนึ่งรักษาได้แย่ลง slip */
    care: Record<HouseCare, { to: Unit; price: number; catchUp: Unit; slip: Unit }>;
    /** เริ่มทรุด / ทรุดมาก (ใจหนัก เสียหน้า) / บางห้องอยู่ไม่ได้ */
    bands: [Unit, Unit, Unit];
    wornStress: Unit; wornPrestige: number; unsafeRoom: number; unsafeFloor: number;
    /** ซ่อมใหญ่: จ้างแล้วเหลือ hireTo · ลงแรงกันเองลดได้ handsBy และเหนื่อยคนละ handsStress */
    hireTo: Unit; handsBy: Unit; handsStress: Unit;
    askAt: Unit; askEveryYears: number;
    /** หลังเสียเรือนหรือย้ายเมือง: ปีที่ผ่อนผัน · ราคาเมื่อปลูกบนที่เดิม · ที่ใหม่ปลูกได้ไม่เกินขั้น newTownTier ใน newTownYears ปี · ขายเรือนเดิมได้ส่วนเท่าไรของมูลค่า */
    shelterYears: number; returnRate: Unit; newTownTier: number; newTownYears: number; saleRate: Unit;
    elderFrom: number; elderEase: Unit;
    /** ย้ายใกล้ไม่เกินกี่วันเรือจึงขนไปได้ทุกหลัง และทรุดเพิ่มจากการรื้อประกอบเท่าไร */
    ferryDays: number; ferryWear: Unit;
    /** เรือนเครื่องผูก: ใจหนักต่อหน้าฝน · ถามซ้ำทุกกี่ปีเมื่อเงินพอปลูก */
    hutStress: Unit; hutAskYears: number;
    /** เรือนที่ปล่อยไว้: โอกาสหลังคาเปิดต่อปี = (ทรุด − bands[0]) × stormPer · ห่างกันอย่างน้อย stormEvery ปี · ทรุดเพิ่ม · ของเสียเป็นส่วนของมูลค่าเรือน */
    stormPer: number; stormEvery: number; stormWear: Unit; stormLoss: Unit;
    /** ดูแลอย่างดีและทรุดไม่เกิน keptTo: ใจคลายเร็วขึ้นกี่เท่า · ผู้ใหญ่อีกบ้านยอมง่ายขึ้น · เรือนเครื่องผูกหรือทรุดมากยอมยากขึ้น */
    keptTo: Unit; keptRest: number; keptMatch: Unit; poorMatch: Unit;
    sewing: { from: number; away: number; purse: number; yearly: number; stress: Unit };
  };
  servants: {
    estates: Estate[]; wealthPerSlave: number; maxSlaves: number; sakdinaPerPhrai: number; maxPhrai: number;
    /** ค่ากินอยู่ต่อคนในเรือนต่อปี ตามชนชั้นของหัวเรือน */
    memberUpkeep: Partial<Record<Estate, number>>;
    /** เงินที่ทาสหนึ่งคนหาได้ต่อปีเมื่อทำงานเต็มมือ · ของกำนัลจากไพร่ในสังกัดต่อคนต่อปี · ค่าไถ่ทาสใหม่ */
    slaveYield: number; phraiGift: number; slavePrice: number;
    /** ที่นา: คนในเรือนทำเองได้ homePlots แปลง ทาสที่สั่งทำนาทุก slavesPerPlot คนทำได้อีกแปลง ที่เหลือให้คนอื่นทำแล้วเรือนได้ส่วน shareRate ของผลผลิต */
    homePlots: number; slavesPerPlot: number; shareRate: Unit;
    /** โอกาสหนีต่อปีของทาสที่ใจกลางๆ · ใจทาสเข้าหาระดับของการดูแลปีละสัดส่วนนี้ */
    fleeBase: Unit; loyaltyDrift: Unit;
    /** ต่อทาสต่อปี: ค่าเลี้ยงดู ตัวคูณงาน โอกาสป่วยตาย ระดับใจที่เข้าหา บุญและบารมีที่ได้ */
    care: Record<SlaveCare, { cost: number; work: number; death: Unit; loyalty: Unit; merit: number; prestige: number }>;
  };
  matchmaking: { candidates: number; searchDays: number; sameEstateShare: Unit; maxWives: number };
  /** เส้นแบ่งของข้อเท็จจริงที่บทอ้าง (systems/facts.ts): อ่านออก (literacy) · เด็ก · คนแก่ · ท้องแก่/กลาง (วันที่เหลือ) — ของเกม */
  facts: { readsAt: number; childUnder: number; runsFrom: number; elderFrom: number; lateDays: number; midDays: number };
  /** บทสนทนา (systems/talk.ts) — ของเกม */
  talk: {
    /** เรื่องคุยยาวเรื่องใหม่ห่างกันอย่างน้อยกี่วัน (นัดที่ตกลงกันไว้ไม่นับ) */
    gapDays: number;
    /** คำตอบที่ใส่ once ไม่กลับมาภายในกี่ปี */
    repeatYears: number;
    /** จำเรื่องที่คุยได้กี่คน คนละกี่เรื่อง */
    people: number; topics: number;
    leaning: Record<'base' | 'familiar' | 'friend' | 'gratitude' | 'grudge' | 'agreeable' | 'bold' | 'estate' | 'refused' | 'speech', number>;
    /** ปฏิเสธไปแล้ว ท่าทียังห่างอยู่กี่ปี */
    refusedYears: number;
    /** จำเรื่องที่เขาอยากได้ → โอกาสเกี้ยวเพิ่ม */
    knowsWish: number;
    /** เขาบอกแล้วว่าไม่ขัดถ้าผู้ใหญ่ไปพูด → โอกาสเกี้ยวเพิ่ม */
    agreed: number;
    /** โอกาสต่อปีของเรื่องในบึง: คนโต คู่ผัวเมีย และเด็กโตกับเพื่อน */
    spousePerYear: number; friendsPerYear: number; spouseAgeMax: number; friendsAge: [number, number];
  };
  /** ฐานะของคนต่อคน (systems/standing.ts): คู่ [voice, away] ของแต่ละข้อเท็จจริง — ของเกม */
  standing: Record<'bound' | 'raised' | 'minor' | 'parent' | 'child' | 'estate' | 'office' | 'sharedChild' | 'kinHome' | 'noHome' | 'means', [number, number]> & { meansAt: number };
  /** เมียที่เคยเป็นทาสขอลาหรือหนี (systems/raisedWife.ts) — ของเกม */
  raisedWife: {
    chance: Unit; askYears: number; neglectYears: number; speakAt: Unit;
    smallChild: number; childKnows: number; childHurt: number; talkPrestige: number;
  };
  wives: {
    /** ผู้เล่นชายอายุช่วงนี้ที่มีเงินอย่างน้อย minWealth อาจมีคนเสนอเมียน้อย (ปีละ chance) */
    age: [number, number];
    minWealth: number;
    chance: Unit;
    /** อายุของหญิงที่ถูกเสนอ */
    wifeAge: [number, number];
    /** เมียที่ affection ต่อผู้เล่น ≤ divorceAt ขอแยกทาง (ปีละ divorceChance) */
    divorceAt: number;
    divorceChance: Unit;
    /** ส่วนของเงินผู้เล่นที่เมียได้ไปตอนหย่า (แทน "คืนสิน" เพราะเกมไม่ได้เก็บสินเดิมของเมีย) */
    wealthShare: Unit;
  };
  /** event วัยผู้ใหญ่/ชรา (systems/lifeEvents.ts) — ตัวเลขเป็นของเกม */
  /** ความหนักใจ (systems/stress.ts) — ตัวเลขทั้งหมดเป็นของเกม */
  stress: {
    /** ต่อระดับ: ตัวคูณงานและการฝึก · โอกาสพลาดที่บวกเพิ่มกับตัวเลือกเสี่ยง · โอกาสล้มป่วยต่อปี · ตัวคูณความเสี่ยงตายรายปี · ความผูกพันที่คนใกล้ตัวเสียไปต่อปี · ตัวคูณโอกาสที่ญาติชายไม่มีเมียจะบวชไม่สึก */
    bands: Record<'calm' | 'troubled' | 'heavy' | 'breaking', { work: number; risk: Unit; sick: Unit; death: number; quarrel: Unit; ordain: number }>;
    /** บุญเต็มที่ทำให้ใจคลายเร็วขึ้นสัดส่วนนี้ */
    meritEase: Unit;
    /** ต้นเหตุประจำปีจากสถานะจริง: เงินในเรือนต่ำกว่า poorBelow · คู่หมางใจ · ป่วย · คนใกล้ตัวป่วย (ต่อคน สูงสุด 2) · แผลหนัก */
    poorBelow: number; poor: Unit; coldSpouse: Unit; ill: Unit; kinIll: Unit; wound: Unit;
    /** ทางคลายใจ: ค่าใช้จ่าย (ตำลึง) และใจที่เบาลง — ทำได้คนละครั้งใน days วัน */
    relief: { days: number; restCost: number; rest: Unit; templeCost: number; temple: Unit; templeMerit: number; dutyFavor: Unit; confide: Unit; confideCarry: Unit; comfort: Unit; comfortCarry: Unit; comfortBond: Unit; respiteCost: number; respite: Unit };
    /** เรื่องของคนในเรือนที่ใจหนัก (systems/troubles.ts): เว้นกี่ปีต่อเรือน ต่อคนไม่เกินกี่ครั้ง */
    kinEveryYears: number; kinPerPerson: number; snapEveryYears: number; snapMax: number;
    /** คนที่เคยเกื้อกูลกันเอาข้าวมาให้ยามขัดสน: บุญอย่างน้อย เงินต่ำกว่า เว้นกี่ปี */
    helpMerit: number; helpEveryYears: number; helpMax: number;
  };
  life: {
    /** โกนจุกตอนอายุเหล่านี้ (lore: ritual.topknot_cutting ว่า 11 หรือ 13) */
    topknotAges: number[];
    adultAge: number;
    /** พ่อแม่อายุถึงนี้อาจป่วยหนัก ปีละ illnessChance */
    illnessAge: number;
    illnessChance: Unit;
    /** ผู้เล่นอายุถึงนี้อาจไปถือศีล ปีละ preceptsChance */
    elderAge: number;
    preceptsChance: Unit;
    /** ต่อปี: ผู้เล่นอายุถึง drownAge เจอคนตกน้ำใกล้ตัว */
    drownChance: Unit; drownAge: number;
    /** ญาติในฉาก (ไม่ใช่ผู้เล่น) ได้บุญปีละ piety × meritPerYear — ตั้งแต่ elderAge คูณ elderMeritFactor */
    meritPerYear: number;
    elderMeritFactor: number;
    /** ความหนักใจของทุกคนคลายลงปีละสัดส่วนนี้ เข้าหา neuroticism × stressRest */
    stressRecovery: Unit;
    stressRest: Unit;
    /** ญาติใกล้ชิด (คู่ครอง พ่อแม่ ลูก) ตายในปีที่ผ่านมา → หนักใจขึ้น griefStress × (0.5 + neuroticism) */
    griefStress: Unit;
    /** ผู้เล่นรู้สึกถึงการสูญเสียตามความรัก (affection ÷ ค่ากลาง) และเมียที่ความรักต่ำกว่า visitColdAt ปีละ coldWifeStress ต่อคน (สูงสุด 2 คน) */
    coldWifeStress: Unit;
    /** งานศพของหัวหน้าตระกูลที่คนนับถือ: บารมีตระกูลสูงสุดที่ได้ × meritWeight */
    meritFuneralPrestige: number;
    /** ผู้เล่นหนักใจจากคนตายน้อยกว่าญาติคนอื่นตามส่วนนี้ (ผู้เล่นมีงานศพให้เลือกรับมือ และเกมต้องเล่นต่อได้) */
    playerGriefFactor: Unit;
    /** เหตุการณ์บ้านเมืองทำคนในตระกูลหนักใจ ตามชนิด × (0.5 + neuroticism) */
    historyStress: Record<'war' | 'plague' | 'famine' | 'succession' | 'boon', Unit>;
  };
  /** บวชเรียน (lore: ritual.ordination) — ตัวเลขเป็นของเกม */
  ordination: {
    /** ผู้ใหญ่เอ่ยเรื่องบวชกับผู้เล่นที่ยังไม่แต่งงานในช่วงอายุนี้ (ถามทุกปีจนบวชหรือพ้นช่วง) — ขั้นต่ำยี่สิบตาม ritual.ordination_1829 */
    age: [number, number];
    /** ญาติบวชเมื่ออายุนี้ */
    npcAge: number;
    /** ต่อปี: โอกาสที่ผู้ใหญ่จะเอ่ยเรื่องบวชกับผู้เล่น */
    playerChance: Unit;
    /** ญาติผู้ชายในตระกูล (ไม่ใช่ผู้เล่น) บวชเมื่ออายุ npcAge */
    npcChance: Unit;
    /** บวชแล้วอ่านออกเขียนได้อย่างน้อยเท่านี้ (literacy) */
    literacy: number;
    /** หนึ่งพรรษาของผู้เล่น (systems/vassa.ts) — วันเริ่มและจบมาจากปฏิทินจันทรคติ ที่เหลือเป็นของเกม */
    vassa: {
      /** เข้าวัดก่อนวันเข้าพรรษา และสึกได้หลังวันปวารณา กี่วัน */
      before: number; after: number;
      /** ขอบวชใกล้วันเกินเท่านี้ = รอปีหน้า */
      notice: number;
      grand: number; quiet: number;
      merit: Record<RobeSize, number>; /** บารมีตระกูลจากงานใหญ่ */ prestige: number; earlyMerit: number;
      /** วันของฉากในวัด นับจากวันบวช: บิณฑบาต สามฉากกลางพรรษา คำของพระอาจารย์ */
      scenes: number[];
      /** เอนไปทางหนึ่งถึงเท่านี้ พระอาจารย์จึงเอ่ย */
      leanAt: number;
      /** สึกแล้วบวชใหม่ได้หลังกี่ปี */
      gapYears: number;
      /** พ่อแม่วัยชราล้มป่วยระหว่างพรรษา */
      parentIll: Unit;
      /** สึกแล้วกี่ปีถึงกี่ปีที่คนในวัดยังแวะมา และโอกาสต่อปี */
      meetYears: [number, number]; meetChance: Unit;
    };
    /** เณรและธุระเรียน (systems/study.ts) — ทุกเลขเป็นของเกม นอกจากปีที่มาจาก lore */
    study: {
      sendAges: [number, number]; gap: [number, number];
      /** ช่วงที่ไม่มีสอบ (social.pali_exam_old) · มีสอบทุกกี่ปี · เริ่มเก้าประโยค (social.pali_exam_nine) · เลิกเรียกว่าแปลปาก */
      noExam: [number, number]; /** [ตั้งแต่ปี, ทุกกี่ปี] */ examEvery: [number, number][]; nineFrom: number; /** สอบเขียน: ประโยค 1–3 / ทุกประโยค */ writtenLow: number; writtenAll: number;
      /** ความรู้ที่ชั้นนั้นต้องการ: ตรี โท เอก / 3–9 ประโยค */
      needOld: number[]; need: number[];
      /** ความรู้ขึ้นปีละกี่ส่วนของที่ยังขาด ตามทางที่เลือก */
      rate: { slow: number; fast: number; copy: number }; goodTemple: number; literacy: number;
      /** ผัดบวชพระได้กี่หน · โอกาสถูกเรียกตามกฎ 2326 และปีสุดท้ายที่เกมใช้กฎนี้ */
      maxPut: number; caught: Unit; lawUntil: number;
      /** นาคหลวงของเณรเก้าประโยค: ปีแรกที่เป็นไปได้ โอกาสก่อนเปิดทั่วไป และปีที่เปิดทั่วไป */
      royalFrom: number; royalRare: Unit; royalOpen: number; royalPrestige: number; mahaPrestige: number;
      /** เปรียญที่สึกแล้วสอนหนังสือลูกได้มากขึ้นกี่เท่า */
      teachBonus: number;
    };
    /** ชีวิตพระที่อยู่ยาว (systems/cloister.ts) */
    cloister: {
      /** ระยะระหว่างฉาก (วัน) */
      gap: [number, number];
      start: Unit; lateAge: number; bodyAge: number; lastAge: number; lastChance: Unit;
      /** จำพรรษาครบหนึ่งครั้ง: บุญต่อค่าเฉลี่ยของสามค่า ใจที่คลายเมื่อวัตรสูง ความรู้หนังสือที่เพิ่ม และบารมีเมื่อคนนับถือมาก */
      merit: number; calm: Unit; calmFrom: Unit; literacy: number; followFrom: Unit; prestige: number;
      placeEvery: number; leaveEvery: number;
      /** ราคาข้าวที่ถือว่าแพง (1 = ปีปกติ) · ปีสุดท้ายของกระท่อมกลางนา */
      dearRice: number; fieldUntil: number;
      kinChance: Unit; kinEvery: number; adviceChance: Unit;
    };
    lifeAge: number; lifeChance: Unit; lifeEveryYears: number; lifeKinAge: number; lifeKinChance: Unit };
  career: {
    /** ออกจากราชการเพราะชรา: อายุและการต่ออายุมาจากกฎหมาย (lore social.pension_act_rs120) ที่เหลือเป็นของเกม */
    retire: { age: number; extendYears: number; maxAge: number; /** เพดานตั้งแต่ปี from (พ.ร.บ. 2471) */ laterMax: { from: number; age: number }; pensionDivisor: number; restAge: number; restEvery: number; extendFavor: number };
    /** ลูกขุนนางชายถวายตัวเป็นมหาดเล็กได้ช่วงอายุนี้ */
    entryAge: [number, number];
    /** ผู้ใหญ่ที่ยังไม่มีตำแหน่งฝากตัวเข้ากรมโดยตรงได้ในช่วงอายุนี้ ปีละ lateEntryChance */
    lateEntryAge: [number, number]; lateEntryChance: Unit;
    /** มหาดเล็กแก่สุดไม่ถึง 25 — ถึงอายุนี้ได้ตำแหน่งในกรมหรือพ้นจากราชการ */
    pageMaxAge: number;
    /** ต่อปี: โอกาสที่พ่อแม่จะพาไปถวายตัว */
    entryChance: Unit;
    /** สัดส่วนแรงงานที่หายจากเรือนเพราะเข้าเวรในวัง */
    dutyLabor: Unit;
    /** ไม่มีเบี้ยหวัด — ของกำนัล/ส่วยตามตำแหน่งต่อปี ต่อศักดินา 1 (ตำลึง) */
    incomePerSakdina: number;
    /** ความโปรดปรานคลายกลับหา 0 ทุกปี (คูณ) */
    favorDecay: Unit;
    promoteAt: number;
    punishAt: number;
    /** ตำแหน่งเจ้ากรมว่างในปีหนึ่งๆ */
    uniqueVacancyChance: Unit;
    /** บารมีตระกูลที่ได้ต่อขั้นเมื่อเลื่อน */
    promotePrestige: number;
    /** ความโปรดปรานที่ได้เพิ่มทุกปีจากขุนนางผู้ใหญ่ที่ฝากตัวไว้ */
    patronFavor: number;
    /** ความโปรดปรานที่ได้เพิ่มทุกปีต่อขั้นวิชาที่ปลดล็อกในสายที่เกี่ยวกับกรม (0–4 ขั้น) */
    skillFavorPerTier: number;
    /**
     * ตระกูลได้ฝักฝ่ายเมื่อผู้เล่นรับราชการในช่วงปีนี้ (รวมปีปลาย) — เช่น รับราชการกรุงธนบุรี → ฝ่ายพระเจ้าตาก
     * ฝักฝ่ายมีผลตอน shock ที่ purgeFactions ระบุ แล้วหมดไปหลังจากนั้น
     */
    factionByEra: Array<{ from: number; to: number; faction: string }>;
    /** หลังราชสำนักล่ม: ผู้ที่เคยมีตำแหน่งถูกเรียกเข้ารับราชการคงยศเดิมในปีช่วงนี้ (lore: event.fall_of_ayutthaya_2310) */
    recallYears: [number, number];
    /** ถูกถอดเพราะความผิดแล้ว: ต้องรอครบกี่ปีจึงพ้นโทษเอง · หลังปีที่ถูกถอด ได้ event ขอพระราชทานอภัยโทษ (career.seek_pardon) ปีละ pardonOfferChance (ตัวเลขของเกม ตัวบทไม่ได้ให้เวลารอ — invented, lore: social.official_pardon_and_reappointment) */
    disgraceYears: number; pardonOfferChance: Unit;
    /** ผิดครั้งแรกตอนอายุต่ำกว่านี้ → ภาคทัณฑ์แทนลงโทษ (lore: social.official_probation_first_offence; เส้นอายุยืมวัยวุฒิ 38 จาก social.appointment_qualifications_2283 — การใช้ตรงนี้เป็นการตีความของเกม) */
    probationAge: number;
    /** ผิดครั้งที่เท่านี้ขึ้นไป → ริบทรัพย์ (ส่วน removedWealthShare ของเงินที่มี) แล้วถอดจากราชการ (lore: social.official_repeat_offence_escalation; สัดส่วนเป็นของเกม ตัวบทว่าริบทรัพย์ไม่ได้บอกว่าเท่าไร) */
    removeAtOffence: number; removedWealthShare: Unit;
    /** ผู้เล่นถูกลดขั้น/ถอด → ความผูกพันกับผู้ใหญ่ที่ฝากตัวไว้ลดลงเท่านี้ (lore: social.official_sponsor_and_kin_liability; ตัวเลขของเกม) */
    patronBlame: number;
    /**
     * เพื่อนสนิทจากบ้านขุนนาง (คนนอกอาชีพขุนนาง ความเป็นเพื่อน ≥ 0.5 ไม่ใช่คู่ขัดหรือผู้ใหญ่ที่ฝากตัว):
     * friendFavor = ความโปรดปรานที่ได้เพิ่มทุกปีระหว่างรับราชการ, friendEntryBoost = โอกาสถวายตัว/ฝากเข้ากรมต่อปีที่เพิ่ม,
     * friendBlame = ความเป็นเพื่อนที่ลดเมื่อผู้เล่นถูกลดขั้น/ถอด
     * (ทางที่ผู้ทูลรับรองฝากคนเข้ารับราชการ lore: social.official_sponsor_and_kin_liability; ตัวเลขทั้งหมดเป็นของเกม)
     */
    friendFavor: number; friendEntryBoost: Unit; friendBlame: number;
  };
  /** ตัวเลขเงินเป็นค่าของเกม ไม่ใช่ราคาจริงในเอกสาร (lore มีแค่เพดาน 100 ชั่งของลา ลูแบร์) */
  marriage: {
    /** สินสอดตามฐานะของฝ่ายหญิง (ตำลึง) */
    sinsotByEstate: Record<Estate, number>;
    /** ฝ่ายชายฐานะต่ำกว่า → ผู้ใหญ่ฝ่ายหญิงเรียกมากขึ้น */
    marryUpFactor: number;
    /** ขันหมากสามขันตอนไปสู่ขอ — ผิดนัดแล้วเอาคืนไม่ได้ */
    khanmak: number;
    betrothalMonths: [number, number];
    /** โอกาสที่ผู้ใหญ่ฝ่ายหญิงยอมยกให้ (ก่อนปรับตามฐานะและความคุ้นเคย) */
    consentBase: Unit;
    /** ผ่อนด้วยแรงงาน: จ่ายก่อนส่วนนี้ แล้วไปช่วยงานบ้านพ่อตาแม่ยาย serviceMonths เดือน ด้วยแรงงาน serviceLabor */
    servicePays: Unit;
    serviceMonths: number;
    serviceLabor: Unit;
    /** หนีตามกันแล้วกี่เดือนพ่อแม่ฝ่ายหญิงจึงตามมา */
    claimAfterMonths: number;
    /** ค่าน้ำนมค่าเลี้ยงดู + ค่าปรับที่ฝ่ายหญิงเรียก เทียบกับสินสอด — ส่งตัวคืนเสียครึ่งเดียว (ชายช่วยออกกึ่งหนึ่ง ม.139) */
    elopeClaimFactor: number;
    /** บารมีตระกูลที่เสียเมื่อหนีตามกัน ตามฐานะของคนหนี — ขุนนางเสียหน้ามากกว่าไพร่ */
    elopePrestige: Record<Estate, number>;
    /** ความรักต่อพ่อแม่ตัวเองที่ลดเมื่อหนีตามกัน (พ่อแม่โกรธ) */
    elopeAffection: number;
    breakOffPrestige: number;
  };
  intent: {
    /** ต่อเดือน: โอกาสมี event แทรก */
    midEventChance: Unit;
    /** ค่าแรงที่เรือนต้องจ้างคนแทนเดือนละเท่าไร (ตำลึง) เมื่อแรงงาน 1 คนหายไปทั้งเดือน ตามฐานะของเรือน */
    laborValue: Record<Estate, number>;
    /** ไม่อยู่ช่วยงานบ้าน → ความรักต่อพ่อแม่ในเรือนเดียวกันลดเดือนละเท่านี้ × แรงงานที่หาย (พ่อแม่บ่น) */
    awayAffectionPerMonth: number;
    /** รู้จักกันมากขึ้นเดือนละ × (0.5 + แรงงานที่ไปอยู่ด้วย) */
    familiarityPerMonth: number;
    estateGapPenalty: number;
    oddsRange: [Unit, Unit];
    /** ความตั้งใจที่ต้องใช้แรงงานเต็มตัว (ย้ายไปอยู่ใกล้เขา) ทำได้ตั้งแต่อายุเท่านี้ */
    relocateMinAge: number;
    /** ผู้ใหญ่ทาบทามคู่ให้ผู้เล่นที่ยังไม่แต่งงาน ไม่เกินอายุนี้ และเว้นกี่ปีหลังปฏิเสธ */
    arrangedMaxAge: number;
    arrangedEveryYears: number;
  };
  locals: {
    /** เริ่มรู้จักคนนอกบ้านตั้งแต่อายุ */
    startAge: number;
    /** จำนวนคนรู้จักนอกตระกูลสูงสุด: ตอนเด็ก (< 14) / ตอนโต */
    maxKnown: [number, number];
    /** เต็มแล้ว: โอกาสต่อปีที่คนที่ไม่ค่อยสนิทจะห่างหายไป (เปิดที่ให้คนใหม่) */
    fadeChance: Unit;
    distanceWeights: Record<Distance, number>;
    /** ผู้เล่นวัยหนุ่มสาวที่ยังไม่มีคู่ รู้จักคนต่างเพศมากกว่า */
    oppositeSexWhenSingle: Unit;
  };
  prune: {
    keepKinDistance: number;
    /**
     * ญาติที่ยังมีชีวิตแต่ห่างจากผู้เล่นเกินนี้ (นับขั้นในผังตระกูล) แยกไปอยู่ที่อื่น — ออกจากการจำลอง เหลือแต่ชื่อในผัง
     * ต้องมากกว่า 2 × ระยะของทายาทที่ไกลที่สุด (หลาน ลูกของพี่น้อง = 3) ไม่งั้นญาติใกล้ของทายาทคนใหม่อาจแยกไปแล้ว
     */
    driftKinDistance: number;
    eventLogMaxAgeDays: number;
    lightMemoryKeep: number;
  };
}

/** generated จาก lore/ โดย npm run lore:compile */
export interface NamePool {
  generatedFrom: string[];
  /**
   * ชื่อเดียวกันที่พบในหลายรายการ lore รวมเป็นแถวเดียว: estates = ยูเนียน (null = ทุกชนชั้น), loreRefs = ทุกแหล่ง
   * invented: ทุกแหล่งเป็นชื่อที่แต่งขึ้น (lore status 'invented') — ตัวสุ่มใช้รองจากชื่อที่มีหลักฐาน
   */
  names: Array<{ name: string; sex: 'm' | 'f' | null; estates: Estate[] | null; loreRefs: string[]; invented?: true }>;
}

export interface ContentDB {
  names: NamePool;
  tags: Record<TagId, TagDef>;
  anatomies: Record<string, AnatomyTemplate>;
  scarRules: ScarRule[];
  traitKinds: Record<TraitKindId, TraitKindDef>;
  events: Record<EventDefId, GameEventDef>;
  injectionRules: InjectionRule[];
  claimTemplates: Record<string, ClaimTemplate>;
  history: HistoricalEvent[];
  /** ยุคของเกม เรียงตามปี ต่อกันไม่มีช่อง (rules.json › eras) — ใช้กับหลอดยุคและเงื่อนไข 'era' */
  eras: EraDef[];
  /** แผนที่ (places.json) */
  places: Record<PlaceId, PlaceDef>;
  routes: RouteDef[];
  capitals: CapitalDef[];
  /** สถาบัน/กฎหมายที่มีอยู่เฉพาะบางช่วง (rules.json › institutions) — ถามผ่าน institutionActive() ใน systems/eras.ts */
  institutions: Record<InstitutionId, InstitutionDef>;
  /** event ที่ส่งให้ผู้เล่นในวันที่กำหนดของปีประวัติศาสตร์ (ต่างจาก history ที่เป็น shock) */
  historyEvents: HistoryEventSchedule[];
  /** สำรับเหตุการณ์สมมติหลังปีจบของเรื่อง (ไม่มี = ไม่มีโหมดเล่นต่อ) */
  fiction?: FictionRules;
  intents: Record<IntentKindId, IntentDef>;
  trades: TradeDef[];
  offices: OfficesDef;
  chores: ChoresDef;
  balance: Balance;
}

export interface ClaimTemplate {
  base: string; // "{subject}ได้แผลเป็นที่{part}"
  fragments: Partial<Record<ClaimSlot | 'magnitude' | 'supernatural', string>>;
  order: Array<ClaimSlot | 'supernatural'>;
}

// ============================================================================
// GameState — root ที่เซฟลง IndexedDB (1 key = 1 object store)
// ============================================================================

export interface GameState {
  meta: {
    schemaVersion: number;
    seed: number;
    rngState: number;
    day: Day;
    nextSerial: number;
    playerCharacterId: CharacterId;
    playerDynastyId: DynastyId;
    /** บทฉบับไหนเล่าไปแล้วเมื่อปีไหน กี่ครั้ง (EventText.key) — เซฟเก่าไม่มี = ยังไม่เคยเล่า */
    told?: Record<string, [year: number, times: number]>;
    /** เรือนของญาติรุ่นแรก (systems/origin.ts) — เซฟก่อน 0.26 ไม่มี ความรู้สึกตั้งต้นและวิชาของคนอื่นจึงเป็นแบบเดิม */
    origin?: { homes: Record<string, KinHome>; /** บรรทัดไปมาหาสู่ที่เล่าไปแล้ว */ told?: string[] };
    /** ของใหม่ที่เข้าเรือนแล้ว → ปี (systems/goods.ts) — เซฟเก่าไม่มี */
    goods?: Record<string, number>;
    /** เดินทางเข้าเมืองหลวงไปดูงานใหญ่ถึงวันนี้ (historyEvents.ts) */
    visitCapitalUntil?: Day;
    /** ชื่อที่ผู้เล่นพิมพ์ตั้งเองในเซฟนี้ — เข้าตัวสุ่มชื่อของ NPC ที่เกิดทีหลังด้วย (optional: เซฟเก่าไม่มี) */
    customNames?: Array<{ name: string; sex: 'm' | 'f' }>;
    /** เรื่องจบเมื่อถึง 1 ม.ค. ปีนี้ — ฉากเริ่มเป็นคนกำหนด (เซฟเก่าไม่มี → END_YEAR ใน scenario.ts) */
    endYear?: number;
    /** ยอดเกิดและตายของปีนี้กับปีก่อน สำหรับหัวปีในบันทึก (systems/tally.ts · เซฟเก่าไม่มี) */
    tally?: Array<{ year: number; born: number; died: number }>;
    /** โหมดเล่นต่อหลัง 2489: ปีนัดจั่วเหตุการณ์ถัดไป สำรับที่เหลือ และที่จั่วไปล่าสุด (เซฟเก่าไม่มี) */
    fiction?: { next: number; bag: string[]; recent: Array<{ tag: string; year: number }> };
    /** สถานะศึกพม่า 2308–2310 — ไม่มี = ยังไม่เริ่ม/ยังไม่ได้ตัดสินใจอะไร (เซฟเก่าไม่มี) */
    /** การเตรียมรับโรคระบาดปี year (ตั้งโดย op plague ปีก่อน) — ใช้ครั้งเดียวแล้วลบ */
    /** ผู้ที่สั่งลอบฆ่าสำเร็จแล้วรอวันถูกล้างแค้น — feud.revenge ออกให้เฉพาะผู้เล่นคนเดิม (ผู้สืบไม่ต้องรับกรรม) */
    /** ทอยตายรายปีของผู้เล่นออกผล "ไข้หนัก" — world.ts แปลงเป็น event body.grave_illness ทันที */
    graveIllness?: boolean;
    /** ลูกของผู้เล่นที่ทอยตายด้วยไข้ปีนี้แล้วกลายเป็น event ลูกไข้หนัก (family.child_grave_illness) — ปีละคนเดียว (docs/design-sick-child.md) */
    childIllness?: CharacterId;
    feuds?: Array<{ actorId: CharacterId; dueDay: number }>;
    plague?: { year: number; kind: 'flee' | 'home' | 'merit'; householdId: Character['householdId']; /** เมืองที่หนีไปหลบอยู่ */ placeId?: PlaceId; /** หนีไปแล้วกลับมาแล้ว */ returned?: true };
    /** เรือนที่แยกออกจากเรือนของผู้เล่น (branching.ts) — ชื่อคนที่พาแยกและปี เก็บไว้แม้เรือนนั้นขาดการติดต่อไปแล้ว */
    branches?: Array<{ id: HouseholdId; name: string; year: number }>;
    /** โรคที่กำลังลามตามแผนที่ (systems/epidemic.ts) — ไม่มี = ไม่มีโรคระบาดอยู่ */
    epidemic?: EpidemicState;
    /** โรคที่เซฟเก่าผ่านไปแล้วแบบลงทั้งแผ่นดิน — ไม่ให้เกิดซ้ำแบบลามตามแผนที่ */
    pastEpidemic?: TagId;
    war?: { prep: number; stance?: 'stay' | 'leave'; dir?: 'east' | 'forest' | 'camp'; party?: CharacterId[]; taksin?: boolean };
    /** ศึกหลัง 2310 ที่เกณฑ์คนในเรือนผู้เล่น คีย์ตามศึก (nine_armies, tha_din_daeng) — docs/design-war-2328.md; เซฟเก่าไม่มี */
    campaigns?: Record<string, CampaignState>;
    /** ขบวนเรือหลวงเดือน 12 ของปีนี้ (systems/barge.ts) — หมายฝีพายที่ผู้เล่นได้และตัดสินใจ; เซฟเก่าไม่มี */
    barge?: BargeState;
    /** หุ้นสำเภาที่ลงไว้ (systems/junk.ts) — รู้ผลต้นปีถัดไป; เซฟเก่าไม่มี */
    junk?: JunkState;
    /** ความสำเร็จที่ปลดในเกมนี้ → ปีที่ปลด (systems/achievements.ts); เซฟเก่าไม่มี */
    achieved?: Record<string, number>;
    /** ผู้เล่นคนล่าสุดที่เคยใจหนักมาก — ใช้กับความสำเร็จเท่านั้น; เซฟเก่าไม่มี */
    lowPoint?: CharacterId;
    /** ข่าวจากเมืองหลวงที่ยังเดินทางมาไม่ถึงเมืองของผู้เล่น (systems/livelihood.ts) */
    news?: Array<{ day: number; line: string; art?: TagId[] }>;
  };
  characters: Table<Character>;
  bodyParts: Table<BodyPart>;
  wounds: Table<Wound>;
  memories: Table<Memory>;
  traits: Table<Trait>;
  households: Table<Household>;
  familyNodes: Table<FamilyNode>;
  dynasties: Table<Dynasty>;
  legends: Table<Legend>;
  items: Table<Item>;
  relations: Table<Relation>;
  eventLog: Table<EventInstance>;
  /** ความตั้งใจที่กำลังทำ (ตอนนี้มีแต่ของผู้เล่น คนละไม่เกิน 1) — เซฟเก่าไม่มีตารางนี้ โหลดแล้วได้ {} */
  intents: Table<Intent>;
}
