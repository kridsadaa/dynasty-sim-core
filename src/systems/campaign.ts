import { ageOf, isAlive, yearOf, yearStart, type Ctx } from '../core/ctx';
import type { Character, CampaignState, CharacterId, Condition, Effect } from '../core/types';
import { adjustFavor } from './career';
import { livingChildren } from './factory';
import { markDead, settleDeath } from './handover';
import { addStress } from './stress';

// ============================================================================
// ศึกหลังเสียกรุงที่เกณฑ์คนในเรือนผู้เล่น (docs/design-war-2328.md) — เก้าทัพ 2328–2329, ท่าดินแดง 2329–2330
//  หมายเกณฑ์ถึงเรือน → ผู้เล่นเลือกไปเอง / ส่งญาติชาย / ส่งบ่าวชาย / จ่ายเงินแทน / หลบ (meta.campaigns[key])
//  คนในเรือนผู้เล่นตายได้จากตัวเลือกเท่านั้น (ผู้ใช้ตัดสิน 2026-11-04) — shock สุ่มของปีนั้นข้ามคนเหล่านี้ (campaignShockExempt)
//  ผู้ที่ถูกส่งแทนไม่ใช่ผู้เล่น ผลคำนวณอัตโนมัติตอนศึกจบ (resolveCampaign) ด้วยความเสี่ยงเท่าตัวเลือก "ทำตามคำสั่ง"
//  lore: event.nine_armies_2328, event.tha_din_daeng_2329 (attested) · event.nine_armies_options (invented — ตัวเลขทุกตัวในไฟล์นี้เป็นของเกม)
//  รอบ 2 ของชั้นยุค (docs/design-eras.md หัวข้อ 7): ทัพไปทวาย 2335–2336 (event.tavoy_campaign_2336), ทัพญวน 2376–2377 (event.annam_war_2376)
// ============================================================================

export type CampaignKey = 'nine_armies' | 'tha_din_daeng' | 'tavoy' | 'annam' | 'thalang' | 'anuwong' | 'chau_doc';

/**
 * deathScale: ความเสี่ยงตายเทียบเก้าทัพ ตามสัดส่วน deathRisk ชายของ history shock (เก้าทัพ 0.08 = 1)
 *  ท่าดินแดง 0.04 → 0.5 · ทวาย 0.03 → 0.375 · ญวน 2376 0.06 → 0.75
 * victory: ข่าวตอนศึกจบ (ทวายจบด้วยการถอยทัพ) · lost: บรรทัดเมื่อคนที่ส่งไปแทนไม่ได้กลับ (ไม่ใส่ = ตายในแนวรบ)
 */
export const CAMPAIGNS: Record<CampaignKey, { tag: `${string}:${string}`; victory: string; deathScale: number; lost?: string }> = {
  nine_armies: { tag: 'history:nine_armies', victory: 'ข่าวชัยมาถึงกรุง ทัพหลวงตีทัพหลวงพม่าที่ลาดหญ้าแตก', deathScale: 1 },
  tha_din_daeng: { tag: 'history:tha_din_daeng', victory: 'ข่าวชัยมาถึงกรุง ไทยตีค่ายพม่าที่ท่าดินแดงแตก ทัพพม่าถอยกลับเมาะตะมะ', deathScale: 0.5 },
  tavoy: {
    tag: 'history:tavoy_campaign', deathScale: 0.375,
    victory: 'ทัพหลวงถอยกลับจากทวาย เพราะเมืองทวายกลับไปเข้ากับพม่า คนที่ไปทัพทยอยเดินกลับเข้ากรุงทั้งที่ผอมโซ',
    lost: 'ล้มป่วยเพราะอดอยากกลางป่า และไม่ได้เดินกลับมาพร้อมหมู่',
  },
  annam: { tag: 'history:annam_war_2376', victory: 'ทัพที่ไปเขมรและญวนผลัดกันกลับเข้ากรุง ศึกกับญวนยังไม่จบ แต่หมู่ที่ครบกำหนดได้กลับบ้าน', deathScale: 0.75 },
  // docs/design-eras.md รอบ 3 — วันออกหมายและวันจบเป็นของเกม (พงศาวดารไม่บอกวันที่ถึงเรือน)
  thalang: { tag: 'history:thalang_war', victory: 'ข่าวจากปักษ์ใต้มาถึงกรุง ทัพกรุงตีเมืองถลางคืนได้ แต่ตัวเมืองยับเยิน', deathScale: 0.375 },
  anuwong: { tag: 'history:anuwong_revolt', victory: 'ทัพที่ขึ้นไปเวียงจันท์ตีเมืองได้แล้ว หมู่ที่ครบกำหนดทยอยกลับเข้ากรุง', deathScale: 0.75 },
  chau_doc: {
    tag: 'history:chau_doc_2384', victory: 'ทัพที่ล้อมเมืองโจฎกถูกญวนตีแตก คนที่เหลือทยอยกลับมาถึงกรุง เล่าว่าคนล้มตายเพราะอดข้าวมากกว่าถูกอาวุธ', deathScale: 0.75,
    lost: 'ล้มป่วยเพราะอดข้าวอยู่ในค่ายล้อมเมือง',
  },
};

/** วัยถูกเกณฑ์ (ตรงกับ ages ของ history:nine_armies ใน rules.json) */
export const SOLDIER_AGES: [number, number] = [18, 50];
/** โอกาสตายของคนที่ถูกส่งแทน = เท่าตัวเลือก "ทำตามคำสั่ง" (war2328.front) — ทักษะ combat 100 ลดลงได้ COMBAT_RELIEF */
export const SUBSTITUTE_DEATH = 0.1;
export const COMBAT_RELIEF = 0.08;
export const SUBSTITUTE_FLOOR = 0.05; // เท่าขอบล่างของ riskChance (5%) เพื่อให้ผลของคนที่ถูกส่งแทนตรงกับตัวเลือก "ทำตามคำสั่ง"
/** บ่าวที่ส่งไปแล้วไม่ได้กลับ */
export const SERVANT_LOST = 0.2;

const keyOfTag = (tag: string): CampaignKey | undefined =>
  (Object.keys(CAMPAIGNS) as CampaignKey[]).find((k) => CAMPAIGNS[k].tag === tag);

export const campaignOf = (ctx: Ctx, key: string): CampaignState | undefined => ctx.state.meta.campaigns?.[key];

const stateOf = (ctx: Ctx, key: string): CampaignState => {
  const all = (ctx.state.meta.campaigns ??= {});
  return (all[key] ??= {});
};

/**
 * ศึกที่ ch ไปทัพเองอยู่ตอนนี้ — ตั้งแต่รับหมายว่าไปเอง (หรือรับหมายคุมพล) จนถึงวันศึกจบตามตาราง `resolve` ใน rules.json
 * ระหว่างนี้ตัวละครไม่อยู่บ้าน: ไม่ได้ event งานบ้าน งานวัด เกี้ยว ผูกมิตร ทาบทาม เฝ้าไข้ งานศพ (world.ts, intent.ts awayLabor)
 * ใช้วันในตารางแทนการเก็บสถานะ "กลับแล้ว" — เซฟเก่าที่ศึกผ่านไปแล้วจึงไม่ค้างว่าอยู่ในทัพ
 */
export function atWar(ctx: Ctx, ch: Character): CampaignKey | undefined {
  return inArmy(ctx, ch, ['self']);
}

/** อยู่ในทัพตอนนี้ — ทั้งผู้เล่นที่ไปเองและลูก/ญาติที่ถูกส่งไปแทน (ใช้กันเมียตั้งครรภ์ระหว่างผัวไม่อยู่ world.ts conceives) */
export function withArmy(ctx: Ctx, ch: Character): CampaignKey | undefined {
  return inArmy(ctx, ch, ['self', 'send']);
}

function inArmy(ctx: Ctx, ch: Character, modes: ReadonlyArray<CampaignState['mode']>): CampaignKey | undefined {
  const all = ctx.state.meta.campaigns;
  if (!all) return undefined;
  const today = ctx.state.meta.day;
  return (Object.keys(CAMPAIGNS) as CampaignKey[]).find((key) => {
    const st = all[key];
    if (!modes.includes(st?.mode) || st!.soldier !== ch.id) return false;
    const end = ctx.content.historyEvents.find((s) => s.resolve === key);
    return !!end && today < yearStart(ctx, end.year) + end.day;
  });
}

/** ข้ามทอยตาย/ถูกกวาดต้อนของ history shock ที่เป็นศึกนี้ ถ้าเป็นคนในเรือนผู้เล่นที่ถูกเกณฑ์แล้ว (ตายได้เฉพาะตัวเลือก) */
export function campaignShockExempt(ctx: Ctx, c: Character, tag: string): boolean {
  const key = keyOfTag(tag);
  if (!key || campaignOf(ctx, key)?.mode === undefined) return false;
  const player = ctx.state.characters[ctx.state.meta.playerCharacterId];
  return !!player?.householdId && c.householdId === player.householdId;
}

/**
 * ชายวัยถูกเกณฑ์ที่มีชีวิตในเรือนเดียวกับ head — ไม่นับ head เอง หัวเรือน และผู้นำตระกูล
 * (คนที่ตายแล้วต้องแบ่งมรดกและส่งต่อตำแหน่ง ซึ่งผลตอนศึกจบไม่ได้ทำให้ครบ)
 */
function householdMen(ctx: Ctx, head: Character): Character[] {
  const hh = head.householdId ? ctx.state.households[head.householdId] : undefined;
  const dynastyHead = (c: Character) => !!c.dynastyId && ctx.state.dynasties[c.dynastyId]?.headNodeId === c.familyNodeId;
  return (hh?.memberIds ?? [])
    .map((id) => ctx.state.characters[id])
    .filter((c): c is Character => !!c && c.id !== head.id && c.id !== hh?.headId && !dynastyHead(c) && c.sex === 'm' && isAlive(c)
      && ageOf(ctx, c) >= SOLDIER_AGES[0] && ageOf(ctx, c) <= SOLDIER_AGES[1]);
}

/** คนที่หัวเรือนส่งแทนได้: son = ลูกชายในเรือน · kin = ญาติชายคนอื่นในเรือน (น้อง หลาน เขย) — เลือกคนที่อายุมากสุดก่อน */
export function substituteFor(ctx: Ctx, head: Character, kind: 'son' | 'kin'): Character | undefined {
  const sons = new Set(livingChildren(ctx, head).map((c) => c.id));
  return householdMen(ctx, head)
    .filter((c) => (kind === 'son') === sons.has(c.id))
    .sort((a, b) => ageOf(ctx, b) - ageOf(ctx, a))[0];
}

/** role ที่ event ศึกใช้ (son, kin) ผูกกับคนในเรือนของ head — ไม่มีคนก็ไม่ผูก ตัวเลือก hasRole จะหายไปเอง */
export function campaignBindings(ctx: Ctx, head: Character, roles: readonly string[]): Record<string, CharacterId> {
  const out: Record<string, CharacterId> = {};
  for (const r of roles) {
    if (r !== 'son' && r !== 'kin') continue;
    const who = head.householdId ? substituteFor(ctx, head, r) : undefined;
    if (who) out[r] = who.id;
  }
  return out;
}

/** ผู้เล่นหรือใครก็ตามที่ถูกเกณฑ์เอง ควรเห็นเงื่อนไขนี้: self = ผู้เล่นไปเอง · other = ส่งคนอื่น · none = ไม่มีใครไป */
export function campaignIs(ctx: Ctx, ch: Character, c: Extract<Condition, { type: 'campaign' }>): boolean {
  const st = campaignOf(ctx, c.key);
  switch (c.is) {
    case 'self': return st?.mode === 'self' && st.soldier === ch.id;
    case 'other': return st?.mode === 'send' || st?.mode === 'servant';
    case 'none': return st?.mode === 'pay' || st?.mode === 'dodge';
    case 'unset': return st?.mode === undefined; // ยังไม่ได้รับหมายของศึกนี้ (เช่น ขุนนางที่รับหมายคุมพลไปแล้วไม่ต้องได้หมายไพร่ซ้ำ)
    case 'stocked': return !!st?.stocked;
    case 'retainers': {
      const r = ch.householdId ? ctx.state.households[ch.householdId]?.retainers : undefined;
      return (r ? r.that + r.phrai : 0) >= (c.min ?? 1);
    }
  }
}

/** ส่วนของเงินที่ถูกริบเมื่อหนีศึกแล้วถูกจับได้ — ตัวบทให้ริบทั้งหมด เกมริบครึ่งเดียวเพื่อให้ตระกูลเล่นต่อได้ (invented) */
export const FORFEIT_SHARE = 0.5;

/**
 * หนีศึกแล้วครอบครัวรับโทษด้วย (lore: social.rebellion_law_family_forfeiture, social.palace_law_kin_and_descendants)
 * ตัวบท: ประหาร และเอา "บุตรภรรยาทรัพยสิ่งของ" เป็นของหลวง / "ลูกหลานอย่าเลี้ยงเมื่อหน้า"
 * เกมลดเหลือ: ริบเงินครึ่งหนึ่งกับบ่าวทั้งหมด และลูกชายทุกคนติดโทษของพ่อ (disgrace.kin) — ไม่มีใครตายหรือพรากจากเรือน
 */
export function forfeitKin(ctx: Ctx, ch: Character): string[] {
  const lines: string[] = [];
  const taken = Math.floor(Math.max(0, ch.social.wealth) * FORFEIT_SHARE);
  ch.social.wealth -= taken;
  const hh = ch.householdId ? ctx.state.households[ch.householdId] : undefined;
  const r = hh?.headId === ch.id ? hh.retainers : undefined;
  const servants = r ? r.that + r.phrai : 0;
  if (r) { r.that = 0; r.phrai = 0; }
  const seized = [taken > 0 ? `เงิน ${taken} ตำลึง` : '', servants > 0 ? `บ่าว ${servants} คน` : ''].filter(Boolean).join('กับ');
  if (seized) lines.push(`เรือนของ${ch.name}ถูกริบ${seized}เข้าหลวง`);
  const sons = livingChildren(ctx, ch).filter((c) => c.sex === 'm' && !c.office);
  for (const s of sons) s.disgrace ??= { year: yearOf(ctx, ctx.state.meta.day), kin: true };
  if (sons.length) lines.push(`ลูกชายของ${ch.name}ติดโทษของ${ch.sex === 'm' ? 'พ่อ' : 'แม่'} จะเข้ารับราชการไม่ได้จนกว่าจะพ้นโทษ`);
  return lines;
}

type CampaignEffect = Extract<Effect, { op: 'campaign' }>;

/** ผลของตัวเลือกเรื่องหมายเกณฑ์ — คืนบรรทัดบันทึก */
export function applyCampaign(ctx: Ctx, ch: Character, e: CampaignEffect, soldier?: Character): string[] {
  const st = stateOf(ctx, e.key);
  switch (e.action) {
    case 'stock':
      st.stocked = true;
      return [];
    case 'serve':
      st.mode = 'self';
      st.soldier = ch.id;
      return [`${ch.name}รับหมายไปรวมพล`];
    case 'pay':
      st.mode = 'pay';
      return [`${ch.name}จ่ายเงินให้ทางการจ้างคนไปแทน`];
    case 'dodge':
      st.mode = 'dodge';
      return [];
    case 'forfeit':
      return forfeitKin(ctx, ch);
    case 'conduct':
      st.conduct = e.conduct;
      return [];
    case 'send':
      if (!soldier) return [];
      st.mode = 'send';
      st.soldier = soldier.id;
      return [`${soldier.name}ออกจากเรือนไปรวมพลแทน${ch.name}`];
    case 'servant': {
      const r = ch.householdId ? ctx.state.households[ch.householdId]?.retainers : undefined;
      if (!r || r.that + r.phrai < 1) return [];
      if (r.that > 0) r.that--;
      else r.phrai--;
      st.mode = 'servant';
      return [`${ch.name}ส่งบ่าวชายไปรวมพลแทนหนึ่งคน`];
    }
  }
}

/** ผู้เล่นปัจจุบัน (หัวเรือนที่รับผลของคนที่ส่งไป) */
const playerOf = (ctx: Ctx): Character | undefined => ctx.state.characters[ctx.state.meta.playerCharacterId];

/** โอกาสตายของคนที่ถูกส่งแทน — ทักษะ combat ช่วยลด */
export const substituteDeathChance = (c: Character, key: CampaignKey = 'nine_armies'): number =>
  Math.max(SUBSTITUTE_FLOOR, (SUBSTITUTE_DEATH - ((c.skills.combat ?? 0) / 100) * COMBAT_RELIEF) * CAMPAIGNS[key].deathScale);

/** ศึกจบ: ข่าวชัย + ผลของคนที่ไปแทน (อัตโนมัติ) — เรียกจากตารางนัดหมาย `resolve` ไม่ต้องมีผู้เล่นมีชีวิต */
export function resolveCampaign(ctx: Ctx, key: string): string[] {
  const def = CAMPAIGNS[key as CampaignKey];
  if (!def) return [];
  const lines = [def.victory];
  const st = campaignOf(ctx, key);
  const head = playerOf(ctx);
  if (!st?.mode) return lines;
  if (st.mode === 'send' && st.soldier) {
    const sol = ctx.state.characters[st.soldier];
    if (sol && isAlive(sol)) {
      if (ctx.rng.chance(substituteDeathChance(sol, key as CampaignKey))) {
        markDead(ctx, sol, def.tag);
        lines.push(`${sol.name}ไม่ได้กลับมาจากทัพ — ${def.lost ? `เพื่อนร่วมหมู่เล่าว่า${def.lost}` : 'เพื่อนร่วมหมู่เล่าว่าล้มลงกลางแนว'}`, ...settleDeath(ctx, sol).lines);
        if (head && isAlive(head)) addStress(ctx, head, 0.08, 'grief');
      } else {
        sol.skills.combat = Math.min(100, (sol.skills.combat ?? 0) + 3);
        sol.merit += 1;
        sol.social.wealth += 4;
        lines.push(`${sol.name}กลับจากทัพ พร้อมของที่ได้รางวัลมาแบ่งให้เรือน`);
        if (head && isAlive(head)) adjustFavor(head, 0.1);
      }
    }
  } else if (st.mode === 'servant') {
    const hh = head?.householdId ? ctx.state.households[head.householdId] : undefined;
    if (hh?.retainers && !ctx.rng.chance(SERVANT_LOST)) {
      hh.retainers.that++;
      lines.push('บ่าวที่ส่งไปกลับมาถึงเรือน');
    } else {
      lines.push('บ่าวที่ส่งไปไม่ได้กลับมา');
    }
  } else if (st.mode === 'self' && st.soldier && !st.conduct) {
    // ผู้เล่นไปทัพแต่ไม่เคยได้ event ในสนาม (เช่น เสียชีวิตก่อน/ผู้สืบรับต่อ) — ผลเหมือนทำตามคำสั่ง
    const sol = ctx.state.characters[st.soldier];
    if (sol && isAlive(sol) && ctx.rng.chance(substituteDeathChance(sol, key as CampaignKey))) {
      markDead(ctx, sol, def.tag);
      lines.push(`${sol.name}ไม่ได้กลับมาจากทัพ`);
    }
  }
  return lines;
}
