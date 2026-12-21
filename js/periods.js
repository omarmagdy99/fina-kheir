// منتقي المدة — مشترك بين «نقاطي» وشاشة الترتيب
//
// كل الحدود بصيغة yyyy-MM-dd بالتوقيت المحلي (مش UTC) عشان اليوم مايزحفش.

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const PERIODS = [
  { key: 'all',    label: 'كل المدة' },
  { key: 'month',  label: 'الشهر ده' },
  { key: 'd30',    label: 'آخر 30 يوم' },
  { key: 'd90',    label: 'آخر 3 شهور' },
  { key: 'custom', label: 'من تاريخ لتاريخ…' },
];

export function rangeOf(key) {
  const now = new Date();
  if (key === 'month') {
    return { from: ymd(new Date(now.getFullYear(), now.getMonth(), 1)), to: ymd(now) };
  }
  if (key === 'd30' || key === 'd90') {
    const d = new Date(now);
    d.setDate(d.getDate() - (key === 'd30' ? 29 : 89));
    return { from: ymd(d), to: ymd(now) };
  }
  return { from: '', to: '' };
}

export function todayYmd(offsetDays = 0) {
  const d = new Date();
  if (offsetDays) d.setDate(d.getDate() + offsetDays);
  return ymd(d);
}
