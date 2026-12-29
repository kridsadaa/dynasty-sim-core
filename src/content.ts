import type { Condition, ConditionFact, ContentDB, Effect, EventText, GameEventDef, PlaceDef, TagDef, TagId } from './core/types';

/** ประกอบ ContentDB จากไฟล์ JSON ดิบ — บนเว็บใช้ fetch, ใน Node ใช้ fs; logic ไม่ต้องรู้ */
export function buildContentDB(raw: {
  names: ContentDB['names'];
  tags: TagDef[];
  anatomy: ContentDB['anatomies'];
  traitKinds: ContentDB['traitKinds'];
  events: ContentDB['events'];
  rules: Pick<ContentDB, 'scarRules' | 'injectionRules' | 'claimTemplates' | 'history' | 'historyEvents' | 'eras' | 'institutions'> & { fiction?: ContentDB['fiction'] };
  intents: Pick<ContentDB, 'intents' | 'trades'>;
  offices: ContentDB['offices'];
  chores: ContentDB['chores'];
  balance: ContentDB['balance'];
  places: Pick<ContentDB, 'routes' | 'capitals'> & { places: PlaceDef[] };
}): ContentDB {
  const tags = Object.fromEntries(raw.tags.map((t) => [t.id, t])) as ContentDB['tags'];
  const known = (where: string, tag: string) => {
    if (!tag.startsWith('$') && !tags[tag as TagId]) throw new Error(`${where}: unknown tag ${tag}`);
  };
  for (const t of raw.tags) {
    for (const p of t.parents) if (!tags[p]) throw new Error(`tag ${t.id}: unknown parent ${p}`);
    for (const u of t.narrativeUpgrades ?? []) if (!tags[u]) throw new Error(`tag ${t.id}: unknown upgrade ${u}`);
    for (const i of Object.values(t.narrativeImplies ?? {})) known(`tag ${t.id} implies`, i);
  }
  // event อ้าง tag ที่ไม่มี → ปมไม่มีวันชน event นั้น แบบเงียบๆ; จับตั้งแต่โหลด content
  for (const ev of Object.values(raw.events)) {
    for (const tag of ev.contextTags) known(`event ${ev.id}`, tag);
    for (const p of ev.percepts) known(`event ${ev.id} percept`, p.tag);
    for (const v of Object.values(ev.variables ?? {})) for (const tag of v.oneOf) known(`event ${ev.id} variable`, tag);
    for (const o of ev.options) for (const tag of o.tags ?? []) known(`event ${ev.id} option ${o.id}`, tag);
  }
  for (const ev of Object.values(raw.events)) checkTexts(ev);
  // ตัวเลือกที่ทำให้ผู้เล่นตายได้ต้องเตือนก่อน (risk.hintKey) ตายผ่าน risk.fail หรือมี chance เท่านั้น และ event ต้องมีตัวเลือกที่ไม่เสี่ยงตาย
  const lethal = (effects: Effect[]) => effects.filter((f) => f.op === 'kill' && f.allowKin);
  for (const ev of Object.values(raw.events)) {
    for (const o of ev.options) {
      const direct = lethal(o.effects).filter((f) => f.op === 'kill' && f.chance === undefined);
      if (direct.length) throw new Error(`event ${ev.id} option ${o.id}: kill allowKin ตายตรงๆ ใน effects — ต้องอยู่ใน risk.fail หรือใส่ chance`);
      if ((lethal(o.risk?.fail.effects ?? []).length || lethal(o.effects).length) && !o.risk?.hintKey) {
        throw new Error(`event ${ev.id} option ${o.id}: ตัวเลือกที่ตายได้ต้องมี risk.hintKey เตือนผู้เล่น`);
      }
    }
    const lethalIds = ev.options.filter((o) => lethal(o.risk?.fail.effects ?? []).length || lethal(o.effects).length);
    if (lethalIds.length && lethalIds.length === ev.options.length && !ev.perilous) throw new Error(`event ${ev.id}: ทุกตัวเลือกตายได้ — ต้องมีทางปลอดภัยอย่างน้อย 1 ตัว`);
  }
  // effect train แก้หลอดของสายที่กำลังเรียนเท่านั้น — event ต้องเกิดเฉพาะตอนเรียนสายนั้น
  for (const ev of Object.values(raw.events)) {
    for (const f of ev.options.flatMap((o) => [...o.effects, ...(o.risk?.fail.effects ?? [])])) {
      if (f.op === 'train' && !ev.trigger.requires?.some((c) => c.type === 'studying' && c.track === f.track)) throw new Error(`event ${ev.id}: train ${f.track} ต้องมี requires studying สายเดียวกัน`);
    }
  }
  for (const d of raw.chores.domains) {
    known(`chore ${d.id}`, d.tag);
    for (const t of d.tasks) {
      known(`chore ${d.id}/${t.id}`, t.tag);
      if (t.event && !raw.events[t.event]) throw new Error(`chore ${d.id}/${t.id}: unknown event ${t.event}`);
    }
  }
  for (const def of Object.values(raw.intents.intents)) {
    for (const id of [def.success, def.failure, ...def.midEvents.map((m) => m.event), ...def.approaches.flatMap((a) => a.success ?? [])]) {
      if (!raw.events[id]) throw new Error(`intent ${def.id}: unknown event ${id}`);
    }
  }
  const places = buildPlaces(raw.places, raw.rules);
  return {
    names: raw.names,
    tags,
    anatomies: raw.anatomy,
    scarRules: raw.rules.scarRules,
    traitKinds: raw.traitKinds,
    events: raw.events,
    injectionRules: raw.rules.injectionRules,
    claimTemplates: raw.rules.claimTemplates,
    history: raw.rules.history,
    eras: raw.rules.eras,
    places,
    routes: raw.places.routes,
    capitals: raw.places.capitals,
    institutions: raw.rules.institutions,
    historyEvents: raw.rules.historyEvents ?? [],
    ...(raw.rules.fiction ? { fiction: raw.rules.fiction } : {}),
    intents: raw.intents.intents,
    trades: raw.intents.trades,
    offices: raw.offices,
    chores: raw.chores,
    balance: raw.balance,
  };
}

/** เงื่อนไขทุกชนิดที่ events.ts ตอบได้ — Record บังคับให้ครบเมื่อเพิ่มชนิดใหม่ */
const CONDITIONS: Record<ConditionFact['type'], true> = {
  age: true, capability: true, estate: true, hasRole: true, sex: true, canPay: true, purse: true, householdHead: true, inCity: true, campaign: true,
  warPrep: true, office: true, slaves: true, married: true, noOffice: true, mark: true, skill: true, studying: true, fit: true, house: true, raise: true,
  trouble: true, templeStay: true, land: true, rainy: true, manual: true, stress: true, seen: true, year: true, era: true,
  period: true, place: true, at: true, kin: true, household: true, pregnancy: true, reads: true, raisedWife: true, motherOf: true, sharedChild: true,
  tie: true, sameHome: true, bond: true, wedYears: true, offspring: true,
};
/** เรื่องทั่วไปไม่เกิน 7 ฉบับ · 14 เรื่องที่เจอบ่อยที่สุด (docs/design-era-life.md ข7) ได้ถึง 20 เพราะต้องพอทั้งสี่ช่วงยุค (คนตายแบ่งตามความสัมพันธ์แทนยุค) */
export const MAX_TEXTS = 20;

/** บทหลายฉบับ (docs/design-event-context.md ข้อ 4.1): บทกลางอยู่ท้ายเสมอ เงื่อนไขต้องรู้จัก และ role ที่ถามถึงต้องมีในเรื่อง */
function checkTexts(ev: GameEventDef): void {
  const at = `event ${ev.id}`;
  const known = (where: string, cs: Condition[] | undefined) => {
    for (const c of cs ?? []) {
      if (!CONDITIONS[c.type]) throw new Error(`${where}: ไม่รู้จักเงื่อนไข ${c.type}`);
      const role = 'role' in c ? c.role : undefined;
      if (role && role !== 'actor' && !(role in ev.roles)) throw new Error(`${where}: เงื่อนไข ${c.type} ถามถึง role ${role} ที่เรื่องนี้ไม่มี`);
    }
  };
  const unique = (where: string, texts: EventText[]) => {
    if (new Set(texts.map((t) => t.key)).size !== texts.length) throw new Error(`${where}: บทซ้ำฉบับ`);
    for (const t of texts) { known(`${where} ${t.key}`, t.when); known(`${where} ${t.key}`, t.claims); }
  };
  known(at, ev.trigger.requires);
  for (const o of ev.options) {
    known(`${at} option ${o.id}`, o.conditions);
    unique(`${at} option ${o.id}`, o.texts ?? []);
    if (o.texts?.some((t) => !t.when?.length)) throw new Error(`${at} option ${o.id}: ถ้อยคำเพิ่มต้องมี when (คำกลางคือ textKey)`);
  }
  if (!ev.texts) return;
  unique(at, ev.texts);
  if (ev.texts.length > MAX_TEXTS) throw new Error(`${at}: บทเกิน ${MAX_TEXTS} ฉบับ`);
  const last = ev.texts[ev.texts.length - 1];
  if (!last || last.key !== ev.textKey || last.when?.length) throw new Error(`${at}: ฉบับสุดท้ายต้องเป็นบทกลาง (${ev.textKey}) และไม่มี when`);
  const open = ev.texts.slice(0, -1).find((t) => !t.when?.length);
  if (open) throw new Error(`${at}: ${open.key} ไม่มี when — มีบทกลางได้ฉบับเดียว`);
}

/** แผนที่ผิด (เส้นทางชี้เมืองที่ไม่มี เมืองไปไม่ถึง เมืองหลวงผูกกับเหตุการณ์ที่ไม่มี) → หยุดตั้งแต่โหลด ไม่ใช่กลางเกม */
function buildPlaces(raw: Pick<ContentDB, 'routes' | 'capitals'> & { places: PlaceDef[] }, rules: Pick<ContentDB, 'eras' | 'history'>): ContentDB['places'] {
  const places = Object.fromEntries(raw.places.map((p) => [p.id, p]));
  if (Object.keys(places).length !== raw.places.length) throw new Error('places: id ซ้ำ');
  const known = (where: string, id: string) => {
    if (!places[id]) throw new Error(`${where}: unknown place ${id}`);
  };
  for (const r of raw.routes) {
    const at = `route ${r.a}–${r.b}`;
    known(at, r.a);
    known(at, r.b);
    if (r.a === r.b || !(r.days.flood > 0) || !(r.days.dry > 0)) throw new Error(`${at}: ปลายทางซ้ำหรือจำนวนวันไม่ถูก`);
  }
  for (const e of rules.eras) known(`era ${e.id}`, e.capital);
  for (const h of rules.history) if (h.spread) known(`history ${h.tag} spread`, h.spread.from);
  if (!raw.capitals.length || raw.capitals[0]!.since) throw new Error('capitals: ตัวแรกต้องเป็นเมืองหลวงตั้งแต่ต้น (ไม่มี since)');
  for (const c of raw.capitals) known('capitals', c.place);
  for (const c of raw.capitals.slice(1)) {
    if (!rules.history.some((h) => h.tag === c.since)) throw new Error(`capital ${c.place}: ไม่มีเหตุการณ์ ${c.since} ใน history`);
  }
  // ทุกเมืองต้องเดินทางถึงกันได้
  const reached = new Set([raw.capitals[0]!.place]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const r of raw.routes) if (reached.has(r.a) !== reached.has(r.b)) { reached.add(r.a).add(r.b); grew = true; }
  }
  const cut = raw.places.filter((p) => !reached.has(p.id));
  if (cut.length) throw new Error(`places: ไปไม่ถึง ${cut.map((p) => p.id).join(', ')}`);
  return places;
}
