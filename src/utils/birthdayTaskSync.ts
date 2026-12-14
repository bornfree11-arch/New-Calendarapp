import { supabase } from '@/lib/supabase';
import { createTask, getCustomerRole } from '@/lib/store';
import { getZonedNowParts } from '@/lib/bookingUtils';
import { formatDateMMDDYYYY, isDummyPhoneNumber } from '@/lib/dateUtils';
import { Profile } from '@/types';

export const BIRTHDAY_TASK_TITLE_PREFIX = '🎂 Birthday:';
export const BUSINESS_TIMEZONE = 'America/New_York';

const inFlightSyncPromises = new Map<string, Promise<number>>();
const inFlightWindowSyncs = new Map<string, { dates: Set<string>; promise: Promise<number> }>();

export interface BirthdayCustomerRow {
  id: string;
  full_name: string;
  tags: string[] | null;
  phone: string | null;
  email: string | null;
  assigned_user_id: string | null;
  company_id: string | null;
  is_global?: boolean | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  state?: string | null;
  zip_code?: string | null;
  date_of_birth: string | null;
  preferred_language?: string | null;
}

export interface HouseholdTaxpayerContact {
  id: string;
  full_name: string;
  phone: string;
  email: string;
}

interface ExistingBirthdayTaskRow {
  user_id: string;
  due_date: string | null;
  title: string;
}

export function getTodayEasternISO(now: Date = new Date()): string {
  return getZonedNowParts(BUSINESS_TIMEZONE, now).dateISO;
}

export function shiftEasternDateISO(dateStr: string, offsetDays: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
  const [year, month, day] = dateStr.split('-').map(Number);
  const shiftedUtcNoon = new Date(Date.UTC(year, month - 1, day + offsetDays, 12, 0, 0));
  if (Number.isNaN(shiftedUtcNoon.getTime())) return '';
  return getZonedNowParts(BUSINESS_TIMEZONE, shiftedUtcNoon).dateISO;
}

export function getBirthdayWindowDates(
  centerDateStr: string,
  lookbackDays = 3,
  lookaheadDays = 3,
): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(centerDateStr)) return [];
  const back = Math.max(0, Math.floor(lookbackDays));
  const ahead = Math.max(0, Math.floor(lookaheadDays));
  const dates: string[] = [];

  for (let offset = -back; offset <= ahead; offset += 1) {
    const iso = shiftEasternDateISO(centerDateStr, offset);
    if (iso) {
      dates.push(iso);
    }
  }

  return dates;
}

export function resolveDefaultAdminUserId(
  currentUser: Profile | null | undefined,
  profiles: Profile[],
): string {
  if (currentUser?.role === 'admin' && currentUser.status === 'active') {
    return currentUser.id;
  }
  const activeAdmin = profiles.find((p) => p.role === 'admin' && p.status === 'active');
  if (activeAdmin) return activeAdmin.id;
  const anyAdmin = profiles.find((p) => p.role === 'admin');
  if (anyAdmin) return anyAdmin.id;
  return currentUser?.id || '';
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function doesDobMatchTargetDate(
  dateOfBirth: string | null | undefined,
  targetDateStr: string,
): boolean {
  if (!dateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(targetDateStr)) return false;
  const dobISO = dateOfBirth.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dobISO)) return false;

  const [targetYearStr, targetMonthStr, targetDayStr] = targetDateStr.split('-');
  const targetYear = Number(targetYearStr);
  const targetMonthDay = `${targetMonthStr}-${targetDayStr}`;
  const dobMonthDay = dobISO.slice(5, 10);

  if (dobMonthDay === targetMonthDay) {
    return true;
  }

  // Handle Feb 29 birthdays on Feb 28 in non-leap years
  if (!isLeapYear(targetYear) && targetMonthDay === '02-28' && dobMonthDay === '02-29') {
    return true;
  }

  return false;
}

export function buildBirthdayTaskTitle(fullName: string): string {
  return `${BIRTHDAY_TASK_TITLE_PREFIX} ${fullName.trim()}`;
}

function normalizeLanguageCode(raw?: string | null): 'en' | 'es' {
  return (raw || '').trim().toLowerCase() === 'en' ? 'en' : 'es';
}

function normalizeAddressToken(raw?: string | null): string {
  return (raw || '')
    .toLowerCase()
    .replace(/[.,#]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractLastNameToken(fullName?: string | null): string {
  const parts = (fullName || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 1] : '';
}

function getValidPhone10(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed || isDummyPhoneNumber(trimmed)) return '';
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

function hasUsablePhone(raw?: string | null): boolean {
  return Boolean(getValidPhone10(raw));
}

function hasUsableEmail(raw?: string | null): boolean {
  const trimmed = (raw || '').trim();
  return Boolean(trimmed && trimmed.includes('@'));
}

export function matchHouseholdTaxpayerForDependent(
  dependent: Pick<
    BirthdayCustomerRow,
    'id' | 'full_name' | 'phone' | 'email' | 'company_id' | 'is_global' | 'assigned_user_id' | 'address_line1' | 'address_line2' | 'zip_code'
  >,
  candidates: BirthdayCustomerRow[],
): HouseholdTaxpayerContact | null {
  const depPhone10 = getValidPhone10(dependent.phone);
  const depEmail = (dependent.email || '').trim().toLowerCase();
  const depAddr1 = normalizeAddressToken(dependent.address_line1);
  const depAddr2 = normalizeAddressToken(dependent.address_line2);
  const depZip = (dependent.zip_code || '').trim().slice(0, 5);
  const depLastName = extractLastNameToken(dependent.full_name);

  const scored: { candidate: BirthdayCustomerRow; score: number }[] = [];

  for (const candidate of candidates) {
    if (candidate.id === dependent.id) continue;
    if (getCustomerRole(candidate.tags) !== 'Taxpayer') continue;

    // Respect company/global scoping when both belong to specific companies
    if (
      dependent.company_id &&
      candidate.company_id &&
      !candidate.is_global &&
      !dependent.is_global &&
      candidate.company_id !== dependent.company_id
    ) {
      continue;
    }

    const candHasPhone = hasUsablePhone(candidate.phone);
    const candHasEmail = hasUsableEmail(candidate.email);
    if (!candHasPhone && !candHasEmail) continue;

    const candPhone10 = getValidPhone10(candidate.phone);
    const candEmail = (candidate.email || '').trim().toLowerCase();
    const candAddr1 = normalizeAddressToken(candidate.address_line1);
    const candAddr2 = normalizeAddressToken(candidate.address_line2);
    const candZip = (candidate.zip_code || '').trim().slice(0, 5);
    const candLastName = extractLastNameToken(candidate.full_name);

    let score = 0;

    // Strongest signal: dependent already shares a valid phone or email with the Taxpayer
    if (depPhone10 && candPhone10 && depPhone10 === candPhone10) {
      score += 120;
    }
    if (depEmail && candEmail && depEmail === candEmail) {
      score += 120;
    }

    // Household address match (require same unit if both specify address_line2, and same zip if both specify zip)
    if (depAddr1.length >= 5 && candAddr1 && depAddr1 === candAddr1) {
      const zipConflict = Boolean(depZip && candZip && depZip !== candZip);
      const unitConflict = Boolean(depAddr2 && candAddr2 && depAddr2 !== candAddr2);
      if (!zipConflict && !unitConflict) {
        score += 70;
        if (depLastName && candLastName && depLastName === candLastName) {
          score += 25;
        }
      }
    }

    if (score === 0) continue;

    if (dependent.company_id && candidate.company_id === dependent.company_id) {
      score += 15;
    }
    if (dependent.assigned_user_id && candidate.assigned_user_id === dependent.assigned_user_id) {
      score += 5;
    }
    if (!hasUsablePhone(dependent.phone) && candHasPhone) {
      score += 4;
    }
    if (!hasUsableEmail(dependent.email) && candHasEmail) {
      score += 4;
    }

    scored.push({ candidate, score });
  }

  if (scored.length === 0) return null;
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0].candidate;
  return {
    id: best.id,
    full_name: (best.full_name || '').trim(),
    phone: (best.phone || '').trim(),
    email: (best.email || '').trim(),
  };
}

export async function findHouseholdTaxpayerForDependent(
  dependent: BirthdayCustomerRow,
  cachedCustomers?: BirthdayCustomerRow[],
): Promise<HouseholdTaxpayerContact | null> {
  if (cachedCustomers) {
    return matchHouseholdTaxpayerForDependent(dependent, cachedCustomers);
  }

  let query = supabase
    .from('customers')
    .select('id, full_name, tags, phone, email, assigned_user_id, company_id, is_global, address_line1, address_line2, city, state, zip_code, date_of_birth, preferred_language');

  if (dependent.company_id) {
    query = query.or(`company_id.eq.${dependent.company_id},company_id.is.null,is_global.eq.true`);
  } else {
    query = query.or('company_id.is.null,is_global.eq.true');
  }

  const { data, error } = await query;
  if (error) return null;
  return matchHouseholdTaxpayerForDependent(dependent, (data || []) as BirthdayCustomerRow[]);
}

export function buildBirthdayTaskNotes(
  customer: Pick<BirthdayCustomerRow, 'id' | 'tags' | 'date_of_birth' | 'phone' | 'email' | 'preferred_language'>,
  targetDateStr: string,
  fallbackTaxpayer?: Pick<HouseholdTaxpayerContact, 'full_name' | 'phone' | 'email'> | null,
): string {
  const role = getCustomerRole(customer.tags);
  const dobISO = (customer.date_of_birth || '').trim().slice(0, 10);
  const dobFormatted = dobISO ? formatDateMMDDYYYY(dobISO) : 'Not provided';

  const targetYear = Number(targetDateStr.slice(0, 4));
  const isObservedLeapBirthday =
    Boolean(dobISO) &&
    dobISO.slice(5, 10) === '02-29' &&
    targetDateStr.slice(5, 10) === '02-28' &&
    !isLeapYear(targetYear);

  const birthDateLine = isObservedLeapBirthday
    ? `Birth Date: ${dobFormatted} (observed ${formatDateMMDDYYYY(targetDateStr)})`
    : `Birth Date: ${dobFormatted}`;

  const rawPhone = (customer.phone || '').trim();
  const rawEmail = (customer.email || '').trim();
  const phone = rawPhone || 'Not provided';
  const email = rawEmail || 'Not provided';
  const preferredLanguage = normalizeLanguageCode(customer.preferred_language);

  const fallbackPhone =
    role === 'Dependent' && !hasUsablePhone(rawPhone)
      ? (fallbackTaxpayer?.phone || '').trim()
      : '';
  const fallbackEmail =
    role === 'Dependent' && !hasUsableEmail(rawEmail)
      ? (fallbackTaxpayer?.email || '').trim()
      : '';
  const fallbackName =
    (fallbackPhone || fallbackEmail)
      ? (fallbackTaxpayer?.full_name || '').trim()
      : '';

  const lines: string[] = [
    `Role: ${role}`,
    birthDateLine,
    `Phone: ${phone}`,
  ];

  if (fallbackPhone) {
    lines.push(`Parent/Taxpayer Phone: ${fallbackPhone}`);
  }

  lines.push(`Email: ${email}`);

  if (fallbackEmail) {
    lines.push(`Parent/Taxpayer Email: ${fallbackEmail}`);
  }

  if (fallbackName) {
    lines.push(`Parent/Taxpayer: ${fallbackName}`);
  }

  lines.push(`Language: ${preferredLanguage.toUpperCase()}`);

  if (customer.id) {
    lines.push(`Customer ID: ${customer.id}`);
  }

  return lines.join('\n');
}

function isActionCategoryConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as Record<string, unknown>;
  const code = typeof e.code === 'string' ? e.code : '';
  const msg = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  const details = typeof e.details === 'string' ? e.details.toLowerCase() : '';
  return (
    code === '23514' &&
    (msg.includes('action_category') || details.includes('action_category'))
  );
}

async function fetchCustomersWithBirthday(): Promise<BirthdayCustomerRow[]> {
  const PAGE_SIZE = 1000;
  const results: BirthdayCustomerRow[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await supabase
      .from('customers')
      .select('id, full_name, tags, phone, email, assigned_user_id, company_id, is_global, address_line1, address_line2, city, state, zip_code, date_of_birth, preferred_language')
      .not('date_of_birth', 'is', null)
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (error) throw error;
    const rows = (data || []) as BirthdayCustomerRow[];
    results.push(...rows);
    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return results;
}

async function fetchAllCustomersForHouseholdFallback(): Promise<BirthdayCustomerRow[]> {
  const PAGE_SIZE = 1000;
  const results: BirthdayCustomerRow[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await supabase
      .from('customers')
      .select('id, full_name, tags, phone, email, assigned_user_id, company_id, is_global, address_line1, address_line2, city, state, zip_code, date_of_birth, preferred_language')
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (error) throw error;
    const rows = (data || []) as BirthdayCustomerRow[];
    results.push(...rows);
    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return results;
}

async function insertBirthdayTask(params: {
  userId: string;
  title: string;
  notes: string;
  dueDate: string;
}): Promise<void> {
  try {
    await createTask({
      user_id: params.userId,
      title: params.title,
      action_category: 'Text',
      status: 'Not Started',
      due_date: params.dueDate,
      notes: params.notes,
    });
  } catch (err) {
    if (isActionCategoryConstraintError(err)) {
      await createTask({
        user_id: params.userId,
        title: params.title,
        action_category: 'Other',
        status: 'Not Started',
        due_date: params.dueDate,
        notes: params.notes,
      });
      return;
    }
    throw err;
  }
}

async function runSyncBirthdayTasksForDates(
  targetDates: string[],
  defaultAdminUserId: string,
): Promise<number> {
  const uniqueDates = [
    ...new Set(targetDates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))),
  ].sort();

  if (uniqueDates.length === 0) {
    return 0;
  }

  const monthDayToTargetDates = new Map<string, string[]>();
  for (const targetDateStr of uniqueDates) {
    const targetYear = Number(targetDateStr.slice(0, 4));
    const targetMonthDay = targetDateStr.slice(5, 10);

    const existingList = monthDayToTargetDates.get(targetMonthDay) || [];
    existingList.push(targetDateStr);
    monthDayToTargetDates.set(targetMonthDay, existingList);

    // Handle Feb 29 birthdays on Feb 28 in non-leap years
    if (!isLeapYear(targetYear) && targetMonthDay === '02-28') {
      const leapList = monthDayToTargetDates.get('02-29') || [];
      leapList.push(targetDateStr);
      monthDayToTargetDates.set('02-29', leapList);
    }
  }

  const customersWithDob = await fetchCustomersWithBirthday();
  const matchedEntries: { customer: BirthdayCustomerRow; targetDateStr: string }[] = [];

  for (const customer of customersWithDob) {
    const dobISO = (customer.date_of_birth || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dobISO)) continue;
    const dobMonthDay = dobISO.slice(5, 10);
    const matchingDates = monthDayToTargetDates.get(dobMonthDay);
    if (!matchingDates || matchingDates.length === 0) continue;

    for (const targetDateStr of matchingDates) {
      matchedEntries.push({ customer, targetDateStr });
    }
  }

  if (matchedEntries.length === 0) {
    return 0;
  }

  const needsDependentFallback = matchedEntries.some(
    ({ customer: c }) =>
      getCustomerRole(c.tags) === 'Dependent' &&
      (!hasUsablePhone(c.phone) || !hasUsableEmail(c.email)),
  );

  let allCustomersCache: BirthdayCustomerRow[] | null = null;
  if (needsDependentFallback) {
    try {
      allCustomersCache = await fetchAllCustomersForHouseholdFallback();
    } catch {
      allCustomersCache = customersWithDob;
    }
  }

  const minDateStr = uniqueDates[0];
  const maxDateStr = uniqueDates[uniqueDates.length - 1];

  let existingQuery = supabase
    .from('calendar_tasks')
    .select('user_id, due_date, title')
    .like('title', `${BIRTHDAY_TASK_TITLE_PREFIX}%`);

  if (minDateStr === maxDateStr) {
    existingQuery = existingQuery.eq('due_date', minDateStr);
  } else {
    existingQuery = existingQuery.gte('due_date', minDateStr).lte('due_date', maxDateStr);
  }

  const { data: existingTasks, error: existingError } = await existingQuery;
  if (existingError) throw existingError;

  const existingKeys = new Set<string>();
  for (const row of (existingTasks || []) as ExistingBirthdayTaskRow[]) {
    const dueDateISO = (row.due_date || '').trim().slice(0, 10);
    const title = (row.title || '').trim();
    if (row.user_id && dueDateISO && title) {
      existingKeys.add(`${row.user_id}::${dueDateISO}::${title}`);
    }
  }

  let insertedCount = 0;

  for (const { customer, targetDateStr } of matchedEntries) {
    const fullName = (customer.full_name || '').trim();
    if (!fullName) continue;

    const targetUserId = (customer.assigned_user_id || defaultAdminUserId || '').trim();
    if (!targetUserId) continue;

    const title = buildBirthdayTaskTitle(fullName);
    const dedupeKey = `${targetUserId}::${targetDateStr}::${title}`;
    if (existingKeys.has(dedupeKey)) {
      continue;
    }

    let fallbackTaxpayer: HouseholdTaxpayerContact | null = null;
    if (
      getCustomerRole(customer.tags) === 'Dependent' &&
      (!hasUsablePhone(customer.phone) || !hasUsableEmail(customer.email))
    ) {
      fallbackTaxpayer = await findHouseholdTaxpayerForDependent(
        customer,
        allCustomersCache || undefined,
      );
    }

    existingKeys.add(dedupeKey);
    try {
      await insertBirthdayTask({
        userId: targetUserId,
        title,
        notes: buildBirthdayTaskNotes(customer, targetDateStr, fallbackTaxpayer),
        dueDate: targetDateStr,
      });
      insertedCount += 1;
    } catch (err) {
      existingKeys.delete(dedupeKey);
      if (import.meta.env.DEV) {
        console.warn('[birthdayTaskSync] Failed to insert birthday task for customer', customer.id, err);
      }
    }
  }

  return insertedCount;
}

export async function syncBirthdayTasksWindow(
  centerDateStr: string,
  defaultAdminUserId: string,
  lookbackDays = 3,
  lookaheadDays = 3,
): Promise<number> {
  const windowDates = getBirthdayWindowDates(centerDateStr, lookbackDays, lookaheadDays);
  if (windowDates.length === 0) {
    return 0;
  }

  const windowKey = `${defaultAdminUserId}::${windowDates[0]}::${windowDates[windowDates.length - 1]}`;
  const existingWindow = inFlightWindowSyncs.get(windowKey);
  if (existingWindow) {
    return await existingWindow.promise;
  }

  const dateSet = new Set(windowDates);
  const overlappingSingleSyncs: Promise<number>[] = [];
  for (const [dateKey, pending] of inFlightSyncPromises.entries()) {
    if (dateSet.has(dateKey)) {
      overlappingSingleSyncs.push(pending);
    }
  }

  const promise = (async () => {
    if (overlappingSingleSyncs.length > 0) {
      await Promise.allSettled(overlappingSingleSyncs);
    }
    return await runSyncBirthdayTasksForDates(windowDates, defaultAdminUserId);
  })().finally(() => {
    inFlightWindowSyncs.delete(windowKey);
  });

  inFlightWindowSyncs.set(windowKey, { dates: dateSet, promise });
  return await promise;
}

export async function syncBirthdayTasksForDate(
  targetDateStr: string,
  defaultAdminUserId: string,
): Promise<number> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDateStr)) {
    return 0;
  }

  for (const windowEntry of inFlightWindowSyncs.values()) {
    if (windowEntry.dates.has(targetDateStr)) {
      return await windowEntry.promise;
    }
  }

  const pending = inFlightSyncPromises.get(targetDateStr);
  if (pending) {
    return await pending;
  }

  const promise = runSyncBirthdayTasksForDates([targetDateStr], defaultAdminUserId).finally(() => {
    inFlightSyncPromises.delete(targetDateStr);
  });
  inFlightSyncPromises.set(targetDateStr, promise);

  return await promise;
}
