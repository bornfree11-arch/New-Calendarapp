export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export const MONTH_NAMES_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

export const DAY_NAMES_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const DAY_NAMES_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const DAY_NAMES_MIN = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export function formatDateISO(date: Date): string {
  const y = date.getFullYear();
  const m = (date.getMonth() + 1).toString().padStart(2, '0');
  const d = date.getDate().toString().padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseDateISO(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

export function getFirstDayOfMonth(year: number, month: number): number {
  return new Date(year, month, 1).getDay();
}

export function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
}

export function isToday(date: Date): boolean {
  return isSameDay(date, new Date());
}

export function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

export function addMonths(date: Date, months: number): Date {
  const result = new Date(date);
  result.setMonth(result.getMonth() + months);
  return result;
}

export function normalizeTimeToHHmm(timeStr?: string | null, fallback = '09:00'): string {
  if (!timeStr) return fallback;
  const parts = timeStr.trim().split(':');
  if (parts.length < 2) return fallback;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (Number.isNaN(h) || Number.isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) return fallback;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
}

export function formatTime12(timeStr: string): string {
  if (!timeStr) return '';
  const parts = timeStr.split(':').map(Number);
  const h = Number.isFinite(parts[0]) ? parts[0] : 0;
  const m = Number.isFinite(parts[1]) ? parts[1] : 0;
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return `${hour12}:${m.toString().padStart(2, '0')} ${period}`;
}

export const AVAILABILITY_TIME_OPTIONS: { value: string; label: string }[] = (() => {
  const opts: { value: string; label: string }[] = [];
  for (let h = 6; h <= 21; h++) {
    for (let m = 0; m < 60; m += 15) {
      if (h === 21 && m > 0) break;
      const val = `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
      opts.push({ value: val, label: formatTime12(val) });
    }
  }
  return opts;
})();

export function formatDateLong(date: Date): string {
  return `${MONTH_NAMES[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
}

export function formatDateMedium(date: Date): string {
  return `${MONTH_NAMES_SHORT[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
}

export function formatDateMMDDYYYY(value: string | Date): string {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    const m = (value.getMonth() + 1).toString().padStart(2, '0');
    const d = value.getDate().toString().padStart(2, '0');
    return `${m}/${d}/${value.getFullYear()}`;
  }
  const trimmed = (value || '').trim();
  if (!trimmed) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-');
    return `${m}/${d}/${y}`;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed;
  const m = (parsed.getMonth() + 1).toString().padStart(2, '0');
  const d = parsed.getDate().toString().padStart(2, '0');
  return `${m}/${d}/${parsed.getFullYear()}`;
}

export function formatDateTimeMMDDYYYY(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return formatDateMMDDYYYY(value);
  const datePart = formatDateMMDDYYYY(parsed);
  const timePart = parsed.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
  return `${datePart} · ${timePart}`;
}

export function formatPhoneNumber(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 10);
  if (digits.length === 0) return '';
  if (digits.length < 4) return `(${digits}`;
  if (digits.length < 7) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

export function isValidPhoneNumber(phone: string): boolean {
  return /^\(\d{3}\)\s?\d{3}-\d{4}$/.test(phone);
}

export function isDummyPhoneNumber(phone: string): boolean {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 10) return true;
  const last10 = digits.slice(-10);
  if (/^(\d)\1{9}$/.test(last10)) return true;
  if (last10 === '1234567890') return true;
  if (last10 === '0123456789') return true;
  if (/^55501\d{2}$/.test(last10)) return true;
  if (/^000\d{7}$/.test(last10)) return true;
  return false;
}

export function isValidEmail(email: string): boolean {
  if (!email) return true;
  return /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email);
}

export function calculateEndTime(startTime: string, durationMinutes: number): string {
  const [h, m] = startTime.split(':').map(Number);
  const totalMinutes = h * 60 + m + durationMinutes;
  const endH = Math.floor(totalMinutes / 60) % 24;
  const endM = totalMinutes % 60;
  return `${endH.toString().padStart(2, '0')}:${endM.toString().padStart(2, '0')}:00`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function isEmbedded(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('embedded') === 'true';
}

export const DEFAULT_RECURRENCE_COUNTS: Record<'weekly' | 'monthly' | 'yearly', number> = {
  weekly: 52,
  monthly: 24,
  yearly: 10,
};

export function generateRecurringOccurrenceDates(
  startDateISO: string,
  rule: string | null | undefined,
  endDateISO?: string | null,
): string[] {
  if (!startDateISO || !/^\d{4}-\d{2}-\d{2}$/.test(startDateISO)) return [];
  const normalizedRule = (rule || 'none').toLowerCase();
  if (normalizedRule !== 'weekly' && normalizedRule !== 'monthly' && normalizedRule !== 'yearly') {
    return [startDateISO];
  }

  const [startYear, startMonth, startDay] = startDateISO.split('-').map(Number);
  const hasEndDate = Boolean(endDateISO && /^\d{4}-\d{2}-\d{2}$/.test(endDateISO));
  const maxCount = hasEndDate
    ? 500
    : DEFAULT_RECURRENCE_COUNTS[normalizedRule];

  const dates: string[] = [];

  for (let i = 0; i < maxCount; i++) {
    let occDateISO: string;

    if (normalizedRule === 'weekly') {
      const d = new Date(startYear, startMonth - 1, startDay + i * 7, 12, 0, 0);
      occDateISO = formatDateISO(d);
    } else if (normalizedRule === 'monthly') {
      const totalMonths = startYear * 12 + (startMonth - 1) + i;
      const targetYear = Math.floor(totalMonths / 12);
      const targetMonth = (totalMonths % 12) + 1;
      const maxDay = getDaysInMonth(targetYear, targetMonth - 1);
      const targetDay = Math.min(startDay, maxDay);
      occDateISO = `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
    } else {
      const targetYear = startYear + i;
      const targetMonth = startMonth;
      const maxDay = getDaysInMonth(targetYear, targetMonth - 1);
      const targetDay = Math.min(startDay, maxDay);
      occDateISO = `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
    }

    if (hasEndDate && occDateISO > endDateISO!) {
      break;
    }

    dates.push(occDateISO);
  }

  return dates;
}

export function formatRecurrenceLabel(rule?: string | null): string {
  const s = (rule || '').trim().toLowerCase();
  if (s === 'weekly') return 'Weekly';
  if (s === 'monthly') return 'Monthly';
  if (s === 'yearly') return 'Yearly';
  return '';
}

