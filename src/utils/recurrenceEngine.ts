export type RecurrenceFrequency = 'daily' | 'weekly' | 'monthly' | 'yearly';
export type RecurrenceEndMode = 'date' | 'count';

export interface RecurrenceConfig {
  frequency: RecurrenceFrequency;
  interval: number; // Positive integer 1..99
  weekdays: number[]; // 0 = Sun .. 6 = Sat (used when frequency === 'weekly')
  endMode: RecurrenceEndMode;
  endDate: string; // YYYY-MM-DD (used when endMode === 'date')
  count: number; // Positive integer 1..MAX_RECURRENCE_OCCURRENCES (used when endMode === 'count')
}

export const MAX_RECURRENCE_OCCURRENCES = 104;
export const MAX_RECURRENCE_INTERVAL = 99;
export const BUSINESS_TIMEZONE = 'America/New_York';

export const WEEKDAY_SHORT_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const RRULE_BYDAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Returns today's date as YYYY-MM-DD in America/New_York.
 */
export function getTodayNYISO(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: BUSINESS_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (year && month && day) {
      return `${year}-${month}-${day}`;
    }
  } catch {
    // Fallback below
  }
  const now = new Date();
  return formatYMD(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function isValidISODate(iso?: string | null): iso is string {
  if (!iso || !ISO_DATE_RE.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1) return false;
  return d <= daysInCalendarMonth(y, m);
}

function formatYMD(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function daysInCalendarMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0, 12, 0, 0)).getUTCDate();
}

/**
 * Computes day-of-week (0 = Sun .. 6 = Sat) for a YYYY-MM-DD string.
 * Uses 12:00 UTC (always 07:00 EST / 08:00 EDT in America/New_York) so DST never shifts the calendar date.
 */
export function getWeekdayForISO(iso: string): number {
  if (!isValidISODate(iso)) return 1;
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay();
}

/**
 * Adds calendar days to a YYYY-MM-DD string safely in America/New_York calendar space.
 */
export function addCalendarDaysISO(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  return formatYMD(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * Adds calendar months with clean month-end clamping (e.g., Jan 31 + 1 month -> Feb 28/29).
 */
export function addCalendarMonthsISO(iso: string, deltaMonths: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const totalMonths = y * 12 + (m - 1) + deltaMonths;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const maxDay = daysInCalendarMonth(targetYear, targetMonth);
  const targetDay = Math.min(d, maxDay);
  return formatYMD(targetYear, targetMonth, targetDay);
}

/**
 * Adds calendar years with clean leap-day clamping (e.g., Feb 29 + 1 year -> Feb 28).
 */
export function addCalendarYearsISO(iso: string, deltaYears: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const targetYear = y + deltaYears;
  const maxDay = daysInCalendarMonth(targetYear, m);
  const targetDay = Math.min(d, maxDay);
  return formatYMD(targetYear, m, targetDay);
}

export function getEndOfYearISO(iso: string): string {
  const base = isValidISODate(iso) ? iso : getTodayNYISO();
  const year = Number(base.slice(0, 4));
  return `${year}-12-31`;
}

export function formatISOAsMMDDYYYY(iso?: string | null): string {
  if (!iso || !ISO_DATE_RE.test(iso)) return '';
  const [y, m, d] = iso.split('-');
  return `${m}/${d}/${y}`;
}

export function normalizeWeekdays(weekdays: number[] | undefined | null, fallbackDateISO?: string | null): number[] {
  const cleaned = Array.from(
    new Set(
      (weekdays || [])
        .map((n) => Math.floor(Number(n)))
        .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6),
    ),
  ).sort((a, b) => a - b);

  if (cleaned.length > 0) return cleaned;
  const fallback = isValidISODate(fallbackDateISO) ? getWeekdayForISO(fallbackDateISO) : 1;
  return [fallback];
}

export function clampInterval(value: number | undefined | null): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, MAX_RECURRENCE_INTERVAL);
}

export function clampOccurrenceCount(value: number | undefined | null): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, MAX_RECURRENCE_OCCURRENCES);
}

/**
 * Computes a sensible default end date (3 months ahead, or 1 year for yearly).
 */
export function computeDefaultEndDate(startDateISO: string, frequency: RecurrenceFrequency = 'weekly'): string {
  const base = isValidISODate(startDateISO) ? startDateISO : getTodayNYISO();
  if (frequency === 'yearly') {
    return addCalendarYearsISO(base, 3);
  }
  if (frequency === 'monthly') {
    return addCalendarMonthsISO(base, 6);
  }
  return addCalendarMonthsISO(base, 3);
}

export function createDefaultRecurrenceConfig(
  startDateISO?: string | null,
  frequency: RecurrenceFrequency = 'weekly',
): RecurrenceConfig {
  const base = isValidISODate(startDateISO) ? startDateISO : getTodayNYISO();
  return {
    frequency,
    interval: 1,
    weekdays: [getWeekdayForISO(base)],
    endMode: 'date',
    endDate: computeDefaultEndDate(base, frequency),
    count: 10,
  };
}

/**
 * Generates sorted, deduplicated YYYY-MM-DD occurrence strings in America/New_York calendar space.
 * Handles month-end clamping cleanly and enforces MAX_RECURRENCE_OCCURRENCES safety cap.
 */
export function generateRecurrenceDates(config: RecurrenceConfig, startDateStr: string): string[] {
  if (!isValidISODate(startDateStr)) return [];

  const interval = clampInterval(config.interval);
  const frequency = config.frequency;
  const isCountMode = config.endMode === 'count';
  const maxOccurrences = isCountMode
    ? clampOccurrenceCount(config.count)
    : MAX_RECURRENCE_OCCURRENCES;

  let endDateLimit: string | null = null;
  if (!isCountMode) {
    endDateLimit = isValidISODate(config.endDate)
      ? config.endDate
      : computeDefaultEndDate(startDateStr, frequency);
    if (endDateLimit < startDateStr) {
      return [];
    }
  }

  const dates: string[] = [];
  const seen = new Set<string>();

  const pushIfValid = (iso: string): boolean => {
    if (iso < startDateStr) return true;
    if (endDateLimit && iso > endDateLimit) return false;
    if (!seen.has(iso)) {
      seen.add(iso);
      dates.push(iso);
    }
    return dates.length < maxOccurrences;
  };

  if (frequency === 'daily') {
    for (let step = 0; step < 5000 && dates.length < maxOccurrences; step++) {
      const occ = addCalendarDaysISO(startDateStr, step * interval);
      if (endDateLimit && occ > endDateLimit) break;
      if (!pushIfValid(occ)) break;
    }
  } else if (frequency === 'weekly') {
    const weekdays = normalizeWeekdays(config.weekdays, startDateStr);
    const startDow = getWeekdayForISO(startDateStr);
    // Anchor week 0 on the Sunday of the week containing startDateStr
    const week0Sunday = addCalendarDaysISO(startDateStr, -startDow);

    outer: for (let cycle = 0; cycle < 2000 && dates.length < maxOccurrences; cycle++) {
      const weekSunday = addCalendarDaysISO(week0Sunday, cycle * interval * 7);
      for (const dow of weekdays) {
        const occ = addCalendarDaysISO(weekSunday, dow);
        if (occ < startDateStr) continue;
        if (endDateLimit && occ > endDateLimit) {
          break outer;
        }
        if (!pushIfValid(occ)) {
          break outer;
        }
      }
    }
  } else if (frequency === 'monthly') {
    for (let step = 0; step < 2000 && dates.length < maxOccurrences; step++) {
      const occ = addCalendarMonthsISO(startDateStr, step * interval);
      if (endDateLimit && occ > endDateLimit) break;
      if (!pushIfValid(occ)) break;
    }
  } else if (frequency === 'yearly') {
    for (let step = 0; step < 500 && dates.length < maxOccurrences; step++) {
      const occ = addCalendarYearsISO(startDateStr, step * interval);
      if (endDateLimit && occ > endDateLimit) break;
      if (!pushIfValid(occ)) break;
    }
  }

  dates.sort();
  return dates;
}

/**
 * Serializes a RecurrenceConfig into a compact, human-readable RRULE string.
 * Example: "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=2026-06-30"
 */
export function serializeRecurrenceRule(config: RecurrenceConfig): string {
  const parts: string[] = [
    `FREQ=${config.frequency.toUpperCase()}`,
    `INTERVAL=${clampInterval(config.interval)}`,
  ];

  if (config.frequency === 'weekly') {
    const days = normalizeWeekdays(config.weekdays);
    const codes = days.map((d) => RRULE_BYDAY_CODES[d]).join(',');
    parts.push(`BYDAY=${codes}`);
  }

  if (config.endMode === 'count') {
    parts.push(`COUNT=${clampOccurrenceCount(config.count)}`);
  } else if (isValidISODate(config.endDate)) {
    parts.push(`UNTIL=${config.endDate}`);
  }

  return parts.join(';');
}

/**
 * Parses legacy strings ('daily', 'weekly', 'monthly', 'yearly'), JSON objects,
 * or RRULE strings ('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=2026-06-30') into RecurrenceConfig.
 * Returns null for 'none', empty, or unrecognized strings.
 */
export function parseRecurrenceRule(
  ruleStr?: string | null,
  fallbackEndDate?: string | null,
  fallbackStartDate?: string | null,
): RecurrenceConfig | null {
  const raw = (ruleStr || '').trim();
  if (!raw || raw.toLowerCase() === 'none') return null;

  const startRef = isValidISODate(fallbackStartDate) ? fallbackStartDate : getTodayNYISO();
  const validFallbackEnd = isValidISODate(fallbackEndDate) ? fallbackEndDate : '';

  // 1. Legacy plain frequency string
  const lower = raw.toLowerCase();
  if (lower === 'daily' || lower === 'weekly' || lower === 'monthly' || lower === 'yearly') {
    const freq = lower as RecurrenceFrequency;
    return {
      frequency: freq,
      interval: 1,
      weekdays: [getWeekdayForISO(startRef)],
      endMode: 'date',
      endDate: validFallbackEnd || computeDefaultEndDate(startRef, freq),
      count: freq === 'weekly' ? 52 : freq === 'monthly' ? 24 : freq === 'yearly' ? 10 : 30,
    };
  }

  // 2. JSON string
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as Partial<RecurrenceConfig>;
      const freq = parsed.frequency;
      if (freq === 'daily' || freq === 'weekly' || freq === 'monthly' || freq === 'yearly') {
        const endMode: RecurrenceEndMode =
          parsed.endMode === 'count' ? 'count' : 'date';
        const endDate = isValidISODate(parsed.endDate)
          ? parsed.endDate
          : (validFallbackEnd || computeDefaultEndDate(startRef, freq));
        return {
          frequency: freq,
          interval: clampInterval(parsed.interval),
          weekdays: normalizeWeekdays(parsed.weekdays, startRef),
          endMode,
          endDate,
          count: clampOccurrenceCount(parsed.count ?? 10),
        };
      }
    } catch {
      return null;
    }
  }

  // 3. RRULE format (case-insensitive, optional "RRULE:" prefix)
  const normalized = raw.replace(/^rrule:/i, '');
  const tokens = normalized.split(';').map((t) => t.trim()).filter(Boolean);
  const map = new Map<string, string>();
  for (const token of tokens) {
    const eqIdx = token.indexOf('=');
    if (eqIdx > 0) {
      const k = token.slice(0, eqIdx).trim().toUpperCase();
      const v = token.slice(eqIdx + 1).trim();
      map.set(k, v);
    }
  }

  const freqRaw = (map.get('FREQ') || '').toLowerCase();
  if (freqRaw !== 'daily' && freqRaw !== 'weekly' && freqRaw !== 'monthly' && freqRaw !== 'yearly') {
    return null;
  }

  const frequency = freqRaw as RecurrenceFrequency;
  const interval = clampInterval(map.has('INTERVAL') ? Number(map.get('INTERVAL')) : 1);

  let weekdays: number[] = [getWeekdayForISO(startRef)];
  if (map.has('BYDAY')) {
    const bydayTokens = (map.get('BYDAY') || '')
      .split(',')
      .map((s) => s.trim().toUpperCase());
    const parsedDays = bydayTokens
      .map((code) => RRULE_BYDAY_CODES.indexOf(code as (typeof RRULE_BYDAY_CODES)[number]))
      .filter((idx) => idx >= 0);
    if (parsedDays.length > 0) {
      weekdays = normalizeWeekdays(parsedDays, startRef);
    }
  }

  const countRaw = map.get('COUNT');
  const untilRaw = map.get('UNTIL');

  let parsedUntil = '';
  if (untilRaw) {
    if (ISO_DATE_RE.test(untilRaw) && isValidISODate(untilRaw)) {
      parsedUntil = untilRaw;
    } else if (/^\d{8}/.test(untilRaw)) {
      // Support standard compact RFC 5545 YYYYMMDD or YYYYMMDDTHHMMSSZ
      const candidate = `${untilRaw.slice(0, 4)}-${untilRaw.slice(4, 6)}-${untilRaw.slice(6, 8)}`;
      if (isValidISODate(candidate)) parsedUntil = candidate;
    }
  }

  if (countRaw && !parsedUntil) {
    return {
      frequency,
      interval,
      weekdays,
      endMode: 'count',
      endDate: validFallbackEnd || computeDefaultEndDate(startRef, frequency),
      count: clampOccurrenceCount(Number(countRaw)),
    };
  }

  return {
    frequency,
    interval,
    weekdays,
    endMode: 'date',
    endDate: parsedUntil || validFallbackEnd || computeDefaultEndDate(startRef, frequency),
    count: countRaw ? clampOccurrenceCount(Number(countRaw)) : 10,
  };
}

export function getUnitLabel(frequency: RecurrenceFrequency, interval: number): string {
  const plural = interval !== 1;
  switch (frequency) {
    case 'daily':
      return plural ? 'days' : 'day';
    case 'weekly':
      return plural ? 'weeks' : 'week';
    case 'monthly':
      return plural ? 'months' : 'month';
    case 'yearly':
      return plural ? 'years' : 'year';
  }
}

/**
 * Formats a human-readable recurrence summary for live UI banners and tooltips.
 * Example: "Repeats every 2 weeks on Mon, Wed until 06/30/2026 (26 occurrences)"
 */
export function formatRecurrenceSummary(
  config: RecurrenceConfig,
  startDateStr?: string | null,
): string {
  const interval = clampInterval(config.interval);
  const unit = getUnitLabel(config.frequency, interval);
  const cadence = interval === 1 ? `every ${unit}` : `every ${interval} ${unit}`;

  let dayPhrase = '';
  if (config.frequency === 'weekly') {
    const days = normalizeWeekdays(config.weekdays, startDateStr);
    const labels = days.map((d) => WEEKDAY_SHORT_LABELS[d]);
    if (labels.length > 0) {
      dayPhrase = ` on ${labels.join(', ')}`;
    }
  }

  const dates = startDateStr && isValidISODate(startDateStr)
    ? generateRecurrenceDates(config, startDateStr)
    : null;

  if (config.endMode === 'count') {
    const countVal = dates ? dates.length : clampOccurrenceCount(config.count);
    const occWord = countVal === 1 ? 'occurrence' : 'occurrences';
    if (dates && dates.length > 0) {
      const lastFormatted = formatISOAsMMDDYYYY(dates[dates.length - 1]);
      return `Repeats ${cadence}${dayPhrase} for ${countVal} ${occWord} (through ${lastFormatted})`;
    }
    return `Repeats ${cadence}${dayPhrase} for ${countVal} ${occWord}`;
  }

  const endFormatted = formatISOAsMMDDYYYY(config.endDate);
  const untilPart = endFormatted ? ` until ${endFormatted}` : '';
  if (dates !== null) {
    const occCount = dates.length;
    const occWord = occCount === 1 ? 'occurrence' : 'occurrences';
    return `Repeats ${cadence}${dayPhrase}${untilPart} (${occCount} ${occWord})`;
  }
  return `Repeats ${cadence}${dayPhrase}${untilPart}`;
}

/**
 * Formats a compact recurrence label for badges and list items.
 * Example: "Daily", "Weekly", "Every 2 wks (Mon, Wed)", "Every 3 mos"
 */
export function formatCompactRecurrenceLabel(ruleStr?: string | null): string {
  const parsed = parseRecurrenceRule(ruleStr);
  if (!parsed) return '';

  const interval = clampInterval(parsed.interval);
  const hasExplicitWeekdays =
    parsed.frequency === 'weekly' &&
    Boolean(ruleStr && /byday=/i.test(ruleStr));
  const weekdaySuffix =
    hasExplicitWeekdays && parsed.weekdays.length > 0
      ? ` (${parsed.weekdays.map((d) => WEEKDAY_SHORT_LABELS[d]).join(', ')})`
      : '';

  if (interval === 1) {
    switch (parsed.frequency) {
      case 'daily':
        return 'Daily';
      case 'weekly':
        return parsed.weekdays.length > 1 ? `Weekly${weekdaySuffix}` : 'Weekly';
      case 'monthly':
        return 'Monthly';
      case 'yearly':
        return 'Yearly';
    }
  }

  switch (parsed.frequency) {
    case 'daily':
      return `Every ${interval} days`;
    case 'weekly':
      return `Every ${interval} wks${weekdaySuffix}`;
    case 'monthly':
      return `Every ${interval} mos`;
    case 'yearly':
      return `Every ${interval} yrs`;
  }
}

export function isRecurringRule(ruleStr?: string | null, groupId?: string | null): boolean {
  if (groupId) return true;
  return parseRecurrenceRule(ruleStr) !== null;
}

export function resolveEffectiveEndDate(
  config: RecurrenceConfig,
  generatedDates: string[],
): string | null {
  if (config.endMode === 'date' && isValidISODate(config.endDate)) {
    return config.endDate;
  }
  if (generatedDates.length > 0) {
    return generatedDates[generatedDates.length - 1];
  }
  return null;
}
