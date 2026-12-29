import { yearOf, type Ctx } from '../core/ctx';
import type { Character, RaisedNote } from '../core/types';

// ============================================================================
// บันทึกการเลี้ยงดู (Character.raised) และการจบเรื่องที่ทำอยู่ (Character.raising)
//  แยกจาก raising.ts เพราะต้องจบเรื่องจากที่ต่ำกว่าด้วย: วันแต่ง (factory.ts marry) และวันตาย (handover.ts markDead)
// ============================================================================

export function addNote(ctx: Ctx, child: Character, note: Omit<RaisedNote, 'to'>): void {
  child.raised = [...(child.raised ?? []), { ...note, to: yearOf(ctx, ctx.state.meta.day) }].slice(-ctx.content.balance.raising.keepNotes);
}

/** จบเรื่องที่ทำอยู่ ไม่ว่าครบหรือเลิกกลางคัน — ได้เท่าที่ทำมา */
export function endRaising(ctx: Ctx, child: Character): RaisedNote | undefined {
  const r = child.raising;
  if (!r) return undefined;
  const with_ = r.teacherId ? ctx.state.characters[r.teacherId]?.name : undefined;
  const done = r.done >= r.years;
  addNote(ctx, child, {
    year: yearOf(ctx, r.startDay), kind: r.kind, ...(r.what ? { what: r.what } : {}), ...(with_ ? { with: with_ } : {}),
    result: done ? 'done' : r.done ? 'partly' : 'stopped', gained: Math.round(r.gained * 100) / 100, ...(r.forced ? { forced: true as const } : {}), byId: r.byId,
  });
  if (done && r.kind === 'skill') child.secondSkill = r.what!;
  delete child.raising;
  if (r.kind === 'temple') delete child.noviceUntilYear;
  if (r.kind === 'palace' && done) child.marks = { ...child.marks, 'raise:palace': ctx.state.meta.day, 'raise:back': ctx.state.meta.day };
  return child.raised!.at(-1);
}
