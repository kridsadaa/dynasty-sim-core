import { type Ctx } from '../core/ctx';
import type { Character, Estate } from '../core/types';
import { clamp01 } from '../core/rng';
import { officeRank } from './career';
import { housemates, isBound, parentOf, raisedFromSlave, sharedChildren } from './facts';
import { livingSpouse } from './factory';
import { institutionActive } from './eras';

// ============================================================================
// ฐานะของคนหนึ่งต่ออีกคนหนึ่ง — คิดสดจากข้อเท็จจริงทุกครั้ง ไม่มีคะแนนเก็บในเซฟ
//  voice = พูด ขอ ขัด หรือปฏิเสธได้แค่ไหน (0.5 = เสมอกัน) · away = ออกไปแล้วมีทางไปแค่ไหน (0.5 = กลางๆ)
//  ใช้ที่: ขอหย่า (wives.ts) เมียหลวงกีดกัน (wives.ts) เมียที่เคยเป็นทาสขอลาหรือหนี (raisedWife.ts) และความเสี่ยงของตัวเลือก (will.ts source 'standing')
//  facts = เหตุที่ผู้เล่นอ่านได้ (หน้าเรื่องและหน้าคน) ไม่บอกตัวเลข
//  ตัวเลขทุกตัวเป็นของเกม (balance.json › standing) lore: event.raised_wife_leaving
// ============================================================================

export interface StandingFact { text: string; voice: number; away: number }
export interface Standing { voice: number; away: number; facts: StandingFact[] }

const ESTATE_RANK: Record<Estate, number> = { royal: 3, noble: 2, phrai_luang: 1, phrai_som: 1, that: 1, monk: 1, foreigner: 1, merchant: 1 };

export function standing(ctx: Ctx, who: Character, toward: Character): Standing {
  const B = ctx.content.balance.standing;
  const nodes = ctx.state.familyNodes;
  const facts: StandingFact[] = [];
  const add = (text: string, [voice, away]: [number, number], times = 1) => facts.push({ text, voice: voice * times, away: away * times });
  const married = !!nodes[who.familyNodeId]?.spouseIds.includes(toward.familyNodeId);

  if (isBound(ctx, who)) add('ยังมีค่าตัวอยู่กับเรือน', B.bound);
  else if (married && raisedFromSlave(ctx, who, toward) && institutionActive(ctx, 'slavery')) add('เคยเป็นทาสในเรือนนี้', B.raised);
  else if (married && who.wifeRank === 'minor') add('เป็นเมียน้อย', B.minor);

  if (parentOf(ctx, toward, 'mother')?.id === who.id || parentOf(ctx, toward, 'father')?.id === who.id) add('เป็นพ่อแม่', B.parent);
  else if (parentOf(ctx, who, 'mother')?.id === toward.id || parentOf(ctx, who, 'father')?.id === toward.id) add('เป็นลูก', B.child);

  const gap = ESTATE_RANK[who.social.estate] - ESTATE_RANK[toward.social.estate];
  if (gap) add(gap < 0 ? 'ตระกูลเดิมต่ำกว่า' : 'ตระกูลเดิมสูงกว่า', B.estate, gap);
  if (officeRank(ctx, toward) !== undefined && officeRank(ctx, who) === undefined && !married) add('อีกฝ่ายมีตำแหน่ง', B.office);

  const kids = married ? sharedChildren(ctx, who, toward).length : 0;
  if (kids) add(`มีลูกด้วยกัน ${kids} คน`, B.sharedChild, Math.min(3, kids));

  const home = kinHome(ctx, who);
  if (home) add(`มีเรือน${home}ให้ไปหา`, B.kinHome);
  else if (married && raisedFromSlave(ctx, who, toward)) add('ไม่มีเรือนญาติที่รู้จัก', B.noHome);
  if (who.social.wealth >= B.meansAt) add('มีเงินของตัวเอง', B.means);

  const sum = (k: 'voice' | 'away') => clamp01(0.5 + facts.reduce((n, f) => n + f[k], 0));
  return { voice: sum('voice'), away: sum('away'), facts };
}

/** พ่อแม่หรือพี่น้องที่ยังอยู่และอยู่คนละเรือน — ที่ที่ไปพึ่งได้จริงในเกม */
function kinHome(ctx: Ctx, who: Character): string | undefined {
  const here = new Set(housemates(ctx, who).map((c) => c.id));
  const away = (c: Character | undefined) => !!c && !!c.householdId && !here.has(c.id);
  if (away(parentOf(ctx, who, 'mother')) || away(parentOf(ctx, who, 'father'))) return 'พ่อแม่';
  const nodes = ctx.state.familyNodes;
  const me = nodes[who.familyNodeId];
  const siblings = [me?.motherId, me?.fatherId].flatMap((id) => (id ? nodes[id]?.childIds ?? [] : []));
  return siblings.some((id) => {
    const c = nodes[id]?.characterId ? ctx.state.characters[nodes[id]!.characterId!] : undefined;
    return c && c.id !== who.id && c.deathDay === null && away(c);
  }) ? 'พี่น้อง' : undefined;
}

/** บรรทัดที่ผู้เล่นอ่าน: "ยังมีค่าตัวอยู่กับเรือน · มีลูกด้วยกัน 1 คน" — ไม่มีเหตุใดเลย = undefined */
export const standingLine = (ctx: Ctx, who: Character, toward: Character): string | undefined =>
  standing(ctx, who, toward).facts.map((f) => f.text).join(' · ') || undefined;

/** ป้ายของเมียผู้เล่น — คู่อื่นไม่ติดป้าย */
export const wifeStanding = (ctx: Ctx, wife: Character, man: Character): string | undefined =>
  livingSpouse(ctx, wife)?.id === man.id && raisedFromSlave(ctx, wife, man) ? standingLine(ctx, wife, man) : undefined;
