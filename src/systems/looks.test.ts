import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FamilyNode } from '../core/types';
import { fillLooks, giveLook, lookOf, LOOKS } from './looks';

const node = (id: string, sex: 'm' | 'f', more: Partial<FamilyNode> = {}) => ({ id, sex, fatherId: null, motherId: null, childIds: [], ...more }) as unknown as FamilyNode;

test('ลูกคนแรกหน้าเหมือนพ่อหรือแม่ พี่น้องเพศเดียวกันไม่ซ้ำจนเกิน 5 คน และหน้าเดิมไม่เปลี่ยนเมื่อมีน้อง', () => {
  const dad = node('fam_1', 'm', { look: 3 });
  const mum = node('fam_2', 'f', { look: 1 });
  const nodes: Record<string, FamilyNode> = { fam_1: dad, fam_2: mum };
  const ctx = { state: { familyNodes: nodes } };
  const born = (id: string, sex: 'm' | 'f') => {
    const n = node(id, sex, { fatherId: dad.id, motherId: mum.id });
    nodes[id] = n;
    dad.childIds.push(n.id);
    mum.childIds.push(n.id);
    giveLook(ctx, n);
    return n;
  };
  const sons = Array.from({ length: 6 }, (_, i) => born(`fam_s${i}`, 'm'));
  const daughter = born('fam_d', 'f');
  assert.equal(sons[0]!.look, 3);
  assert.equal(daughter.look, 1);
  assert.equal(new Set(sons.slice(0, LOOKS).map(lookOf)).size, LOOKS);
  assert.equal(sons[5]!.look, 3);
});

test('คนที่ไม่มีแบบหน้าติดตัวได้แบบเดิมทุกครั้ง', () => {
  const n = node('fam_77', 'f');
  assert.equal(lookOf(n), lookOf(node('fam_77', 'f')));
  assert.ok(lookOf(n) >= 0 && lookOf(n) < LOOKS);
});

test('ลูกคนที่หกเลือกแบบของพี่ที่ตายแล้วก่อนซ้ำกับพี่ที่ยังอยู่ และเซฟเก่าได้แบบไม่ซ้ำตอนโหลด', () => {
  const ids = ['fam_a', 'fam_b', 'fam_c', 'fam_d', 'fam_e'];
  const make = (looks: boolean) => {
    const dad = node('fam_1', 'm', { look: 0, birthYear: 2300, childIds: [...ids] as never });
    const kids = ids.map((id, i) => node(id, 'm', { fatherId: dad.id, birthYear: 2320 + i, deathYear: i === 2 ? 2325 : null, ...(looks ? { look: i } : {}) }));
    return Object.fromEntries([dad, ...kids].map((n) => [n.id, n])) as Record<string, FamilyNode>;
  };
  const nodes = make(true);
  const sixth = node('fam_f', 'm', { fatherId: nodes['fam_1']!.id });
  nodes['fam_f'] = sixth;
  nodes['fam_1']!.childIds.push(sixth.id);
  giveLook({ state: { familyNodes: nodes } }, sixth);
  assert.equal(sixth.look, 2);

  const old = make(false);
  fillLooks({ familyNodes: old });
  assert.equal(new Set(ids.map((id) => lookOf(old[id]!))).size, LOOKS);
});
