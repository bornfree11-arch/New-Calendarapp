import { BookingAvailability } from '@/types';
import { formatTime12, normalizeTimeToHHmm } from '@/lib/dateUtils';

export const DEFAULT_OFFICE_ADDRESS = '3440 Hollywood Blvd., Ste. 415, Hollywood, FL';
export const DEFAULT_OFFICE_PHONE = '786-486-1750';

export function formatPublicCompanyAddress(company?: {
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  state?: string | null;
  zip_code?: string | null;
} | null): string {
  if (!company) return DEFAULT_OFFICE_ADDRESS;
  const line1 = [company.address_line1, company.address_line2].filter(Boolean).join(', ').trim();
  const stateZip = [company.state, company.zip_code].filter(Boolean).join(' ').trim();
  const cityStateZip = [company.city, stateZip].filter(Boolean).join(', ').trim();
  const full = [line1, cityStateZip].filter(Boolean).join(', ').trim();
  return full || DEFAULT_OFFICE_ADDRESS;
}

export function isBookableCompanyName(name?: string | null): boolean {
  const lower = (name || '').trim().toLowerCase();
  return lower.includes('stress free taxes') || lower.includes('smarter future');
}

export function getCompanyBookingSlug(name?: string | null): 'stress-free-taxes' | 'smarter-future' {
  const lower = (name || '').trim().toLowerCase();
  if (lower.includes('smarter future')) return 'smarter-future';
  return 'stress-free-taxes';
}

export function getCompanyBookingPath(name?: string | null): string {
  const slug = getCompanyBookingSlug(name);
  return slug === 'smarter-future' ? '/book/smarter-future' : '/book';
}

export function getCompanyBookingUrl(origin: string, name?: string | null): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return `${cleanOrigin}${getCompanyBookingPath(name)}`;
}

export function getCompanyEmbedCode(origin: string, name?: string | null): string {
  const url = `${getCompanyBookingUrl(origin, name)}?embed=1`;
  const title = (name || 'Appointment Booking').replace(/"/g, '&quot;');
  return `<iframe src="${url}" width="100%" height="820" frameborder="0" style="border:0;border-radius:12px;max-width:100%;" title="Book Appointment - ${title}" loading="lazy"></iframe>`;
}

export type PublicRouteMatch =
  | { mode: 'book'; companySlug: 'stress-free-taxes' | 'smarter-future'; invalidSlug: boolean; isEmbed: boolean }
  | { mode: 'manage'; token: string; isEmbed: boolean }
  | null;

export function parsePublicBookingRoute(pathname: string, search: string): PublicRouteMatch {
  const normalizedPath = pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search);
  const embedParam = params.get('embed') || params.get('embedded') || '';
  const isEmbed = embedParam === '1' || embedParam.toLowerCase() === 'true';

  if (normalizedPath === '/book/manage') {
    return {
      mode: 'manage',
      token: (params.get('token') || '').trim(),
      isEmbed,
    };
  }

  if (normalizedPath === '/book') {
    const companyParam = (params.get('company') || '').trim().toLowerCase();
    if (companyParam === 'smarter-future' || companyParam === 'smarter-future-llc' || companyParam === 'smarterfuture') {
      return { mode: 'book', companySlug: 'smarter-future', invalidSlug: false, isEmbed };
    }
    if (companyParam && companyParam !== 'stress-free-taxes' && companyParam !== 'stressfreetaxes') {
      return { mode: 'book', companySlug: 'stress-free-taxes', invalidSlug: true, isEmbed };
    }
    return { mode: 'book', companySlug: 'stress-free-taxes', invalidSlug: false, isEmbed };
  }

  if (normalizedPath.startsWith('/book/')) {
    const rawSlug = normalizedPath.slice('/book/'.length).toLowerCase();
    if (rawSlug === 'smarter-future' || rawSlug === 'smarter-future-llc' || rawSlug === 'smarterfuture') {
      return { mode: 'book', companySlug: 'smarter-future', invalidSlug: false, isEmbed };
    }
    if (rawSlug === 'stress-free-taxes' || rawSlug === 'stressfreetaxes') {
      return { mode: 'book', companySlug: 'stress-free-taxes', invalidSlug: false, isEmbed };
    }
    return { mode: 'book', companySlug: 'stress-free-taxes', invalidSlug: true, isEmbed };
  }

  return null;
}

export function timeStringToMinutes(timeStr: string): number {
  const parts = (timeStr || '00:00').split(':').map(Number);
  const h = Number.isFinite(parts[0]) ? parts[0] : 0;
  const m = Number.isFinite(parts[1]) ? parts[1] : 0;
  return h * 60 + m;
}

export function minutesToTime24(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;
}

export function getZonedNowParts(timeZone: string, now: Date = new Date()): {
  dateISO: string;
  minutesSinceMidnight: number;
} {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'America/New_York',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(now);
    const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
    let hour = Number(get('hour'));
    if (hour === 24) hour = 0;
    const minute = Number(get('minute'));
    return {
      dateISO: `${get('year')}-${get('month')}-${get('day')}`,
      minutesSinceMidnight: hour * 60 + minute,
    };
  } catch {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return {
      dateISO: `${y}-${m}-${d}`,
      minutesSinceMidnight: now.getHours() * 60 + now.getMinutes(),
    };
  }
}

function diffDaysISO(targetDateISO: string, baseDateISO: string): number {
  const [ty, tm, td] = targetDateISO.split('-').map(Number);
  const [by, bm, bd] = baseDateISO.split('-').map(Number);
  const targetUtc = Date.UTC(ty, tm - 1, td);
  const baseUtc = Date.UTC(by, bm - 1, bd);
  return Math.round((targetUtc - baseUtc) / 86_400_000);
}

export interface ComputedTimeSlot {
  startTime24: string;
  endTime24: string;
  label: string;
}

export type DayAvailabilityRule = Pick<
  BookingAvailability,
  'day_of_week' | 'is_open' | 'start_time' | 'end_time' | 'buffer_minutes' | 'min_notice_hours' | 'max_advance_days'
>;

export function getEffectiveAvailabilityForDay(
  dateISO: string,
  availabilityRows: DayAvailabilityRule[],
): DayAvailabilityRule {
  const [y, m, d] = dateISO.split('-').map(Number);
  const dow = new Date(y, m - 1, d).getDay();
  if (availabilityRows.length > 0) {
    const found = availabilityRows.find((r) => Number(r.day_of_week) === dow);
    if (found) {
      return {
        day_of_week: dow,
        is_open: Boolean(found.is_open),
        start_time: normalizeTimeToHHmm(found.start_time, '09:00'),
        end_time: normalizeTimeToHHmm(found.end_time, '17:00'),
        buffer_minutes: Math.max(0, Number(found.buffer_minutes) || 0),
        min_notice_hours: found.min_notice_hours == null ? 2 : Math.max(0, Number(found.min_notice_hours) || 0),
        max_advance_days: Math.max(1, Number(found.max_advance_days) || 60),
      };
    }
    return {
      day_of_week: dow,
      is_open: false,
      start_time: '09:00',
      end_time: '17:00',
      buffer_minutes: 0,
      min_notice_hours: 2,
      max_advance_days: 60,
    };
  }

  return {
    day_of_week: dow,
    is_open: dow >= 1 && dow <= 5,
    start_time: '09:00',
    end_time: '17:00',
    buffer_minutes: 0,
    min_notice_hours: 2,
    max_advance_days: 60,
  };
}

export function getMaxAdvanceDays(availabilityRows: DayAvailabilityRule[]): number {
  if (availabilityRows.length === 0) return 60;
  const openRows = availabilityRows.filter((r) => r.is_open);
  const source = openRows.length > 0 ? openRows : availabilityRows;
  return Math.max(1, ...source.map((r) => Number(r.max_advance_days) || 60));
}

export function computeAvailableSlots(params: {
  dateISO: string;
  durationMinutes: number;
  availabilityRows: DayAvailabilityRule[];
  busySlots: Array<{ start_time: string; end_time: string }>;
  businessTimezone: string;
  now?: Date;
}): {
  isOpen: boolean;
  reason?: string;
  slots: ComputedTimeSlot[];
} {
  const { dateISO, durationMinutes, availabilityRows, busySlots, businessTimezone, now } = params;
  if (!dateISO || !/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) {
    return { isOpen: false, reason: 'Please choose a valid date.', slots: [] };
  }

  const rule = getEffectiveAvailabilityForDay(dateISO, availabilityRows);
  if (!rule.is_open) {
    return { isOpen: false, reason: 'Our office is closed on this day.', slots: [] };
  }

  const zonedNow = getZonedNowParts(businessTimezone, now);
  const dayDiff = diffDaysISO(dateISO, zonedNow.dateISO);
  if (dayDiff < 0) {
    return { isOpen: false, reason: 'Past dates cannot be booked.', slots: [] };
  }
  if (dayDiff > rule.max_advance_days) {
    return {
      isOpen: false,
      reason: `Bookings are available up to ${rule.max_advance_days} days in advance.`,
      slots: [],
    };
  }

  const openStartMin = timeStringToMinutes(rule.start_time);
  const openEndMin = timeStringToMinutes(rule.end_time);
  if (openEndMin <= openStartMin || openEndMin - openStartMin < durationMinutes) {
    return { isOpen: false, reason: 'No slots fit within available hours on this date.', slots: [] };
  }

  const minNoticeMinutes = rule.min_notice_hours * 60;
  const buffer = rule.buffer_minutes;
  const step = durationMinutes % 30 === 0 && buffer % 30 === 0 ? 30 : 15;

  const busyIntervals = busySlots.map((b) => ({
    start: timeStringToMinutes(b.start_time),
    end: timeStringToMinutes(b.end_time),
  }));

  const slots: ComputedTimeSlot[] = [];

  for (let startMin = openStartMin; startMin + durationMinutes <= openEndMin; startMin += step) {
    const endMin = startMin + durationMinutes;
    const minutesUntilSlot = dayDiff * 1440 + startMin - zonedNow.minutesSinceMidnight;
    if (minutesUntilSlot < minNoticeMinutes) {
      continue;
    }

    const hasConflict = busyIntervals.some(
      (b) => b.start - buffer < endMin && b.end + buffer > startMin,
    );
    if (hasConflict) {
      continue;
    }

    const startTime24 = minutesToTime24(startMin);
    const endTime24 = minutesToTime24(endMin);
    slots.push({
      startTime24,
      endTime24,
      label: formatTime12(startTime24),
    });
  }

  return {
    isOpen: true,
    slots,
    reason: slots.length === 0 ? 'All available slots for this date are taken or within the minimum notice window.' : undefined,
  };
}
