import assert from 'node:assert/strict';
import { test } from 'node:test';
import { portraitArtTags } from '../art/select';
import type { KnownPersonView } from '../engine/protocol';
import { groupPeople } from './people';

const person = (id: string, more: Partial<KnownPersonView>): KnownPersonView => ({
  id, nodeId: id, name: id, age: 30, tie: 'น้องชาย', actLabel: `คุยกับ${id}`, kin: true, inHousehold: true, statuses: [], detail: '', actions: [], focus: false,
  portraitTags: [], feeling: 'เฉยๆ', care: null, ...more,
});

test('แบ่งกลุ่ม: ต้องดูแลเฉพาะคนในเรือน ทุกคนอยู่กลุ่มเดียว ญาติต่างเรือนที่ป่วยขึ้นก่อน', () => {
  const ill = { why: 'ป่วยหนัก', bad: true };
  const list = [
    person('home', {}), person('pregnant', { care: { why: 'ตั้งครรภ์', bad: false } }), person('sick', { care: ill }),
    person('away', { inHousehold: false }), person('awaySick', { inHousehold: false, care: ill }), person('friend', { kin: false, inHousehold: false, care: ill }),
  ];
  const got = Object.fromEntries(groupPeople(list).map((g) => [g.id, g.people.map((p) => p.id)]));
  assert.deepEqual(got, { care: ['sick', 'pregnant'], house: ['home'], kin: ['awaySick', 'away'], others: ['friend'] });
});

test('ต่ำกว่า 3 ขวบใช้ไอคอนเปล แต่ยังนับเป็นวัยเด็กเมื่อเลือกภาพเต็ม', () => {
  const tags = (age: number) => portraitArtTags({ sex: 'm', age, estate: 'noble' });
  assert.ok(tags(2).includes('age:baby') && tags(2).find((t) => t.startsWith('age:')) === 'age:child');
  assert.ok(!tags(3).includes('age:baby'));
});
