import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  publicManageAppointment,
  getPublicBusySlots,
  notifyPublicBooking,
  PublicManageLookupResult,
  PublicBusySlot,
} from '@/lib/store';
import {
  MONTH_NAMES,
  DAY_NAMES_SHORT,
  formatDateMMDDYYYY,
  formatTime12,
  getDaysInMonth,
  getFirstDayOfMonth,
} from '@/lib/dateUtils';
import {
  DEFAULT_OFFICE_PHONE,
  formatPublicCompanyAddress,
  getCompanyBookingPath,
  computeAvailableSlots,
  getEffectiveAvailabilityForDay,
  getMaxAdvanceDays,
  getZonedNowParts,
} from '@/lib/bookingUtils';
import {
  MapPin,
  Phone,
  CalendarClock,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  AlertCircle,
  Loader2,
  XCircle,
  ArrowRight,
  Clock,
} from 'lucide-react';

interface PublicManagePageProps {
  token: string;
  isEmbed: boolean;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function addDaysISO(baseISO: string, offset: number): string {
  const [y, m, d] = baseISO.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offset));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function PublicManagePage({ token, isEmbed }: PublicManagePageProps) {
  const [lookup, setLookup] = useState<PublicManageLookupResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');
  const [logoError, setLogoError] = useState(false);

  // Reschedule state
  const [mode, setMode] = useState<'overview' | 'reschedule' | 'cancel_confirm'>('overview');
  const [calendarMonth, setCalendarMonth] = useState<{ year: number; month: number }>(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [newDate, setNewDate] = useState('');
  const [busySlots, setBusySlots] = useState<PublicBusySlot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [slotsError, setSlotsError] = useState('');
  const [newStartTime, setNewStartTime] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadAppointment = useCallback(async () => {
    if (!token || !UUID_REGEX.test(token)) {
      setLoading(false);
      setError('Invalid or missing appointment management token.');
      return;
    }

    setLoading(true);
    setError('');
    try {
      const data = await publicManageAppointment({
        manageToken: token,
        action: 'get',
      });
      const res = data as PublicManageLookupResult;
      if (!res.found || !res.appointment) {
        setLookup(null);
        setError('Appointment not found. Please check your confirmation link or contact our office.');
        return;
      }
      setLookup(res);
      const tz = res.business_timezone || 'America/New_York';
      const zonedNow = getZonedNowParts(tz);
      const initialDate =
        res.appointment.appointment_date >= zonedNow.dateISO
          ? res.appointment.appointment_date
          : zonedNow.dateISO;
      setNewDate(initialDate);
      const [y, m] = initialDate.split('-').map(Number);
      setCalendarMonth({ year: y, month: m - 1 });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load appointment details.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadAppointment();
  }, [loadAppointment]);

  const appt = lookup?.appointment || null;
  const company = lookup?.company || appt?.company_snapshot || null;
  const availability = useMemo(() => lookup?.availability || [], [lookup]);
  const businessTimezone = lookup?.business_timezone || 'America/New_York';

  const fetchBusySlotsForDate = useCallback(
    async (compId: string, dateISO: string, excludeApptId: string) => {
      if (!compId || !dateISO) return;
      setLoadingSlots(true);
      setSlotsError('');
      try {
        const busy = await getPublicBusySlots(compId, dateISO, excludeApptId);
        setBusySlots(busy);
      } catch (err) {
        setSlotsError(err instanceof Error ? err.message : 'Unable to load available time slots.');
        setBusySlots([]);
      } finally {
        setLoadingSlots(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (mode === 'reschedule' && company?.id && newDate && appt?.id) {
      setNewStartTime('');
      fetchBusySlotsForDate(company.id, newDate, appt.id);
    }
  }, [mode, company?.id, newDate, appt?.id, fetchBusySlotsForDate]);

  const zonedToday = useMemo(() => getZonedNowParts(businessTimezone), [businessTimezone]);
  const maxAdvanceDays = useMemo(() => getMaxAdvanceDays(availability), [availability]);
  const maxAllowedDateISO = useMemo(
    () => addDaysISO(zonedToday.dateISO, maxAdvanceDays),
    [zonedToday.dateISO, maxAdvanceDays],
  );

  const slotResult = useMemo(() => {
    if (!newDate || !appt) {
      return { isOpen: false, reason: 'Select a date to view open slots.', slots: [] };
    }
    return computeAvailableSlots({
      dateISO: newDate,
      durationMinutes: appt.duration_minutes || 30,
      availabilityRows: availability,
      busySlots,
      businessTimezone,
    });
  }, [newDate, appt, availability, busySlots, businessTimezone]);

  const calendarDays = useMemo(() => {
    const { year, month } = calendarMonth;
    const daysInMonth = getDaysInMonth(year, month);
    const firstDow = getFirstDayOfMonth(year, month);
    const cells: Array<{ dateISO: string; dayNum: number } | null> = [];
    for (let i = 0; i < firstDow; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ dateISO: iso, dayNum: d });
    }
    return cells;
  }, [calendarMonth]);

  const canGoPrevMonth = useMemo(() => {
    const [ty, tm] = zonedToday.dateISO.split('-').map(Number);
    return calendarMonth.year > ty || (calendarMonth.year === ty && calendarMonth.month > tm - 1);
  }, [calendarMonth, zonedToday.dateISO]);

  const canGoNextMonth = useMemo(() => {
    const [my, mm] = maxAllowedDateISO.split('-').map(Number);
    return calendarMonth.year < my || (calendarMonth.year === my && calendarMonth.month < mm - 1);
  }, [calendarMonth, maxAllowedDateISO]);

  function shiftMonth(delta: number) {
    setCalendarMonth((prev) => {
      const dt = new Date(prev.year, prev.month + delta, 1);
      return { year: dt.getFullYear(), month: dt.getMonth() };
    });
  }

  async function handleConfirmReschedule() {
    if (!newDate || !newStartTime || !appt) return;
    setSubmitting(true);
    setError('');
    setActionSuccess('');
    try {
      await publicManageAppointment({
        manageToken: token,
        action: 'reschedule',
        newDate,
        newStartTime,
      });
      const notifyRes = await notifyPublicBooking(token, 'rescheduled');
      await loadAppointment();
      setMode('overview');
      setNewStartTime('');
      setActionSuccess(
        notifyRes.clientEmailSent
          ? `Your appointment has been rescheduled to ${formatDateMMDDYYYY(newDate)} at ${formatTime12(newStartTime)}. A confirmation email has been sent.`
          : `Your appointment has been rescheduled to ${formatDateMMDDYYYY(newDate)} at ${formatTime12(newStartTime)}. Please save this link for your records (confirmation email could not be sent right now).`,
      );
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Unable to reschedule appointment.';
      const cleanMsg = rawMsg.replace(/^SLOT_UNAVAILABLE:\s*/i, '').trim() || rawMsg;
      setError(cleanMsg);
      if (/SLOT_UNAVAILABLE|already booked|just booked|no longer available/i.test(rawMsg)) {
        setNewStartTime('');
      }
      if (company?.id && newDate && appt?.id) {
        fetchBusySlotsForDate(company.id, newDate, appt.id);
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmCancel() {
    setSubmitting(true);
    setError('');
    setActionSuccess('');
    try {
      await publicManageAppointment({
        manageToken: token,
        action: 'cancel',
      });
      const notifyRes = await notifyPublicBooking(token, 'cancelled');
      await loadAppointment();
      setMode('overview');
      setActionSuccess(
        notifyRes.officeAlertSent || notifyRes.staffWhatsappSent
          ? 'Your appointment has been cancelled. Our office has been notified.'
          : 'Your appointment has been cancelled.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel appointment.');
    } finally {
      setSubmitting(false);
    }
  }

  const companyName = company?.name || 'Our Office';
  const officeAddress = formatPublicCompanyAddress(company);
  const officePhone = company?.phone?.trim() || DEFAULT_OFFICE_PHONE;
  const isSmarterFuture = companyName.toLowerCase().includes('smarter future');
  const logoSrc = !isSmarterFuture ? '/email-assets/stress-free-taxes-logo.png' : '';
  const newBookingHref = `${getCompanyBookingPath(companyName)}${isEmbed ? '?embed=1' : ''}`;

  const outerWrapperClass = isEmbed
    ? 'bg-white text-slate-800 p-3 sm:p-5'
    : 'min-h-screen bg-gradient-to-b from-sky-50 via-white to-emerald-50/40 text-slate-800 py-6 sm:py-10 px-3 sm:px-6';

  if (loading) {
    return (
      <div className={outerWrapperClass}>
        <div className="max-w-2xl mx-auto bg-white border border-sky-200 rounded-2xl shadow-sm p-12 flex flex-col items-center justify-center gap-3 text-slate-500">
          <Loader2 className="w-7 h-7 animate-spin text-teal-600" />
          <p className="text-sm font-medium">Loading your appointment details...</p>
        </div>
      </div>
    );
  }

  if (!lookup || !appt) {
    return (
      <div className={outerWrapperClass}>
        <div className="max-w-xl mx-auto bg-white border border-red-200 rounded-2xl shadow-sm p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-slate-900">Appointment Not Found</h1>
          <p className="text-sm text-slate-600">
            {error || 'We could not locate this appointment.'}
          </p>
          <p className="text-sm text-slate-600">
            Please call us at{' '}
            <a href={`tel:${DEFAULT_OFFICE_PHONE.replace(/\D/g, '')}`} className="font-semibold text-teal-700 underline tabular-nums">
              {DEFAULT_OFFICE_PHONE}
            </a>{' '}
            for assistance.
          </p>
        </div>
      </div>
    );
  }

  const isCancelled = appt.status.toLowerCase() === 'cancelled';

  return (
    <div className={outerWrapperClass}>
      <div className="max-w-3xl mx-auto space-y-5">
        {/* Strictly Single-Company Header */}
        <header className="bg-white border border-sky-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="h-1.5 bg-gradient-to-r from-teal-600 via-sky-500 to-emerald-500" />
          <div className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              {logoSrc && !logoError ? (
                <img
                  src={logoSrc}
                  alt={companyName}
                  onError={() => setLogoError(true)}
                  className="h-12 w-12 object-contain rounded-xl border border-slate-100 bg-white p-1 shrink-0"
                />
              ) : (
                <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-teal-600 to-sky-600 text-white font-bold text-base flex items-center justify-center shrink-0">
                  {isSmarterFuture ? 'SF' : 'SFT'}
                </div>
              )}
              <div>
                <h1 className="text-lg sm:text-xl font-bold text-slate-900">{companyName}</h1>
                <p className="text-xs sm:text-sm text-slate-600 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                    {officeAddress}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <a
                    href={`tel:${officePhone.replace(/\D/g, '')}`}
                    className="inline-flex items-center gap-1 font-medium text-teal-700 hover:text-teal-800 tabular-nums"
                  >
                    <Phone className="w-3.5 h-3.5 shrink-0" />
                    {officePhone}
                  </a>
                </p>
              </div>
            </div>
            <div className="text-left sm:text-right shrink-0">
              <div className="text-xs font-semibold uppercase tracking-wider text-teal-700">
                Manage Appointment
              </div>
              <div className="text-xs text-slate-500 mt-0.5">Eastern Time (ET)</div>
            </div>
          </div>
        </header>

        {actionSuccess && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl px-4 py-3 text-sm flex items-start gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <span>{actionSuccess}</span>
          </div>
        )}

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-800 rounded-xl px-4 py-3 text-sm flex items-start gap-2.5">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Current Appointment Card */}
        <section className="bg-white border border-sky-200 rounded-2xl shadow-sm p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-100">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Client: {appt.client_name}
              </div>
              <h2 className="text-lg font-bold text-slate-900 mt-0.5">
                {appt.title || appt.appointment_type}
              </h2>
            </div>
            <div
              className={`text-sm font-bold ${
                isCancelled
                  ? 'text-red-700'
                  : appt.status.toLowerCase() === 'rescheduled'
                    ? 'text-sky-700'
                    : 'text-emerald-700'
              }`}
            >
              Status: {appt.status}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-sky-50/50 border border-sky-200/80 rounded-xl p-4">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Date</div>
              <div className="text-sm font-bold text-slate-900 mt-0.5 tabular-nums">
                {formatDateMMDDYYYY(appt.appointment_date)}
              </div>
            </div>
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Time</div>
              <div className="text-sm font-bold text-slate-900 mt-0.5 tabular-nums flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-teal-600 shrink-0" />
                {formatTime12(appt.start_time)} – {formatTime12(appt.end_time)}
              </div>
            </div>
            <div className="sm:col-span-2">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Meeting Format</div>
              <div className="text-sm font-semibold text-slate-900 mt-0.5 flex items-center gap-1.5">
                {appt.meeting_type === 'phone' ? (
                  <>
                    <Phone className="w-4 h-4 text-sky-600 shrink-0" />
                    Phone Call (We will call you at your scheduled time)
                  </>
                ) : (
                  <>
                    <MapPin className="w-4 h-4 text-emerald-600 shrink-0" />
                    In-Person · {officeAddress}
                  </>
                )}
              </div>
            </div>
          </div>

          {!lookup.can_self_manage ? (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2">
              <div className="text-sm font-semibold text-amber-950">
                {isCancelled ? 'This appointment has been cancelled' : 'Online Changes Unavailable'}
              </div>
              <p className="text-xs sm:text-sm text-amber-900">
                {lookup.cutoff_reason ||
                  `Self-service changes are closed within ${lookup.min_notice_hours} hours of your appointment. Please call our office at ${officePhone}.`}
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <a
                  href={`tel:${officePhone.replace(/\D/g, '')}`}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white text-xs sm:text-sm font-semibold rounded-lg transition tabular-nums"
                >
                  <Phone className="w-4 h-4" />
                  Call {officePhone}
                </a>
                {isCancelled && (
                  <a
                    href={newBookingHref}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs sm:text-sm font-semibold rounded-lg transition"
                  >
                    Book New Appointment
                    <ArrowRight className="w-4 h-4" />
                  </a>
                )}
              </div>
            </div>
          ) : (
            mode === 'overview' && (
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setActionSuccess('');
                    setMode('reschedule');
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold rounded-xl transition shadow-sm min-h-[44px]"
                >
                  <CalendarClock className="w-4 h-4" />
                  Reschedule Appointment
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setActionSuccess('');
                    setMode('cancel_confirm');
                  }}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 bg-white border border-red-300 text-red-700 hover:bg-red-50 text-sm font-semibold rounded-xl transition min-h-[44px]"
                >
                  <XCircle className="w-4 h-4" />
                  Cancel Appointment
                </button>
              </div>
            )
          )}
        </section>

        {/* Inline Cancel Confirmation */}
        {mode === 'cancel_confirm' && lookup.can_self_manage && (
          <section className="bg-white border border-red-200 rounded-2xl shadow-sm p-5 sm:p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Confirm Cancellation</h3>
            <p className="text-sm text-slate-600">
              Are you sure you want to cancel your{' '}
              <span className="font-semibold text-slate-800">{appt.title || appt.appointment_type}</span> on{' '}
              <span className="font-semibold text-slate-800 tabular-nums">
                {formatDateMMDDYYYY(appt.appointment_date)} at {formatTime12(appt.start_time)}
              </span>
              ? This time slot will be released immediately.
            </p>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <button
                type="button"
                disabled={submitting}
                onClick={handleConfirmCancel}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white text-sm font-semibold rounded-xl transition disabled:opacity-50 min-h-[44px]"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <XCircle className="w-4 h-4" />}
                {submitting ? 'Cancelling...' : 'Yes, Cancel Appointment'}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setMode('overview')}
                className="inline-flex items-center justify-center px-4 py-2.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-semibold rounded-xl transition min-h-[44px]"
              >
                Keep Appointment
              </button>
            </div>
          </section>
        )}

        {/* Reschedule Date & Time Picker */}
        {mode === 'reschedule' && lookup.can_self_manage && (
          <section className="bg-white border border-teal-200 rounded-2xl shadow-sm p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-teal-950 flex items-center gap-2">
                <CalendarDays className="w-5 h-5 text-teal-600" />
                Pick a New Date &amp; Time
              </h3>
              <button
                type="button"
                onClick={() => setMode('overview')}
                className="text-xs font-semibold text-slate-500 hover:text-slate-700 px-2.5 py-1 rounded-lg hover:bg-slate-100"
              >
                Close
              </button>
            </div>

            <div className="border border-slate-200 rounded-xl p-3 sm:p-4 bg-sky-50/25">
              <div className="flex items-center justify-between mb-3">
                <button
                  type="button"
                  disabled={!canGoPrevMonth}
                  onClick={() => shiftMonth(-1)}
                  className="p-2 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-sky-50 disabled:opacity-35 transition"
                  aria-label="Previous month"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-sm sm:text-base font-bold text-slate-900">
                  {MONTH_NAMES[calendarMonth.month]} {calendarMonth.year}
                </span>
                <button
                  type="button"
                  disabled={!canGoNextMonth}
                  onClick={() => shiftMonth(1)}
                  className="p-2 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-sky-50 disabled:opacity-35 transition"
                  aria-label="Next month"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-7 gap-1 text-center mb-1">
                {DAY_NAMES_SHORT.map((d) => (
                  <div key={d} className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 py-1">
                    {d}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1">
                {calendarDays.map((cell, idx) => {
                  if (!cell) return <div key={`empty-${idx}`} className="h-10" />;
                  const rule = getEffectiveAvailabilityForDay(cell.dateISO, availability);
                  const isPast = cell.dateISO < zonedToday.dateISO;
                  const isBeyond = cell.dateISO > maxAllowedDateISO;
                  const disabled = isPast || isBeyond || !rule.is_open;
                  const isSelected = cell.dateISO === newDate;

                  return (
                    <button
                      key={cell.dateISO}
                      type="button"
                      disabled={disabled}
                      onClick={() => setNewDate(cell.dateISO)}
                      className={`h-11 rounded-xl text-sm font-semibold tabular-nums transition flex items-center justify-center ${
                        isSelected
                          ? 'bg-teal-600 text-white shadow-sm'
                          : disabled
                            ? 'text-slate-300 bg-transparent cursor-not-allowed'
                            : 'bg-white text-slate-700 border border-slate-200/80 hover:border-teal-400 hover:bg-teal-50/60'
                      }`}
                    >
                      {cell.dayNum}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-slate-800">
                  Available Times · <span className="text-teal-700 tabular-nums">{formatDateMMDDYYYY(newDate)}</span>
                </h4>
                <span className="text-xs text-slate-500 tabular-nums">{appt.duration_minutes} min session</span>
              </div>

              {loadingSlots ? (
                <div className="py-8 flex items-center justify-center gap-2 text-sm text-slate-500 border border-dashed border-slate-200 rounded-xl">
                  <Loader2 className="w-4 h-4 animate-spin text-teal-600" />
                  Loading open slots...
                </div>
              ) : slotsError ? (
                <div className="py-4 px-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl">
                  {slotsError}
                </div>
              ) : slotResult.slots.length === 0 ? (
                <div className="py-6 px-4 text-center text-sm text-slate-600 bg-slate-50 border border-dashed border-slate-200 rounded-xl">
                  {slotResult.reason || 'No open slots on this date.'}
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                  {slotResult.slots.map((slot) => {
                    const active = newStartTime === slot.startTime24;
                    return (
                      <button
                        key={slot.startTime24}
                        type="button"
                        onClick={() => setNewStartTime(slot.startTime24)}
                        className={`px-3 py-2.5 rounded-xl text-sm font-semibold tabular-nums border transition min-h-[44px] ${
                          active
                            ? 'bg-teal-600 text-white border-teal-600 shadow-sm'
                            : 'bg-white text-slate-800 border-slate-200 hover:border-teal-400 hover:bg-teal-50/60'
                        }`}
                      >
                        {slot.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-3 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setMode('overview')}
                className="px-4 py-2.5 text-sm font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl transition min-h-[44px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting || !newStartTime}
                onClick={handleConfirmReschedule}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold rounded-xl transition shadow-sm disabled:opacity-50 min-h-[44px]"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                {submitting ? 'Updating...' : 'Confirm New Time'}
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
