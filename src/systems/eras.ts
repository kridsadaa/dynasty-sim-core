// ชั้นยุค (docs/design-eras.md): ยุคของเกมและสถาบัน/กฎหมายที่มีอยู่เฉพาะบางช่วง — อ่านจาก rules.json ที่เดียว
// ระบบอื่นถามที่นี่แทนการฝังปีไว้ในโค้ด เพื่อให้ขยายเรื่องถึง 2489 (PLAN 4c) แก้ที่ข้อมูลได้
import { dayOfYear, yearOf, type Ctx } from '../core/ctx';
import type { EraDef, InstitutionId } from '../core/types';

/** ยุคของปีนี้ (ปีนอกช่วง = ยุคแรก/ยุคสุดท้ายที่ใกล้ที่สุด) */
export function eraAt(ctx: Ctx, year = yearOf(ctx, ctx.state.meta.day)): EraDef {
  const eras = ctx.content.eras;
  return eras.find((e) => year >= e.from && year < e.to) ?? (year < eras[0]!.from ? eras[0]! : eras[eras.length - 1]!);
}

/**
 * สถาบันนี้ยังมีอยู่ไหม (เช่น ทาส การเกณฑ์ไพร่ รายได้ตามศักดินา นามสกุล การปลูกฝี)
 * ไม่ใส่ year = ถามวันนี้ (นับ fromDay/untilDay ของปีที่กฎหมายเริ่มใช้ด้วย) · ใส่ year = ถามว่าปีนั้นมีผลช่วงใดช่วงหนึ่งไหม
 */
export function institutionActive(ctx: Ctx, id: InstitutionId, year?: number): boolean {
  const def = ctx.content.institutions[id];
  if (year === undefined) {
    year = yearOf(ctx, ctx.state.meta.day);
    const day = dayOfYear(ctx, ctx.state.meta.day);
    if (def.untilDay !== undefined && year === def.until && day >= def.untilDay) return false;
    if (def.fromDay !== undefined && year === def.from && day < def.fromDay) return false;
  }
  const y = year;
  return y >= (def.from ?? -Infinity) && y <= (def.until ?? Infinity) && !(def.gaps ?? []).some(([a, b]) => y >= a && y <= b);
}
