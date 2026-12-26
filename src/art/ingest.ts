// npm run art:ingest [-- --force]
// ภาพที่คัดแล้ว (art/generated/<id>.* หรือภาพชั่วคราวใน source) → public/art/<id>.webp กว้าง 1024 px
// แล้วเขียน public/art/manifest.json ที่เกมโหลด (art/README.md ข้อ 7.5)
// ทำงานจากหลายเครื่องได้: เครื่องที่ไม่มีต้นฉบับใช้ webp ที่ commit แล้ว · ต้นฉบับไม่เปลี่ยน (art/ingest.lock.json) ไม่แปลงซ้ำ
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { ingestAction } from './ingest-plan';
import type { ArtImage, ArtManifest } from './select';
import { findGenerated, loadSpec } from './spec';

const WIDTH = 1024;
const root = process.cwd();
const force = process.argv.includes('--force');
const outDir = join(root, 'public', 'art');
const lockPath = join(root, 'art', 'ingest.lock.json');
mkdirSync(outDir, { recursive: true });
const style = JSON.parse(readFileSync(join(root, 'art', 'style.json'), 'utf8')) as { version: string };
const lock: Record<string, string> = existsSync(lockPath) ? JSON.parse(readFileSync(lockPath, 'utf8')) as Record<string, string> : {};
const hashOf = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 16);

const spec = loadSpec(root);
const images: ArtImage[] = [];
const missing: string[] = [];
let kept = 0;
for (const img of spec.images) {
  const from = findGenerated(root, img.id) ?? (img.source && existsSync(join(root, img.source)) ? join(root, img.source) : null);
  const file = `art/${img.id}.webp`;
  const out = join(root, 'public', file);
  const has = existsSync(out);
  const sourceHash = from ? hashOf(from) : null;
  const action = ingestAction({
    sourceHash, outHash: has ? hashOf(out) : null, lockHash: lock[img.id], force,
    sourceNewer: !!from && has && statSync(from).mtimeMs > statSync(out).mtimeMs,
  });
  if (action === 'missing') {
    missing.push(img.id);
    continue;
  }
  let size: { width?: number; height?: number };
  if (action === 'encode') {
    const info = await sharp(from!).resize({ width: WIDTH, withoutEnlargement: true }).webp({ quality: 78 }).toFile(out);
    size = info;
    console.log(`  ${img.id} ← ${from!.slice(root.length + 1)} (${Math.round(info.size / 1024)} KB)`);
  } else {
    size = await sharp(out).metadata();
    kept++;
  }
  if (sourceHash) lock[img.id] = sourceHash;
  images.push({ id: img.id, file, style: img.style, tags: img.tags, alt: img.alt, width: size.width!, height: size.height! });
}

// ลบเฉพาะ webp ของภาพที่ถูกเอาออกจาก spec — ไม่ใช่ภาพที่เครื่องนี้แค่ไม่มีต้นฉบับ
const inSpec = new Set(spec.images.map((i) => i.id));
for (const f of readdirSync(outDir)) if (f.endsWith('.webp') && !inSpec.has(f.slice(0, -5))) rmSync(join(outDir, f));
for (const id of Object.keys(lock)) if (!inSpec.has(id)) delete lock[id];

const manifest: ArtManifest = { styleVersion: style.version, images };
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
writeFileSync(lockPath, JSON.stringify(Object.fromEntries(Object.entries(lock).sort(([a], [b]) => (a < b ? -1 : 1))), null, 2) + '\n');
console.log(`public/art/manifest.json: ${images.length} ภาพ (ใช้ของเดิม ${kept}) · ยังไม่มีภาพ ${missing.length}: ${missing.join(', ')}`);
