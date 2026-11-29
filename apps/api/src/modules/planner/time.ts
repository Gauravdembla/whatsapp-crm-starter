/** "11 AM" / "06:30 PM" → minutes since midnight; null when a tab was named some other way. */
export function parseTimeLabel(label: string): number | null {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i.exec(label.trim());
  if (!m) return null;
  const h = Number(m[1]) % 12 + (m[3]!.toUpperCase() === 'PM' ? 12 : 0);
  return h * 60 + Number(m[2] ?? 0);
}

/** "11 AM", "07 PM", "06:30 PM": the way the batch tabs are named. */
export function webinarTimeLabel(start: Date): string {
  const [h, m] = start.toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).split(':').map(Number) as [number, number];
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(hour12).padStart(2, '0')}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

/** An afternoon or evening webinar (2 PM onward): its batches carry "-Eve", as the old sheets named them, so they never collide with the morning's. */
export const isEveningLabel = (label: string) => (parseTimeLabel(label) ?? 0) >= 14 * 60;
