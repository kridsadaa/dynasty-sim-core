import { ageOf, grown, isAlive, yearOf, type Ctx } from '../core/ctx';
import { clamp01 } from '../core/rng';
import type { Character, CharacterId, ConditionFact, Estate, GameEventDef, RelationKind } from '../core/types';
import { tieClass } from './facts';
import { bond } from './will';

// ============================================================================
// บทสนทนา: ความจำ ท่าทีของอีกฝ่าย และใครคุยเรื่องแบบไหนกันได้ (docs/design-dialogue.md)
//  การเดินจากจังหวะหนึ่งไปอีกจังหวะอยู่ใน events.ts (optionsAt, enterNode) เพราะใช้ของชุดเดียวกับเรื่องทั่วไป
//  อีกฝ่ายตอบจากท่าทีจริง (leaning) ไม่ทอยลูกเต๋า · ถามอย่างเดียว ไม่แก้สภาพเกม ยกเว้น remember
//  ตัวเลขทุกตัวเป็นของเกม (balance.json › talk)
// ============================================================================

const strength = (ctx: Ctx, from: Character, to: Character, kind: RelationKind): number => ctx.state.relations[`${from.id}|${to.id}|${kind}`]?.strength ?? 0;

// ---- ความจำ: Character.talks[คนนั้น][เรื่อง] = ปีที่คุย ----

/** ปีล่าสุดที่คุยเรื่องนี้กับคนนี้ · 'wish' ตรงกับ 'wish.far' ด้วย */
export function recalled(me: Character, other: CharacterId, topic: string): number | undefined {
  const years = Object.entries(me.talks?.[other] ?? {}).filter(([t]) => t === topic || t.startsWith(`${topic}.`)).map(([, y]) => y);
  return years.length ? Math.max(...years) : undefined;
}

/** จำไว้ — เกินจำนวนที่จำได้ ลืมเรื่องเก่าที่สุดของคนนั้น แล้วลืมคนที่ไม่ได้คุยนานที่สุด */
export function remember(ctx: Ctx, me: Character, other: CharacterId, topic: string): void {
  const B = ctx.content.balance.talk;
  const talks = (me.talks ??= {});
  const mine = (talks[other] ??= {});
  delete mine[topic]; // เรื่องที่พูดซ้ำย้ายไปท้ายแถว
  mine[topic] = yearOf(ctx, ctx.state.meta.day);
  while (Object.keys(mine).length > B.topics) delete mine[Object.keys(mine).reduce((a, b) => (mine[b]! < mine[a]! ? b : a))];
  const latest = (id: string) => Math.max(...Object.values(talks[id as CharacterId]!));
  while (Object.keys(talks).length > B.people) delete talks[Object.keys(talks).filter((id) => id !== other).reduce((a, b) => (latest(b) < latest(a) ? b : a)) as CharacterId];
}

export function forget(me: Character, other: CharacterId, topic?: string): void {
  if (topic) delete me.talks?.[other]?.[topic];
  if (!topic || !Object.keys(me.talks?.[other] ?? { x: 0 }).length) delete me.talks?.[other];
}

/** คนที่นัดไว้และยังไม่ได้ไป */
export function appointedWith(ctx: Ctx, me: Character): Character | undefined {
  const id = Object.keys(me.talks ?? {}).find((x) => ctx.state.characters[x as CharacterId] && recalled(me, x as CharacterId, 'date') !== undefined) as CharacterId | undefined;
  return id ? ctx.state.characters[id] : undefined;
}

// ---- ท่าที ----

const ESTATE_RANK: Record<Estate, number> = { royal: 3, noble: 2, phrai_luang: 1, phrai_som: 1, that: 0, monk: 1, foreigner: 1, merchant: 1 };

/** who อยากคุยกับ me แค่ไหน — รู้จักกันมา เคยช่วยกัน เคยขัดใจกัน นิสัยของเขา ฐานะที่ห่างกัน และเคยปฏิเสธไปเมื่อไม่นาน */
export function leaning(ctx: Ctx, who: Character, me: Character): number {
  const B = ctx.content.balance.talk;
  const L = B.leaning;
  const both = (kind: RelationKind) => Math.max(strength(ctx, who, me, kind), strength(ctx, me, who, kind));
  const refused = recalled(me, who.id, 'refused');
  return clamp01(L.base
    + L.familiar * both('acquaintance') + L.friend * both('friend')
    + L.gratitude * strength(ctx, who, me, 'gratitude') + L.grudge * strength(ctx, who, me, 'grudge')
    + L.agreeable * (who.personality.agreeableness - 0.5) + L.bold * (who.personality.boldness - 0.5)
    + L.estate * Math.abs(ESTATE_RANK[who.social.estate] - ESTATE_RANK[me.social.estate])
    + L.speech * Math.min(50, me.skills['speech'] ?? 0)
    + (refused !== undefined && yearOf(ctx, ctx.state.meta.day) - refused < B.refusedYears ? L.refused : 0));
}

/** เรื่องของคนสองคนที่อาจเป็นคู่กัน: 18 ขึ้นไปทั้งคู่ ยังอยู่ และไม่ใช่ญาติ */
export function mayCourt(ctx: Ctx, a: Character | undefined, b: Character | undefined): boolean {
  return isAlive(a) && isAlive(b) && a.id !== b.id && a.sex !== b.sex && grown(ctx, a, b) && Math.min(ageOf(ctx, a), ageOf(ctx, b)) >= 18
    && !tieClass(ctx, a, b) && (a.dynastyId === null || a.dynastyId !== b.dynastyId);
}

/** เรื่องที่มีข้อ courting เล่าต่อได้ไหมกับคนชุดนี้ */
export const talkAllowed = (ctx: Ctx, def: GameEventDef, bindings: Record<string, CharacterId>): boolean =>
  !def.courting || mayCourt(ctx, ctx.state.characters[bindings['actor']!], ctx.state.characters[bindings[def.courting]!]);

// ---- เงื่อนไข ----

type TalkCondition = Extract<ConditionFact, { type: 'nature' | 'relation' | 'leaning' | 'recall' | 'courting' | 'local' }>;
const within = (n: number, c: { min?: number; max?: number }) => n >= (c.min ?? -Infinity) && n < (c.max ?? Infinity);

/** max ไม่รวมปลาย — ช่วงต่อกันได้โดยไม่ซ้อน (unsure = [0.4, 0.55) · willing = [0.55, …)) */
export function talkHolds(ctx: Ctx, me: Character, c: TalkCondition, who: (role: string) => Character | undefined): boolean {
  const other = c.role ? who(c.role) : me;
  if (!other) return false;
  switch (c.type) {
    case 'nature': return within(other.personality[c.trait], c);
    case 'relation': {
      const [from, to] = c.by ? [other, me] : [me, other];
      return within(c.kind === 'affection' || c.kind === 'awe' ? bond(ctx, from, to, c.kind) : strength(ctx, from, to, c.kind), c);
    }
    case 'leaning': return within(leaning(ctx, other, me), c);
    case 'recall': {
      const year = recalled(me, other.id, c.topic);
      return year !== undefined && (c.within === undefined || yearOf(ctx, ctx.state.meta.day) - year <= c.within);
    }
    case 'courting': return me.betrothal?.toId === other.id
      || Object.values(ctx.state.intents).some((i) => i.actorId === me.id && i.targetId === other.id && ctx.content.intents[i.kind]?.target === 'court');
    case 'local': return !!other.local && (!c.trade || c.trade.includes(other.local.trade)) && (!c.distance || c.distance.includes(other.local.distance));
  }
}
