import { supabase } from '@/lib/supabase';
import { formatSupabaseError } from '@/lib/store';

export interface ImportantContact {
  id: string;
  name: string;
  phone: string | null;
  hours: string | null;
  website: string | null;
  category: string | null;
  notes: string | null;
  created_at: string | null;
}

export interface ImportantContactPayload {
  name: string;
  phone?: string | null;
  hours?: string | null;
  website?: string | null;
  category?: string | null;
  notes?: string | null;
}

export const IMPORTANT_CONTACT_CATEGORIES = [
  'Tax Agency',
  'Payroll',
  'Banking',
  'Legal',
  'Insurance',
  'Software / Portal',
  'Other',
] as const;

function toNullableTrimmed(value?: string | null): string | null {
  const trimmed = (value ?? '').trim();
  return trimmed ? trimmed : null;
}

export function normalizeWebsiteUrl(raw?: string | null): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  if (/^(javascript|data|vbscript):/i.test(trimmed)) {
    throw new Error('Website URL must start with http:// or https://.');
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

export function getSafeWebsiteHref(raw?: string | null): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  if (/^(javascript|data|vbscript):/i.test(trimmed)) {
    return null;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

function normalizeContactRow(row: Partial<ImportantContact> & { id: string; name: string }): ImportantContact {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone ?? null,
    hours: row.hours ?? null,
    website: row.website ?? null,
    category: row.category ?? null,
    notes: row.notes ?? null,
    created_at: row.created_at ?? null,
  };
}

export async function fetchImportantContacts(): Promise<ImportantContact[]> {
  const { data, error } = await supabase
    .from('important_contacts')
    .select('id, name, phone, hours, website, category, notes, created_at')
    .order('name', { ascending: true });

  if (error) {
    throw new Error(formatSupabaseError(error, 'Failed to load important phone numbers.'));
  }

  return (data ?? []).map((row) =>
    normalizeContactRow(row as Partial<ImportantContact> & { id: string; name: string }),
  );
}

export async function createImportantContact(
  payload: ImportantContactPayload,
): Promise<ImportantContact> {
  const trimmedName = (payload.name ?? '').trim();
  if (!trimmedName) {
    throw new Error('Contact name is required.');
  }

  const normalizedWebsite = normalizeWebsiteUrl(payload.website);

  const insertBody = {
    name: trimmedName,
    phone: toNullableTrimmed(payload.phone),
    hours: toNullableTrimmed(payload.hours),
    website: normalizedWebsite,
    category: toNullableTrimmed(payload.category),
    notes: toNullableTrimmed(payload.notes),
  };

  const { data, error } = await supabase
    .from('important_contacts')
    .insert(insertBody)
    .select('id, name, phone, hours, website, category, notes, created_at')
    .single();

  if (error) {
    throw new Error(formatSupabaseError(error, 'Failed to add phone number.'));
  }

  return normalizeContactRow(data as Partial<ImportantContact> & { id: string; name: string });
}

export async function updateImportantContact(
  id: string,
  payload: ImportantContactPayload,
): Promise<ImportantContact> {
  const trimmedName = (payload.name ?? '').trim();
  if (!trimmedName) {
    throw new Error('Contact name is required.');
  }

  const normalizedWebsite = normalizeWebsiteUrl(payload.website);

  const updateBody = {
    name: trimmedName,
    phone: toNullableTrimmed(payload.phone),
    hours: toNullableTrimmed(payload.hours),
    website: normalizedWebsite,
    category: toNullableTrimmed(payload.category),
    notes: toNullableTrimmed(payload.notes),
  };

  const { data, error } = await supabase
    .from('important_contacts')
    .update(updateBody)
    .eq('id', id)
    .select('id, name, phone, hours, website, category, notes, created_at')
    .single();

  if (error) {
    throw new Error(formatSupabaseError(error, 'Failed to update phone number.'));
  }

  return normalizeContactRow(data as Partial<ImportantContact> & { id: string; name: string });
}

export async function deleteImportantContact(id: string): Promise<void> {
  const { error } = await supabase
    .from('important_contacts')
    .delete()
    .eq('id', id);

  if (error) {
    throw new Error(formatSupabaseError(error, 'Failed to delete phone number.'));
  }
}
