import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  ImportantContact,
  IMPORTANT_CONTACT_CATEGORIES,
  fetchImportantContacts,
  createImportantContact,
  updateImportantContact,
  deleteImportantContact,
  getSafeWebsiteHref,
} from '@/services/importantContactsService';
import {
  BookUser,
  X,
  Plus,
  Search,
  Phone,
  Clock,
  Globe,
  ExternalLink,
  Copy,
  Check,
  MessageCircle,
  Pencil,
  Trash2,
  Loader2,
  AlertCircle,
  RefreshCw,
  FileText,
} from 'lucide-react';

interface ImportantContactsModalProps {
  onClose: () => void;
}

const PRESET_CATEGORY_SET = new Set<string>(IMPORTANT_CONTACT_CATEGORIES);

function buildTelHref(phone: string): string {
  const mainPart = phone.split(/\b(?:ext\.?|x)\b/i)[0] || phone;
  const cleaned = mainPart.replace(/[^\d+]/g, '');
  return cleaned ? `tel:${cleaned}` : `tel:${phone.trim()}`;
}

function formatWebsiteDisplay(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/+$/, '');
}

function formatContactDetails(contact: ImportantContact): string {
  const lines: string[] = [contact.name];
  if (contact.category) lines.push(`Category: ${contact.category}`);
  if (contact.phone) lines.push(`Phone: ${contact.phone}`);
  if (contact.hours) lines.push(`Hours: ${contact.hours}`);
  if (contact.website) {
    const safeUrl = getSafeWebsiteHref(contact.website);
    if (safeUrl) lines.push(`Website: ${safeUrl}`);
  }
  if (contact.notes) lines.push(`Notes: ${contact.notes}`);
  return lines.join('\n');
}

function buildWhatsAppShareUrl(contact: ImportantContact): string {
  return `https://wa.me/?text=${encodeURIComponent(formatContactDetails(contact))}`;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below for restricted iframe contexts
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function ImportantContactsModal({ onClose }: ImportantContactsModalProps) {
  const [contacts, setContacts] = useState<ImportantContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');

  // Add / Edit form state
  const [formOpen, setFormOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<ImportantContact | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [category, setCategory] = useState('');
  const [hours, setHours] = useState('');
  const [website, setWebsite] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  // Per-card feedback & delete guard state
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const loadContacts = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await fetchImportantContacts();
      setContacts(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load important phone numbers.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadContacts();
  }, [loadContacts]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirmDeleteId) {
          setConfirmDeleteId(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, confirmDeleteId]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  function resetFormFields() {
    setName('');
    setPhone('');
    setCategory('');
    setHours('');
    setWebsite('');
    setNotes('');
    setFormError('');
  }

  function openAddForm() {
    if (formOpen && !editingContact) {
      setFormOpen(false);
      resetFormFields();
      return;
    }
    setEditingContact(null);
    resetFormFields();
    setFormOpen(true);
    window.setTimeout(() => {
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      nameInputRef.current?.focus();
    }, 30);
  }

  function openEditForm(contact: ImportantContact) {
    setEditingContact(contact);
    setName(contact.name);
    setPhone(contact.phone ?? '');
    setCategory(contact.category ?? '');
    setHours(contact.hours ?? '');
    setWebsite(contact.website ?? '');
    setNotes(contact.notes ?? '');
    setFormError('');
    setConfirmDeleteId(null);
    setFormOpen(true);
    window.setTimeout(() => {
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      nameInputRef.current?.focus();
    }, 30);
  }

  function closeForm() {
    setFormOpen(false);
    setEditingContact(null);
    resetFormFields();
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');
    setError('');

    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('Name is required.');
      nameInputRef.current?.focus();
      return;
    }

    const resolvedCategory = category.trim() || null;

    setSaving(true);
    try {
      const payload = {
        name: trimmedName,
        phone,
        hours,
        website,
        category: resolvedCategory || null,
        notes,
      };

      if (editingContact) {
        const updated = await updateImportantContact(editingContact.id, payload);
        setContacts((prev) =>
          prev
            .map((item) => (item.id === updated.id ? updated : item))
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
      } else {
        const created = await createImportantContact(payload);
        setContacts((prev) =>
          [...prev, created].sort((a, b) => a.name.localeCompare(b.name)),
        );
      }

      closeForm();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Failed to save important phone number.',
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(contact: ImportantContact) {
    setDeletingId(contact.id);
    setError('');
    try {
      await deleteImportantContact(contact.id);
      setContacts((prev) => prev.filter((item) => item.id !== contact.id));
      setConfirmDeleteId(null);
      if (editingContact?.id === contact.id) {
        closeForm();
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to delete phone number.',
      );
    } finally {
      setDeletingId(null);
    }
  }

  async function handleCopy(key: string, text: string) {
    const ok = await copyTextToClipboard(text);
    if (!ok) {
      setError('Could not copy to clipboard in this browser context.');
      return;
    }
    setCopiedKey(key);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedKey(null);
    }, 1800);
  }

  const activeCategories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of contacts) {
      const cat = (c.category ?? '').trim();
      if (cat) {
        counts.set(cat, (counts.get(cat) ?? 0) + 1);
      }
    }
    const presetOrder = IMPORTANT_CONTACT_CATEGORIES.filter((cat) => counts.has(cat));
    const customOrder = Array.from(counts.keys())
      .filter((cat) => !PRESET_CATEGORY_SET.has(cat))
      .sort((a, b) => a.localeCompare(b));
    return [...presetOrder, ...customOrder].map((cat) => ({
      name: cat,
      count: counts.get(cat) ?? 0,
    }));
  }, [contacts]);

  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    for (const cat of IMPORTANT_CONTACT_CATEGORIES) {
      if (cat) set.add(cat.trim());
    }
    for (const c of contacts) {
      const cat = (c.category ?? '').trim();
      if (cat) set.add(cat);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [contacts]);

  // Reset selected category if all entries in that category were deleted/recategorized
  useEffect(() => {
    if (
      selectedCategory !== 'All' &&
      !activeCategories.some((c) => c.name === selectedCategory)
    ) {
      setSelectedCategory('All');
    }
  }, [activeCategories, selectedCategory]);

  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return contacts.filter((contact) => {
      if (selectedCategory !== 'All') {
        if ((contact.category ?? '').trim() !== selectedCategory) return false;
      }
      if (!q) return true;
      const haystack = [
        contact.name,
        contact.phone ?? '',
        contact.category ?? '',
        contact.notes ?? '',
        contact.hours ?? '',
        contact.website ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [contacts, searchQuery, selectedCategory]);

  const isFiltered = Boolean(searchQuery.trim() || selectedCategory !== 'All');

  return (
    <div
      className="fixed inset-0 bg-black/40 z-50 flex items-start justify-center p-3 sm:p-4 pt-6 sm:pt-10 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="important-contacts-modal-title"
        className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full max-h-[88vh] flex flex-col overflow-hidden border border-slate-200"
      >
        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 sm:px-6 py-4 border-b border-slate-200 bg-white shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center shrink-0">
              <BookUser className="w-5 h-5 text-teal-600" />
            </div>
            <div className="min-w-0">
              <h2
                id="important-contacts-modal-title"
                className="text-base sm:text-lg font-semibold text-slate-800 truncate"
              >
                Important Phone Numbers
              </h2>
              <p className="text-xs text-slate-500 tabular-nums">
                {loading
                  ? 'Loading directory...'
                  : isFiltered
                    ? `Showing ${filteredContacts.length} of ${contacts.length} contacts`
                    : `${contacts.length} ${contacts.length === 1 ? 'contact' : 'contacts'} · Synced with Payroll Hub`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={openAddForm}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg transition whitespace-nowrap ${
                formOpen && !editingContact
                  ? 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200'
                  : 'bg-teal-600 hover:bg-teal-700 text-white shadow-sm'
              }`}
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Add Phone Number</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Important Phone Numbers"
              className="p-1.5 hover:bg-slate-100 rounded-lg transition text-slate-500 hover:text-slate-700"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Search & Category Filter Bar */}
        <div className="px-5 sm:px-6 py-3.5 border-b border-slate-100 bg-slate-50/60 space-y-3 shrink-0">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search agency, phone, category, hours, website, or notes..."
              className="w-full pl-9 pr-9 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-800 placeholder:text-slate-400 focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 rounded"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {activeCategories.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedCategory('All')}
                className={`px-3 py-1 rounded-full text-xs font-medium transition whitespace-nowrap border ${
                  selectedCategory === 'All'
                    ? 'bg-teal-600 text-white border-teal-600 shadow-sm'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100 hover:text-slate-800'
                }`}
              >
                All ({contacts.length})
              </button>
              {activeCategories.map((cat) => {
                const active = selectedCategory === cat.name;
                return (
                  <button
                    key={cat.name}
                    type="button"
                    onClick={() =>
                      setSelectedCategory(active ? 'All' : cat.name)
                    }
                    className={`px-3 py-1 rounded-full text-xs font-medium transition whitespace-nowrap border tabular-nums ${
                      active
                        ? 'bg-teal-600 text-white border-teal-600 shadow-sm'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100 hover:text-slate-800'
                    }`}
                  >
                    {cat.name} ({cat.count})
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Modal Body: Add/Edit Form + Error Banner + Contact Cards */}
        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto px-5 sm:px-6 py-4 space-y-4 bg-slate-50/30"
        >
          {error && (
            <div className="flex items-start justify-between gap-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
              <div className="flex items-start gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span className="break-words">{error}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void loadContacts()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-white border border-red-200 text-red-700 hover:bg-red-100 rounded-md transition"
                >
                  <RefreshCw className="w-3 h-3" />
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => setError('')}
                  aria-label="Dismiss error"
                  className="p-1 text-red-500 hover:text-red-700 rounded"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Add / Edit Contact Form */}
          {formOpen && (
            <form
              onSubmit={handleSave}
              className="bg-white border border-teal-200 rounded-xl shadow-sm p-4 sm:p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <h3 className="text-sm font-semibold text-slate-800">
                  {editingContact ? `Edit "${editingContact.name}"` : 'Add New Phone Number'}
                </h3>
                <button
                  type="button"
                  onClick={closeForm}
                  className="p-1 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition"
                  aria-label="Close form"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {formError && (
                <div className="flex items-start gap-2 text-xs sm:text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2.5">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    ref={nameInputRef}
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g., IRS Practitioner Priority Service"
                    required
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Phone
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="e.g., (866) 860-4259"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Category
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      list="important-contact-categories-list"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      placeholder="Select existing or type new category..."
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none"
                    />
                    <datalist id="important-contact-categories-list">
                      {availableCategories.map((cat) => (
                        <option key={cat} value={cat} />
                      ))}
                    </datalist>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Operating Hours
                  </label>
                  <input
                    type="text"
                    value={hours}
                    onChange={(e) => setHours(e.target.value)}
                    placeholder="e.g., Mon–Fri 7:00 AM – 7:00 PM EST"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Website
                  </label>
                  <input
                    type="text"
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                    placeholder="e.g., https://www.irs.gov (https:// added automatically if omitted)"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Notes
                  </label>
                  <textarea
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    rows={2}
                    placeholder="Extensions, menu options, direct rep names, PIN/account hints..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none resize-y"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={closeForm}
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-teal-600 hover:bg-teal-700 rounded-lg transition shadow-sm disabled:opacity-50"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  {saving
                    ? 'Saving...'
                    : editingContact
                      ? 'Save Changes'
                      : 'Save Contact'}
                </button>
              </div>
            </form>
          )}

          {/* Contacts Grid / Empty / Loading States */}
          {loading ? (
            <div className="py-12 text-center text-slate-400 flex items-center justify-center gap-2 text-sm">
              <Loader2 className="w-5 h-5 animate-spin text-teal-600" />
              Loading important phone numbers...
            </div>
          ) : filteredContacts.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-200 rounded-xl p-10 text-center space-y-3">
              <BookUser className="w-9 h-9 text-slate-300 mx-auto" />
              <p className="text-sm text-slate-500">
                {isFiltered
                  ? 'No phone numbers match your current search or category filter.'
                  : 'No important phone numbers saved yet.'}
              </p>
              {isFiltered ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedCategory('All');
                  }}
                  className="px-3.5 py-1.5 text-xs font-medium text-teal-700 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition"
                >
                  Clear filters
                </button>
              ) : (
                !formOpen && (
                  <button
                    type="button"
                    onClick={openAddForm}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-white bg-teal-600 hover:bg-teal-700 rounded-lg transition"
                  >
                    <Plus className="w-4 h-4" />
                    Add First Phone Number
                  </button>
                )
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredContacts.map((contact) => {
                const safeWebsite = getSafeWebsiteHref(contact.website);
                const isConfirmingDelete = confirmDeleteId === contact.id;
                const isDeleting = deletingId === contact.id;
                const cardCopied = copiedKey === `card:${contact.id}`;
                const phoneCopied = copiedKey === `phone:${contact.id}`;

                return (
                  <div
                    key={contact.id}
                    className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3 hover:border-slate-300 transition"
                  >
                    <div className="space-y-2.5 min-w-0">
                      {/* Card Title + Category Badge */}
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-semibold text-slate-900 text-sm sm:text-[15px] leading-snug break-words">
                          {contact.name}
                        </h3>
                        {contact.category && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-teal-50 text-teal-700 border border-teal-200 shrink-0 whitespace-nowrap">
                            {contact.category}
                          </span>
                        )}
                      </div>

                      {/* Phone */}
                      {contact.phone && (
                        <div className="flex items-center gap-2 flex-wrap">
                          <a
                            href={buildTelHref(contact.phone)}
                            className="inline-flex items-center gap-1.5 text-sm font-semibold text-teal-700 hover:text-teal-800 hover:underline tabular-nums"
                          >
                            <Phone className="w-3.5 h-3.5 shrink-0" />
                            <span>{contact.phone}</span>
                          </a>
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopy(`phone:${contact.id}`, contact.phone!)
                            }
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded transition"
                            title="Copy phone number"
                          >
                            {phoneCopied ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-600" />
                                <span className="text-emerald-700">Copied</span>
                              </>
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      )}

                      {/* Hours & Website */}
                      <div className="space-y-1 text-xs text-slate-600">
                        {contact.hours && (
                          <div className="flex items-start gap-1.5">
                            <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                            <span className="break-words">{contact.hours}</span>
                          </div>
                        )}
                        {safeWebsite && (
                          <div className="flex items-start gap-1.5 min-w-0">
                            <Globe className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                            <a
                              href={safeWebsite}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-teal-700 hover:text-teal-800 hover:underline truncate"
                              title={safeWebsite}
                            >
                              <span className="truncate">
                                {formatWebsiteDisplay(safeWebsite)}
                              </span>
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                          </div>
                        )}
                      </div>

                      {/* Notes */}
                      {contact.notes && (
                        <div className="flex items-start gap-1.5 text-xs text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-2">
                          <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                          <p className="whitespace-pre-line break-words leading-relaxed">
                            {contact.notes}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Quick Action Bar */}
                    <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                      {isConfirmingDelete ? (
                        <div className="w-full flex items-center justify-between gap-2 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                          <span className="text-xs font-medium text-red-700">
                            Confirm Delete?
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleDelete(contact)}
                              disabled={isDeleting}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded transition disabled:opacity-50"
                            >
                              {isDeleting && (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              )}
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              disabled={isDeleting}
                              className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded transition"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopy(
                                  `card:${contact.id}`,
                                  formatContactDetails(contact),
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition"
                              title="Copy contact card details"
                            >
                              {cardCopied ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                  <span className="text-emerald-700">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>

                            <a
                              href={buildWhatsAppShareUrl(contact)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition"
                              title="Share via WhatsApp"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>WhatsApp</span>
                            </a>
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditForm(contact)}
                              className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition"
                              title="Edit contact"
                              aria-label={`Edit ${contact.name}`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(contact.id)}
                              className="p-1.5 text-red-500 hover:text-red-700 hover:bg-red-50 rounded-lg transition"
                              title="Delete contact"
                              aria-label={`Delete ${contact.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
