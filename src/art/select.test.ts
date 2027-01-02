import { HOUSE_TIERS } from '../systems/servants';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { LEGACY_TRACKS, SKILL_TRACKS } from '../systems/skills';
import { eventArtTags, pickArt, portraitArtTags, type ArtImage, type ArtManifest } from './select';

const img = (id: string, style: ArtImage['style'], tags: string[]): ArtImage => ({ id, file: `art/${id}.webp`, style, tags, alt: id, width: 1024, height: 572 });
const manifest: ArtManifest = {
  styleVersion: 'test',
  images: [
    img('scene.compound', 'reality', ['group:family']),
    img('scene.sickbed', 'reality', ['event:family.parent_illness', 'situation:illness']),
    img('scene.kitchen', 'reality', ['place:kitchen', 'situation:kitchen_work']),
    img('legend.battle', 'chronicle', ['legend:any', 'place:battlefield']),
    img('portrait.m.adult.noble', 'portrait', ['sex:m', 'age:adult', 'estate:noble']),
    img('portrait.m.adult.official_patrol', 'portrait', ['sex:m', 'age:adult', 'estate:noble', 'role:official', 'role:official_patrol']),
    img('portrait.m.adult.official_patrol.head', 'portrait', ['sex:m', 'age:adult', 'estate:noble', 'role:official', 'role:official_patrol', 'rank:head']),
    img('portrait.f.adult.noble', 'portrait', ['sex:f', 'age:adult', 'estate:noble', 'role:principal_wife']),
    img('portrait.m.youth.page', 'portrait', ['sex:m', 'age:youth', 'age:adult', 'estate:noble', 'role:page']),
    img('portrait.f.adult.commoner', 'portrait', ['sex:f', 'age:adult', 'estate:phrai_som']),
  ],
};

test('ภาพของ event นั้นโดยตรงชนะภาพสำรองของหมวด', () => {
  assert.equal(pickArt(manifest, 'reality', eventArtTags('family.parent_illness', []))?.id, 'scene.sickbed');
  assert.equal(pickArt(manifest, 'reality', eventArtTags('family.newborn', []))?.id, 'scene.compound');
});

test('tag ฉากของ event หาภาพได้แม้ไม่มีภาพของ event นั้น', () => {
  assert.equal(pickArt(manifest, 'reality', eventArtTags('childhood.kitchen_cut', ['place:kitchen']))?.id, 'scene.kitchen');
});

test('ไม่มีภาพที่ตรง หรือไม่มี manifest → null', () => {
  assert.equal(pickArt(manifest, 'reality', eventArtTags('career.promotion', [])), null);
  assert.equal(pickArt(null, 'reality', ['group:family']), null);
});

test('ภาพตำนานเลือกเฉพาะสไตล์ chronicle', () => {
  assert.equal(pickArt(manifest, 'chronicle', ['legend:any', 'place:battlefield'])?.id, 'legend.battle');
  assert.equal(pickArt(manifest, 'reality', ['place:battlefield']), null);
});

test('ภาพตัวละครเลือกตรงเพศ ช่วงวัย และให้บทบาทเฉพาะชนะฐานะทั่วไป', () => {
  assert.equal(pickArt(manifest, 'portrait', portraitArtTags({ sex: 'm', age: 35, estate: 'noble', roles: ['official', 'official_patrol'] }))?.id, 'portrait.m.adult.official_patrol');
  assert.equal(pickArt(manifest, 'portrait', portraitArtTags({ sex: 'm', age: 35, estate: 'noble' }))?.id, 'portrait.m.adult.noble');
  assert.equal(pickArt(manifest, 'portrait', portraitArtTags({ sex: 'f', age: 30, estate: 'noble', roles: ['principal_wife'] }))?.id, 'portrait.f.adult.noble');
  assert.equal(pickArt(manifest, 'portrait', portraitArtTags({ sex: 'f', age: 8, estate: 'noble' })), null);
});

test('ภาพที่ติดขั้นยศใช้เฉพาะคนที่ยศขั้นนั้น ขั้นอื่นถอยไปใช้ภาพบทบาทเดียวกันที่ไม่ติดขั้น', () => {
  const pick = (rank?: Parameters<typeof portraitArtTags>[0]['rank']) =>
    pickArt(manifest, 'portrait', portraitArtTags({ sex: 'm', age: 35, estate: 'noble', roles: ['official', 'official_patrol'], rank }))?.id;
  assert.equal(pick('head'), 'portrait.m.adult.official_patrol.head');
  assert.equal(pick('mid'), 'portrait.m.adult.official_patrol');
  assert.equal(pick('page'), 'portrait.m.adult.official_patrol');
  assert.equal(pick(), 'portrait.m.adult.official_patrol');
  // คนไม่มียศไม่ได้ภาพที่ติดขั้นยศ แม้เป็นชายขุนนางวัยเดียวกัน
  assert.equal(pickArt(manifest, 'portrait', portraitArtTags({ sex: 'm', age: 35, estate: 'noble' }))?.id, 'portrait.m.adult.noble');
});

test('ภาพที่ติดบทบาทใช้เฉพาะคนที่มีบทบาทนั้น และชนชั้นต้องตรง', () => {
  // ขุนนางไม่มีตำแหน่งไม่ได้ภาพมหาดเล็ก แม้ภาพมหาดเล็กจะติดอายุผู้ใหญ่ไว้ด้วย
  assert.equal(pickArt(manifest, 'portrait', portraitArtTags({ sex: 'm', age: 35, estate: 'noble' }))?.id, 'portrait.m.adult.noble');
  // เมียของไพร่ไม่ได้ภาพนางขุนนาง แม้จะเป็นเมียเอกเหมือนกัน
  assert.equal(pickArt(manifest, 'portrait', portraitArtTags({ sex: 'f', age: 30, estate: 'phrai_som', roles: ['principal_wife'] }))?.id, 'portrait.f.adult.commoner');
  // ไม่มีภาพที่ตรงชนชั้น → ไม่แสดง (ชาวต่างชาติ) / เจ้านายใช้ภาพขุนนาง
  assert.equal(pickArt(manifest, 'portrait', portraitArtTags({ sex: 'm', age: 35, estate: 'foreigner' })), null);
  assert.equal(pickArt(manifest, 'portrait', portraitArtTags({ sex: 'm', age: 35, estate: 'royal' }))?.id, 'portrait.m.adult.noble');
});

test('คลังภาพจริง: ทุกเพศ วัย ชนชั้น บทบาท ได้ภาพที่ตรงตัว หรือไม่ได้ภาพเลย', () => {
  const real = JSON.parse(readFileSync('public/art/manifest.json', 'utf8')) as ArtManifest;
  const rolesBySex: Record<'m' | 'f', string[][]> = {
    m: [[], ['page'], ['official', 'official_patrol'], ['official', 'official_palace'], ['official', 'official_scholar'], ['monk']],
    f: [[], ['principal_wife'], ['household_head', 'principal_wife'], ['minor_wife'], ['pregnant', 'principal_wife']],
  };
  const estates = ['noble', 'royal', 'merchant', 'phrai_luang', 'phrai_som', 'that', 'monk', 'foreigner'];
  for (const sex of ['m', 'f'] as const) for (const estate of estates) for (const age of [8, 18, 35, 65]) for (const roles of rolesBySex[sex]) {
    const wanted = portraitArtTags({ sex, age, estate, roles, topknotCut: age > 13 });
    const got = pickArt(real, 'portrait', wanted);
    if (!got) continue;
    const want = new Set(wanted);
    const kind = (p: string) => got.tags.filter((t) => t.startsWith(p));
    const label = `${sex} ${estate} ${age} ${roles.join('+') || '-'} → ${got.id}`;
    for (const p of ['sex:', 'age:', 'estate:']) assert.ok(!kind(p).length || kind(p).some((t) => want.has(t)), label);
    assert.ok(!kind('role:').length || kind('role:').some((t) => want.has(t)), label);
  }
  // ขั้นยศ: ภาพที่ติดขั้นยศต้องตรงกับขั้นที่ขอเสมอ (ตอนนี้ยังไม่มีภาพติดขั้นยศ — เทสต์นี้กันภาพผิดขั้นเมื่อสร้างภาพขั้นยศมาเพิ่ม)
  for (const rank of ['page', 'low', 'mid', 'high', 'head'] as const) {
    const got = pickArt(real, 'portrait', portraitArtTags({ sex: 'm', age: 35, estate: 'noble', roles: ['official', 'official_patrol'], rank }));
    const ranks = got?.tags.filter((t) => t.startsWith('rank:')) ?? [];
    assert.ok(!ranks.length || ranks.includes(`rank:${rank}`), `rank ${rank} → ${got?.id}`);
  }
  assert.equal(pickArt(real, 'portrait', portraitArtTags({ sex: 'f', age: 30, estate: 'noble' }))?.id, 'portrait.f.adult.noble', 'หญิงขุนนางยังไม่มีผัวก็มีภาพ');
});

test('ตั้งแต่ พ.ศ. 2454 ผู้ใหญ่และคนชราทุกคนได้ภาพที่แต่งกายตามยุค ก่อนหน้านั้นไม่ได้', () => {
  const real = JSON.parse(readFileSync('public/art/manifest.json', 'utf8')) as ArtManifest;
  const late = (spec: Parameters<typeof portraitArtTags>[0]) => pickArt(real, 'portrait', portraitArtTags(spec))?.id ?? '-';
  for (const estate of ['noble', 'merchant', 'phrai_som', 'royal']) for (const sex of ['m', 'f'] as const) for (const age of [18, 35, 65]) for (const roles of [[], ['principal_wife'], ['household_head'], ['official', 'official_patrol']]) {
    if (roles.includes('official') && (sex === 'f' || estate !== 'noble')) continue;
    const spec = { sex, age, estate, roles, topknotCut: true, ...(roles.includes('official') ? { rank: 'head' as const } : {}) };
    assert.match(late({ ...spec, year: 2460 }), /_late$/, JSON.stringify(spec));
    assert.doesNotMatch(late({ ...spec, year: 2453 }), /_late/, JSON.stringify(spec));
    // ห้าแบบหน้าเหมือนยุคก่อน (ข้าราชการมีชุดราชการแบบเดียว)
    if (!roles.includes('official')) assert.deepEqual([1, 2, 3, 4].map((look) => late({ ...spec, year: 2460, look }).match(/_late\.(\d)$/)?.[1]), ['1', '2', '3', '4'], JSON.stringify(spec));
  }
  assert.equal(late({ sex: 'm', age: 45, estate: 'noble', roles: ['official', 'official_patrol'], rank: 'mid', year: 2460 }), 'portrait.m.adult.official_late');
  assert.equal(late({ sex: 'm', age: 45, estate: 'noble', roles: [], year: 2460 }), 'portrait.m.adult.noble_late');
  assert.equal(late({ sex: 'm', age: 40, estate: 'monk', roles: ['monk'], year: 2460 }), 'portrait.m.youth.monk');
  assert.equal(late({ sex: 'm', age: 8, estate: 'noble', year: 2460 }), 'portrait.m.child.noble');
});

test('ขุนนางทุกกรม × ทุกขั้นยศได้ภาพขั้นนั้นของกรมตัวเอง (assets.spec.json, docs/design-rank-portraits.md)', () => {
  const spec = JSON.parse(readFileSync('art/assets.spec.json', 'utf8')) as { images: Array<{ id: string; style: ArtImage['style']; tags: string[] }> };
  const all: ArtManifest = { styleVersion: 'spec', images: spec.images.map((i) => img(i.id, i.style, i.tags)) };
  const ladder = { patrol: ['low', 'mid', 'head'], palace: ['low', 'mid', 'high', 'head'], scholar: ['low', 'mid', 'high', 'head'] } as const;
  for (const [dept, tiers] of Object.entries(ladder)) {
    for (const rank of tiers) {
      const got = pickArt(all, 'portrait', portraitArtTags({ sex: 'm', age: 35, estate: 'noble', roles: ['official', `official_${dept}`], rank }))?.id;
      assert.equal(got, `portrait.m.adult.official_${dept}_${rank}`, `${dept} ${rank}`);
    }
  }
  assert.equal(pickArt(all, 'portrait', portraitArtTags({ sex: 'm', age: 22, estate: 'noble', roles: ['official', 'official_scholar'], rank: 'low' }))?.id, 'portrait.m.adult.official_scholar_low', 'เข้ากรมตั้งแต่ยังหนุ่ม');
  // มหาดเล็กยังได้ภาพมหาดเล็ก · คนไม่มีตำแหน่งไม่ได้ภาพขั้นยศ · ขุนนางชราใช้ภาพชราเดิม
  assert.equal(pickArt(all, 'portrait', portraitArtTags({ sex: 'm', age: 20, estate: 'noble', roles: ['page'], rank: 'page' }))?.id, 'portrait.m.youth.page');
  assert.ok(!pickArt(all, 'portrait', portraitArtTags({ sex: 'm', age: 35, estate: 'noble' }))?.tags.some((t) => t.startsWith('rank:')));
  // เณร (โกนจุกแล้ว → age:youth) ได้ภาพเณร · เด็กชายที่ไม่ได้เป็นเณรไม่ได้ภาพเณร
  assert.equal(pickArt(all, 'portrait', portraitArtTags({ sex: 'm', age: 9, topknotCut: true, estate: 'commoner', roles: ['novice'] }))?.id, 'portrait.m.child.novice');
  assert.notEqual(pickArt(all, 'portrait', portraitArtTags({ sex: 'm', age: 9, estate: 'commoner' }))?.id, 'portrait.m.child.novice');
});

const PORTRAIT_TAGS = new Set([
  'sex:m', 'sex:f',
  'age:child', 'age:youth', 'age:adult', 'age:elder',
  'role:page', 'role:official', 'role:official_patrol', 'role:official_palace', 'role:official_scholar',
  'role:monk', 'role:novice', 'role:principal_wife', 'role:minor_wife', 'role:household_head', 'role:pregnant',
  'dress:late', 'rank:page', 'rank:low', 'rank:mid', 'rank:high', 'rank:head',
]);

test('เรือนทุกขั้นมีภาพของขั้นนั้น', () => {
  const real = JSON.parse(readFileSync('public/art/manifest.json', 'utf8')) as ArtManifest;
  assert.equal(pickArt(real, 'reality', ['house:hut'])?.id, 'scene.house_hut');
  assert.equal(pickArt(real, 'reality', ['event:house.repair', 'text:event.repair.hut'])?.id, 'scene.house_hut');
  assert.equal(pickArt(real, 'reality', ['event:house.repair', 'text:event.repair.worn'])?.id, 'scene.study_roof');
  for (const s of ['raft', 'shop', 'panya', 'brick']) {
    assert.equal(pickArt(real, 'reality', [`house-style:${s}`])?.id, `scene.house_${s}`);
    assert.equal(pickArt(real, 'reality', ['event:house.repair', `text:event.repair.${s}`])?.id, `scene.house_${s}`);
  }
  assert.equal(pickArt(real, 'reality', ['house-worn:thai'])?.id, 'scene.house_worn');
  for (const t of HOUSE_TIERS) assert.deepEqual(pickArt(real, 'reality', [`house:${t.tier}`])?.tags, [`house:${t.tier}`]);
});

test('ทุกภาพใน assets.spec.json มี tag ที่มีอยู่จริงใน tags.json หรือเป็น event/หมวด/ตัวละครที่มีจริง', () => {
  const spec = JSON.parse(readFileSync('art/assets.spec.json', 'utf8')) as { images: Array<{ id: string; tags: string[] }> };
  const tags = new Set((JSON.parse(readFileSync('public/content/tags.json', 'utf8')) as Array<{ id: string }>).map((t) => t.id));
  const events = Object.keys(JSON.parse(readFileSync('public/content/events.json', 'utf8')) as Record<string, unknown>);
  const texts = new Set(Object.keys(JSON.parse(readFileSync('public/content/text.th.json', 'utf8')) as Record<string, string>));
  const groups = new Set(events.map((e) => e.split('.')[0]));
  const history = (JSON.parse(readFileSync('public/content/rules.json', 'utf8')) as { history: Array<{ kind: string }> }).history;
  const kinds = new Set(history.map((h) => h.kind));
  // ผังวิชาและมรดกตระกูลใช้ skill:<ขั้น> / legacy:<สาย>_<ขั้น> (src/main.ts)
  const nodes = new Set([...SKILL_TRACKS.flatMap((x) => x.perks.map((k) => `skill:${k.id}`)), ...LEGACY_TRACKS.flatMap((x) => x.steps.map((k) => `legacy:${x.id}_${k.tier}`))]);
  for (const n of nodes) assert.ok(spec.images.some((i) => i.tags.includes(n)), `${n} ยังไม่มีภาพ`);
  for (const i of spec.images) {
    for (const t of i.tags) {
      if (t === i.id.replace('icon.', 'icon:')) continue; // เหรียญเรียกตาม id
      const ok = t === 'legend:any' || /^house:([1-4]|hut)$/.test(t) || /^house-style:(raft|shop|panya|brick)$/.test(t) || t === 'house-worn:thai' || /^look:[0-4]$/.test(t) || nodes.has(t) || PORTRAIT_TAGS.has(t) || (t.startsWith('historykind:') && kinds.has(t.slice(12)))
        || /^period:(old|early|turn|modern)$/.test(t)
        || (t.startsWith('text:') ? texts.has(t.slice(5)) : t.startsWith('now:') ? texts.has(t.slice(4)) : t.startsWith('event:') ? events.includes(t.slice(6)) : t.startsWith('group:') ? groups.has(t.slice(6)) : tags.has(t));
      assert.ok(ok, `${i.id}: tag ${t} ไม่มีอยู่จริง`);
    }
  }
});

test('งานบ้านแต่ละหมวดได้ภาพของหมวดนั้น ไม่ตกไปที่ลานครัว (ใช้ป้ายจาก assets.spec.json)', () => {
  const spec = JSON.parse(readFileSync('art/assets.spec.json', 'utf8')) as { images: Array<{ id: string; style: ArtImage['style']; tags: string[] }> };
  const all: ArtManifest = { styleVersion: 'spec', images: spec.images.map((i) => img(i.id, i.style, i.tags)) };
  const chore = (event: string, domain: string) => pickArt(all, 'reality', eventArtTags(event, [`chore:${domain}`, 'chore:any']))?.id;
  for (const event of ['chore.ask', 'chore.learn']) {
    assert.equal(chore(event, 'kitchen'), 'scene.kitchen_yard');
    for (const d of ['housework', 'craft', 'flowers', 'merit']) assert.equal(chore(event, d), `scene.chore_${d}`);
  }
  assert.equal(pickArt(all, 'reality', eventArtTags('marriage.wedding_f', []))?.id, 'scene.wedding');
  assert.equal(pickArt(all, 'reality', eventArtTags('temple.elder', []))?.id, 'scene.elder_visit');
  assert.equal(pickArt(all, 'reality', eventArtTags('temple.other', []))?.id, 'scene.temple_holy_day');
});

test('ภาพฉากตรงกับข้อความแบบที่ขึ้นและเพศของตัวเอก ไม่ตรงจึงใช้ภาพกลาง', () => {
  const spec = JSON.parse(readFileSync('art/assets.spec.json', 'utf8')) as { images: Array<{ id: string; style: ArtImage['style']; tags: string[] }> };
  const all: ArtManifest = { styleVersion: 'spec', images: spec.images.map((i) => img(i.id, i.style, i.tags)) };
  const scene = (event: string, text: string, sex: 'm' | 'f', context: string[] = []) => pickArt(all, 'reality', eventArtTags(event, context, text, sex), 'ev1')?.id;
  assert.equal(scene('career.page_mistake', 'event.page_mistake', 'm', ['place:court']), 'scene.page_mistake');
  for (const v of ['v2', 'v3']) assert.equal(scene('career.page_mistake', `event.page_mistake.${v}`, 'm', ['place:court']), 'scene.palace_pages');
  assert.equal(scene('family.inlaw_friction', 'event.inlaw_friction', 'm', ['place:kitchen']), 'scene.curry_friction');
  assert.equal(scene('family.inlaw_friction', 'event.inlaw_friction.v2', 'm'), 'scene.kitchen_yard');
  assert.equal(scene('family.inlaw_friction', 'event.inlaw_friction', 'f'), 'scene.curry_friction_f');
  assert.equal(scene('body.wound_infected', 'event.wound_infected', 'm', ['situation:illness']), 'scene.wound_care');
  assert.equal(scene('body.wound_infected', 'event.wound_infected', 'f', ['situation:illness']), 'scene.wound_care_f');
  assert.equal(scene('intent.court.rejected', 'x', 'm'), 'scene.courtship_refused');
  assert.equal(scene('intent.court.rejected', 'x', 'f'), 'scene.courtship_refused_f');
  for (const [event, id] of [['family.adopt_child', 'orphan_arrives'], ['family.hidden_estate', 'fresh_dig'], ['intent.court.gossip', 'landing_gossip'], ['goal.trade_done', 'craft_passed']] as const) {
    assert.equal(scene(event, 'x', 'm'), `scene.${id}`);
    assert.equal(scene(event, 'x', 'f'), `scene.${id}_f`);
  }
  for (const [event, id] of [['martial_wrist', 'wrist'], ['diplomacy_fence', 'fence'], ['stewardship_count', 'count'], ['stewardship_roof', 'roof'], ['learning_rain', 'rain'], ['learning_herb', 'herb'], ['learning_lamp', 'lamp']] as const) {
    for (const sex of ['m', 'f'] as const) assert.equal(scene(`study.${event}`, 'x', sex), `scene.study_${id}`);
  }
});

test('เหตุการณ์ประวัติศาสตร์ได้ภาพของตัวเองก่อน ไม่มีจึงใช้ภาพกลางของชนิดเดียวกัน', () => {
  const spec = JSON.parse(readFileSync('art/assets.spec.json', 'utf8')) as { images: Array<{ id: string; style: ArtImage['style']; tags: string[] }> };
  const all: ArtManifest = { styleVersion: 'spec', images: spec.images.map((i) => img(i.id, i.style, i.tags)) };
  const history = (JSON.parse(readFileSync('public/content/rules.json', 'utf8')) as { history: Array<{ tag: string; kind: string }> }).history;
  for (const h of history) {
    const picked = pickArt(all, 'chronicle', [h.tag, `historykind:${h.kind}`])?.id;
    const own = spec.images.find((i) => i.style === 'chronicle' && i.tags.includes(h.tag))?.id;
    const shared = spec.images.find((i) => i.style === 'chronicle' && i.tags.includes(`historykind:${h.kind}`))?.id;
    assert.ok(own ?? shared, `${h.tag} ไม่มีภาพ`);
    assert.equal(picked, own ?? shared, h.tag);
  }
  for (const [tag, kind] of [['paknam_2436', 'war'], ['revolution_2475', 'succession'], ['influenza_2461', 'plague']] as const) assert.equal(pickArt(all, 'chronicle', [`history:${tag}`, `historykind:${kind}`])?.id, `history.${tag}`);
  assert.equal(pickArt(all, 'chronicle', ['history:rama5_death', 'historykind:succession'])?.id, 'history.mourning_late');
  assert.equal(pickArt(all, 'chronicle', ['history:fall_of_ayutthaya', 'historykind:war'])?.id, 'history.fall_of_ayutthaya');
  assert.equal(pickArt(all, 'chronicle', ['history:cholera_2363', 'historykind:plague'])?.id, 'history.plague');
});

test('ภาพคะแนนเท่ากันสลับตาม seed แต่คงที่ต่อ seed — ไม่ส่ง seed ได้ภาพแรกเสมอ', () => {
  const twins: ArtManifest = { styleVersion: 'test', images: [img('scene.a', 'reality', ['event:x.y']), img('scene.b', 'reality', ['event:x.y'])] };
  const tags = eventArtTags('x.y', []);
  assert.equal(pickArt(twins, 'reality', tags)?.id, 'scene.a');
  const picks = new Set(Array.from({ length: 20 }, (_, i) => pickArt(twins, 'reality', tags, `ev${i}`)?.id));
  assert.deepEqual([...picks].sort(), ['scene.a', 'scene.b']);
  for (let i = 0; i < 20; i++) assert.equal(pickArt(twins, 'reality', tags, `ev${i}`)?.id, pickArt(twins, 'reality', tags, `ev${i}`)?.id);
});

// event ที่ยังรอภาพใหม่ — สร้างภาพแล้วให้ลบออกจากรายการนี้ (ว่างได้)
// 2460–2489: ภาพที่มีเป็นผู้คนและเรือสมัยอยุธยา ยืมแล้วขัดกับเรื่อง (docs/design-2484.md)
// เรื่องที่บึง (0.22.0): มีภาพเฉพาะบางบทบางยุค ไม่มีภาพกลาง เพราะภาพเรือลำเดียวของเด็กสองคนไม่ตรงกับเรื่อง (BACKLOG บทสนทนา 0.22.0)
// เรื่องในพรรษา (0.27.0): ยืมภาพได้บางบท (แห่นาค ใส่บาตร) ที่เหลือไม่มีภาพพระหนุ่มที่ตรงเรื่อง — รายการภาพที่ต้องวาดอยู่ใน BACKLOG
const AWAITING_ART = new Set<string>(['outing.lotus_m', 'outing.lotus_f', 'outing.pond_home', 'outing.pond_friends',
  'ordain.wish', 'vassa.eve', 'vassa.first_alms', 'vassa.chant', 'vassa.quarrel', 'vassa.home_trouble', 'vassa.letter', 'vassa.night', 'vassa.teacher_word', 'vassa.end', 'rains.peer', 'rains.mentor',
  'ordain.house', 'ordain.after_war', 'ordain.old_novice_monk', 'monk.rains_place', 'monk.alms_lean', 'monk.field_hut', 'monk.home_news', 'monk.kin_quarrel', 'monk.funeral', 'monk.temple_boy', 'monk.body_old', 'monk.newcomer', 'temple2326.papers', 'leave.home', 'end.last_teaching', 'kinmonk.alms', 'kinmonk.advice',
  'temple2308.go', 'temple2309.gates', 'temple2309.road', 'temple2309.shore', 'temple2309.pot', 'temple2310.ashes',
  'novice.send', 'novice.send_child', 'novice.friend', 'novice.master_eye', 'novice.stay', 'novice.grown', 'novice.little_one', 'novice.home_visit', 'novice.dye', 'novice.fair', 'novice.mourning',
  'pali.first_book', 'pali.rival', 'pali.eyes', 'pali.call', 'pali.oral', 'pali.maha', 'pali.naklaung', 'leave.scholar']);

test('ทุก event มีภาพฉาก ยกเว้นที่จดไว้ว่ารอภาพ — event ใหม่ต้องวางภาพไว้ด้วย', () => {
  const real = JSON.parse(readFileSync('public/art/manifest.json', 'utf8')) as ArtManifest;
  const events = Object.values(JSON.parse(readFileSync('public/content/events.json', 'utf8')) as Record<string, { id: string; contextTags?: string[] }>);
  const missing = events.filter((e) => !pickArt(real, 'reality', eventArtTags(e.id, e.contextTags ?? []))).map((e) => e.id);
  assert.deepEqual(missing.filter((id) => !AWAITING_ART.has(id)), [], 'event ไม่มีภาพ: เติม tag event:<id> ให้ภาพที่เข้ากันใน art/assets.spec.json และ public/art/manifest.json');
  for (const id of AWAITING_ART) assert.ok(missing.includes(id), `${id} มีภาพแล้ว — ลบออกจาก AWAITING_ART`);
});

test('tag ของภาพใน manifest ที่เกมโหลดตรงกับ assets.spec.json', () => {
  const real = JSON.parse(readFileSync('public/art/manifest.json', 'utf8')) as ArtManifest;
  const spec = JSON.parse(readFileSync('art/assets.spec.json', 'utf8')) as { images: Array<{ id: string; tags: string[] }> };
  for (const s of spec.images) {
    const m = real.images.find((i) => i.id === s.id);
    if (m) assert.deepEqual(m.tags, s.tags, s.id);
  }
});

test('แบบหน้าเลือกเฉพาะภาพที่ตรงอย่างอื่นเท่ากัน และเป็นคนเดิมทุกวัย', () => {
  const real = JSON.parse(readFileSync('public/art/manifest.json', 'utf8')) as ArtManifest;
  for (const sex of ['m', 'f'] as const) for (const estate of ['noble', 'phrai_som']) for (const age of [8, 20, 40, 60]) {
    const ids = [0, 1, 2, 3, 4].map((look) => pickArt(real, 'portrait', portraitArtTags({ sex, age, estate, look }))?.id);
    assert.equal(new Set(ids).size, 5, `${sex} ${estate} ${age}`);
    ids.forEach((id, look) => assert.equal(id?.endsWith(`.${look}`), look > 0, id));
  }
  // บทบาทเปลี่ยนแล้วหน้าไม่เปลี่ยน
  const roleCases: Array<Omit<Parameters<typeof portraitArtTags>[0], 'look'>> = [
    { sex: 'm', age: 9, estate: 'noble', roles: ['novice'] },
    { sex: 'm', age: 19, estate: 'noble', roles: ['page'], rank: 'page' },
    { sex: 'm', age: 24, estate: 'monk', roles: ['monk'] },
    { sex: 'm', age: 65, estate: 'monk', roles: ['monk'] },
    ...(['patrol', 'palace', 'scholar'] as const).flatMap((d) => [
      ...(['low', 'mid', 'high', 'head'] as const).filter((r) => d !== 'patrol' || r !== 'high' /* กรมกองกระเวนไม่มีขั้นนี้ */).map((rank) => ({ sex: 'm' as const, age: 40, estate: 'noble', roles: ['official', `official_${d}`], rank })),
      ...(['low', 'mid', 'high', 'head'] as const).map((rank) => ({ sex: 'm' as const, age: 65, estate: 'noble', roles: ['official', `official_${d}`], rank })),
    ]),
    { sex: 'm', age: 40, estate: 'noble', roles: ['official', 'official_patrol'], year: 2465 },
    { sex: 'm', age: 65, estate: 'noble', roles: ['official', 'official_patrol'], year: 2465 },
    { sex: 'f', age: 20, estate: 'noble', roles: ['household_head'] },
    { sex: 'f', age: 40, estate: 'noble', roles: ['household_head'] },
    { sex: 'f', age: 65, estate: 'noble', roles: ['household_head'] },
    { sex: 'f', age: 26, estate: 'phrai_som', roles: ['minor_wife'] },
  ];
  for (const spec of roleCases) {
    const imgs = [0, 1, 2, 3, 4].map((look) => pickArt(real, 'portrait', portraitArtTags({ ...spec, look })));
    const label = JSON.stringify(spec);
    imgs.slice(1).forEach((img, n) => assert.ok(img?.id.endsWith(`.${n + 1}`), `${label} แบบ ${n + 1} ได้ ${img?.id}`));
    assert.ok(!/\.[1-4]$/.test(imgs[0]?.id ?? '.1'), `${label} แบบ 0 ได้ ${imgs[0]?.id}`);
    // ภาพที่วาดขั้นยศไว้ต้องตรงขั้นของคน ขุนนางแก่ขึ้นแล้ววงบนลอมพอกไม่หาย (แบบหน้า 0 วัยชรามีภาพเดียวใช้ทุกขั้น)
    if (spec.rank && spec.rank !== 'page') for (const img of imgs.slice(1)) assert.ok(img!.tags.includes(`rank:${spec.rank}`), `${label} ได้ภาพขั้นอื่น ${img!.id}`);
    for (const img of imgs) assert.ok(img!.tags.some((t) => t.startsWith('role:')), `${label} ได้ภาพไม่มีบทบาท`);
  }
  // ตำแหน่งสำคัญกว่าแบบหน้า
  const official = pickArt(real, 'portrait', portraitArtTags({ sex: 'm', age: 40, estate: 'noble', roles: ['official', 'official_patrol'], look: 3 }));
  assert.ok(official?.tags.includes('role:official_patrol'));
});

test('จอแคบ: ภาพที่ของสำคัญอยู่ขอบล่างเห็นตั้งแต่หน้าคนถึงของนั้น (ภาพ 16:9 ถูกตัดตาม theme.css)', () => {
  const css = readFileSync('src/ui/theme.css', 'utf8');
  /** ส่วนสูงที่ต้องเห็น วัดจากภาพจริง: ผมคนที่สูงสุด → ขอบล่างของพาน/ชาม */
  const need = { 'scene.page_mistake': [0.127, 0.92], 'scene.kin_loan': [0.135, 0.965] };
  for (const [id, [from, to]] of Object.entries(need)) {
    const rule = css.split('\n').find((l) => l.includes(`[data-art="${id}"]`));
    const m = /aspect-ratio: (\d+) \/ (\d+); object-position: center (\d+)%/.exec(rule ?? '');
    assert.ok(m, id);
    const seen = 16 / 9 / (Number(m[1]) / Number(m[2]));
    const top = (1 - seen) * Number(m[3]) / 100;
    assert.ok(top <= from! && top + seen >= to!, `${id}: เห็น ${top.toFixed(3)}–${(top + seen).toFixed(3)}`);
  }
});

test('ภาพที่ติดช่วงยุคไม่ขึ้นนอกช่วง และภาพของจังหวะบทสนทนามาก่อนภาพฉากเปิด', () => {
  const m: ArtManifest = { styleVersion: 't', images: [img('old', 'reality', ['text:a', 'period:old']), img('plain', 'reality', ['event:x.y']), img('step', 'reality', ['now:b'])] };
  const pick = (...context: string[]) => pickArt(m, 'reality', eventArtTags('x.y', context, 'a'))?.id;
  assert.equal(pick('period:old'), 'old');
  assert.equal(pick('period:modern'), 'plain');
  assert.equal(pick(), 'plain');
  assert.equal(pick('period:old', 'now:b'), 'step');
  assert.equal(pickArt(m, 'reality', ['period:old']), null, 'ยุคตรงอย่างเดียวไม่พอ');
});
