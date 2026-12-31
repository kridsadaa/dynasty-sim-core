import { ageOf, type Ctx } from '../core/ctx';
import type { Condition, ConditionFact, ContentDB, EventText, GameEventDef } from '../core/types';
import { everyOption, everyReply } from '../content';
import { checkCondition, type PreparedEvent } from './events';
import { canRead, householdHas, inCapital, parentOf, pregnancyStage } from './facts';

// ============================================================================
// ตัวตรวจบท: คำที่อ้างข้อเท็จจริง (มีบ่าว มีเด็ก แม่ยังอยู่ อยู่ในกรุง อ่านออก ฯลฯ) ต้องประกาศ และต้องจริงตอนที่ขึ้น
//  ใช้ในเทสต์เท่านั้น (claims.test.ts) สองทาง:
//   lintTexts   อ่านบททุกฉบับใน content — เจอคำแล้วต้องมี when/claims/requires ชนิดที่ตอบคำนั้นได้ หรือ def.loose[ข้อ] บอกเหตุผลว่าทำไมไม่ใช่เรื่องของเรา
//   untrue      ตรวจเรื่องที่ขึ้นจริงในเกมกับสภาพตอนนั้น
//  จับได้แค่คำที่อยู่ในรายการ — บทที่พูดอ้อมๆ ยังต้องให้คนอ่าน
// ============================================================================

export interface Claim {
  id: string;
  pattern: RegExp;
  /** เงื่อนไขชนิดนี้ใน when/claims/requires ถือว่าประกาศแล้ว */
  by: Array<ConditionFact['type']>;
  /** role ชื่อนี้ในเรื่องถือว่าประกาศแล้ว (ผูกคนจริงมา) */
  roles?: string[];
  holds: (ctx: Ctx, p: PreparedEvent) => boolean;
}

const seenBefore = (p: PreparedEvent) => (p.actor.seen?.[p.def.id] ?? 0) > 0;

export const CLAIMS: readonly Claim[] = [
  { id: 'servant', pattern: /บ่าว|(?<!กระดา)(?<!ษ)ทาส(?!ี)/, by: ['household', 'slaves', 'campaign'], holds: (ctx, p) => householdHas(ctx, p.actor, 'servant') },
  { id: 'child', pattern: /เด็ก|ลูกเล็ก|ลูกหลาน(?!ขุนนาง)|ลูกเมีย|หลานๆ|คนเล็กที่สุด/, by: ['household', 'sharedChild'], roles: ['child'], holds: (ctx, p) => !!p.instance.bindings['child'] || householdHas(ctx, p.actor, 'child') },
  { id: 'elder', pattern: /คนแก่|ผู้เฒ่า|คนเฒ่า|หญิงชรา|ปู่|(?<![หอ])ย่า(?![นงม])|ตายาย|ยาย(?!า)/, by: ['household'], roles: ['elder', 'parent'], holds: (ctx, p) => ['elder', 'parent'].some((r) => p.instance.bindings[r]) || householdHas(ctx, p.actor, 'elder') },
  { id: 'parent', pattern: /(?<!พระ|พ่อ|ชื่อ|ลูก)แม่(?!น้ำ|ค้า|ทัพ|เรือน|นยำ|[ว-]|น|ครัว|หญิง|พิมพ์)|(?<!หลวง)พ่อ(?!ค้า|ครัว|บ้าน|แม่ค้า)/, by: ['kin', 'motherOf', 'sharedChild'], roles: ['elder', 'parent', 'caregiver'],
    holds: (ctx, p) => ['elder', 'parent', 'caregiver'].some((r) => p.instance.bindings[r]) || !!parentOf(ctx, p.actor, 'mother') },
  { id: 'capital', pattern: /พระนคร|กรุงเทพ|ในกรุง|ทั้งกรุง|ออกจากกรุง|ในวัง|กระบวนเรือหลวง|รถราง|ไฟฟ้า/, by: ['place', 'office'], holds: (ctx, p) => inCapital(ctx, p.actor) },
  { id: 'reads', pattern: /อ่าน|หนังสือ|ตำรา|จดหมาย/, by: ['reads', 'skill'], holds: (ctx, p) => canRead(ctx, p.actor) },
  { id: 'late', pattern: /ท้องแก่/, by: ['pregnancy'], holds: (ctx, p) => ['spouse', 'actor'].some((r) => { const c = ctx.state.characters[p.instance.bindings[r]!]; return !!c && pregnancyStage(ctx, c) === 'late'; }) },
  { id: 'first', pattern: /ครั้งแรก|คราวแรก|เพิ่งเคย|ไม่เคย/, by: ['seen'], holds: (_ctx, p) => !seenBefore(p) },
  { id: 'alone', pattern: /คนเดียว|ตามลำพัง/, by: ['household'], holds: (ctx, p) => !householdHas(ctx, p.actor, 'others') },
];

/** ข้อความที่ใช้คำเดียวกันแต่ปฏิเสธ ("ไม่มีเด็ก") ไม่อยู่ในรายการนี้ — ใช้ loose */
export const claimsIn = (text: string): Claim[] => CLAIMS.filter((c) => c.pattern.test(text));

/** บททุกฉบับของเรื่อง: ฉบับใน texts หรือ .v2/.v3 แบบเดิม พร้อมสิ่งที่ฉบับนั้นประกาศ */
export function versionsOf(def: GameEventDef, text: Record<string, string>): Array<{ key: string; said: Condition[] }> {
  return [...storyVersions(def, text), ...everyReply(def).map((r) => ({ key: r.key, said: [...(r.when ?? []), ...(r.claims ?? [])] }))];
}
function storyVersions(def: GameEventDef, text: Record<string, string>): Array<{ key: string; said: Condition[] }> {
  if (def.texts) return def.texts.map((t: EventText) => ({ key: t.key, said: [...(t.when ?? []), ...(t.claims ?? [])] }));
  const out = [{ key: def.textKey, said: [] as Condition[] }];
  for (let i = 2; text[`${def.textKey}.v${i}`]; i++) out.push({ key: `${def.textKey}.v${i}`, said: [] });
  return out;
}

/** บทที่ระบบเลือกเองผ่าน vars.tell (ไม่อยู่ใน texts) และสิ่งที่ผู้เลือกรับรองแล้ว — เพิ่ม tell ใหม่ต้องลงที่นี่ */
export const TELLS: Record<string, Record<string, Condition[]>> = {
  'family.grandchild_naming': {
    after_death: [{ type: 'sameHome', role: 'parent' }],
    after_death_away: [{ type: 'sameHome', role: 'parent', not: true }],
  },
  'home.kin_troubled': { weak: [] },
  'home.crowded_quarrel': { kids: [], tired: [] },
};

/** เรื่องในตารางประวัติศาสตร์ที่ทุกแถวเกิดเฉพาะคนในเมืองหลวง (rules.json place) */
const onlyCapital = (content: ContentDB, id: string): boolean => {
  const rows = content.historyEvents.filter((h) => h.event === id);
  return rows.length > 0 && rows.every((h) => h.place === 'capital');
};

/** คำที่อ้างข้อเท็จจริงโดยไม่ประกาศ — คืนรายการให้แก้ */
export function lintTexts(content: ContentDB, text: Record<string, string>): string[] {
  const bad: string[] = [];
  for (const def of Object.values(content.events)) {
    const used = new Set<string>();
    const tells = Object.entries(TELLS[def.id] ?? {}).map(([k, said]) => ({ key: `${def.textKey}.${k}`, said }));
    for (const { key, said } of [...versionsOf(def, text), ...tells]) {
      if (text[key] === undefined) { bad.push(`${def.id}: ไม่มีข้อความ ${key}`); continue; }
      for (const c of claimsIn(text[key]!)) {
        if (def.loose?.[c.id]) { used.add(c.id); continue; }
        const declared = [...said, ...(def.trigger.requires ?? [])];
        if (declared.some((d) => c.by.includes(d.type)) || (def.trigger.office && c.by.includes('office')) || (c.id === 'capital' && onlyCapital(content, def.id)) || c.roles?.some((r) => r in def.roles)) continue;
        bad.push(`${def.id} (${key}): บทอ้าง "${c.pattern.exec(text[key]!)![0]}" (${c.id}) แต่ไม่ได้ประกาศ`);
      }
    }
    for (const id of Object.keys(def.loose ?? {})) if (!used.has(id)) bad.push(`${def.id}: loose.${id} ไม่มีคำนั้นในบทแล้ว`);
    for (const o of everyOption(def)) for (const k of [o.textKey, ...(o.texts ?? []).map((t) => t.key), ...(o.closed ?? []).map((c) => c.reason)]) if (text[k] === undefined) bad.push(`${def.id}: ไม่มีข้อความ ${k}`);
    const told = new Set(versionsOf(def, text).map((v) => v.key));
    for (const r of everyReply(def)) for (const k of [r.why, r.sign]) if (k && text[k] === undefined) bad.push(`${def.id}: ไม่มีข้อความ ${k}`);
    for (const o of everyOption(def)) for (const k of [o.textKey, ...(o.texts ?? []).map((t) => t.key)]) if (told.has(k)) bad.push(`${def.id}: ตัวเลือก ${o.id} ใช้ข้อความ ${k} ซ้ำกับบทเรื่อง`);
    for (const [slot, k] of Object.entries(def.slots ?? {})) for (const at of ['old', 'early', 'turn', 'modern']) if (text[`${k}.${at}`] === undefined) bad.push(`${def.id}: ช่อง ${slot} ไม่มีคำของช่วง ${at}`);
  }
  return bad;
}

/** สิ่งที่บทบนจอพูดแต่ไม่จริงกับคนนี้ตอนนี้ · story = ข้อความดิบก่อนเติมชื่อ — ฉบับที่ประกาศข้อนั้นไว้ ถามตามที่ประกาศ ("ข่าวจากพระนคร" ของคนต่างเมืองประกาศว่าไม่ได้อยู่ในกรุง) */
export function untrue(ctx: Ctx, p: PreparedEvent, story: string): string[] {
  const t = [...(p.def.texts ?? []), ...everyReply(p.def)].find((v) => v.key === p.instance.textKey);
  const said = [...(t?.when ?? []), ...(t?.claims ?? [])];
  const true_ = (c: Claim) => {
    const own = said.filter((d) => c.by.includes(d.type));
    return own.length ? own.every((d) => checkCondition(ctx, p.actor, d, p.instance.bindings)) : c.holds(ctx, p);
  };
  const bad = claimsIn(story).filter((c) => !p.def.loose?.[c.id] && !true_(c)).map((c) => `${p.def.id}: "${c.pattern.exec(story)![0]}" (${c.id})`);
  const r = p.def.trigger.ageRange;
  const age = ageOf(ctx, p.actor);
  if (r && (age < r[0] || age > r[1])) bad.push(`${p.def.id}: อายุ ${age} นอกช่วง ${r.join('–')}`);
  if (p.def.trigger.estates && !p.def.trigger.estates.includes(p.actor.social.estate)) bad.push(`${p.def.id}: ฐานะ ${p.actor.social.estate}`);
  return bad;
}
