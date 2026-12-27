// เสียงเล่าเรื่อง (public/audio/) — เสียงสังเคราะห์จาก Google AI Studio อ่านเฉพาะ event ที่ข้อความไม่มีชื่อตัวละคร
// manifest เก็บข้อความที่อัดไว้ด้วย: ข้อความในเกมเปลี่ยนเมื่อไร เสียงเก่าจะไม่ถูกเล่น (narration.test.ts เตือนให้อัดใหม่)
export interface NarrationManifest {
  voice: string;
  clips: Record<string, { file: string; text: string }>;
}

let manifest: NarrationManifest | null = null;
let audio: HTMLAudioElement | null = null;
let url: string | null = null;
let token = 0;

export async function loadNarration(): Promise<void> {
  try {
    const r = await fetch('audio/manifest.json');
    if (r.ok) manifest = (await r.json()) as NarrationManifest;
  } catch {
    /* ไม่มีเสียงก็เล่นได้ตามปกติ */
  }
}

/** ไฟล์เสียงของ event นี้ — ต้องเป็นข้อความเดียวกับที่ผู้เล่นเห็นอยู่ */
export function clipFor(m: NarrationManifest | null, artTags: readonly string[] | undefined, text: string): string | null {
  const id = artTags?.find((t) => t.startsWith('event:'))?.slice(6);
  const clip = id ? m?.clips[id] : undefined;
  return clip && clip.text === text ? clip.file : null;
}
export const narrationFor = (artTags: readonly string[] | undefined, text: string) => clipFor(manifest, artTags, text);

export function stopNarration(): void {
  token++;
  audio?.pause();
  audio = null;
  if (url) URL.revokeObjectURL(url);
  url = null;
}

/** เล่นจากต้น — ดึงทั้งไฟล์ก่อน (service worker เก็บแคชคำขอแบบช่วงไม่ได้) */
export async function playNarration(file: string, onEnd: () => void): Promise<boolean> {
  stopNarration();
  const mine = token;
  try {
    const r = await fetch(`audio/${file}`);
    if (!r.ok) return false;
    const blob = await r.blob();
    if (mine !== token) return false; // ปิดหน้าต่างไปก่อนโหลดเสร็จ
    url = URL.createObjectURL(blob);
    audio = new Audio(url);
    audio.onended = onEnd;
    await audio.play();
    return true;
  } catch {
    if (mine === token) stopNarration();
    return false;
  }
}
