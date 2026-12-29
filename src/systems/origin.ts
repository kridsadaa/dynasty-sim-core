import { yearStart, ageOf, isAlive, yearOf, type Ctx } from '../core/ctx';
import { Rng } from '../core/rng';
import type { Character, Distance, KinHome, Manner, Personality, Visits } from '../core/types';
import { joinHousehold, livingSpouse, marriedShare, marriesThisYear, pickName, spawnCharacter, spouseAgeFor, wedAges } from './factory';
import { kinHomeOf, kinName, mannerOf, nearness, originKin, uncleWord } from './kinfolk';
import { placeName, spokenPlace } from './places';
import { comeOfAge, pursuitOf } from './homelife';
import { yearlyDeathRisk } from './mortality';
import { bond } from './will';

// ============================================================================
// ครอบครัวตอนเริ่มเกม (PLAN ข้อ 20 ข ค) — ใครยังอยู่ อยู่เรือนไหน และบ้านเลี้ยงลูกอย่างไร
//
//  รับพ่อกับแม่คู่ไหนก็ได้ ฐานะของญาติเอาจากพ่อหรือแม่คนนั้น จึงใช้กับฉากเริ่มแบบอื่นได้ (ลูกชาวนา ลูกคนค้า)
//  เดินทีละปีตั้งแต่ปีที่ปู่ย่าแต่งจนถึงวันเริ่ม ด้วยกติกาแต่งงาน มีลูก และความเสี่ยงตายของเกมเอง
//  ใช้ตัวสุ่มแยกที่คิดจาก seed — ลำดับสุ่มหลักของเกมไม่ขยับ
//  ลูกพี่ลูกน้องและคู่ครองของลุงป้าน้าอาไม่ได้จำลอง (เหมือน local.wed ของคนรู้จัก)
// ============================================================================

const K = (ctx: Ctx) => ctx.content.balance.kinfolk;

/** ctx ที่ใช้ตัวสุ่มของครอบครัว — state เดียวกัน */
export function originCtx(ctx: Ctx): Ctx {
  let h = 0x811c9dc5;
  for (const c of `origin:${ctx.state.meta.seed}`) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
  return { ...ctx, rng: new Rng(h >>> 0) };
}

/** ฝ่ายหนึ่งของผัง: ปีเกิด (แบบ birthYear ของ spawnCharacter = ปีเริ่ม − อายุ) และปีตาย */
export interface Side {
  wedYear: number;
  father: { born: number; died: number | null };
  mother: { born: number; died: number | null };
  siblings: Array<{ born: number; sex: 'm' | 'f' }>;
}

/**
 * เดินเรือนของปู่ย่าทีละปี: child = ปีเกิดของพ่อหรือแม่ (ต้องเกิดแน่) now = ปีเริ่มเรื่อง
 * birthYear ในฉากคลาดจากวันเกิดจริงได้หนึ่งปี → ลูกห่างกันในเลขปีอย่างน้อย minGapYears + 1 และแม่ไม่เกิน maxMotherAge − 1
 */
export function drawSide(ctx: Ctx, child: number, now: number): Side {
  const B = ctx.content.balance.world.births;
  const [lo, hi] = wedAges(ctx, 'm');
  const wedYear = child - 2 - Math.floor(ctx.rng.range(0, K(ctx).earlyYears + 1));
  const hisAge = Math.max(lo + 1, lo + Math.floor(ctx.rng.range(0, hi - lo + 1)));
  const father: Side['father'] = { born: wedYear - hisAge, died: null };
  const mother: Side['mother'] = { born: wedYear - spouseAgeFor(ctx, 'f', hisAge), died: null };
  const gap = B.minGapYears + 1;
  const kids: Array<{ born: number; sex: 'm' | 'f'; dead?: true }> = [];
  let last = -Infinity;
  for (let y = wedYear + 2; y < now; y++) {
    // ตายได้หลังจากพ่อหรือแม่ของเราเกิดแล้วเท่านั้น
    if (y > child) for (const p of [father, mother]) if (p.died === null && ctx.rng.chance(yearlyDeathRisk(ctx, y - 1 - p.born))) p.died = y;
    for (const k of kids) if (!k.dead && ctx.rng.chance(yearlyDeathRisk(ctx, y - 1 - k.born))) k.dead = true;
    if (y === child) { last = y; continue; }
    const room = kids.filter((k) => !k.dead).length < K(ctx).maxSiblings;
    const free = y - last >= gap && (y > child || child - y >= gap) && y - mother.born <= B.maxMotherAge - 1;
    if (room && free && father.died === null && mother.died === null && ctx.rng.chance(B.yearlyChance)) {
      kids.push({ born: y, sex: ctx.rng.chance(0.5) ? 'm' : 'f' });
      last = y;
    }
  }
  return { wedYear, father, mother, siblings: kids.filter((k) => !k.dead).map(({ born, sex }) => ({ born, sex })) };
}

/** ตายไปก่อนเริ่มเรื่อง */
export function diedBefore(ctx: Ctx, c: Character, year: number): void {
  c.deathDay = yearStart(ctx, year) + Math.floor(ctx.rng.range(0, 365));
  c.deathCause = ageOf(ctx, c, c.deathDay) >= ctx.content.balance.mortality.oldAgeCause ? 'situation:old_age' : 'situation:illness';
}

const pickKey = <T extends string>(ctx: Ctx, w: Record<T, number>): T => ctx.rng.weighted(Object.keys(w) as T[], (k) => w[k])!;

/** เรือนใหม่ของญาติ — ต่างเมืองได้เฉพาะเมืองที่ญาติฝ่ายคู่ครองอยู่ได้ (places.json inLaws) */
function openHome(ctx: Ctx, capital: string): string {
  const homes = ctx.state.meta.origin!.homes;
  const distance = pickKey<Distance>(ctx, K(ctx).distance);
  const visits = pickKey<Visits>(ctx, K(ctx).visits[distance]);
  const towns = Object.values(ctx.content.places).filter((p) => p.inLaws && p.id !== capital);
  const placeId = distance === 'far' ? ctx.rng.weighted(towns, (p) => p.population)?.id ?? capital : capital;
  const id = `home_${Object.keys(homes).length + 1}`;
  homes[id] = { placeId, distance, visits } as KinHome;
  return id;
}

/** พี่น้องของพ่อหรือแม่ (child) และที่อยู่ของทุกคนในฝ่ายนี้ */
export function settleSide(ctx: Ctx, child: Character, grand: [Character, Character], side: Side, taken: Set<string>): void {
  const S = ctx.state;
  const [father, mother] = grand;
  const year = yearOf(ctx, S.meta.day);
  const ours = S.households[child.householdId!]!;
  const kids = side.siblings.map((k) => {
    const name = pickName(ctx, k.sex, child.social.estate, taken);
    taken.add(name);
    // ชั้นของพ่อแม่ไม่ส่ง dynastyId: ตระกูลของผู้เล่นนับจากพ่อลงมา
    const c = spawnCharacter(ctx, { name, sex: k.sex, birthYear: k.born, estate: child.social.estate, father, mother, householdId: null });
    c.kinHome = { id: '' };
    if (ctx.rng.chance(marriedShare(ctx, k.sex, year - k.born))) c.kinHome.wed = true;
    return c;
  });
  for (const g of grand) {
    const node = S.familyNodes[g.familyNodeId]!;
    node.childIds.sort((a, b) => S.familyNodes[a]!.birthYear - S.familyNodes[b]!.birthYear);
  }
  const elders = grand.filter(isAlive);
  // ลูกสาวคนสุดท้องอยู่กับพ่อแม่ (lore: kinship.youngest_daughter_house) ไม่มีลูกสาวก็ลูกคนสุดท้อง
  const keeper = [...kids].reverse().find((c) => c.sex === 'f') ?? kids[kids.length - 1];
  const root = keeper && (elders.length || kids.some((c) => ageOf(ctx, c) >= 18)) ? openHome(ctx, ours.placeId) : undefined;
  for (const c of [...elders, ...kids]) {
    // ไม่เหลือลูกคนอื่น: พ่อแม่มาอยู่กับเรา · น้องที่ยังเล็กและไม่มีผู้ใหญ่เหลือก็เช่นกัน
    if (!root) {
      delete c.kinHome;
      joinHousehold(ctx, c, ours);
    } else {
      const own = c.kinHome?.wed && c !== keeper;
      c.kinHome = { ...c.kinHome, id: own ? openHome(ctx, ours.placeId) : root };
    }
    comeOfAge(ctx, c, pursuitOf(ctx, c));
  }
}

/** แบบบ้าน: ความผูกพันในเรือนสุ่มแล้วโน้มตามนิสัยพ่อแม่ → แบบบ้าน → นิสัยลูกโน้มตามคนละไม่เท่ากัน */
export function drawManner(ctx: Ctx, parents: readonly Character[], kids: readonly Character[]): Manner {
  const W = K(ctx).warmth;
  const kindly = parents.reduce((n, p) => n + p.personality.agreeableness, 0) / parents.length - 0.5;
  const warmth = Math.round((ctx.rng.range(-W.spread, W.spread) + kindly * W.fromNature) * 100) / 100;
  const manner = mannerOf(ctx, parents, warmth);
  for (const k of kids) {
    k.raisedIn = { manner, warmth };
    for (const [trait, by] of Object.entries(K(ctx).lean[manner]) as Array<[keyof Personality, number]>) {
      const v = k.personality[trait] + by * ctx.rng.range(0, K(ctx).leanMax);
      k.personality[trait] = Math.round(Math.max(0.15, Math.min(0.85, v)) * 100) / 100;
    }
  }
  return manner;
}

// ---- บอกผู้เล่นตอนเริ่ม ------------------------------------------------------

const COUNT = ['', 'หนึ่งคน', 'สองคน', 'สามคน', 'สี่คน', 'ห้าคน', 'หกคน', 'เจ็ดคน', 'แปดคน'];
const HOW: Record<Manner, string> = {
  kind: 'พ่อกับแม่เรือนนี้ไม่ค่อยดุใคร ของแตกก็ถามก่อนว่าบาดมือไหม',
  strict: 'พ่อกับแม่เรือนนี้ถือเรื่องมารยาท เด็กกินข้าวเสร็จต้องล้างชามของตัวเอง',
  distant: 'เรือนนี้กินข้าวกันเงียบๆ พ่อกับแม่ถามลูกแต่เรื่องที่ต้องถาม',
  easy: 'พ่อกับแม่เรือนนี้ปล่อยให้ลูกเล่นจนมืด กลับมาเมื่อไรข้าวก็ยังอยู่ในหม้อ',
};
/** นิสัยจริงของเด็กวันนี้: เป็นไปอย่างบ้าน หรือไม่เป็น */
const CHILD: Record<Manner, { trait: keyof Personality; high: boolean; yes: string; no: string }> = {
  kind: { trait: 'agreeableness', high: true, yes: 'ใครขออะไร{me}ก็ให้ง่ายๆ', no: 'แต่{me}ดื้อ ใครบอกอะไรต้องถามก่อนว่าทำไม' },
  strict: { trait: 'boldness', high: false, yes: '{me}รอให้ผู้ใหญ่พูดก่อนเสมอ', no: 'แต่{me}ไม่กลัวไม้เรียว ถูกดุแล้วก็ยังปีนต้นไม้ต้นเดิม' },
  distant: { trait: 'neuroticism', high: true, yes: '{me}คอยดูหน้าคนอื่นก่อนพูด', no: 'แต่{me}ไม่เดือดร้อน หาอะไรเล่นเองได้ทั้งวัน' },
  easy: { trait: 'boldness', high: true, yes: '{me}เห็นอะไรก็อยากลอง ไม่ค่อยถามใครก่อน', no: 'แต่{me}ไม่ใช่เด็กซน ไปไหนต้องมีคนจูง' },
};

const WHERE = (ctx: Ctx, h: KinHome) => (h.distance === 'far' ? `ที่${placeName(ctx, h.placeId)}` : h.distance === 'near' ? 'ในละแวกเดียวกัน' : 'คนละตำบล');
const OFTEN: Record<Visits, string> = { often: 'ไปมาหาสู่กันบ่อย', feast: 'เจอกันตอนมีงาน', seldom: 'นานๆ จึงได้เจอกัน' };

/** ฝ่ายหนึ่งในหนึ่งบรรทัด: ผู้เฒ่ายังอยู่ไหม อยู่เรือนใคร และมีลุงป้าน้าอากี่คน */
function sideLine(ctx: Ctx, me: Character, parent: Character): string {
  const S = ctx.state;
  const node = S.familyNodes[parent.familyNodeId]!;
  const [manWord, womanWord] = parent.sex === 'm' ? ['ปู่', 'ย่า'] : ['ตา', 'ยาย'];
  const of = (id: typeof node.fatherId) => { const n = id ? S.familyNodes[id] : undefined; return n && { n, c: n.characterId ? S.characters[n.characterId] : undefined }; };
  const olds = [[manWord, of(node.fatherId)], [womanWord, of(node.motherId)]] as const;
  const alive = olds.flatMap(([w, x]) => (x && isAlive(x.c) ? [{ name: `${w}(${x.n.name})`, c: x.c }] : []));
  const dead = olds.flatMap(([w, x]) => (x && !isAlive(x.c) ? [`${w}ตายไปตั้งแต่ พ.ศ. ${x.n.deathYear ?? yearOf(ctx, x.c!.deathDay!)}`] : []));
  const kin = originKin(ctx).filter((c) => { const n = S.familyNodes[c.familyNodeId]!; return n.id !== node.id && !!n.fatherId && n.fatherId === node.fatherId; });
  const parts: string[] = [];
  const home = alive[0] && kinHomeOf(ctx, alive[0].c);
  if (alive.length) parts.push(`${alive.map((a) => a.name).join('กับ')}${home ? `อยู่เรือน${WHERE(ctx, home)} ${OFTEN[home.visits]}` : 'อยู่เรือนเดียวกับเรา'}`);
  parts.push(...dead);
  if (kin.length) {
    const by = new Map<string, number>();
    for (const c of kin) { const w = uncleWord(ctx, me, c)!; by.set(w, (by.get(w) ?? 0) + 1); }
    parts.push(`มี${[...by].map(([w, n]) => `${w}${COUNT[n]}`).join(' ')}`);
  } else if (!alive.length) parts.push(`ฝ่าย${parent.sex === 'm' ? 'พ่อ' : 'แม่'}ไม่เหลือใคร`);
  return parts.join(' ');
}

/** 3–4 บรรทัดตอนเริ่มชีวิตใหม่ — จากคนและนิสัยจริงของเกมนี้ */
export function openingLines(ctx: Ctx): string[] {
  const S = ctx.state;
  const me = S.characters[S.meta.playerCharacterId];
  const node = me && S.familyNodes[me.familyNodeId];
  if (!me?.raisedIn || !node || !S.meta.origin) return [];
  const parents = [node.fatherId, node.motherId].flatMap((id) => { const c = id ? S.familyNodes[id]?.characterId : undefined; return c ? [S.characters[c]!] : []; });
  const m = CHILD[me.raisedIn.manner];
  const turned = m.high === me.personality[m.trait] >= 0.5;
  return [...parents.map((p) => sideLine(ctx, me, p)), HOW[me.raisedIn.manner], (turned ? m.yes : m.no).replace('{me}', me.name)];
}

// ---- ปีต่อๆ มา ---------------------------------------------------------------

const list = (names: string[]) => names.slice(0, 2).join('กับ');

/** การไปมาหาสู่ของปีที่แล้ว ตอนผู้เล่นยังเด็ก — บันทึกอย่างเดียว เล่าจากเรือนที่ยังมีคนอยู่จริง */
function visitLine(ctx: Ctx, me: Character): string | undefined {
  if (ageOf(ctx, me) > 14 || !me.householdId || !ctx.rng.chance(K(ctx).visitLineChance)) return undefined;
  const homes = new Map<string, Character[]>();
  for (const c of originKin(ctx, true)) homes.set(c.kinHome!.id, [...(homes.get(c.kinHome!.id) ?? []), c]);
  const id = ctx.rng.pick([...homes.keys()]);
  if (!id) return undefined;
  const h = ctx.state.meta.origin!.homes[id]!;
  const people = homes.get(id)!.sort((a, b) => a.birthDay - b.birthDay);
  const who = list(people.map((c) => kinName(ctx, c)));
  const say = h.visits === 'seldom' ? [`ปีที่แล้วไม่ได้เจอ${who}เลย`]
    : nearness(ctx, me, people[0]!).how === 'far' ? [`ปีที่แล้ว${who}มาจาก${spokenPlace(ctx, h.placeId)} ค้างที่เรือนเราหลายคืน`]
    : h.visits === 'feast'
    ? [`ปีที่แล้ว${who}มาช่วยงานที่เรือนเรา ${me.name}ได้ขนมกลับเข้านอนด้วย`, `ปีที่แล้วเจอ${who}ในงานวัด ${me.name}ถูกจับยืนเทียบความสูงกับเสาศาลา`, `ปีที่แล้ว${who}มาไหว้ผู้ใหญ่ที่เรือนเรา อยู่จนเย็นแล้วก็กลับ`]
    : ageOf(ctx, me) < 10
      ? [`ปีที่แล้ว${who}มาหาแทบทุกเดือน ${me.name}จำเสียงเดินขึ้นบันไดได้`, `ปีที่แล้ว${me.name}ไปค้างเรือน${who}หลายหน กลับมาแล้วเล่าไม่หยุด`]
      : [`ปีที่แล้ว${me.name}เดินไปเรือน${who}เองได้แล้ว ไปบ่อยจนไม่มีใครถามว่ามาทำไม`, `ปีที่แล้วที่เรือน${who}มีชามของ${me.name}วางไว้ใบหนึ่ง`];
  // บทเดิมไม่เล่าซ้ำ — เรือนที่นานๆ เจอและเรือนต่างเมืองเล่าได้เรือนละครั้ง
  const told = (ctx.state.meta.origin!.told ??= []);
  const key = (i: number) => (say.length === 1 ? id : `${h.visits}${h.visits === 'often' && ageOf(ctx, me) < 10 ? 'y' : ''}${i}`);
  const i = ctx.rng.pick(say.map((_, n) => n).filter((n) => !told.includes(key(n))));
  if (i === undefined) return undefined;
  told.push(key(i));
  return say[i];
}

/** ทุก 1 ม.ค.: ญาติรุ่นแรกออกเรือน เรื่องไปมาหาสู่ และจดว่าเด็กที่อายุครบ 15 โตมาในเรือนแบบไหน */
export function originYearTick(ctx: Ctx): string[] {
  const S = ctx.state;
  if (!S.meta.origin) return [];
  const out: string[] = [];
  const me = S.characters[S.meta.playerCharacterId];
  for (const c of originKin(ctx)) {
    if (c.kinHome!.wed || livingSpouse(ctx, c) || !marriesThisYear(ctx, c.sex, ageOf(ctx, c))) continue;
    c.kinHome!.wed = true;
    if (me) out.push(`${kinName(ctx, c)}ออกเรือนแล้ว`);
  }
  for (const c of Object.values(S.characters)) {
    if (!isAlive(c) || c.raisedIn || c.dynastyId !== S.meta.playerDynastyId || ageOf(ctx, c) !== 15) continue;
    const node = S.familyNodes[c.familyNodeId];
    const parents = [node?.fatherId, node?.motherId].flatMap((id) => { const p = id ? S.familyNodes[id]?.characterId : undefined; const ch = p ? S.characters[p] : undefined; return isAlive(ch) && ch.householdId === c.householdId ? [ch] : []; });
    if (!parents.length) continue; // ไม่ได้โตกับพ่อแม่ — ไม่มีอะไรให้จด
    const love = parents.reduce((n, p) => n + bond(ctx, c, p, 'affection'), 0) / parents.length;
    c.raisedIn = { manner: mannerOf(ctx, parents, love - ctx.content.balance.bond.affection) };
  }
  const visit = isAlive(me) && me.raisedIn ? visitLine(ctx, me) : undefined;
  if (visit) out.push(visit);
  return out;
}
