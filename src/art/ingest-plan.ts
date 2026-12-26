// ตัดสินใจว่าภาพหนึ่งต้องแปลงใหม่ไหม — แยกจาก ingest.ts ให้ทดสอบได้โดยไม่แตะไฟล์
export interface IngestInput {
  /** hash ของต้นฉบับในเครื่อง (art/generated หรือ source) — null = เครื่องนี้ไม่มีต้นฉบับ */
  sourceHash: string | null;
  /** hash ของ public/art/<id>.webp ที่มีอยู่ — null = ยังไม่มี */
  outHash: string | null;
  /** hash ต้นฉบับตอนแปลงครั้งก่อน (art/ingest.lock.json) */
  lockHash?: string;
  /** ต้นฉบับใหม่กว่า webp ที่มีอยู่ — ใช้เฉพาะภาพที่ยังไม่มีใน lock */
  sourceNewer: boolean;
  force?: boolean;
}

/** encode = แปลงใหม่ · keep = ใช้ webp ที่ commit ไว้แล้ว · missing = ไม่มีภาพเลย */
export function ingestAction(i: IngestInput): 'encode' | 'keep' | 'missing' {
  if (!i.sourceHash) return i.outHash ? 'keep' : 'missing'; // ต้นฉบับอยู่อีกเครื่อง → ห้ามทำภาพหาย
  if (!i.outHash) return 'encode';
  if (i.sourceHash === i.outHash) return 'keep'; // ต้นฉบับคือ webp ที่ commit แล้ว แปลงซ้ำมีแต่เสียคุณภาพ
  if (i.force) return 'encode';
  if (i.lockHash) return i.lockHash === i.sourceHash ? 'keep' : 'encode';
  return i.sourceNewer ? 'encode' : 'keep';
}
