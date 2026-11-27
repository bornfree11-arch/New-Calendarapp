import { useState, useEffect, useCallback, useRef } from 'react';
import {
  getBookingServices,
  saveBookingService,
  deleteBookingService,
  reorderBookingServices,
  seedStarterBookingServices,
  getBookingAvailability,
  saveBookingAvailability,
  buildDefaultWeeklyAvailability,
} from '@/lib/store';
import {
  Company,
  BookingService,
  BookingAvailability,
  ServiceAllowedFormat,
} from '@/types';
import {
  DAY_NAMES_FULL,
  AVAILABILITY_TIME_OPTIONS,
  formatTime12,
  normalizeTimeToHHmm,
} from '@/lib/dateUtils';
import {
  isBookableCompanyName,
  getCompanyBookingUrl,
  getCompanyEmbedCode,
} from '@/lib/bookingUtils';
import {
  Plus,
  Pencil,
  Trash2,
  ArrowUp,
  ArrowDown,
  Clock,
  CalendarClock,
  MapPin,
  Phone,
  Users,
  CheckCircle2,
  Loader2,
  Sparkles,
  Save,
  Copy,
  Check,
  Code2,
  ExternalLink,
  Link2,
  X,
} from 'lucide-react';

interface BookingSettingsTabProps {
  companies: Company[];
  actorId: string | null;
  defaultCompanyId?: string | null;
  onDataChange?: () => void;
}

const FORMAT_OPTIONS: { value: ServiceAllowedFormat; label: string; shortLabel: string }[] = [
  { value: 'in_person', label: 'In-Person Only', shortLabel: 'In-Person' },
  { value: 'phone', label: 'Phone Only', shortLabel: 'Phone' },
  { value: 'both', label: 'Both (In-Person & Phone)', shortLabel: 'Both' },
];

const DURATION_PRESETS = [15, 30, 45, 60, 90, 120];
const BUFFER_PRESETS = [0, 5, 10, 15, 20, 30];

type DraftAvailabilityRow = Omit<BookingAvailability, 'id' | 'updated_at'>;

export function BookingSettingsTab({
  companies,
  actorId,
  defaultCompanyId,
  onDataChange,
}: BookingSettingsTabProps) {
  const activeCompanies = companies.filter((c) => c.is_active);
  const bookableActive = activeCompanies.filter((c) => isBookableCompanyName(c.name));
  const bookableAll = companies.filter((c) => isBookableCompanyName(c.name));
  const selectableCompanies = bookableActive.length > 0 ? bookableActive : bookableAll;

  const [selectedCompanyId, setSelectedCompanyId] = useState<string>(() => {
    if (defaultCompanyId && selectableCompanies.some((c) => c.id === defaultCompanyId)) {
      return defaultCompanyId;
    }
    return selectableCompanies[0]?.id || '';
  });

  useEffect(() => {
    const isCurrentValid = selectableCompanies.some((c) => c.id === selectedCompanyId);
    if (!isCurrentValid && selectableCompanies.length > 0) {
      const preferred =
        (defaultCompanyId && selectableCompanies.find((c) => c.id === defaultCompanyId)?.id) ||
        selectableCompanies[0].id;
      setSelectedCompanyId(preferred);
    } else if (selectableCompanies.length === 0 && selectedCompanyId !== '') {
      setSelectedCompanyId('');
    }
  }, [selectedCompanyId, selectableCompanies, defaultCompanyId]);

  const [copiedTarget, setCopiedTarget] = useState<'link' | 'embed' | null>(null);

  const [services, setServices] = useState<BookingService[]>([]);
  const [availability, setAvailability] = useState<DraftAvailabilityRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Service form state
  const [editingService, setEditingService] = useState<BookingService | null>(null);
  const [showServiceForm, setShowServiceForm] = useState(false);
  const [svcName, setSvcName] = useState('');
  const [svcDuration, setSvcDuration] = useState<number>(30);
  const [svcFormat, setSvcFormat] = useState<ServiceAllowedFormat>('both');
  const [svcActive, setSvcActive] = useState(true);
  const [savingService, setSavingService] = useState(false);
  const [reordering, setReordering] = useState(false);

  // Availability save state
  const [savingHours, setSavingHours] = useState(false);
  const [hoursDirty, setHoursDirty] = useState(false);

  // Track which companies were already auto-seeded in this session so deleting all doesn't re-seed immediately
  const autoSeededRef = useRef<Set<string>>(new Set());

  const loadCompanyBookingData = useCallback(async (compId: string) => {
    if (!compId) return;
    setLoading(true);
    setError('');
    setSuccessMsg('');
    try {
      const [loadedServices, loadedAvail] = await Promise.all([
        getBookingServices(compId, false),
        getBookingAvailability(compId),
      ]);

      let finalServices = loadedServices;
      if (loadedServices.length === 0 && !autoSeededRef.current.has(compId)) {
        autoSeededRef.current.add(compId);
        try {
          finalServices = await seedStarterBookingServices(compId, actorId);
        } catch {
          // Non-fatal: user can click Seed Starter Services manually
        }
      }
      setServices(finalServices);

      const defaults = buildDefaultWeeklyAvailability(compId);
      const availByDay = new Map(loadedAvail.map((r) => [r.day_of_week, r]));
      const merged: DraftAvailabilityRow[] = defaults.map((def) => {
        const found = availByDay.get(def.day_of_week);
        if (!found) return def;
        return {
          company_id: compId,
          day_of_week: found.day_of_week,
          is_open: found.is_open,
          start_time: normalizeTimeToHHmm(found.start_time, '09:00'),
          end_time: normalizeTimeToHHmm(found.end_time, '17:00'),
          buffer_minutes: found.buffer_minutes,
          min_notice_hours: found.min_notice_hours,
          max_advance_days: found.max_advance_days,
        };
      });
      setAvailability(merged);
      setHoursDirty(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load booking settings.');
    } finally {
      setLoading(false);
    }
  }, [actorId]);

  useEffect(() => {
    if (selectedCompanyId) {
      loadCompanyBookingData(selectedCompanyId);
    }
  }, [selectedCompanyId, loadCompanyBookingData]);

  function openNewServiceForm() {
    setEditingService(null);
    setSvcName('');
    setSvcDuration(30);
    setSvcFormat('both');
    setSvcActive(true);
    setShowServiceForm(true);
    setError('');
    setSuccessMsg('');
  }

  function openEditServiceForm(svc: BookingService) {
    setEditingService(svc);
    setSvcName(svc.name);
    setSvcDuration(svc.duration_minutes);
    setSvcFormat(svc.allowed_format);
    setSvcActive(svc.is_active);
    setShowServiceForm(true);
    setError('');
    setSuccessMsg('');
  }

  async function handleSaveService(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCompanyId) return;
    if (!svcName.trim()) {
      setError('Service name is required.');
      return;
    }
    if (!Number.isFinite(svcDuration) || svcDuration < 5 || svcDuration > 480) {
      setError('Duration must be between 5 and 480 minutes.');
      return;
    }

    setSavingService(true);
    setError('');
    setSuccessMsg('');
    try {
      await saveBookingService(
        {
          ...(editingService ? { id: editingService.id } : {}),
          company_id: selectedCompanyId,
          name: svcName.trim(),
          duration_minutes: Math.round(svcDuration),
          allowed_format: svcFormat,
          is_active: svcActive,
          sort_order: editingService ? editingService.sort_order : services.length,
        },
        actorId,
      );
      setShowServiceForm(false);
      setEditingService(null);
      const updated = await getBookingServices(selectedCompanyId, false);
      setServices(updated);
      setSuccessMsg(editingService ? 'Service updated.' : 'Service added.');
      onDataChange?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save service.');
    } finally {
      setSavingService(false);
    }
  }

  async function handleToggleServiceActive(svc: BookingService) {
    setError('');
    setSuccessMsg('');
    try {
      const updated = await saveBookingService(
        { ...svc, is_active: !svc.is_active },
        actorId,
      );
      setServices((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      onDataChange?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle service.');
    }
  }

  async function handleDeleteService(svc: BookingService) {
    setError('');
    setSuccessMsg('');
    try {
      await deleteBookingService(svc.id, actorId);
      setServices((prev) => prev.filter((item) => item.id !== svc.id));
      setSuccessMsg(`Deleted "${svc.name}".`);
      onDataChange?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete service.');
    }
  }

  async function handleMoveService(index: number, direction: -1 | 1) {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= services.length || !selectedCompanyId) return;
    const next = [...services];
    const [moved] = next.splice(index, 1);
    next.splice(targetIdx, 0, moved);
    const reindexed = next.map((item, idx) => ({ ...item, sort_order: idx }));
    setServices(reindexed);
    setReordering(true);
    setError('');
    try {
      await reorderBookingServices(
        reindexed.map((s) => s.id),
        selectedCompanyId,
        actorId,
      );
      onDataChange?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reorder services.');
    } finally {
      setReordering(false);
    }
  }

  async function handleSeedStarters() {
    if (!selectedCompanyId) return;
    setSavingService(true);
    setError('');
    setSuccessMsg('');
    try {
      const seeded = await seedStarterBookingServices(selectedCompanyId, actorId);
      setServices(seeded);
      setSuccessMsg('Starter services loaded.');
      onDataChange?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load starter services.');
    } finally {
      setSavingService(false);
    }
  }

  function updateAvailabilityDay(dayOfWeek: number, patch: Partial<DraftAvailabilityRow>) {
    setAvailability((prev) =>
      prev.map((row) => (row.day_of_week === dayOfWeek ? { ...row, ...patch } : row)),
    );
    setHoursDirty(true);
    setSuccessMsg('');
  }

  function handleApplyMondayToWeekdays() {
    const monday = availability.find((r) => r.day_of_week === 1);
    if (!monday) return;
    setAvailability((prev) =>
      prev.map((row) =>
        row.day_of_week >= 2 && row.day_of_week <= 5
          ? {
              ...row,
              is_open: monday.is_open,
              start_time: monday.start_time,
              end_time: monday.end_time,
              buffer_minutes: monday.buffer_minutes,
              min_notice_hours: monday.min_notice_hours,
              max_advance_days: monday.max_advance_days,
            }
          : row,
      ),
    );
    setHoursDirty(true);
    setSuccessMsg('');
  }

  async function handleSaveAvailability() {
    if (!selectedCompanyId) return;
    for (const row of availability) {
      if (row.is_open && row.start_time >= row.end_time) {
        setError(
          `${DAY_NAMES_FULL[row.day_of_week]}: End time (${formatTime12(row.end_time)}) must be after start time (${formatTime12(row.start_time)}).`,
        );
        return;
      }
    }

    setSavingHours(true);
    setError('');
    setSuccessMsg('');
    try {
      await saveBookingAvailability(selectedCompanyId, availability, actorId);
      setHoursDirty(false);
      setSuccessMsg('Weekly availability hours saved.');
      onDataChange?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save weekly availability hours.');
    } finally {
      setSavingHours(false);
    }
  }

  const selectedCompany = selectableCompanies.find((c) => c.id === selectedCompanyId);
  const appOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const bookingUrl = selectedCompany ? getCompanyBookingUrl(appOrigin, selectedCompany.name) : '';
  const embedCode = selectedCompany ? getCompanyEmbedCode(appOrigin, selectedCompany.name) : '';

  async function handleCopyText(text: string, target: 'link' | 'embed') {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopiedTarget(target);
    window.setTimeout(() => {
      setCopiedTarget((prev) => (prev === target ? null : prev));
    }, 2200);
  }

  if (selectableCompanies.length === 0) {
    return (
      <div className="text-center py-10 border border-dashed border-slate-200 rounded-xl text-sm text-slate-500">
        Stress Free Taxes or Smarter Future, LLC must be active in Companies &amp; Mappings before configuring booking links, services, and hours.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Company Scope Selector */}
      <div className="bg-sky-50/70 border border-sky-200 rounded-xl p-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-teal-900">Booking &amp; Services</h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Configure appointment services and seasonal booking hours per company.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectableCompanies.map((comp) => {
              const active = comp.id === selectedCompanyId;
              return (
                <button
                  key={comp.id}
                  type="button"
                  onClick={() => {
                    setSelectedCompanyId(comp.id);
                    setShowServiceForm(false);
                    setEditingService(null);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition border whitespace-nowrap ${
                    active
                      ? 'bg-teal-600 text-white border-teal-600 shadow-sm'
                      : 'bg-white text-slate-700 border-sky-200 hover:bg-sky-100/70 hover:border-sky-300'
                  }`}
                >
                  {comp.name}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {error && (
        <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-3 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="p-0.5 text-red-500 hover:text-red-700">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Share & Embed Booking Link */}
      {selectedCompany && (
        <div className="bg-white border border-teal-200 rounded-xl p-4 shadow-sm space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-teal-900 flex items-center gap-1.5">
                <Link2 className="w-4 h-4 text-teal-600" />
                Share &amp; Embed Booking Link · {selectedCompany.name}
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Direct link locked strictly to {selectedCompany.name} for WhatsApp, email, or website iframe embeds.
              </p>
            </div>
            {copiedTarget && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1 self-start sm:self-auto">
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                Copied!
              </span>
            )}
          </div>

          <div className="flex flex-col lg:flex-row lg:items-center gap-2">
            <div className="flex-1 min-w-0 flex items-center gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg">
              <span className="text-xs font-mono text-slate-700 truncate select-all">{bookingUrl}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleCopyText(bookingUrl, 'link')}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold rounded-lg transition shadow-sm"
              >
                {copiedTarget === 'link' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedTarget === 'link' ? 'Copied!' : 'Copy Booking Link'}
              </button>
              <button
                type="button"
                onClick={() => handleCopyText(embedCode, 'embed')}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200 text-xs font-semibold rounded-lg transition"
              >
                {copiedTarget === 'embed' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Code2 className="w-3.5 h-3.5 text-sky-600" />}
                {copiedTarget === 'embed' ? 'Copied!' : 'Copy Embed Code'}
              </button>
              <a
                href={bookingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-slate-600 hover:text-teal-700 hover:bg-teal-50 border border-slate-200 rounded-lg transition"
                title={`Preview ${selectedCompany.name} booking page`}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Preview
              </a>
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <div className="py-12 flex items-center justify-center gap-2 text-slate-400 text-sm">
          <Loader2 className="w-5 h-5 animate-spin text-teal-600" />
          Loading settings for {selectedCompany?.name || 'company'}...
        </div>
      ) : (
        <>
          {/* Section 1: Services Manager */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
              <div>
                <h4 className="text-sm font-semibold text-teal-800">
                  Services Manager {selectedCompany ? `· ${selectedCompany.name}` : ''}
                </h4>
                <p className="text-xs text-slate-500">
                  Add, edit, reorder, or toggle services available for manual and web bookings.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {services.length === 0 && (
                  <button
                    type="button"
                    onClick={handleSeedStarters}
                    disabled={savingService}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 rounded-lg transition disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-sky-600" />
                    Load Starter Services
                  </button>
                )}
                <button
                  type="button"
                  onClick={openNewServiceForm}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold rounded-lg transition shadow-sm"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Service
                </button>
              </div>
            </div>

            {showServiceForm && (
              <form
                onSubmit={handleSaveService}
                className="bg-sky-50/60 border border-sky-200 rounded-xl p-4 space-y-3.5"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-teal-900">
                    {editingService ? `Edit Service: ${editingService.name}` : 'New Booking Service'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setShowServiceForm(false);
                      setEditingService(null);
                    }}
                    className="p-1 text-slate-400 hover:text-slate-600 rounded"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Service Name *</label>
                    <input
                      type="text"
                      value={svcName}
                      onChange={(e) => setSvcName(e.target.value)}
                      placeholder="e.g., Tax Consultation"
                      required
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Duration (minutes) *</label>
                    <div className="flex items-center gap-2">
                      <select
                        value={DURATION_PRESETS.includes(svcDuration) ? String(svcDuration) : 'custom'}
                        onChange={(e) => {
                          if (e.target.value !== 'custom') {
                            setSvcDuration(Number(e.target.value));
                          }
                        }}
                        className="flex-1 px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none"
                      >
                        {DURATION_PRESETS.map((d) => (
                          <option key={d} value={d}>{d} minutes</option>
                        ))}
                        {!DURATION_PRESETS.includes(svcDuration) && (
                          <option value="custom">Custom ({svcDuration} min)</option>
                        )}
                      </select>
                      <input
                        type="number"
                        min={5}
                        max={480}
                        step={5}
                        value={svcDuration}
                        onChange={(e) => setSvcDuration(Math.max(5, Number(e.target.value) || 15))}
                        aria-label="Custom duration in minutes"
                        className="w-20 px-2.5 py-2 border border-slate-300 rounded-lg text-sm bg-white tabular-nums focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Allowed Format</label>
                    <div className="inline-flex rounded-lg border border-sky-200 bg-white p-0.5 gap-0.5">
                      {FORMAT_OPTIONS.map((opt) => {
                        const selected = svcFormat === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setSvcFormat(opt.value)}
                            className={`px-3 py-1.5 rounded-md text-xs font-medium transition whitespace-nowrap ${
                              selected
                                ? 'bg-sky-100 text-sky-900 font-semibold shadow-sm'
                                : 'text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            {opt.shortLabel === 'Both' ? 'Both' : opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 pt-2 sm:pt-4">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={svcActive}
                      onClick={() => setSvcActive((v) => !v)}
                      className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${
                        svcActive ? 'bg-emerald-500' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition ${
                          svcActive ? 'translate-x-5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                    <span className="text-xs font-medium text-slate-700">
                      {svcActive ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowServiceForm(false);
                      setEditingService(null);
                    }}
                    className="px-4 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingService}
                    className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white rounded-lg transition disabled:opacity-50"
                  >
                    {savingService ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    {editingService ? 'Update Service' : 'Add Service'}
                  </button>
                </div>
              </form>
            )}

            {services.length === 0 ? (
              <div className="text-center py-6 text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
                No services configured for {selectedCompany?.name}. Add a service or load starter services.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white overflow-hidden">
                {services.map((svc, idx) => (
                  <div
                    key={svc.id}
                    className={`flex flex-wrap sm:flex-nowrap items-center gap-3 px-3.5 py-2.5 transition ${
                      svc.is_active ? 'bg-white hover:bg-sky-50/40' : 'bg-slate-50/80 opacity-70'
                    }`}
                  >
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0 || reordering}
                        onClick={() => handleMoveService(idx, -1)}
                        className="p-1 text-slate-400 hover:text-teal-700 hover:bg-teal-50 rounded disabled:opacity-25 transition"
                        title="Move up"
                        aria-label={`Move ${svc.name} up`}
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === services.length - 1 || reordering}
                        onClick={() => handleMoveService(idx, 1)}
                        className="p-1 text-slate-400 hover:text-teal-700 hover:bg-teal-50 rounded disabled:opacity-25 transition"
                        title="Move down"
                        aria-label={`Move ${svc.name} down`}
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-slate-800 truncate">{svc.name}</div>
                      <div className="flex flex-wrap items-center gap-2 mt-0.5 text-xs text-slate-500">
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Clock className="w-3 h-3 text-teal-600" />
                          {svc.duration_minutes} min
                        </span>
                        <span aria-hidden="true">·</span>
                        {svc.allowed_format === 'in_person' && (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <MapPin className="w-3 h-3" />
                            In-Person Only
                          </span>
                        )}
                        {svc.allowed_format === 'phone' && (
                          <span className="inline-flex items-center gap-1 text-sky-700 font-medium">
                            <Phone className="w-3 h-3" />
                            Phone Only
                          </span>
                        )}
                        {svc.allowed_format === 'both' && (
                          <span className="inline-flex items-center gap-1 text-teal-700 font-medium">
                            <Users className="w-3 h-3" />
                            In-Person &amp; Phone
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0 ml-auto">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={svc.is_active}
                        aria-label={`Toggle ${svc.name} active`}
                        onClick={() => handleToggleServiceActive(svc)}
                        className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${
                          svc.is_active ? 'bg-emerald-500' : 'bg-slate-300'
                        }`}
                        title={svc.is_active ? 'Active — click to disable' : 'Inactive — click to enable'}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition ${
                            svc.is_active ? 'translate-x-5' : 'translate-x-1'
                          }`}
                        />
                      </button>

                      <button
                        type="button"
                        onClick={() => openEditServiceForm(svc)}
                        className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-lg transition"
                        title="Edit service"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteService(svc)}
                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition"
                        title="Delete service"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Section 2: Weekly Availability Hours */}
          <section className="space-y-3 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
              <div>
                <h4 className="text-sm font-semibold text-teal-800 flex items-center gap-1.5">
                  <CalendarClock className="w-4 h-4 text-teal-600" />
                  Weekly Availability Hours {selectedCompany ? `· ${selectedCompany.name}` : ''}
                </h4>
                <p className="text-xs text-slate-500">
                  Set open days, 12-hour AM/PM hours, buffer minutes, minimum notice, and advance booking window.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleApplyMondayToWeekdays}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-lg transition"
                  title="Copy Monday settings to Tuesday through Friday"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy Mon → Tue–Fri
                </button>
                <button
                  type="button"
                  onClick={handleSaveAvailability}
                  disabled={savingHours}
                  className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition shadow-sm ${
                    hoursDirty
                      ? 'bg-teal-600 hover:bg-teal-700 text-white'
                      : 'bg-teal-600/90 hover:bg-teal-700 text-white'
                  } disabled:opacity-50`}
                >
                  {savingHours ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  {savingHours ? 'Saving...' : 'Save Weekly Hours'}
                </button>
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl bg-white overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-sky-50/70 border-b border-slate-200 text-slate-600">
                    <th className="text-left font-semibold px-3 py-2.5">Day</th>
                    <th className="text-left font-semibold px-2 py-2.5">Status</th>
                    <th className="text-left font-semibold px-2 py-2.5">Start Time</th>
                    <th className="text-left font-semibold px-2 py-2.5">End Time</th>
                    <th className="text-left font-semibold px-2 py-2.5">Buffer</th>
                    <th className="text-left font-semibold px-2 py-2.5">Min Notice</th>
                    <th className="text-left font-semibold px-2 py-2.5">Max Window</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {availability.map((row) => {
                    const dayName = DAY_NAMES_FULL[row.day_of_week] || `Day ${row.day_of_week}`;
                    return (
                      <tr
                        key={row.day_of_week}
                        className={row.is_open ? 'bg-white' : 'bg-slate-50/70'}
                      >
                        <td className="px-3 py-2.5 font-medium text-slate-800 whitespace-nowrap">
                          {dayName}
                        </td>
                        <td className="px-2 py-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={row.is_open}
                              aria-label={`${dayName} open status`}
                              onClick={() => updateAvailabilityDay(row.day_of_week, { is_open: !row.is_open })}
                              className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${
                                row.is_open ? 'bg-emerald-500' : 'bg-slate-300'
                              }`}
                            >
                              <span
                                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition ${
                                  row.is_open ? 'translate-x-5' : 'translate-x-1'
                                }`}
                              />
                            </button>
                            <span className={`font-medium ${row.is_open ? 'text-emerald-700' : 'text-slate-400'}`}>
                              {row.is_open ? 'Open' : 'Closed'}
                            </span>
                          </div>
                        </td>
                        <td className="px-2 py-2.5 whitespace-nowrap">
                          <select
                            value={row.start_time}
                            disabled={!row.is_open}
                            onChange={(e) => updateAvailabilityDay(row.day_of_week, { start_time: e.target.value })}
                            aria-label={`${dayName} start time`}
                            className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white text-xs tabular-nums focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none disabled:bg-slate-100 disabled:text-slate-400"
                          >
                            {AVAILABILITY_TIME_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2 py-2.5 whitespace-nowrap">
                          <select
                            value={row.end_time}
                            disabled={!row.is_open}
                            onChange={(e) => updateAvailabilityDay(row.day_of_week, { end_time: e.target.value })}
                            aria-label={`${dayName} end time`}
                            className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white text-xs tabular-nums focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none disabled:bg-slate-100 disabled:text-slate-400"
                          >
                            {AVAILABILITY_TIME_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2 py-2.5 whitespace-nowrap">
                          <select
                            value={BUFFER_PRESETS.includes(row.buffer_minutes) ? row.buffer_minutes : 0}
                            disabled={!row.is_open}
                            onChange={(e) => updateAvailabilityDay(row.day_of_week, { buffer_minutes: Number(e.target.value) })}
                            aria-label={`${dayName} buffer minutes`}
                            className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white text-xs tabular-nums focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none disabled:bg-slate-100 disabled:text-slate-400"
                          >
                            {BUFFER_PRESETS.map((b) => (
                              <option key={b} value={b}>{b} min</option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2 py-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min={0}
                              max={720}
                              value={row.min_notice_hours}
                              disabled={!row.is_open}
                              onChange={(e) =>
                                updateAvailabilityDay(row.day_of_week, {
                                  min_notice_hours: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              aria-label={`${dayName} minimum notice hours`}
                              className="w-14 px-2 py-1.5 border border-slate-300 rounded-lg bg-white text-xs tabular-nums focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none disabled:bg-slate-100 disabled:text-slate-400"
                            />
                            <span className="text-slate-400">hrs</span>
                          </div>
                        </td>
                        <td className="px-2 py-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min={1}
                              max={730}
                              value={row.max_advance_days}
                              disabled={!row.is_open}
                              onChange={(e) =>
                                updateAvailabilityDay(row.day_of_week, {
                                  max_advance_days: Math.max(1, Number(e.target.value) || 60),
                                })
                              }
                              aria-label={`${dayName} max booking window days`}
                              className="w-16 px-2 py-1.5 border border-slate-300 rounded-lg bg-white text-xs tabular-nums focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none disabled:bg-slate-100 disabled:text-slate-400"
                            />
                            <span className="text-slate-400">days</span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
