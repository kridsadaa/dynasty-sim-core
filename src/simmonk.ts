// npm run sim:monk [-- เกม=200] [เลื่อน seed=0] [random,competent,ordain] — ตัววัดเส้นเรื่องบวชเรียน (ตารางข้อ 2 ของ docs/design-monk-path.md)
//  ผู้เล่นจำลองสามแบบ: สุ่ม / เล่นดี / ตั้งใจบวช · โปรเซสเดียว เกมละราว 2–8 วินาทีต่อแบบ
//  ดูอย่างเดียว ไม่ทอยลูกเต๋าของเกม · ตัวเลขเป็นของเกม ไม่ใช่ข้อมูลประวัติศาสตร์
import { pathToFileURL } from 'node:url';
import { ageOf, inRobe as robed, isAlive, type Ctx } from './core/ctx';
import type { Character, ContentDB } from './core/types';
import { loadContent, playCompetent, type Policy } from './simcompetent';
import { livingSpouse } from './systems/factory';
import { isMonk } from './systems/monk';
import { whereabouts } from './systems/whereabouts';

/** หนึ่งช่วงที่ผู้เล่นคุมคนหนึ่งคน (ชายเท่านั้น) */
export interface MonkLife {
  from: number;
  to: number;
  /** ถูกถามเรื่องบวชครั้งแรก / บวชไม่สึก · บวชครั้งแรกระหว่างที่คุม แล้วไปนอนวัดจริง */
  askedFirst: boolean;
  askedLife: boolean;
  /** บวชมาแล้วก่อนผู้เล่นรับช่วง */
  before: boolean;
  ordained: boolean;
  lived: boolean;
  /** ปีหลังอายุบวชไม่สึก · ในนั้นมีเมียอยู่กี่ปี */
  lateYears: number;
  lateWed: number;
  /** วันและเรื่องที่ถูกถาม ตอนเป็นพระและตอนเป็นฆราวาส (ตั้งแต่อายุ 20) */
  robeDays: number;
  robeAsked: number;
  robeKinds: number;
  layDays: number;
  layAsked: number;
  /** พรรษาที่อยู่ครบ: อยู่กี่วัน เจอกี่ฉาก (รวมวันออกพรรษา) · ออกก่อนกี่หน */
  stays: Array<{ days: number; scenes: number }>;
  early: number;
  /** บวชไม่สึก: เรื่องที่ถูกถาม และแบบของเรื่องในสิบปีแรก (อยู่ครบสิบปีหรือไม่ดูจาก monkDays) */
  monkAsked: number;
  tenKinds: number;
  /** ช่วงที่เป็นพระไม่สึก (วัน) */
  monkDays: number;
}

const inRobe = (ctx: Ctx, me: Character) => robed(me) && whereabouts(ctx, me) === 'temple';

export function watchMonks(content: ContentDB, games: number, policy: Policy, offset = 0): MonkLife[] {
  const all: MonkLife[] = [];
  for (let seed = offset + 1; seed <= offset + games; seed++) {
    let id = '';
    let life: MonkLife | undefined;
    let kinds = new Set<string>();
    let ten = new Set<string>();
    let hadOrdained = false;
    let stay = { days: 0, scenes: 0 };
    const at = (ctx: Ctx): Character | undefined => {
      const me = ctx.state.characters[ctx.state.meta.playerCharacterId]!;
      if (me.id !== id) {
        id = me.id;
        kinds = new Set();
        ten = new Set();
        hadOrdained = me.ordainedYear !== undefined;
        life = me.sex !== 'm' ? undefined : {
          from: ageOf(ctx, me), to: 0, askedFirst: false, askedLife: false, before: hadOrdained, ordained: false, lived: false, lateYears: 0, lateWed: 0,
          robeDays: 0, robeAsked: 0, robeKinds: 0, layDays: 0, layAsked: 0, stays: [], early: 0, monkAsked: 0, tenKinds: 0, monkDays: 0,
        };
        if (life) all.push(life);
      }
      return life && isAlive(me) ? me : undefined;
    };
    playCompetent(content, seed, policy, {
      event: (ctx, p) => {
        const me = at(ctx);
        if (!me || !life || p.instance.node) return;
        if (p.def.id === 'ritual.ordination') life.askedFirst = true;
        if (p.def.id === 'ritual.late_ordination') life.askedLife = true;
        if (me.robe && p.def.id.startsWith('vassa.')) stay.scenes++;
        if (isMonk(me)) { life.monkAsked++; if (life.monkDays <= 3650) { ten.add(p.def.id); life.tenKinds = ten.size; } }
        if (inRobe(ctx, me)) { life.robeAsked++; kinds.add(p.def.id); life.robeKinds = kinds.size; }
        else if (ageOf(ctx, me) >= 20) life.layAsked++;
      },
      day: (ctx) => {
        const me = at(ctx);
        if (!me || !life) return;
        const age = ageOf(ctx, me);
        life.to = age;
        if (!hadOrdained && me.ordainedYear !== undefined) { hadOrdained = true; if (!isMonk(me)) life.ordained = true; }
        if (inRobe(ctx, me)) { life.robeDays++; if (life.ordained) life.lived = true; }
        else if (age >= 20) life.layDays++;
        if (isMonk(me)) life.monkDays++;
        if (me.robe) stay.days++;
        else if (stay.days) { if (me.rains?.full) life.stays.push(stay); else life.early++; stay = { days: 0, scenes: 0 }; }
      },
      year: (ctx) => {
        const me = at(ctx);
        if (!me || !life || ageOf(ctx, me) < content.balance.ordination.lifeAge) return;
        life.lateYears++;
        if (livingSpouse(ctx, me)) life.lateWed++;
      },
    });
  }
  return all;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const part = (n: number, of: number) => (of ? `${Math.round((100 * n) / of)}% (${n}/${of})` : '–');
const perYear = (n: number, days: number) => (days ? ((365 * n) / days).toFixed(2) : '–');

export function rows(all: MonkLife[]): Array<[string, string]> {
  const men = all.filter((l) => l.to >= 20);
  const late = men.filter((l) => l.to >= 50);
  const monks = men.filter((l) => l.monkDays > 0);
  const decade = monks.filter((l) => l.monkDays >= 3650);
  const first = men.filter((l) => l.ordained);
  const stays = men.flatMap((l) => l.stays);
  const years = median(monks.map((l) => l.monkDays / 365));
  return [
    ['ชายผู้ใหญ่ที่ผู้เล่นคุม (คน)', String(men.length)],
    ['ชายที่บวชครั้งแรกแล้วไปอยู่วัดจริง', `${first.filter((l) => l.lived).length} จาก ${first.length}`],
    ['พรรษาที่อยู่ครบ: วันในวัด (มัธยฐาน / น้อยสุด)', stays.length ? `${median(stays.map((s) => s.days))} / ${Math.min(...stays.map((s) => s.days))} (${stays.length} พรรษา ออกก่อน ${sum(men.map((l) => l.early))})` : '–'],
    ['พรรษาที่อยู่ครบ: ฉากที่เจอ (มัธยฐาน / น้อยสุด)', stays.length ? `${median(stays.map((s) => s.scenes))} / ${Math.min(...stays.map((s) => s.scenes))}` : '–'],
    ['ชายผู้ใหญ่ที่เคยถูกถามเรื่องบวชครั้งแรก', part(men.filter((l) => l.askedFirst).length, men.length)],
    ['ชายที่ผู้เล่นเริ่มคุมหลังอายุ 21', part(men.filter((l) => l.from > 21).length, men.length)],
    ['ในนั้น ได้บวชระหว่างที่คุม', part(men.filter((l) => l.from > 21 && (l.ordained || l.monkDays > 0)).length, men.filter((l) => l.from > 21).length)],
    ['ชายที่อยู่ถึง 50 แล้วเคยถูกถามเรื่องบวชไม่สึก', part(late.filter((l) => l.askedLife).length, late.length)],
    ['ปีหลังอายุ 50 ที่ถูกกั้นเพราะเมียยังอยู่', part(sum(men.map((l) => l.lateWed)), sum(men.map((l) => l.lateYears)))],
    ['เรื่องที่ถูกถามต่อปี ตอนเป็นพระ / ตอนเป็นฆราวาส', `${perYear(sum(men.map((l) => l.robeAsked)), sum(men.map((l) => l.robeDays)))} / ${perYear(sum(men.map((l) => l.layAsked)), sum(men.map((l) => l.layDays)))}`],
    ['เรื่องต่อปีของคนที่บวชไม่สึก', perYear(sum(monks.map((l) => l.monkAsked)), sum(monks.map((l) => l.monkDays)))],
    ['แบบของเรื่องในสิบปีแรก คนที่อยู่ครบสิบปี (มัธยฐาน / น้อยสุด)', decade.length ? `${median(decade.map((l) => l.tenKinds))} / ${Math.min(...decade.map((l) => l.tenKinds))} (${decade.length} คน)` : '–'],
    ['แบบของเรื่องในชีวิตพระหนึ่งคน (มัธยฐาน / มากสุด)', monks.length ? `${median(monks.map((l) => l.robeKinds))} / ${Math.max(...monks.map((l) => l.robeKinds))}` : '–'],
    ['ช่วงที่เป็นพระไม่สึก (มัธยฐาน ปี)', years === undefined ? '–' : `${years.toFixed(1)} (${monks.length} คน)`],
  ];
}

const NAME: Partial<Record<Policy, string>> = { random: 'สุ่ม', competent: 'เล่นดี', ordain: 'ตั้งใจบวช' };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const games = Number(process.argv[2] ?? 200);
  const offset = Number(process.argv[3] ?? 0);
  const who = (process.argv[4] ?? 'random,competent,ordain').split(',') as Policy[];
  const content = loadContent();
  const tables = who.map((p) => rows(watchMonks(content, games, p, offset)));
  console.log(`${games} เกมต่อผู้เล่นจำลองหนึ่งแบบ (seed ${offset + 1}–${offset + games})\n`);
  console.log(`| สิ่งที่พบ | ${who.map((p) => NAME[p] ?? p).join(' | ')} |\n|---|${who.map(() => '---|').join('')}`);
  tables[0]!.forEach(([label], i) => console.log(`| ${label} | ${tables.map((t) => t[i]![1]).join(' | ')} |`));
}
