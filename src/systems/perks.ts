import type { Character, SkillTrackId } from '../core/types';

// ============================================================================
// ผังวิชาประจำตัว 4 สาย (โครงได้แรงบันดาลใจจาก CK3 Lifestyle; ชื่อวิชาและตัวเลขเป็นของเกม ไม่ใช่ข้อมูลประวัติศาสตร์)
//
//  แต่ละสายมี 11 วิชาบนตาราง 3 แขนง × 5 แถว:
//   - needs    ต้องได้วิชาใดวิชาหนึ่งในนี้ก่อน (เส้นในผัง)
//   - also     วิชาร่วม: ต้องได้วิชานี้จากสายอื่นด้วย
//   - excludes ทางแยก: เรียนอย่างหนึ่งแล้วอีกอย่างปิดถาวร
//  วิชาเดิมก่อนมีผัง (…_1 ถึง …_4) ใช้ id เดิม เซฟเก่าจึงไม่ต้องแปลง — ใครมีวิชาไหนอยู่แล้วก็ยังมีต่อ แม้ทางมาจะเปลี่ยน
//  ผลของวิชาเดิมอยู่ในระบบที่เรียก hasPerk ส่วนวิชาใหม่ประกาศผลใน effects แล้วระบบต่างๆ ถามผ่าน perkSum / perkRiskMult
// ไฟล์นี้ต้องไม่ import ระบบอื่น (will.ts, intent.ts ฯลฯ เรียกใช้)
// ============================================================================

export interface PerkEffects {
  /** ลดโอกาสพลาดของตัวเลือกเสี่ยงที่ hintKey ขึ้นต้นด้วย risk.<ชื่อ> ลงตามสัดส่วน cut */
  risk?: { hints: string[]; cut: number };
  /** ทุกปี: บุญ / บารมีตระกูล / ความโปรดปราน / ความหนักใจที่คลายของทั้งเรือน */
  merit?: number;
  prestige?: number;
  favor?: number;
  calm?: number;
  /** สัดส่วนที่เพิ่ม: ความดีความชอบที่ได้ / รายได้อาชีพ / แต้มฝึกวิชา */
  favorGain?: number;
  income?: number;
  xp?: number;
  /** โอกาสที่บวกเพิ่ม: เกี้ยวพาราสี / ผูกมิตร / เป้าหมายชีวิต */
  court?: number;
  befriend?: number;
  goal?: number;
  /** สัดส่วนที่ลด: ค่าครู / ราคาที่นาและขยายเรือน / โอกาสเจ็บไข้ตายของตัวเอง */
  teacherFee?: number;
  buildCost?: number;
  illness?: number;
  /** ลูกในเรือนซึมซับวิชาจากพ่อแม่เร็วขึ้นเป็นกี่เท่า (บวกเพิ่มจาก 1) */
  children?: number;
}

export interface PerkDef {
  id: string;
  /** แถวในผัง 1..5 และแขนง 0..2 (ซ้าย กลาง ขวา) */
  tier: number;
  col: number;
  name: string;
  desc: string;
  skillBonus: Record<string, number>;
  needs?: string[];
  also?: string;
  excludes?: string;
  effects?: PerkEffects;
}

export interface SkillTrackDef {
  id: SkillTrackId;
  name: string;
  focusLabel: string;
  focusDesc: string;
  primarySkills: string[];
  perks: PerkDef[];
}

export const SKILL_TRACKS: SkillTrackDef[] = [
  {
    id: 'martial',
    name: 'เพลงอาวุธและการศึก',
    focusLabel: 'ซ้อมมวยคาดเชือกและเพลงดาบสองมือ',
    focusDesc: 'ฝึกหมัดมวยและกระบี่กระบองที่ลานเรือน เพิ่มทักษะการต่อสู้ ใช้ชกมวยงานวัดและนำลูกหมู่ปราบโจร',
    primarySkills: ['combat'],
    perks: [
      {
        id: 'martial_1', tier: 1, col: 1, name: 'มวยคาดเชือก',
        desc: 'ทักษะการต่อสู้ +15 · ชกมวยงานวัดและซ้อมมือมีโอกาสพลาดเจ็บตัวน้อยลง',
        skillBonus: { combat: 15 },
      },
      {
        id: 'martial_2', tier: 2, col: 0, name: 'เชิงดาบสองมือ', needs: ['martial_1'],
        desc: 'ทักษะการต่อสู้ +15 · ปะทะโจรผู้ร้ายมีโอกาสพลาดน้อยลง',
        skillBonus: { combat: 15 },
      },
      {
        id: 'martial_tough', tier: 2, col: 1, name: 'ทนไม้ทนมือ', needs: ['martial_1'],
        desc: 'ชกมวย ซ้อมมือ และปะทะโจร โอกาสพลาดลดลงอีก 20%',
        skillBonus: {}, effects: { risk: { hints: ['box_lose', 'spar_bruise', 'bandit_fight'], cut: 0.2 } },
      },
      {
        id: 'martial_river', tier: 2, col: 2, name: 'เจนน้ำเจนเรือ', needs: ['martial_1'],
        desc: 'ทักษะการต่อสู้ +5 · ช่วยคนจมน้ำ พายเรือขบวน และฝ่าน้ำท่วม โอกาสพลาดลดลง 25%',
        skillBonus: { combat: 5 }, effects: { risk: { hints: ['drowning', 'barge_', 'flood2485'], cut: 0.25 } },
      },
      {
        id: 'martial_3', tier: 3, col: 0, name: 'หัวหมู่ทะลวงฟัน', needs: ['martial_2'],
        desc: 'ทักษะการต่อสู้ +15 · ความดีความชอบในราชการที่ได้เพิ่มขึ้น 15%',
        skillBonus: { combat: 15 },
      },
      {
        id: 'martial_guard', tier: 3, col: 1, name: 'เวรยามไม่หลับ', needs: ['martial_tough', 'martial_2'],
        desc: 'ทักษะการต่อสู้ +5 · คู่แค้นตามมาเอาชีวิต เข้าเวรในวัง และเฝ้าเรือนยามศึก โอกาสพลาดลดลง 25%',
        skillBonus: { combat: 5 }, effects: { risk: { hints: ['feud', 'watch_slip', 'riot_hide', 'raid2487', 'siren2485'], cut: 0.25 } },
      },
      {
        id: 'martial_scout', tier: 3, col: 2, name: 'รู้ทางป่าทางน้ำ', needs: ['martial_river'],
        desc: 'ทักษะการต่อสู้ +5 · เดินทัพ หาเสบียง และหนีศึก โอกาสพลาดลดลง 20%',
        skillBonus: { combat: 5 }, effects: { risk: { hints: ['march_', 'war_road', 'war_slip', 'muster_sick'], cut: 0.2 } },
      },
      {
        id: 'martial_front', tier: 4, col: 0, name: 'นำหน้าเข้าตี', needs: ['martial_3', 'martial_guard'], excludes: 'martial_back',
        desc: 'บารมีตระกูล +0.5 ทุกปี · ความดีความชอบในราชการที่ได้เพิ่มขึ้น 15%',
        skillBonus: {}, effects: { prestige: 0.5, favorGain: 0.15 },
      },
      {
        id: 'martial_medic', tier: 4, col: 1, name: 'รู้ยารู้แผล', needs: ['martial_guard'], also: 'learning_2',
        desc: 'ยาสมุนไพร +10 · รบแนวหน้าและยืนกำแพง โอกาสพลาดลดลง 10% และเจ็บไข้ตายน้อยลง 5%',
        skillBonus: { medicine: 10 }, effects: { risk: { hints: ['war_front', 'war_wall'], cut: 0.1 }, illness: 0.05 },
      },
      {
        id: 'martial_back', tier: 4, col: 2, name: 'พาคนกลับบ้าน', needs: ['martial_scout', 'martial_guard'], excludes: 'martial_front',
        desc: 'บุญ +1 ทุกปี · ถอยทัพ ตีฝ่าวงล้อม และรบแนวหน้า โอกาสพลาดลดลง 15%',
        skillBonus: {}, effects: { merit: 1, risk: { hints: ['war_retreat', 'war_breakout', 'war_front'], cut: 0.15 } },
      },
      {
        id: 'martial_4', tier: 5, col: 1, name: 'พิชัยสงคราม', needs: ['martial_front', 'martial_medic', 'martial_back'],
        desc: 'ทักษะการต่อสู้ +20 · แคล้วคลาด ลดความเสี่ยงเจ็บไข้ตายประจำปีลง 15% และช่วยให้อายุยืนยิ่งขึ้นหลังอายุ 75 จนพ้นร้อยปีจึงช่วยได้น้อยลง',
        skillBonus: { combat: 20 },
      },
    ],
  },
  {
    id: 'diplomacy',
    name: 'ถ้อยคำและเส้นสาย',
    focusLabel: 'ฝึกเจรจาพาทีและเข้าหาผู้ใหญ่',
    focusDesc: 'หัดพูดจาผูกใจคน เข้าหาผู้ใหญ่และคบค้าสมาคม ช่วยทั้งเรื่องเกี้ยวพาราสี เรื่องในเรือน และราชการ',
    primarySkills: ['speech'],
    perks: [
      {
        id: 'diplomacy_1', tier: 1, col: 1, name: 'วาจาอ่อนหวาน',
        desc: 'ทักษะการพูดจา +15 · การเกี้ยวพาราสีและผูกมิตรก้าวหน้าเร็วขึ้น',
        skillBonus: { speech: 15 },
      },
      {
        id: 'diplomacy_2', tier: 2, col: 0, name: 'ร่มโพธิ์ร่มไทรในเรือน', needs: ['diplomacy_1'],
        desc: 'ทักษะการพูดจา +15 · คนในเรือนคลายความหนักใจปีละ 0.02',
        skillBonus: { speech: 15 },
      },
      {
        id: 'diplomacy_friend', tier: 2, col: 1, name: 'เพื่อนกินเพื่อนตาย', needs: ['diplomacy_1'],
        desc: 'ทักษะการพูดจา +5 · โอกาสผูกมิตรสำเร็จเพิ่มขึ้น 8%',
        skillBonus: { speech: 5 }, effects: { befriend: 0.08 },
      },
      {
        id: 'diplomacy_ear', tier: 2, col: 2, name: 'ฟังมากกว่าพูด', needs: ['diplomacy_1'],
        desc: 'ทักษะการพูดจา +5 · ถูกใส่ความหรือถูกขู่กรรโชก โอกาสพลาดลดลง 20%',
        skillBonus: { speech: 5 }, effects: { risk: { hints: ['counter_fails', 'not_believed', 'dark_blackmail'], cut: 0.2 } },
      },
      {
        id: 'diplomacy_match', tier: 3, col: 0, name: 'รู้ใจคนในเรือน', needs: ['diplomacy_2'],
        desc: 'โอกาสเกี้ยวพาราสีสำเร็จเพิ่มขึ้น 6% · ง้อเมียที่ปั้นปึ่ง โอกาสพลาดลดลง 25%',
        skillBonus: {}, effects: { court: 0.06, risk: { hints: ['cold_wife'], cut: 0.25 } },
      },
      {
        id: 'diplomacy_plead', tier: 3, col: 1, name: 'พูดแทนคนอื่นได้', needs: ['diplomacy_friend', 'diplomacy_2'],
        desc: 'ทักษะการพูดจา +5 · ขออภัยโทษ ขอผ่อนผันเกณฑ์ และวิ่งเต้นแทนคนในเรือน โอกาสพลาดลดลง 20%',
        skillBonus: { speech: 5 }, effects: { risk: { hints: ['seek_pardon', 'levy_plead', 'husband_punished', 'old_retainers'], cut: 0.2 } },
      },
      {
        id: 'diplomacy_3', tier: 3, col: 2, name: 'รู้ทางลมในวัง', needs: ['diplomacy_ear', 'diplomacy_friend'],
        desc: 'ทักษะการพูดจา +15 · ผู้รับราชการได้ความโปรดปรานเพิ่มปีละ 0.03',
        skillBonus: { speech: 15 },
      },
      {
        id: 'diplomacy_open', tier: 4, col: 0, name: 'พูดตรงคนเชื่อ', needs: ['diplomacy_match', 'diplomacy_plead'], excludes: 'diplomacy_shadow',
        desc: 'บุญ +1 และบารมีตระกูล +0.5 ทุกปี',
        skillBonus: {}, effects: { merit: 1, prestige: 0.5 },
      },
      {
        id: 'diplomacy_letter', tier: 4, col: 1, name: 'ร่างหนังสือกราบเรียน', needs: ['diplomacy_plead', 'diplomacy_3'], also: 'learning_1',
        desc: 'หนังสือขอม-ไทย +10 · ผู้รับราชการได้ความโปรดปรานเพิ่มปีละ 0.02',
        skillBonus: { literacy: 10 }, effects: { favor: 0.02 },
      },
      {
        id: 'diplomacy_shadow', tier: 4, col: 2, name: 'ปากหวานใจซ่อนคม', needs: ['diplomacy_3'], excludes: 'diplomacy_open',
        desc: 'ขายข่าว ปล่อยข่าว ลอบคบชู้ และคบคิดการลับ โอกาสถูกจับได้ลดลง 25%',
        skillBonus: {}, effects: { risk: { hints: ['dark_sell', 'dark_slander', 'dark_affair', 'dark_plot'], cut: 0.25 } },
      },
      {
        id: 'diplomacy_4', tier: 5, col: 1, name: 'หูตากว้างไกล', needs: ['diplomacy_open', 'diplomacy_letter', 'diplomacy_shadow'],
        desc: 'ทักษะการพูดจา +20 · ความดีความชอบในราชการที่ได้เพิ่มขึ้น 20%',
        skillBonus: { speech: 20 },
      },
    ],
  },
  {
    id: 'stewardship',
    name: 'การเรือนและทรัพย์สิน',
    focusLabel: 'ตรวจตรานาสวนและบัญชีเรือน',
    focusDesc: 'ดูแลไร่นา สวนผลไม้ และจัดระเบียบบ่าวไพร่ในเรือนให้งอกเงย',
    primarySkills: ['stewardship'],
    perks: [
      {
        id: 'stewardship_1', tier: 1, col: 1, name: 'ตาชั่งเที่ยง',
        desc: 'ทักษะการเรือน +15 · ซื้อที่นาและปลูกขยายเรือนใช้เงินลดลง 20%',
        skillBonus: { stewardship: 15 },
      },
      {
        id: 'stewardship_2', tier: 2, col: 0, name: 'นายเรือนรู้จักใช้คน', needs: ['stewardship_1'],
        desc: 'ทักษะการเรือน +15 · ทาสทำนาทำสวนได้ผลผลิตเพิ่มขึ้น 25% และไม่คิดหนีง่าย',
        skillBonus: { stewardship: 15 },
      },
      {
        id: 'stewardship_save', tier: 2, col: 1, name: 'เก็บหอมรอมริบ', needs: ['stewardship_1'],
        desc: 'ทักษะการเรือน +5 · ค่าครูฝึกวิชาทุกสายลดลง 50%',
        skillBonus: { stewardship: 5 }, effects: { teacherFee: 0.5 },
      },
      {
        id: 'stewardship_trade', tier: 2, col: 2, name: 'ซื้อง่ายขายคล่อง', needs: ['stewardship_1'],
        desc: 'ทักษะการค้า +15 · รายได้จากอาชีพเพิ่มขึ้น 5%',
        skillBonus: { trade: 15 }, effects: { income: 0.05 },
      },
      {
        id: 'stewardship_3', tier: 3, col: 0, name: 'เรือนใหญ่เป็นระเบียบ', needs: ['stewardship_2', 'stewardship_save'],
        desc: 'ทักษะการเรือน +15 · เรือนรองรับคนได้เพิ่มขึ้นอีก 3 คน และลดค่ากินอยู่ลง 20%',
        skillBonus: { stewardship: 15 },
      },
      {
        id: 'stewardship_work', tier: 3, col: 1, name: 'หนักเอาเบาสู้', needs: ['stewardship_save'],
        desc: 'ทักษะการเรือน +5 · รายได้จากอาชีพเพิ่มขึ้น 10%',
        skillBonus: { stewardship: 5 }, effects: { income: 0.1 },
      },
      {
        id: 'stewardship_credit', tier: 3, col: 2, name: 'รู้ว่าใครควรเชื่อ', needs: ['stewardship_trade'],
        desc: 'ให้กู้ ให้เชื่อ ลงทุนค้าเรือ และกักของไว้ขาย โอกาสพลาดลดลง 20%',
        skillBonus: { trade: 5 }, effects: { risk: { hints: ['women_', 'paknam2436', 'rail2440', 'cloth2486'], cut: 0.2 } },
      },
      {
        id: 'stewardship_kind', tier: 4, col: 0, name: 'เลี้ยงคนด้วยน้ำใจ', needs: ['stewardship_3', 'stewardship_work'], excludes: 'stewardship_bold',
        desc: 'บุญ +1 ทุกปี · คนในเรือนคลายความหนักใจปีละ 0.02',
        skillBonus: {}, effects: { merit: 1, calm: 0.02 },
      },
      {
        id: 'stewardship_far', tier: 4, col: 1, name: 'ค้าไกลถึงหัวเมือง', needs: ['stewardship_work', 'stewardship_credit'], also: 'diplomacy_friend',
        desc: 'ทักษะการค้า +10 · รายได้จากอาชีพเพิ่มขึ้น 15%',
        skillBonus: { trade: 10 }, effects: { income: 0.15 },
      },
      {
        id: 'stewardship_bold', tier: 4, col: 2, name: 'กล้าลงทุน', needs: ['stewardship_credit'], excludes: 'stewardship_kind',
        desc: 'เป้าหมายชีวิตมีโอกาสสำเร็จเพิ่มขึ้น 10%',
        skillBonus: {}, effects: { goal: 0.1 },
      },
      {
        id: 'stewardship_4', tier: 5, col: 1, name: 'พอกพูนทรัพย์', needs: ['stewardship_kind', 'stewardship_far', 'stewardship_bold'],
        desc: 'ทักษะการเรือน +20 · รายได้จากที่นาเพิ่มขึ้น 25% และรายได้ตามตำแหน่งเพิ่มขึ้น 15%',
        skillBonus: { stewardship: 20 },
      },
    ],
  },
  {
    id: 'learning',
    name: 'หนังสือ ตำรายา และพุทธคุณ',
    focusLabel: 'ค้นคว้าสมุดข่อย ตำรายา และศีลภาวนา',
    focusDesc: 'เรียนหนังสือขอม-ไทย ตำรายาสมุนไพร และหลักธรรมคำสอน เพื่อเป็นที่พึ่งของคนในเรือน',
    primarySkills: ['literacy', 'medicine'],
    perks: [
      {
        id: 'learning_1', tier: 1, col: 1, name: 'รู้หนังสือขอม-ไทยแตกฉาน',
        desc: 'หนังสือขอม-ไทย +30 · เข้ารับราชการกรมราชบัณฑิตยได้ และจดตำนานตระกูลลงสมุดข่อยได้',
        skillBonus: { literacy: 30 },
      },
      {
        id: 'learning_2', tier: 2, col: 0, name: 'ตำรายาสมุนไพรประจำเรือน', needs: ['learning_1'],
        desc: 'ยาสมุนไพร +30 · คนในเรือนเจ็บไข้ตายน้อยลง 15% คนแก่ในเรือนยิ่งได้ผลมาก จนพ้นร้อยปีจึงช่วยได้น้อยลง',
        skillBonus: { medicine: 30 },
      },
      {
        id: 'learning_teach', tier: 2, col: 1, name: 'ครูคนแรกของลูก', needs: ['learning_1'],
        desc: 'ลูกอายุ 7 ถึง 16 ปีในเรือนซึมซับวิชาที่พ่อแม่เก่งเร็วขึ้น 2 เท่า',
        skillBonus: {}, effects: { children: 1 },
      },
      {
        id: 'learning_verse', tier: 2, col: 2, name: 'แต่งกลอนถึงใจคน', needs: ['learning_1'],
        desc: 'ทักษะการพูดจา +10 · โอกาสเกี้ยวพาราสีสำเร็จเพิ่มขึ้น 6%',
        skillBonus: { speech: 10 }, effects: { court: 0.06 },
      },
      {
        id: 'learning_fever', tier: 3, col: 0, name: 'รู้ทันไข้', needs: ['learning_2'],
        desc: 'ยาสมุนไพร +10 · ตัวเองหรือลูกไข้หนัก โอกาสไม่รอดลดลง 10%',
        skillBonus: { medicine: 10 }, effects: { risk: { hints: ['grave_illness', 'child_grave_illness'], cut: 0.1 } },
      },
      {
        id: 'learning_note', tier: 3, col: 1, name: 'จดไว้ไม่ให้สูญ', needs: ['learning_teach', 'learning_2'],
        desc: 'หนังสือขอม-ไทย +10 · ฝึกวิชาทุกสายได้เร็วขึ้น 15%',
        skillBonus: { literacy: 10 }, effects: { xp: 0.15 },
      },
      {
        id: 'learning_3', tier: 3, col: 2, name: 'โหราศาสตร์และฤกษ์ยาม', needs: ['learning_verse', 'learning_teach'],
        desc: 'หนังสือขอม-ไทย +15, ยาสมุนไพร +15 · รู้ฤกษ์ยามมงคล ได้บารมีตระกูล +0.5 และบุญ +1 ทุกปี',
        skillBonus: { literacy: 15, medicine: 15 },
      },
      {
        id: 'learning_healer', tier: 4, col: 0, name: 'หมอของคนทั้งบาง', needs: ['learning_fever'], excludes: 'learning_elder',
        desc: 'บารมีตระกูล +0.5 ทุกปี · ช่วยคนป่วยตอนโรคระบาด โอกาสติดโรคลดลง 30%',
        skillBonus: {}, effects: { prestige: 0.5, risk: { hints: ['cholera2416', 'flu2461', 'rice_dole_ill'], cut: 0.3 } },
      },
      {
        id: 'learning_ledger', tier: 4, col: 1, name: 'สมุดบัญชีที่นา', needs: ['learning_note'], also: 'stewardship_1',
        desc: 'ทักษะการเรือน +10 · ซื้อที่นาและปลูกขยายเรือนใช้เงินลดลงอีก 10%',
        skillBonus: { stewardship: 10 }, effects: { buildCost: 0.1 },
      },
      {
        id: 'learning_elder', tier: 4, col: 2, name: 'ที่ปรึกษาของคนทั้งบาง', needs: ['learning_3', 'learning_note'], excludes: 'learning_healer',
        desc: 'บุญ +1 ทุกปี · โอกาสผูกมิตรสำเร็จเพิ่มขึ้น 5%',
        skillBonus: {}, effects: { merit: 1, befriend: 0.05 },
      },
      {
        id: 'learning_4', tier: 5, col: 1, name: 'จิตตั้งมั่นในธรรม', needs: ['learning_healer', 'learning_ledger', 'learning_elder'],
        desc: 'งานบุญ +20 · ความหนักใจคลายลงปีละ 0.05 และได้บุญปีละ +2',
        skillBonus: { devotion: 20 },
      },
    ],
  },
];

const PERKS = new Map(SKILL_TRACKS.flatMap((t) => t.perks.map((p) => [p.id, p] as const)));
export const perkById = (id: string): PerkDef | undefined => PERKS.get(id);

export const hasPerk = (ch: Character | undefined, perkId: string): boolean =>
  Boolean(ch?.perks?.includes(perkId));

/** owned ได้แล้ว · open เรียนได้เมื่อแต้มครบ · locked ยังขาดวิชาก่อนหน้าหรือวิชาจากสายอื่น · closed เลือกอีกทางไปแล้ว */
export type PerkState = 'owned' | 'open' | 'locked' | 'closed';

export function perkState(ch: Character, p: PerkDef): PerkState {
  if (hasPerk(ch, p.id)) return 'owned';
  if (p.excludes && hasPerk(ch, p.excludes)) return 'closed';
  if (p.needs && !p.needs.some((id) => hasPerk(ch, id))) return 'locked';
  return p.also && !hasPerk(ch, p.also) ? 'locked' : 'open';
}

export const openPerks = (ch: Character, track: SkillTrackDef): PerkDef[] => track.perks.filter((p) => perkState(ch, p) === 'open');

/** รวมผลด้านหนึ่งจากทุกวิชาที่ได้แล้ว (ไม่มี = 0) */
export function perkSum(ch: Character | undefined, key: Exclude<keyof PerkEffects, 'risk'>): number {
  return (ch?.perks ?? []).reduce((a, id) => a + (PERKS.get(id)?.effects?.[key] ?? 0), 0);
}

/** ตัวคูณโอกาสพลาดของตัวเลือกเสี่ยง จากวิชาที่ตรงเรื่อง */
export function perkRiskMult(ch: Character, hintKey: string | undefined): number {
  if (!hintKey) return 1;
  let f = 1;
  for (const id of ch.perks ?? []) {
    const r = PERKS.get(id)?.effects?.risk;
    if (r?.hints.some((h) => hintKey.startsWith(`risk.${h}`))) f *= 1 - r.cut;
  }
  return f;
}
