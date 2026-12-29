// npm run sim:repeat [-- เกม=3] [competent|plain|random] [เลื่อน seed] — ตัววัดความซ้ำ (docs/design-era-life.md ข้อ ก)
//  บอตเล่นเกม แล้วนับว่าผู้เล่นจะเจอบทเดิมและภาพเดิมบ่อยแค่ไหน แยกตามยุค · โปรเซสเดียว เกมละราว 3–6 วินาที
//  ดูอย่างเดียว ไม่ทอยลูกเต๋าของเกม (simrepeat.test.ts เทียบสภาพเกมก่อนและหลังดู)
//  บอตบอกความซ้ำได้ แต่บอกความเบื่อไม่ได้ · ตัวเลขในเอกสารวัดจาก 14 เกม เทียบกันต้องใช้จำนวนเกมและ seed เดียวกัน
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { pickArt, type ArtManifest } from './art/select';
import { yearOf, type Ctx } from './core/ctx';
import type { ContentDB } from './core/types';
import { eventView } from './engine/views';
import { loadContent, playCompetent, type Policy } from './simcompetent';
import { eraAt } from './systems/eras';
import type { PreparedEvent } from './systems/events';

export interface Seen {
  game: number;
  life: string;
  year: number;
  era: string;
  /** ask = ถามผู้เล่น · auto = ทำแทน "ตามเคย" · log = บรรทัดในบันทึก */
  kind: 'ask' | 'auto' | 'log';
  event: string;
  /** key ของบทที่แสดงจริง · บันทึกแยกแค่บรรทัดตั้งครรภ์ ที่เหลือเป็นชนิดของบรรทัด */
  text: string;
  pic?: string;
}
export interface Played { seen: Seen[]; /** ปีที่เล่นในแต่ละยุค */ years: Record<string, number>; games: number }

const json = <T>(f: string) => JSON.parse(readFileSync(f, 'utf8')) as T;

export function record(content: ContentDB, games: number, policy: Policy = 'competent', offset = 0): Played {
  const text = json<Record<string, string>>('public/content/text.th.json');
  const art = json<ArtManifest>('public/art/manifest.json');
  const seen: Seen[] = [];
  const years: Record<string, number> = {};
  for (let game = offset + 1; game <= offset + games; game++) {
    const at = (ctx: Ctx) => ({ game, life: ctx.state.meta.playerCharacterId as string, year: yearOf(ctx, ctx.state.meta.day), era: eraAt(ctx).id as string });
    playCompetent(content, game, policy, {
      event: (ctx, p: PreparedEvent) => {
        const v = eventView(ctx, p, text);
        const pic = pickArt(art, 'reality', v.artTags ?? [], v.instanceId)?.id;
        const key = v.artTags?.find((t) => t.startsWith('text:'))?.slice(5) ?? p.def.textKey;
        seen.push({ ...at(ctx), kind: 'ask', event: p.def.id, text: key, ...(pic ? { pic } : {}) });
      },
      signal: (ctx, s) => {
        if (s.type === 'habit') seen.push({ ...at(ctx), kind: 'auto', event: s.prepared.def.id, text: s.prepared.def.id });
        if (s.type === 'log') seen.push({ ...at(ctx), kind: 'log', event: s.kind, text: s.line.includes('ตั้งครรภ์') ? 'ตั้งครรภ์' : s.kind });
      },
      year: (ctx) => {
        const era = eraAt(ctx).id;
        years[era] = (years[era] ?? 0) + 1;
      },
    });
  }
  return { seen, years, games };
}

export interface Repeat {
  lives: number;
  years: number;
  askPerYear: number;
  autoPerYear: number;
  /** ส่วนของเรื่องที่ถาม ซึ่งบทนั้นเคยขึ้นแล้ว */
  textInGame: number;
  textInLife: number;
  within: Record<3 | 5 | 10, number>;
  picInGame: number;
  eras: Array<{ era: string; years: number; textInGame: number; onlyHere: number; askPerYear: number }>;
  topEvents: Array<[string, number]>;
  topPics: Array<[string, number]>;
  pregnancyPerYear: number;
}

const share = (n: number, of: number) => (of ? n / of : 0);
const count = (xs: string[]) => xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>());
const top = (xs: string[], games: number, n: number): Array<[string, number]> =>
  [...count(xs)].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => [k, v / games]);

export function measure({ seen, years, games }: Played): Repeat {
  const ask = seen.filter((s) => s.kind === 'ask');
  /** แถวที่ของชิ้นนั้นเคยขึ้นแล้วในขอบเขตเดียวกัน (และไม่เกิน span ปี นับจากครั้งล่าสุด) */
  const again = (rows: Seen[], what: (s: Seen) => string, scope: (s: Seen) => string, span = Infinity) => {
    const last = new Map<string, number>();
    return rows.filter((s) => {
      const key = `${scope(s)}|${what(s)}`;
      const before = last.get(key);
      last.set(key, s.year);
      return before !== undefined && s.year - before <= span;
    });
  };
  const game = (s: Seen) => String(s.game);
  const life = (s: Seen) => `${s.game}|${s.life}`;
  const text = (s: Seen) => s.text;
  const total = Object.values(years).reduce((a, b) => a + b, 0);
  const repeated = again(ask, text, game);
  const pics = ask.filter((s) => s.pic);
  const erasOf = new Map<string, Set<string>>();
  for (const s of ask) erasOf.set(s.event, (erasOf.get(s.event) ?? new Set()).add(s.era));
  return {
    lives: new Set(ask.map(life)).size,
    years: total,
    askPerYear: share(ask.length, total),
    autoPerYear: share(seen.filter((s) => s.kind === 'auto').length, total),
    textInGame: share(repeated.length, ask.length),
    textInLife: share(again(ask, text, life).length, ask.length),
    within: { 3: share(again(ask, text, game, 3).length, ask.length), 5: share(again(ask, text, game, 5).length, ask.length), 10: share(again(ask, text, game, 10).length, ask.length) },
    picInGame: share(again(pics, (s) => s.pic!, game).length, pics.length),
    eras: Object.entries(years).map(([era, n]) => {
      const here = ask.filter((s) => s.era === era);
      return {
        era, years: n,
        textInGame: share(repeated.filter((s) => s.era === era).length, here.length),
        onlyHere: share(here.filter((s) => erasOf.get(s.event)!.size === 1).length, here.length),
        askPerYear: share(here.length, n),
      };
    }),
    topEvents: top(ask.map((s) => s.event), games, 14),
    topPics: top(pics.map((s) => s.pic!), games, 8),
    pregnancyPerYear: share(seen.filter((s) => s.kind === 'log' && s.text === 'ตั้งครรภ์').length, total),
  };
}

export function report(r: Repeat, games: number, content: ContentDB): string[] {
  const pct = (x: number) => `${Math.round(100 * x)}%`;
  const names = new Map(content.eras.map((e) => [e.id as string, e.name]));
  const title = json<Record<string, string>>('public/content/text.th.json');
  const named = (id: string) => title[`${content.events[id as keyof typeof content.events]?.textKey}.title`] ?? id;
  return [
    `บอตเล่น ${games} เกม ${r.lives} ชีวิต ${r.years} ปี`,
    '',
    '| สิ่งที่วัด | ค่า |', '|---|---|',
    `| เรื่องที่ถามผู้เล่นต่อปี / ที่ทำแทน "ตามเคย" ต่อปี | ${r.askPerYear.toFixed(2)} / ${r.autoPerYear.toFixed(2)} |`,
    `| บทเคยอ่านแล้วในเกมเดียวกัน / ในชีวิตเดียวกัน | ${pct(r.textInGame)} / ${pct(r.textInLife)} |`,
    `| บทเดิมกลับมาภายใน 3 / 5 / 10 ปี | ${pct(r.within[3])} / ${pct(r.within[5])} / ${pct(r.within[10])} |`,
    `| ภาพเคยเห็นแล้วในเกมเดียวกัน | ${pct(r.picInGame)} |`,
    `| บรรทัด "ตั้งครรภ์" ในบันทึกต่อปี | ${r.pregnancyPerYear.toFixed(2)} |`,
    '',
    '| ยุค | ปีที่เล่น | บทซ้ำในเกม | เรื่องที่ในตัวอย่างนี้เจอแค่ยุคเดียว | ถามต่อปี |', '|---|---|---|---|---|',
    ...r.eras.map((e) => `| ${names.get(e.era) ?? e.era} | ${e.years} | ${pct(e.textInGame)} | ${pct(e.onlyHere)} | ${e.askPerYear.toFixed(2)} |`),
    '',
    `เรื่องที่ถามบ่อยที่สุดต่อเกม: ${r.topEvents.map(([k, n]) => `${named(k)} ${n.toFixed(1)}`).join(' · ')}`,
    `ภาพที่เห็นบ่อยที่สุดต่อเกม: ${r.topPics.map(([k, n]) => `${k} ${n.toFixed(1)}`).join(' · ')}`,
  ];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const games = Number(process.argv[2] ?? 3);
  const content = loadContent();
  console.log(report(measure(record(content, games, (process.argv[3] ?? 'competent') as Policy, Number(process.argv[4] ?? 0))), games, content).join('\n'));
}
