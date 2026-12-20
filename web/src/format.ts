import type { Message } from '@obscura/core';

export const TIMERS = [0, 30, 300, 3600, 86400, 604800];

export const INLINE_IMAGE = /^image\/(png|jpeg|gif|webp|avif)$/;
export const INLINE_VIDEO = /^video\/(mp4|webm|ogg|quicktime)$/;
export const INLINE_AUDIO = /^audio\/(mpeg|ogg|wav|webm|mp4|aac|x-m4a)$/;

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export const clock = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function dayLabel(ts: number, now = Date.now()): string {
  const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(now) - midnight(ts)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return new Date(ts).toLocaleDateString([], { weekday: 'long' });
  return new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
}

export const listTime = (ts: number) => (dayLabel(ts) === 'Today' ? clock(ts) : dayLabel(ts));

export function previewText(m: Message): string {
  const f = m.file;
  const kind = f && (INLINE_IMAGE.test(f.mime) ? 'Photo' : INLINE_VIDEO.test(f.mime) ? 'Video' : INLINE_AUDIO.test(f.mime) ? 'Audio' : f.name);
  return `${m.dir === 'out' ? 'You: ' : ''}${m.text ?? kind ?? ''}`;
}

export function fadesIn(expiresAt: number, now: number): string {
  const s = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  if (s < 60) return `Fades in ${s} sec`;
  if (s < 3600) return `Fades in ${Math.ceil(s / 60)} min`;
  if (s < 86400) return `Fades in ${Math.ceil(s / 3600)} h`;
  const d = Math.ceil(s / 86400);
  return `Fades in ${d} ${d === 1 ? 'day' : 'days'}`;
}
