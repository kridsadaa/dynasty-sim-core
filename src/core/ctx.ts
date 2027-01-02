import { fullYears, lunarDate, solarDate, yearStartDay, type LunarDate, type SolarDate } from './calendar';
import { Rng } from './rng';
import { TagIndex } from './tags';
import type { Character, ContentDB, Day, GameState } from './types';

/** ทุก system รับ Ctx ตัวเดียว: state (mutable), content (read-only), index, rng */
export interface Ctx {
  state: GameState;
  content: ContentDB;
  tags: TagIndex;
  rng: Rng;
}

export function makeCtx(state: GameState, content: ContentDB): Ctx {
  return { state, content, tags: new TagIndex(content.tags), rng: new Rng(state.meta.rngState) };
}

/** เรียกก่อนเซฟ เพื่อเก็บสถานะ RNG ลง state */
export function commitRng(ctx: Ctx): void {
  ctx.state.meta.rngState = ctx.rng.state;
}

export function newId<T extends string>(ctx: Ctx, prefix: string): T {
  return `${prefix}_${(ctx.state.meta.nextSerial++).toString(36)}` as T;
}

export function must<T>(v: T | undefined | null, what: string): T {
  if (v === undefined || v === null) throw new Error(`missing ${what}`);
  return v;
}

/** พ.ศ. ตามปฏิทินสุริยคติ (ขึ้นปีใหม่ 1 ม.ค.) */
export const yearOf = (ctx: Ctx, day: Day): number => solarDate(ctx.content.balance.epochYear, day).year;

/** วันที่เท่าไรของปีสุริยคติ เริ่ม 0 = 1 ม.ค. */
export const dayOfYear = (ctx: Ctx, day: Day): number => solarDate(ctx.content.balance.epochYear, day).dayOfYear;

export const solarOf = (ctx: Ctx, day: Day = ctx.state.meta.day): SolarDate => solarDate(ctx.content.balance.epochYear, day);

export const lunarOf = (ctx: Ctx, day: Day = ctx.state.meta.day): LunarDate => lunarDate(ctx.content.balance.epochYear, day);

/** วันในเกมของ 1 ม.ค. ปี พ.ศ. year */
export const yearStart = (ctx: Ctx, year: number): Day => yearStartDay(ctx.content.balance.epochYear, year);

/** ครบกี่ปีเต็มจากวัน from ถึงวัน to */
export const yearsBetween = (ctx: Ctx, from: Day, to: Day = ctx.state.meta.day): number =>
  fullYears(ctx.content.balance.epochYear, from, to);

/** อายุเต็มปี (ผ่านวันเกิดปีนี้แล้วหรือยัง) */
export const ageOf = (ctx: Ctx, ch: Character, day: Day = ctx.state.meta.day): number =>
  fullYears(ctx.content.balance.epochYear, ch.birthDay, day);

export type Living = Character & { deathDay: null };

/** อายุต่ำสุดของเรื่องคู่ครองทุกอย่าง: แต่งงาน เกี้ยว รับเมีย หนีตาม ค้างเรือนเมีย ตั้งครรภ์ ฉากหนุ่มสาว — ทั้งสองฝ่าย ทั้งผู้เล่นและคนอื่น (การเลือกของเกม) */
export const WED_AGE = 18;
export const grown = (ctx: Ctx, ...people: Character[]): boolean => people.every((c) => ageOf(ctx, c) >= WED_AGE);
/** วันแรกที่ทุกคนอายุครบ WED_AGE */
export function grownDay(ctx: Ctx, ...people: Character[]): Day {
  return Math.max(...people.map((c) => {
    let day = c.birthDay + Math.floor(WED_AGE * 365.25) - 2;
    while (ageOf(ctx, c, day) < WED_AGE) day++;
    return day;
  }));
}

export const isAlive = (ch: Character | undefined): ch is Living => !!ch && ch.deathDay === null;
/** กำลังเป็นเณรอยู่ที่วัด (world.ts lifeMilestones) — ไม่อยู่เรือน: งดงานบ้าน เทศกาล เรื่องสุ่มในบ้าน */
export const isNovice = (ctx: Ctx, ch: Character): boolean =>
  ch.noviceUntilYear !== undefined && yearOf(ctx, ctx.state.meta.day) < ch.noviceUntilYear;
/** ครองผ้าเหลืองอยู่ ทั้งบวชพรรษาเดียว (robe) ตั้งใจไม่สึก (estate monk) และเณรที่อยู่ต่อจนโต (temple.stay) — อยู่วัด ไม่ทำมาหากิน ไม่มีเรื่องคู่ */
export const inRobe = (ch: Character): boolean => ch.social.estate === 'monk' || !!ch.robe || (!!ch.temple?.stay && ch.noviceUntilYear !== undefined);
