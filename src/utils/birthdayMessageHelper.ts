import { supabase } from '@/lib/supabase';
import {
  getCustomerById,
  getCustomerRole,
  logCalendarSentEmail,
  normalizeCustomerRole,
  updateTask,
} from '@/lib/store';
import { formatPhoneNumber, isDummyPhoneNumber, isValidEmail } from '@/lib/dateUtils';
import {
  BIRTHDAY_TASK_TITLE_PREFIX,
  BirthdayCustomerRow,
  findHouseholdTaxpayerForDependent,
} from '@/utils/birthdayTaskSync';
import { Customer, CustomerRole, Task } from '@/types';

export type BirthdayLanguage = 'es' | 'en';

export interface ParsedBirthdayTask {
  taskId: string;
  isBirthday: boolean;
  fullName: string;
  firstName: string;
  role: CustomerRole;
  birthDate: string;
  directPhone: string;
  directEmail: string;
  parentPhone: string;
  parentEmail: string;
  parentName: string;
  phone: string;
  email: string;
  isUsingParentPhone: boolean;
  isUsingParentEmail: boolean;
  isUsingParentContact: boolean;
  language: BirthdayLanguage;
  customerId: string | null;
}

export interface BirthdayGreetingContent {
  subject: string;
  message: string;
}

function normalizeLanguage(raw?: string | null): BirthdayLanguage {
  return (raw || '').trim().toLowerCase() === 'en' ? 'en' : 'es';
}

function cleanNoteValue(raw?: string | null): string {
  const val = (raw || '').trim();
  if (!val || val.toLowerCase() === 'not provided') return '';
  return val;
}

export const DEFAULT_BIRTHDAY_SENDER_NAME = 'Jeanne Reyes-Cabrera';
export const BIRTHDAY_COMPANY_NAME = 'Stress Free Taxes';

export function getFirstName(rawName: string): string {
  let cleaned = (rawName || '').trim();
  if (!cleaned) return '';

  if (cleaned.startsWith(BIRTHDAY_TASK_TITLE_PREFIX)) {
    cleaned = cleaned.slice(BIRTHDAY_TASK_TITLE_PREFIX.length).trim();
  }
  cleaned = cleaned
    .replace(/^[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\s]+/gu, '')
    .replace(/^birthday:\s*/i, '')
    .replace(/^[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\s]+/gu, '')
    .trim();

  if (!cleaned) return '';

  let namePart = cleaned;
  const commaIndex = cleaned.indexOf(',');
  if (commaIndex !== -1) {
    const afterComma = cleaned.slice(commaIndex + 1).trim();
    namePart = afterComma || cleaned.slice(0, commaIndex).trim();
  }

  const firstToken = (namePart.split(/\s+/)[0] || '').replace(/^,+|,+$/g, '');
  if (!firstToken) return '';

  return firstToken
    .split('-')
    .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : ''))
    .join('-');
}

export function resolveBirthdaySenderName(senderName?: string | null): string {
  const trimmed = (senderName || '').trim();
  return trimmed || DEFAULT_BIRTHDAY_SENDER_NAME;
}

function extractFirstName(rawName: string): string {
  return getFirstName(rawName) || 'Friend';
}

export function isBirthdayTask(task: Pick<Task, 'title'> | null | undefined): boolean {
  return Boolean(task?.title && task.title.startsWith(BIRTHDAY_TASK_TITLE_PREFIX));
}

export function formatPhoneForWhatsApp(rawPhone?: string | null): {
  displayPhone: string;
  e164Digits: string;
  isValid: boolean;
} {
  const trimmed = (rawPhone || '').trim();
  if (!trimmed || isDummyPhoneNumber(trimmed)) {
    return { displayPhone: '', e164Digits: '', isValid: false };
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 10) {
    return { displayPhone: '', e164Digits: '', isValid: false };
  }
  if (digits.length === 10) {
    return {
      displayPhone: formatPhoneNumber(digits),
      e164Digits: `1${digits}`,
      isValid: true,
    };
  }
  if (digits.length === 11 && digits.startsWith('1')) {
    return {
      displayPhone: formatPhoneNumber(digits.slice(1)),
      e164Digits: digits,
      isValid: true,
    };
  }
  return {
    displayPhone: trimmed,
    e164Digits: digits,
    isValid: true,
  };
}

export function hasValidBirthdayPhone(rawPhone?: string | null): boolean {
  return formatPhoneForWhatsApp(rawPhone).isValid;
}

export function hasValidBirthdayEmail(rawEmail?: string | null): boolean {
  const trimmed = (rawEmail || '').trim();
  return Boolean(trimmed && isValidEmail(trimmed));
}

export function parseBirthdayTask(task: Pick<Task, 'id' | 'title' | 'notes'>): ParsedBirthdayTask {
  const isBirthday = isBirthdayTask(task);
  const rawTitle = (task.title || '').trim();
  const fullName = isBirthday
    ? rawTitle.slice(BIRTHDAY_TASK_TITLE_PREFIX.length).trim()
    : rawTitle;
  const firstName = extractFirstName(fullName);

  let role: CustomerRole = 'Other';
  let birthDate = '';
  let directPhone = '';
  let directEmail = '';
  let parentPhone = '';
  let parentEmail = '';
  let parentName = '';
  let language: BirthdayLanguage = 'es';
  let customerId: string | null = null;

  const lines = (task.notes || '').split(/\r?\n/);
  for (const line of lines) {
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const rawVal = line.slice(colonIdx + 1).trim();

    if (key === 'role') {
      role = normalizeCustomerRole(rawVal);
    } else if (key === 'birth date') {
      birthDate = cleanNoteValue(rawVal);
    } else if (key === 'phone') {
      directPhone = cleanNoteValue(rawVal);
    } else if (key === 'parent/taxpayer phone' || key === 'parent phone' || key === 'taxpayer phone') {
      parentPhone = cleanNoteValue(rawVal);
    } else if (key === 'email') {
      directEmail = cleanNoteValue(rawVal);
    } else if (key === 'parent/taxpayer email' || key === 'parent email' || key === 'taxpayer email') {
      parentEmail = cleanNoteValue(rawVal);
    } else if (key === 'parent/taxpayer' || key === 'parent' || key === 'taxpayer') {
      parentName = cleanNoteValue(rawVal);
    } else if (key === 'language' || key === 'preferred language') {
      language = normalizeLanguage(rawVal);
    } else if (key === 'customer id') {
      const idVal = cleanNoteValue(rawVal);
      if (idVal) customerId = idVal;
    }
  }

  const directPhoneValid = hasValidBirthdayPhone(directPhone);
  const parentPhoneValid = hasValidBirthdayPhone(parentPhone);
  const directEmailValid = hasValidBirthdayEmail(directEmail);
  const parentEmailValid = hasValidBirthdayEmail(parentEmail);

  const resolvedPhone = directPhoneValid
    ? formatPhoneForWhatsApp(directPhone).displayPhone
    : parentPhoneValid
      ? formatPhoneForWhatsApp(parentPhone).displayPhone
      : '';

  const resolvedEmail = directEmailValid
    ? directEmail
    : parentEmailValid
      ? parentEmail
      : '';

  const isUsingParentPhone = !directPhoneValid && parentPhoneValid;
  const isUsingParentEmail = !directEmailValid && parentEmailValid;

  return {
    taskId: task.id,
    isBirthday,
    fullName,
    firstName,
    role,
    birthDate,
    directPhone: directPhoneValid ? formatPhoneForWhatsApp(directPhone).displayPhone : directPhone,
    directEmail,
    parentPhone: parentPhoneValid ? formatPhoneForWhatsApp(parentPhone).displayPhone : parentPhone,
    parentEmail,
    parentName,
    phone: resolvedPhone,
    email: resolvedEmail,
    isUsingParentPhone,
    isUsingParentEmail,
    isUsingParentContact: isUsingParentPhone || isUsingParentEmail,
    language,
    customerId,
  };
}

type CustomerWithOptionalFirstName = Customer & {
  first_name?: string | null;
};

function mergeParsedWithCustomer(
  parsed: ParsedBirthdayTask,
  customer: CustomerWithOptionalFirstName,
  fallbackTaxpayer?: { full_name: string; phone: string; email: string } | null,
): ParsedBirthdayTask {
  const fullName = (customer.full_name || parsed.fullName).trim();
  const firstName =
    getFirstName(customer.first_name || '') ||
    extractFirstName(fullName);
  const role = getCustomerRole(customer.tags);
  const language = normalizeLanguage(customer.preferred_language || parsed.language);

  const directPhone = (customer.phone || '').trim() || parsed.directPhone;
  const directEmail = (customer.email || '').trim() || parsed.directEmail;
  const parentPhone = (fallbackTaxpayer?.phone || parsed.parentPhone || '').trim();
  const parentEmail = (fallbackTaxpayer?.email || parsed.parentEmail || '').trim();
  const parentName = (fallbackTaxpayer?.full_name || parsed.parentName || '').trim();

  const directPhoneValid = hasValidBirthdayPhone(directPhone);
  const parentPhoneValid = hasValidBirthdayPhone(parentPhone);
  const directEmailValid = hasValidBirthdayEmail(directEmail);
  const parentEmailValid = hasValidBirthdayEmail(parentEmail);

  const resolvedPhone = directPhoneValid
    ? formatPhoneForWhatsApp(directPhone).displayPhone
    : parentPhoneValid
      ? formatPhoneForWhatsApp(parentPhone).displayPhone
      : '';

  const resolvedEmail = directEmailValid
    ? directEmail
    : parentEmailValid
      ? parentEmail
      : '';

  const isUsingParentPhone = !directPhoneValid && parentPhoneValid;
  const isUsingParentEmail = !directEmailValid && parentEmailValid;

  return {
    ...parsed,
    fullName,
    firstName,
    role,
    directPhone: directPhoneValid ? formatPhoneForWhatsApp(directPhone).displayPhone : directPhone,
    directEmail,
    parentPhone: parentPhoneValid ? formatPhoneForWhatsApp(parentPhone).displayPhone : parentPhone,
    parentEmail,
    parentName,
    phone: resolvedPhone,
    email: resolvedEmail,
    isUsingParentPhone,
    isUsingParentEmail,
    isUsingParentContact: isUsingParentPhone || isUsingParentEmail,
    language,
  };
}

export async function resolveBirthdayTaskContext(
  task: Pick<Task, 'id' | 'title' | 'notes'>,
): Promise<ParsedBirthdayTask> {
  const parsed = parseBirthdayTask(task);
  if (!parsed.isBirthday || !parsed.customerId) {
    return parsed;
  }

  try {
    const customer = await getCustomerById(parsed.customerId);
    if (!customer) return parsed;

    const role = getCustomerRole(customer.tags);
    let fallbackTaxpayer: { full_name: string; phone: string; email: string } | null = null;

    if (
      role === 'Dependent' &&
      (!hasValidBirthdayPhone(customer.phone) || !hasValidBirthdayEmail(customer.email))
    ) {
      fallbackTaxpayer = await findHouseholdTaxpayerForDependent(
        customer as unknown as BirthdayCustomerRow,
      );
    }

    return mergeParsedWithCustomer(parsed, customer, fallbackTaxpayer);
  } catch {
    return parsed;
  }
}

export async function resolveBirthdayTaskContextsBatch(
  tasks: Pick<Task, 'id' | 'title' | 'notes'>[],
): Promise<Map<string, ParsedBirthdayTask>> {
  const resultMap = new Map<string, ParsedBirthdayTask>();
  const birthdayTasks = tasks.filter((t) => isBirthdayTask(t));
  if (birthdayTasks.length === 0) return resultMap;

  const parsedList = birthdayTasks.map((t) => parseBirthdayTask(t));
  for (const p of parsedList) {
    resultMap.set(p.taskId, p);
  }

  const customerIds = [
    ...new Set(parsedList.map((p) => p.customerId).filter((id): id is string => Boolean(id))),
  ];
  if (customerIds.length === 0) return resultMap;

  try {
    const { data, error } = await supabase
      .from('customers')
      .select('*')
      .in('id', customerIds);

    if (error || !data) return resultMap;

    const customerMap = new Map<string, Customer>();
    for (const c of data as Customer[]) {
      customerMap.set(c.id, c);
    }

    for (const p of parsedList) {
      if (!p.customerId) continue;
      const customer = customerMap.get(p.customerId);
      if (!customer) continue;

      const role = getCustomerRole(customer.tags);
      let fallbackTaxpayer: { full_name: string; phone: string; email: string } | null = null;

      if (
        role === 'Dependent' &&
        (!hasValidBirthdayPhone(customer.phone) || !hasValidBirthdayEmail(customer.email))
      ) {
        fallbackTaxpayer = await findHouseholdTaxpayerForDependent(
          customer as unknown as BirthdayCustomerRow,
        );
      }

      resultMap.set(p.taskId, mergeParsedWithCustomer(p, customer, fallbackTaxpayer));
    }
  } catch {
    // Graceful fallback to parsed notes
  }

  return resultMap;
}

export function buildBirthdayGreeting(params: {
  fullName: string;
  firstName?: string | null;
  role: CustomerRole;
  language: BirthdayLanguage;
  addressToParent?: boolean;
  parentName?: string;
  senderName?: string | null;
}): BirthdayGreetingContent {
  const fullName = (params.fullName || '').trim() || 'Client';
  const firstName =
    getFirstName(params.firstName || '') ||
    extractFirstName(fullName);
  const senderName = resolveBirthdaySenderName(params.senderName);
  const isDependentGreeting =
    params.addressToParent !== undefined
      ? Boolean(params.addressToParent)
      : params.role === 'Dependent';

  if (params.language === 'es') {
    if (isDependentGreeting) {
      return {
        subject: `¡Feliz Cumpleaños para ${firstName}! 🎂`,
        message: [
          'Hola,',
          '',
          `Noté que hoy es el cumpleaños de ${firstName}, y quería enviarle un saludo muy especial. En su día, le deseo mucha salud, alegría y muchas bendiciones junto a toda la familia.`,
          '',
          'Un abrazo,',
          senderName,
          BIRTHDAY_COMPANY_NAME,
        ].join('\n'),
      };
    }

    return {
      subject: `¡Feliz Cumpleaños, ${firstName}! 🎂`,
      message: [
        `Hola ${firstName},`,
        '',
        '¡Feliz cumpleaños! En este día tan especial, te deseo mucha salud, alegría y bendiciones junto a tus seres queridos.',
        '',
        'Un abrazo,',
        senderName,
        BIRTHDAY_COMPANY_NAME,
      ].join('\n'),
    };
  }

  if (isDependentGreeting) {
    return {
      subject: `Happy Birthday to ${firstName}! 🎂`,
      message: [
        'Hi,',
        '',
        `I noticed it is ${firstName}'s birthday, and I wanted to send warm birthday wishes! On this special day, I wish ${firstName} good health, happiness, and many blessings surrounded by family.`,
        '',
        'Warm wishes,',
        senderName,
        BIRTHDAY_COMPANY_NAME,
      ].join('\n'),
    };
  }

  return {
    subject: `Happy Birthday, ${firstName}! 🎂`,
    message: [
      `Hi ${firstName},`,
      '',
      'Happy Birthday! On your special day, I wish you good health, happiness, and many blessings surrounded by your loved ones.',
      '',
      'Warm wishes,',
      senderName,
      BIRTHDAY_COMPANY_NAME,
    ].join('\n'),
  };
}

export function buildWhatsAppDeepLink(rawPhone: string, message: string): string | null {
  const formatted = formatPhoneForWhatsApp(rawPhone);
  if (!formatted.isValid) return null;
  return `https://wa.me/${formatted.e164Digits}?text=${encodeURIComponent(message)}`;
}

export function openWhatsAppDeepLink(url: string): void {
  if (typeof document === 'undefined') return;
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function resolveLogRecipientName(parsed: ParsedBirthdayTask, usingParent: boolean): string {
  if (usingParent && parsed.parentName) {
    return `${parsed.parentName} (re: ${parsed.fullName})`;
  }
  return parsed.fullName;
}

export async function sendBirthdayWhatsApp(params: {
  task: Task;
  parsed: ParsedBirthdayTask;
  language: BirthdayLanguage;
  message: string;
  subject?: string;
  senderName?: string | null;
}): Promise<{ updatedTask: Task; whatsappUrl: string }> {
  const formattedPhone = formatPhoneForWhatsApp(params.parsed.phone);
  if (!formattedPhone.isValid) {
    throw new Error('No valid phone number is on file for this birthday task.');
  }

  const trimmedMessage = params.message.trim();
  if (!trimmedMessage) {
    throw new Error('Birthday greeting message cannot be empty.');
  }

  const whatsappUrl = `https://wa.me/${formattedPhone.e164Digits}?text=${encodeURIComponent(trimmedMessage)}`;
  openWhatsAppDeepLink(whatsappUrl);

  const fallbackSubject = buildBirthdayGreeting({
    fullName: params.parsed.fullName,
    firstName: params.parsed.firstName,
    role: params.parsed.role,
    language: params.language,
    addressToParent: params.parsed.role === 'Dependent' || params.parsed.isUsingParentPhone,
    senderName: params.senderName,
  }).subject;

  await logCalendarSentEmail({
    customer_id: params.parsed.customerId,
    appointment_id: null,
    channel: 'whatsapp',
    recipient_email: params.parsed.email || '',
    recipient_phone: formattedPhone.displayPhone,
    recipient_name: resolveLogRecipientName(params.parsed, params.parsed.isUsingParentPhone),
    subject: params.subject?.trim() || fallbackSubject,
    body: trimmedMessage,
    status: 'sent',
  });

  const updatedTask =
    params.task.status === 'Completed'
      ? params.task
      : await updateTask(params.task.id, { status: 'Completed' });

  return { updatedTask, whatsappUrl };
}

export async function sendBirthdayEmail(params: {
  task: Task;
  parsed: ParsedBirthdayTask;
  language: BirthdayLanguage;
  subject: string;
  message: string;
}): Promise<{ updatedTask: Task }> {
  const recipientEmail = (params.parsed.email || '').trim().toLowerCase();
  if (!hasValidBirthdayEmail(recipientEmail)) {
    throw new Error('No valid email address is on file for this birthday task.');
  }

  const trimmedSubject = params.subject.trim();
  const trimmedMessage = params.message.trim();
  if (!trimmedSubject || !trimmedMessage) {
    throw new Error('Email subject and birthday message are required.');
  }

  const recipientName = resolveLogRecipientName(params.parsed, params.parsed.isUsingParentEmail);

  const { data, error } = await supabase.functions.invoke('send-reminder', {
    method: 'POST',
    body: JSON.stringify({
      manual: true,
      type: 'birthday',
      recipient_address: recipientEmail,
      language: params.language,
      birthday: {
        customer_id: params.parsed.customerId,
        recipient_name: recipientName,
        full_name: params.parsed.fullName,
        recipient_email: recipientEmail,
        recipient_phone: params.parsed.phone || null,
        role: params.parsed.role,
        is_parent_recipient: params.parsed.isUsingParentEmail,
        parent_name: params.parsed.parentName || null,
        language: params.language,
        subject: trimmedSubject,
        body: trimmedMessage,
        company_name: 'STRESS FREE TAXES',
      },
    }),
  });

  if (error) {
    throw error;
  }

  if (data?.status !== 'sent') {
    if (data?.error === 'Missing appointment data in request.') {
      throw new Error(
        'The deployed send-reminder Edge Function needs to be updated to handle birthday emails.',
      );
    }
    throw new Error(data?.error || 'The email service could not send the birthday greeting.');
  }

  if (!data?.sent_email_logged) {
    await logCalendarSentEmail({
      customer_id: params.parsed.customerId,
      appointment_id: null,
      channel: 'email',
      recipient_email: recipientEmail,
      recipient_phone: params.parsed.phone || null,
      recipient_name: recipientName,
      subject: trimmedSubject,
      body: trimmedMessage,
      status: 'sent',
    });
  }

  const updatedTask =
    params.task.status === 'Completed'
      ? params.task
      : await updateTask(params.task.id, { status: 'Completed' });

  return { updatedTask };
}
