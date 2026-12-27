import type { ChronicleCard } from './engine/protocol';

// การ์ดสรุปชีวิต/ตระกูล (1080×1350) — วาดบน canvas ในเครื่องผู้เล่น ไม่ส่งไปที่ไหน ผู้เล่นกดบันทึกหรือแชร์เอง
const W = 1080;
const H = 1350;
const PAD = 90;

const words = (s: string): string[] =>
  'Segmenter' in Intl ? [...new Intl.Segmenter('th', { granularity: 'word' }).segment(s)].map((x) => x.segment) : [...s];

function wrap(g: CanvasRenderingContext2D, text: string, width: number, maxLines: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const w of words(text)) {
    if (cur && g.measureText(cur + w).width > width) {
      lines.push(cur.trimEnd());
      cur = w.trimStart();
    } else cur += w;
  }
  if (cur.trim()) lines.push(cur.trimEnd());
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = `${kept[maxLines - 1]!.replace(/.{2}$/u, '')}…`;
  return kept;
}

export async function drawCard(card: ChronicleCard): Promise<HTMLCanvasElement> {
  // รอฟอนต์ก่อน ไม่งั้นครั้งแรกได้ฟอนต์สำรอง
  await Promise.all(['700 64px Sarabun', '400 34px Sarabun'].map((f) => document.fonts.load(f, 'กขค'))).catch(() => []);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const font = (px: number, weight = 400) => (g.font = `${weight} ${px}px Sarabun, sans-serif`);
  g.fillStyle = '#fbf5e8';
  g.fillRect(0, 0, W, H);
  g.strokeStyle = '#8a2f14';
  g.lineWidth = 6;
  g.strokeRect(36, 36, W - 72, H - 72);
  g.lineWidth = 2;
  g.strokeRect(50, 50, W - 100, H - 100);
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  let y = 160;
  const center = (text: string, px: number, color: string, weight: number, maxLines: number, gap: number) => {
    font(px, weight);
    g.fillStyle = color;
    for (const l of wrap(g, text, W - PAD * 2, maxLines)) {
      g.fillText(l, W / 2, y);
      y += gap;
    }
  };
  center(card.kicker, 32, '#5f503e', 400, 1, 96);
  center(card.title, 68, '#2b2118', 700, 2, 88);
  center(card.epithet, 42, '#8a2f14', 700, 2, 60);
  center(card.years, 34, '#5f503e', 400, 1, 44);
  g.fillStyle = '#d3c3a4';
  g.fillRect(PAD, y, W - PAD * 2, 2);
  y += 66;
  for (const [k, v] of card.facts.slice(0, 5)) {
    font(34);
    g.textAlign = 'left';
    g.fillStyle = '#5f503e';
    g.fillText(k, PAD, y);
    g.textAlign = 'right';
    g.fillStyle = '#2b2118';
    font(34, 700);
    g.fillText(wrap(g, v, W - PAD * 2 - 340, 1)[0] ?? '', W - PAD, y);
    y += 56;
  }
  y += 22;
  g.textAlign = 'left';
  for (const item of card.highlights) {
    font(32);
    g.fillStyle = '#2b2118';
    const lines = wrap(g, item, W - PAD * 2 - 34, 2);
    if (y + lines.length * 46 > H - 150) break;
    g.fillStyle = '#8a2f14';
    g.fillText('•', PAD, y);
    g.fillStyle = '#2b2118';
    for (const l of lines) {
      g.fillText(l, PAD + 34, y);
      y += 46;
    }
    y += 8;
  }
  g.textAlign = 'center';
  font(28);
  g.fillStyle = '#5f503e';
  g.fillText(card.footer, W / 2, H - 90);
  return c;
}

const toBlob = (c: HTMLCanvasElement) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('สร้างรูปไม่สำเร็จ'))), 'image/png'));

export async function saveCard(c: HTMLCanvasElement, name: string): Promise<void> {
  const url = URL.createObjectURL(await toBlob(c));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name}.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** แชร์ผ่านเมนูของเครื่อง (มือถือ) — คืน null ถ้าเครื่องนี้แชร์รูปไม่ได้ */
export function shareCard(c: HTMLCanvasElement, name: string): (() => Promise<void>) | null {
  const probe = new File([''], 'a.png', { type: 'image/png' });
  if (!navigator.canShare?.({ files: [probe] })) return null;
  return async () => {
    const file = new File([await toBlob(c)], `${name}.png`, { type: 'image/png' });
    await navigator.share({ files: [file], title: name }).catch((e: unknown) => {
      if (!(e instanceof DOMException && e.name === 'AbortError')) throw e; // ผู้เล่นกดยกเลิกเอง ไม่ใช่ข้อผิดพลาด
    });
  };
}
