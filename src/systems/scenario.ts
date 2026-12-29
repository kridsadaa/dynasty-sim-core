import { yearStart, type Ctx } from '../core/ctx';
import type { Character, ItemId, TagId } from '../core/types';
import { setRelation, spawnLocal } from './acquaintance';
import { createDynasty, createHousehold, marry, namesInUse, pickName, relativeNames, spawnCharacter } from './factory';
import { snapshotToNode } from './handover';
import { seedLook } from './looks';
import { diedBefore, drawManner, drawSide, originCtx, settleSide } from './origin';

/**
 * ฉากเริ่มต้น (ปลายอยุธยา พ.ศ. 2288): ลูกชายคนโตวัย 7 ขวบของขุนนางชั้นผู้น้อย
 * โลกมีอดีตมาก่อน: พ่อแม่แต่งกันมา 9 ปี มีน้องคนหนึ่ง และมีผู้ใหญ่ข้างบ้าน · ปู่ย่าตายายใครยังอยู่ อยู่เรือนไหน
 * มีลุงป้าน้าอากี่คน และพ่อแม่เลี้ยงลูกอย่างไร ต่างกันทุก seed (systems/origin.ts)
 * ตัวเลขปีของเรื่องหลังเป็นของเกม (ไม่ได้มาจากเอกสาร) แต่ตั้งให้ตรงกฎของระบบ:
 * แม่ออกเรือนอายุ 18 พ่ออายุ 22 (ในช่วง balance.world.marriageAge) ลูกห่างกัน 3 ปี (balance.world.births)
 * TODO: ย้ายไปเป็น scenarios.json เมื่อมีหลายฉาก
 */
/**
 * เรื่องจบ 1 ม.ค. 2490 คือเล่นครบปี 2489 (สิ้นรัชกาลที่ 8) — ปลาย gamePeriod ใน lore/config.json (docs/design-2489.md)
 * ใช้เป็นค่าตั้งต้นของเซฟเก่าที่ไม่มี meta.endYear ด้วย
 */
export const END_YEAR = 2490;
export const START_YEAR = 2288;

/** look = แบบหน้าของตัวเอกที่ผู้เล่นเลือก (พ่อหน้าเหมือนกัน) ไม่ส่ง = ตาม seed */
export function bootstrapScenario(ctx: Ctx, heroName = 'บุญมา', look = seedLook(ctx.state.meta.seed, 'hero')): Character {
  ctx.state.meta.day = yearStart(ctx, START_YEAR);
  ctx.state.meta.endYear = END_YEAR;
  const taken = new Set(['หมื่นอิน', 'แย้ม', heroName]);
  const elder = (sex: 'm' | 'f', birthYear: number) => {
    const name = pickName(ctx, sex, 'noble', taken);
    taken.add(name);
    return spawnCharacter(ctx, { name, sex, birthYear, estate: 'noble' });
  };

  // ปู่ย่า ตายาย — อยู่กับลูกคนอื่น (ลูกสาวคนสุดท้องอยู่ดูแลพ่อแม่ lore: kinship.youngest_daughter_house) ไม่มีลูกคนอื่นเหลือจึงอยู่กับเรา
  // ปีเกิดของพ่อกับแม่ตายตัว ปีแต่งและปีเกิดของรุ่นปู่ย่าเดินมาจากกติกาของเกม (origin.ts drawSide) ด้วยตัวสุ่มแยก
  const own = originCtx(ctx);
  ctx.state.meta.origin = { homes: {} };
  const paternal = drawSide(own, 2257, START_YEAR);
  const maternal = drawSide(own, 2261, START_YEAR);
  const grandfather = elder('m', paternal.father.born);
  const grandmother = elder('f', paternal.mother.born);
  // พ่อหน้าเหมือนปู่ ตัวเอกหน้าเหมือนพ่อ แม่หน้าเหมือนยาย (looks.giveLook) จึงตั้งที่รุ่นปู่ย่าตายาย
  const face = (ch: Character, l: number) => { ctx.state.familyNodes[ch.familyNodeId]!.look = l; };
  face(grandfather, look);
  face(grandmother, seedLook(ctx.state.meta.seed, 'grandmother'));
  marry(ctx, grandfather, grandmother, yearStart(ctx, paternal.wedYear));
  const maternalGrandfather = elder('m', maternal.father.born);
  const maternalGrandmother = elder('f', maternal.mother.born);
  face(maternalGrandfather, seedLook(ctx.state.meta.seed, 'maternal_grandfather'));
  face(maternalGrandmother, seedLook(ctx.state.meta.seed, 'maternal_grandmother'));
  marry(ctx, maternalGrandfather, maternalGrandmother, yearStart(ctx, maternal.wedYear));
  for (const [c, died] of [
    [grandfather, paternal.father.died], [grandmother, paternal.mother.died],
    [maternalGrandfather, maternal.father.died], [maternalGrandmother, maternal.mother.died],
  ] as const) if (died !== null) { diedBefore(own, c, died); snapshotToNode(ctx, c); }

  const father = spawnCharacter(ctx, {
    name: 'หมื่นอิน', sex: 'm', birthYear: 2257, estate: 'noble', wealth: 600, father: grandfather, mother: grandmother,
  });
  // ยังไม่มีฝักฝ่าย — พระยาตากยังเป็นเด็กในปี 2288; ได้ฝ่ายเมื่อรับราชการในแผ่นดินธนบุรี (balance.career.factionByEra)
  const dyn = createDynasty(ctx, 'บ้านริมคลองตะเคียน', father, null);
  father.social.title = 'หมื่นอินทรรักษา';
  const hh = createHousehold(ctx, father);
  const mother = spawnCharacter(ctx, {
    name: 'แย้ม', sex: 'f', birthYear: 2261, estate: 'noble', householdId: hh.id,
    father: maternalGrandfather, mother: maternalGrandmother,
  });
  // birthYear ในฉากนี้ = 2288 − อายุ ณ วันเริ่ม (ปีเกิดจริงถอยได้หนึ่งปี ดู factory.birthDayFor)
  // แต่งต้นปี 2279 → ตัวเอก (7 ขวบ) เป็นลูกคนแรก น้อง 4 ขวบ · แม่ยังมีลูกได้อีกระหว่างเล่น
  father.marriedDay = yearStart(ctx, 2279);
  marry(ctx, father, mother, father.marriedDay);
  const hero = spawnCharacter(ctx, { name: heroName, sex: 'm', birthYear: 2281, estate: 'noble', father, mother });
  // เริ่มที่ 7 ขวบ พ้นช่วงที่เด็กตายมากที่สุด (ก่อน 3–4 ขวบ lore: health.children_dying_young) และไม่ตายด้วยโรคจนอายุ 15
  // — ความสะดวกของเกม ผู้เล่นจะได้ไม่จบเกมก่อนได้เล่น; ความโหดของยุคเห็นผ่านน้องและเด็กรอบตัวแทน
  hero.deathGraceUntil = yearStart(ctx, 2281 + 15);
  const siblingSex = ctx.rng.chance(0.5) ? 'm' : 'f';
  const sibling = spawnCharacter(ctx, {
    name: pickName(ctx, siblingSex, 'noble', new Set([...relativeNames(ctx, father, mother), ...taken]), namesInUse(ctx, dyn.id, 2288)),
    sex: siblingSex, birthYear: 2284, estate: 'noble', father, mother,
  });

  const items: Array<[TagId, 'house' | 'land' | 'gold' | 'manual', number, boolean]> = [
    ['house:riverside', 'house', 200, false],
    ['land:paddy_north', 'land', 150, false],
    ['gold:buried_jar', 'gold', 120, true],
    ['manual:goldsmith', 'manual', 50, false],
  ];
  for (const [tag, kind, value, hidden] of items) {
    const id = `itm_${tag}` as ItemId;
    const dynOwned = kind === 'manual';
    ctx.state.items[id] = {
      id, tag, kind, value, hidden, condition: 1,
      ownerCharacterId: dynOwned ? null : father.id, ownerDynastyId: dynOwned ? dyn.id : null,
      ...(kind === 'manual' ? { teaches: { skill: 'goldsmith', learnBonus: 0.5 } } : {}),
    };
  }
  ctx.state.meta.playerCharacterId = hero.id;
  ctx.state.meta.playerDynastyId = dyn.id;

  // ผู้ใหญ่ข้างบ้านที่เด็กเห็นหน้ามาแต่เล็ก — คนหนึ่งรุ่นปู่ย่า อีกคนรุ่นพ่อแม่ (ออกเรือนแล้วหรือยังตามวัย)
  for (const [lo, hi] of [[55, 66], [33, 45]] as const) {
    const sex = ctx.rng.chance(0.5) ? 'm' : 'f';
    const neighbour = spawnLocal(ctx, hero, { sex, age: lo + Math.floor(ctx.rng.range(0, hi - lo + 1)), distance: 'near' });
    setRelation(ctx, hero.id, neighbour.id, 'acquaintance', 0.2);
    taken.add(neighbour.name);
  }
  taken.add(sibling.name);
  settleSide(own, father, [grandfather, grandmother], paternal, taken);
  settleSide(own, mother, [maternalGrandfather, maternalGrandmother], maternal, taken);
  drawManner(own, [father, mother], [hero, sibling]);
  return hero;
}
