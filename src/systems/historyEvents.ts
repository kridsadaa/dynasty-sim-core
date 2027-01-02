import { examEvent } from './cloister';
import { ageOf, dayOfYear, isAlive, yearOf, type Ctx } from '../core/ctx';
import type { Character, HistoryEventSchedule } from '../core/types';
import { spawnLocal } from './acquaintance';
import { livingSpouse } from './factory';
import { campaignBindings, resolveCampaign } from './campaign';
import { prepareEvent, requirementsMet, type PreparedEvent } from './events';
import { capitalAt, placeOf } from './places';
import { allowedAt, whereabouts } from './whereabouts';

// ============================================================================
// event ตามปฏิทินประวัติศาสตร์ — ต่างจาก applyHistoricalShocks (ผลต่อทุกคนในตระกูล) ตรงที่ส่ง event ให้ผู้เล่นตัดสินใจ
//  ตารางอยู่ใน rules.json "historyEvents": [{ year, day (นับจาก 1 ม.ค. = 0), event, minAge }]
//  ใช้กับศึกพม่า 2308–2310 (docs/design-war-2308.md) — role "refugee" สร้างคนรู้จักจากต่างเมืองขึ้นมาให้
//  ผู้เล่นตายแล้ว/อายุไม่ถึง minAge → ข้าม (ไม่เลื่อน event ไปให้ผู้สืบ)
// ============================================================================

export function historyEventsToday(ctx: Ctx): PreparedEvent[] {
  const S = ctx.state;
  const player = S.characters[S.meta.playerCharacterId];
  if (!isAlive(player)) return [];
  const year = yearOf(ctx, S.meta.day);
  const day = dayOfYear(ctx, S.meta.day);
  const out: PreparedEvent[] = [];
  for (const s of ctx.content.historyEvents) {
    if (!s.event || s.year !== year || s.day !== day || ageOf(ctx, player) < (s.minAge ?? 0)) continue;
    if (s.place === 'capital' && placeOf(ctx, player) !== capitalAt(ctx)) { // อยู่ต่างเมือง — ได้แค่ข่าว (historyNewsToday) หรือเลือกเดินทางไปดู
      if (canVisit(ctx, player, s)) out.push(visitEvent(ctx, player, s.event, s.awayNews!));
      continue;
    }
    if (s.event === 'plague.news' && (S.meta.plague || (S.meta.pastEpidemic !== undefined && yearOf(ctx, S.meta.day) === ctx.content.history.find((h) => h.tag === S.meta.pastEpidemic)?.year))) continue; // เซฟเก่าที่ได้ข่าวหรือผ่านโรคนี้ไปแล้ว
    const def = ctx.content.events[s.event];
    const exam = def && examEvent(ctx, player, def); // บวชยังไม่ครบปีตอนหมายมา
    if (exam) { out.push(exam); continue; }
    if (!def || !allowedAt(def, whereabouts(ctx, player))) continue; // เช่น เณรอยู่วัดไม่ได้ไปงานสมโภช
    // role son/kin = ญาติชายในเรือนที่ส่งไปทัพแทนได้ (systems/campaign.ts) — ไม่มีคนก็ไม่ผูก
    const bindings: Record<string, Character['id']> = { actor: player.id, ...campaignBindings(ctx, player, Object.keys(def.roles)) };
    const spouse = 'spouse' in def.roles && livingSpouse(ctx, player);
    if (spouse) bindings.spouse = spouse.id;
    // ครูของพระที่ผู้เล่นคุม (temple2308.go)
    const mentor = 'mentor' in def.roles ? S.characters[player.cloister?.mentorId ?? ''] : undefined;
    if (isAlive(mentor)) bindings.mentor = mentor.id;
    const age = ageOf(ctx, player);
    if (def.trigger.ageRange && (age < def.trigger.ageRange[0] || age > def.trigger.ageRange[1])) continue;
    if (!requirementsMet(ctx, def, player, bindings)) continue;
    if ('refugee' in def.roles) {
      bindings.refugee = spawnLocal(ctx, player, {
        sex: ctx.rng.chance(0.5) ? 'm' : 'f', age: Math.round(ctx.rng.range(22, 50)), distance: 'far',
      }).id;
    }
    out.push(prepareEvent(ctx, s.event, bindings));
  }
  return out;
}

/** ถามว่าจะไปดูงานใหญ่ในกรุงไหม — ตัวเลือก "ไป" ต่อด้วยเรื่องที่อยู่ใน $go (เดินทางไปกลับในใจ ไม่ย้ายเรือน) */
export const visitEvent = (ctx: Ctx, player: Character, go: string, news: string, vars: Record<string, string> = {}): PreparedEvent =>
  prepareEvent(ctx, 'visit.capital', { actor: player.id }, { ...vars, go, news } as never);

/** ไปได้จริงไหม: โตพอ มีค่าเรือ แรงดี ไม่ติดทัพหรือวัด — ไม่ได้ = ได้แค่ข่าว */
export function fitToVisit(ctx: Ctx, player: Character): boolean {
  const def = ctx.content.events['visit.capital'];
  return !!def && whereabouts(ctx, player) === 'home' && ageOf(ctx, player) >= (def.trigger.ageRange?.[0] ?? 0) && requirementsMet(ctx, def, player, { actor: player.id });
}
const canVisit = (ctx: Ctx, player: Character, s: HistoryEventSchedule): boolean => !!s.travel && !!s.event && !!s.awayNews && fitToVisit(ctx, player);

/** เรื่องที่เกิดในเมืองหลวงวันนี้ แต่ผู้เล่นอยู่เมืองอื่น → บรรทัดข่าวแทน event */
export function historyNewsToday(ctx: Ctx): string[] {
  const S = ctx.state;
  const player = S.characters[S.meta.playerCharacterId];
  if (!isAlive(player) || placeOf(ctx, player) === capitalAt(ctx)) return [];
  const year = yearOf(ctx, S.meta.day);
  const day = dayOfYear(ctx, S.meta.day);
  return ctx.content.historyEvents.flatMap((s) =>
    s.place === 'capital' && s.awayNews && s.year === year && s.day === day && ageOf(ctx, player) >= (s.minAge ?? 0) && !canVisit(ctx, player, s) ? [s.awayNews] : []);
}

/** ศึกจบวันนี้ → ข่าวชัยและผลของคนที่ถูกส่งไปแทน (ทำแม้ผู้เล่นตายแล้ว เพราะผลเป็นของเรือน) */
export function campaignResolutionsToday(ctx: Ctx): string[] {
  const S = ctx.state;
  const year = yearOf(ctx, S.meta.day);
  const day = dayOfYear(ctx, S.meta.day);
  return ctx.content.historyEvents.filter((s) => s.resolve && s.year === year && s.day === day).flatMap((s) => resolveCampaign(ctx, s.resolve!));
}
