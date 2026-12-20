import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  getPublicBookingContext,
  getPublicBusySlots,
  publicBookAppointment,
  notifyPublicBooking,
  PublicBookingContext,
  PublicBusySlot,
  PublicBookResult,
  PublicBookingNotifyResult,
} from '@/lib/store';
import { BookingService } from '@/types';
import {
  MONTH_NAMES,
  DAY_NAMES_SHORT,
  formatDateISO,
  formatDateMMDDYYYY,
  formatTime12,
  formatPhoneNumber,
  isValidPhoneNumber,
  isDummyPhoneNumber,
  isValidEmail,
  getDaysInMonth,
  getFirstDayOfMonth,
} from '@/lib/dateUtils';
import {
  DEFAULT_OFFICE_PHONE,
  formatPublicCompanyAddress,
  computeAvailableSlots,
  getEffectiveAvailabilityForDay,
  getMaxAdvanceDays,
  getZonedNowParts,
} from '@/lib/bookingUtils';
import {
  MapPin,
  Phone,
  Clock,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  AlertCircle,
  Loader2,
  CalendarClock,
  User,
  Mail,
  FileText,
  ArrowRight,
} from 'lucide-react';

interface PublicBookingPageProps {
  companySlug: 'stress-free-taxes' | 'smarter-future';
  invalidSlug: boolean;
  isEmbed: boolean;
}

function addDaysISO(baseISO: string, offset: number): string {
  const [y, m, d] = baseISO.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offset));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function PublicBookingPage({
  companySlug,
  invalidSlug,
  isEmbed,
}: PublicBookingPageProps) {
  const [context, setContext] = useState<PublicBookingContext | null>(null);
  const [loadingContext, setLoadingContext] = useState(true);
  const [contextError, setContextError] = useState('');

  const [selectedServiceId, setSelectedServiceId] = useState<string>('');
  const [meetingType, setMeetingType] = useState<'in_person' | 'phone'>('in_person');

  const [calendarMonth, setCalendarMonth] = useState<{ year: number; month: number }>(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [busySlots, setBusySlots] = useState<PublicBusySlot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [slotsError, setSlotsError] = useState('');
  const [selectedStartTime, setSelectedStartTime] = useState<string>('');

  // Client fields
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState(''); // Honeypot

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [confirmedBooking, setConfirmedBooking] = useState<PublicBookResult | null>(null);
  const [notifyResult, setNotifyResult] = useState<PublicBookingNotifyResult | null>(null);
  const [logoError, setLogoError] = useState(false);

  const formOpenedAtRef = useRef<number>(Date.now());

  const loadContext = useCallback(async () => {
    if (invalidSlug) {
      setLoadingContext(false);
      setContextError('This booking link is not valid. Please verify the URL with our office.');
      return;
    }

    setLoadingContext(true);
    setContextError('');
    try {
      const data = await getPublicBookingContext(companySlug);
      if (!data.found || !data.company) {
        setContext(null);
        setContextError(data.error || 'Booking is currently unavailable for this office.');
        return;
      }
      setContext(data);
      const firstSvc = data.services[0];
      if (firstSvc) {
        setSelectedServiceId(firstSvc.id);
        setMeetingType(firstSvc.allowed_format === 'phone' ? 'phone' : 'in_person');
      }

      const tz = data.business_timezone || 'America/New_York';
      const zonedNow = getZonedNowParts(tz);
      const maxDays = getMaxAdvanceDays(data.availability);
      let defaultDate = zonedNow.dateISO;
      for (let i = 0; i <= Math.min(maxDays, 30); i++) {
        const candidate = addDaysISO(zonedNow.dateISO, i);
        const rule = getEffectiveAvailabilityForDay(candidate, data.availability);
        if (rule.is_open) {
          defaultDate = candidate;
          break;
        }
      }
      setSelectedDate(defaultDate);
      const [dy, dm] = defaultDate.split('-').map(Number);
      setCalendarMonth({ year: dy, month: dm - 1 });
    } catch (err) {
      setContextError(err instanceof Error ? err.message : 'Unable to load booking page.');
    } finally {
      setLoadingContext(false);
    }
  }, [companySlug, invalidSlug]);

  useEffect(() => {
    loadContext();
  }, [loadContext]);

  const company = context?.company || null;
  const services = useMemo(() => context?.services || [], [context]);
  const availability = useMemo(() => context?.availability || [], [context]);
  const businessTimezone = context?.business_timezone || 'America/New_York';

  const selectedService: BookingService | undefined = useMemo(
    () => services.find((s) => s.id === selectedServiceId) || services[0],
    [services, selectedServiceId],
  );

  // Sync meetingType when selected service changes format restriction
  useEffect(() => {
    if (!selectedService) return;
    if (selectedService.allowed_format === 'in_person' && meetingType !== 'in_person') {
      setMeetingType('in_person');
    } else if (selectedService.allowed_format === 'phone' && meetingType !== 'phone') {
      setMeetingType('phone');
    }
  }, [selectedService, meetingType]);

  // Fetch busy time windows for selectedDate
  const fetchBusySlotsForDate = useCallback(async (compId: string, dateISO: string) => {
    if (!compId || !dateISO) return;
    setLoadingSlots(true);
    setSlotsError('');
    try {
      const busy = await getPublicBusySlots(compId, dateISO);
      setBusySlots(busy);
    } catch (err) {
      setSlotsError(err instanceof Error ? err.message : 'Could not load available time slots.');
      setBusySlots([]);
    } finally {
      setLoadingSlots(false);
    }
  }, []);

  useEffect(() => {
    if (company?.id && selectedDate && !confirmedBooking) {
      setSelectedStartTime('');
      fetchBusySlotsForDate(company.id, selectedDate);
    }
  }, [company?.id, selectedDate, confirmedBooking, fetchBusySlotsForDate]);

  useEffect(() => {
    if (confirmedBooking || !company?.id || !selectedDate) return;
    const refreshOnFocus = () => {
      if (document.visibilityState === 'visible') {
        fetchBusySlotsForDate(company.id, selectedDate);
      }
    };
    window.addEventListener('focus', refreshOnFocus);
    document.addEventListener('visibilitychange', refreshOnFocus);
    return () => {
      window.removeEventListener('focus', refreshOnFocus);
      document.removeEventListener('visibilitychange', refreshOnFocus);
    };
  }, [company?.id, selectedDate, confirmedBooking, fetchBusySlotsForDate]);

  const zonedToday = useMemo(() => getZonedNowParts(businessTimezone), [businessTimezone]);
  const maxAdvanceDays = useMemo(() => getMaxAdvanceDays(availability), [availability]);
  const maxAllowedDateISO = useMemo(
    () => addDaysISO(zonedToday.dateISO, maxAdvanceDays),
    [zonedToday.dateISO, maxAdvanceDays],
  );

  const slotResult = useMemo(() => {
    if (!selectedDate || !selectedService) {
      return { isOpen: false, reason: 'Select a service and date to view available times.', slots: [] };
    }
    return computeAvailableSlots({
      dateISO: selectedDate,
      durationMinutes: selectedService.duration_minutes,
      availabilityRows: availability,
      busySlots,
      businessTimezone,
    });
  }, [selectedDate, selectedService, availability, busySlots, businessTimezone]);

  useEffect(() => {
    if (!selectedStartTime || loadingSlots) return;
    const stillOpen = slotResult.slots.some((s) => s.startTime24 === selectedStartTime);
    if (!stillOpen) {
      setSelectedStartTime('');
    }
  }, [selectedStartTime, slotResult.slots, loadingSlots]);

  const anyInPersonService = useMemo(
    () => services.some((s) => s.allowed_format === 'in_person' || s.allowed_format === 'both'),
    [services],
  );
  const anyPhoneService = useMemo(
    () => services.some((s) => s.allowed_format === 'phone' || s.allowed_format === 'both'),
    [services],
  );

  function handleFormatCardSelect(target: 'in_person' | 'phone') {
    if (target === 'in_person' && !anyInPersonService) return;
    if (target === 'phone' && !anyPhoneService) return;

    setMeetingType(target);
    if (
      selectedService &&
      selectedService.allowed_format !== 'both' &&
      selectedService.allowed_format !== target
    ) {
      const compatible = services.find(
        (s) => s.allowed_format === 'both' || s.allowed_format === target,
      );
      if (compatible) {
        setSelectedServiceId(compatible.id);
        setSelectedStartTime('');
      }
    }
  }

  function handleServiceSelect(svc: BookingService) {
    setSelectedServiceId(svc.id);
    setSelectedStartTime('');
    if (svc.allowed_format === 'in_person') setMeetingType('in_person');
    else if (svc.allowed_format === 'phone') setMeetingType('phone');
  }

  // Calendar grid dates for current calendarMonth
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

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!company || !selectedService) return;
    setSubmitError('');

    if (!selectedDate || !selectedStartTime) {
      setSubmitError('Please select a date and time slot.');
      return;
    }
    const cleanName = clientName.trim();
    if (cleanName.length < 2) {
      setSubmitError('Please enter your full name.');
      return;
    }
    const formattedPhone = formatPhoneNumber(clientPhone);
    if (!isValidPhoneNumber(formattedPhone) || isDummyPhoneNumber(formattedPhone)) {
      setSubmitError('Please enter a valid 10-digit US phone number.');
      return;
    }
    const cleanEmail = clientEmail.trim().toLowerCase();
    if (!cleanEmail || !isValidEmail(cleanEmail)) {
      setSubmitError('Please enter a valid email address so we can send your confirmation link.');
      return;
    }

    setSubmitting(true);
    try {
      const elapsedSeconds = Math.max(0, (Date.now() - formOpenedAtRef.current) / 1000);
      const res = await publicBookAppointment({
        companyId: company.id,
        serviceId: selectedService.id,
        meetingType,
        appointmentDate: selectedDate,
        startTime: selectedStartTime,
        clientName: cleanName,
        clientPhone: formattedPhone,
        clientEmail: cleanEmail,
        notes: notes.trim(),
        websiteUrl,
        elapsedSeconds,
      });

      const notifyRes = await notifyPublicBooking(res.manage_token, 'booked');
      setNotifyResult(notifyRes);
      setConfirmedBooking(res);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Unable to confirm booking. Please try again.';
      const cleanMsg = rawMsg.replace(/^SLOT_UNAVAILABLE:\s*/i, '').trim() || rawMsg;
      setSubmitError(cleanMsg);
      if (/SLOT_UNAVAILABLE|already booked|just booked|no longer available/i.test(rawMsg)) {
        setSelectedStartTime('');
      }
      if (company?.id && selectedDate) {
        fetchBusySlotsForDate(company.id, selectedDate);
      }
    } finally {
      setSubmitting(false);
    }
  }

  function handleResetForNewBooking() {
    setConfirmedBooking(null);
    setNotifyResult(null);
    setSelectedStartTime('');
    setNotes('');
    setSubmitError('');
    formOpenedAtRef.current = Date.now();
    if (company?.id && selectedDate) {
      fetchBusySlotsForDate(company.id, selectedDate);
    }
  }

  const officeAddress = formatPublicCompanyAddress(company);
  const officePhone = company?.phone?.trim() || DEFAULT_OFFICE_PHONE;
  const isSmarterFuture = companySlug === 'smarter-future' || (company?.name || '').toLowerCase().includes('smarter future');
  const logoSrc = !isSmarterFuture ? '/email-assets/stress-free-taxes-logo.png' : '';

  const outerWrapperClass = isEmbed
    ? 'bg-white text-slate-800 p-3 sm:p-5'
    : 'min-h-screen bg-gradient-to-b from-sky-50 via-white to-emerald-50/40 text-slate-800 py-6 sm:py-10 px-3 sm:px-6';

  if (loadingContext) {
    return (
      <div className={outerWrapperClass}>
        <div className="max-w-4xl mx-auto bg-white border border-sky-200 rounded-2xl shadow-sm p-12 flex flex-col items-center justify-center gap-3 text-slate-500">
          <Loader2 className="w-7 h-7 animate-spin text-teal-600" />
          <p className="text-sm font-medium">Loading appointment availability...</p>
        </div>
      </div>
    );
  }

  if (contextError || !company) {
    return (
      <div className={outerWrapperClass}>
        <div className="max-w-xl mx-auto bg-white border border-red-200 rounded-2xl shadow-sm p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-slate-900">Booking Unavailable</h1>
          <p className="text-sm text-slate-600">
            {contextError || 'Online booking is currently unavailable.'}
          </p>
          <p className="text-sm text-slate-600">
            Need help? Call us at{' '}
            <a href={`tel:${DEFAULT_OFFICE_PHONE.replace(/\D/g, '')}`} className="font-semibold text-teal-700 underline tabular-nums">
              {DEFAULT_OFFICE_PHONE}
            </a>
            .
          </p>
        </div>
      </div>
    );
  }

  const manageUrl = confirmedBooking
    ? `/book/manage?token=${encodeURIComponent(confirmedBooking.manage_token)}${isEmbed ? '&embed=1' : ''}`
    : '';

  return (
    <div className={outerWrapperClass}>
      <div className="max-w-5xl mx-auto space-y-5">
        {/* Strictly Single-Company Header (no company switcher) */}
        <header className="bg-white border border-sky-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="h-1.5 bg-gradient-to-r from-teal-600 via-sky-500 to-emerald-500" />
          <div className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              {logoSrc && !logoError ? (
                <img
                  src={logoSrc}
                  alt={company.name}
                  onError={() => setLogoError(true)}
                  className="h-12 w-12 sm:h-14 sm:w-14 object-contain rounded-xl border border-slate-100 bg-white p-1 shrink-0"
                />
              ) : (
                <div className="h-12 w-12 sm:h-14 sm:w-14 rounded-xl bg-gradient-to-br from-teal-600 to-sky-600 text-white font-bold text-lg flex items-center justify-center shrink-0 shadow-sm">
                  {isSmarterFuture ? 'SF' : 'SFT'}
                </div>
              )}
              <div>
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                  {company.name}
                </h1>
                <p className="text-xs sm:text-sm text-slate-600 mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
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
                Online Appointment Booking
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                All times in Eastern Time (ET)
              </div>
            </div>
          </div>
        </header>

        {confirmedBooking ? (
          <section className="bg-white border border-emerald-200 rounded-2xl shadow-sm p-6 sm:p-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center gap-4 pb-5 border-b border-slate-100">
              <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <div>
                <h2 className="text-xl font-bold text-slate-900">Appointment Confirmed</h2>
                {notifyResult?.clientEmailSent ? (
                  <p className="text-sm text-slate-600 mt-0.5">
                    A confirmation email with your reschedule and cancel link has been sent to{' '}
                    <span className="font-semibold text-slate-800">{clientEmail}</span>.
                  </p>
                ) : (
                  <p className="text-sm text-amber-800 mt-0.5">
                    Your appointment is confirmed, but we could not send a confirmation email to{' '}
                    <span className="font-semibold text-amber-950">{clientEmail}</span> right now.
                    Please save or bookmark the reschedule/cancel link below.
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-sky-50/60 border border-sky-200 rounded-xl p-5">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Service</div>
                <div className="text-sm font-semibold text-slate-900 mt-0.5">{confirmedBooking.title || confirmedBooking.appointment_type}</div>
              </div>
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Meeting Format</div>
                <div className="text-sm font-semibold text-slate-900 mt-0.5 flex items-center gap-1.5">
                  {confirmedBooking.meeting_type === 'phone' ? (
                    <>
                      <Phone className="w-4 h-4 text-sky-600 shrink-0" />
                      Phone Call
                    </>
                  ) : (
                    <>
                      <MapPin className="w-4 h-4 text-emerald-600 shrink-0" />
                      In-Person · {officeAddress}
                    </>
                  )}
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Date</div>
                <div className="text-sm font-semibold text-slate-900 mt-0.5 tabular-nums">
                  {formatDateMMDDYYYY(confirmedBooking.appointment_date)}
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Time</div>
                <div className="text-sm font-semibold text-slate-900 mt-0.5 tabular-nums">
                  {formatTime12(confirmedBooking.start_time)} – {formatTime12(confirmedBooking.end_time)}
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2">
              <a
                href={manageUrl}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold rounded-xl transition shadow-sm min-h-[44px]"
              >
                <CalendarClock className="w-4 h-4" />
                Reschedule or Cancel Appointment
                <ArrowRight className="w-4 h-4" />
              </a>
              <button
                type="button"
                onClick={handleResetForNewBooking}
                className="inline-flex items-center justify-center px-4 py-3 text-sm font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl transition min-h-[44px]"
              >
                Book Another Appointment
              </button>
            </div>
          </section>
        ) : services.length === 0 ? (
          <section className="bg-white border border-slate-200 rounded-2xl shadow-sm p-8 text-center space-y-2">
            <h2 className="text-base font-semibold text-slate-900">No Active Services Available</h2>
            <p className="text-sm text-slate-600">
              Please call {company.name} at{' '}
              <a href={`tel:${officePhone.replace(/\D/g, '')}`} className="font-semibold text-teal-700 underline tabular-nums">
                {officePhone}
              </a>{' '}
              to schedule your appointment.
            </p>
          </section>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Step 1: Prominent Meeting Format Selector */}
            <section className="bg-white border border-sky-200 rounded-2xl shadow-sm p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-teal-900 uppercase tracking-wide">
                  1. How would you like to meet?
                </h2>
                {selectedService && selectedService.allowed_format !== 'both' && (
                  <span className="text-xs font-medium text-sky-800">
                    {selectedService.name} is{' '}
                    {selectedService.allowed_format === 'in_person' ? 'In-Person Only' : 'Phone Call Only'}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={!anyInPersonService}
                  onClick={() => handleFormatCardSelect('in_person')}
                  aria-pressed={meetingType === 'in_person'}
                  className={`text-left p-4 rounded-xl border-2 transition min-h-[84px] flex items-start gap-3.5 ${
                    meetingType === 'in_person'
                      ? 'border-emerald-600 bg-emerald-50/70 shadow-sm'
                      : anyInPersonService
                        ? 'border-slate-200 bg-white hover:border-teal-300 hover:bg-sky-50/40'
                        : 'border-slate-100 bg-slate-50 opacity-50 cursor-not-allowed'
                  }`}
                >
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      meetingType === 'in_person'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    }`}
                  >
                    <MapPin className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm sm:text-base font-bold text-slate-900">
                      In-Person Appointment
                    </div>
                    <div className="text-xs sm:text-sm text-slate-600 mt-0.5 leading-snug">
                      {officeAddress}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={!anyPhoneService}
                  onClick={() => handleFormatCardSelect('phone')}
                  aria-pressed={meetingType === 'phone'}
                  className={`text-left p-4 rounded-xl border-2 transition min-h-[84px] flex items-start gap-3.5 ${
                    meetingType === 'phone'
                      ? 'border-sky-600 bg-sky-50/80 shadow-sm'
                      : anyPhoneService
                        ? 'border-slate-200 bg-white hover:border-sky-300 hover:bg-sky-50/40'
                        : 'border-slate-100 bg-slate-50 opacity-50 cursor-not-allowed'
                  }`}
                >
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      meetingType === 'phone'
                        ? 'bg-sky-600 text-white'
                        : 'bg-sky-50 text-sky-700 border border-sky-200'
                    }`}
                  >
                    <Phone className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm sm:text-base font-bold text-slate-900">
                      Phone Call
                    </div>
                    <div className="text-xs sm:text-sm text-slate-600 mt-0.5 leading-snug">
                      We will call you at your scheduled appointment time
                    </div>
                  </div>
                </button>
              </div>
            </section>

            {/* Step 2 & 3: Service + Date & Time Selection */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left Column: Service Selector + Client Info */}
              <div className="lg:col-span-5 space-y-5">
                <section className="bg-white border border-sky-200 rounded-2xl shadow-sm p-4 sm:p-5 space-y-3">
                  <h2 className="text-sm font-bold text-teal-900 uppercase tracking-wide">
                    2. Select Service
                  </h2>
                  <div className="space-y-2">
                    {services.map((svc) => {
                      const active = svc.id === selectedService?.id;
                      return (
                        <button
                          key={svc.id}
                          type="button"
                          onClick={() => handleServiceSelect(svc)}
                          className={`w-full text-left px-3.5 py-3 rounded-xl border transition min-h-[48px] flex items-center justify-between gap-3 ${
                            active
                              ? 'border-teal-600 bg-teal-50/70 shadow-sm'
                              : 'border-slate-200 bg-white hover:border-teal-300 hover:bg-sky-50/30'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className={`text-sm font-semibold truncate ${active ? 'text-teal-950' : 'text-slate-800'}`}>
                              {svc.name}
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <Clock className="w-3 h-3 text-teal-600" />
                                {svc.duration_minutes} min
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>
                                {svc.allowed_format === 'in_person'
                                  ? 'In-Person Only'
                                  : svc.allowed_format === 'phone'
                                    ? 'Phone Call Only'
                                    : 'In-Person or Phone'}
                              </span>
                            </div>
                          </div>
                          <span
                            className={`w-4 h-4 rounded-full border-2 shrink-0 flex items-center justify-center ${
                              active ? 'border-teal-600 bg-teal-600' : 'border-slate-300 bg-white'
                            }`}
                          >
                            {active && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Step 4: Client Details */}
                <section className="bg-white border border-sky-200 rounded-2xl shadow-sm p-4 sm:p-5 space-y-3.5">
                  <h2 className="text-sm font-bold text-teal-900 uppercase tracking-wide">
                    4. Your Contact Details
                  </h2>

                  {/* Bot Honeypot (visually hidden) */}
                  <input
                    type="text"
                    name="website_url"
                    value={websiteUrl}
                    onChange={(e) => setWebsiteUrl(e.target.value)}
                    tabIndex={-1}
                    autoComplete="off"
                    aria-hidden="true"
                    className="sr-only"
                  />

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Full Name *
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        required
                        value={clientName}
                        onChange={(e) => setClientName(e.target.value)}
                        placeholder="Maria Rodriguez"
                        className="w-full pl-9 pr-3 py-2.5 border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none min-h-[44px]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Phone Number *
                    </label>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="tel"
                        required
                        value={clientPhone}
                        onChange={(e) => setClientPhone(formatPhoneNumber(e.target.value))}
                        placeholder="(305) 555-0199"
                        className="w-full pl-9 pr-3 py-2.5 border border-slate-300 rounded-xl text-sm tabular-nums focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none min-h-[44px]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Email Address *
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="email"
                        required
                        value={clientEmail}
                        onChange={(e) => setClientEmail(e.target.value)}
                        placeholder="maria@example.com"
                        className="w-full pl-9 pr-3 py-2.5 border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none min-h-[44px]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Notes (optional)
                    </label>
                    <div className="relative">
                      <FileText className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                      <textarea
                        rows={2}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Any details you want us to know ahead of time..."
                        className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none resize-none"
                      />
                    </div>
                  </div>

                  {submitError && (
                    <div className="text-xs sm:text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      <span>{submitError}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting || !selectedStartTime}
                    className="w-full py-3 px-4 bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold rounded-xl shadow-sm transition flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed min-h-[46px]"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Confirming Appointment...
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        Confirm Appointment
                      </>
                    )}
                  </button>

                  {selectedDate && selectedStartTime && selectedService && (
                    <p className="text-xs text-center text-slate-600 tabular-nums">
                      Selected: <span className="font-semibold text-slate-800">{formatDateMMDDYYYY(selectedDate)}</span> at{' '}
                      <span className="font-semibold text-teal-700">{formatTime12(selectedStartTime)}</span> · {selectedService.duration_minutes} min
                    </p>
                  )}
                </section>
              </div>

              {/* Right Column: Date Picker & Available Time Slots */}
              <div className="lg:col-span-7 bg-white border border-sky-200 rounded-2xl shadow-sm p-4 sm:p-5 space-y-5">
                <h2 className="text-sm font-bold text-teal-900 uppercase tracking-wide flex items-center gap-2">
                  <CalendarDays className="w-4 h-4 text-teal-600" />
                  3. Choose Date &amp; Time
                </h2>

                {/* Month Picker */}
                <div className="border border-slate-200 rounded-xl p-3 sm:p-4 bg-sky-50/25">
                  <div className="flex items-center justify-between mb-3">
                    <button
                      type="button"
                      disabled={!canGoPrevMonth}
                      onClick={() => shiftMonth(-1)}
                      className="p-2 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-sky-50 disabled:opacity-35 disabled:cursor-not-allowed transition min-h-[38px] min-w-[38px] flex items-center justify-center"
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
                      className="p-2 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-sky-50 disabled:opacity-35 disabled:cursor-not-allowed transition min-h-[38px] min-w-[38px] flex items-center justify-center"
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
                      if (!cell) {
                        return <div key={`empty-${idx}`} className="h-10" />;
                      }
                      const rule = getEffectiveAvailabilityForDay(cell.dateISO, availability);
                      const isPast = cell.dateISO < zonedToday.dateISO;
                      const isBeyond = cell.dateISO > maxAllowedDateISO;
                      const disabled = isPast || isBeyond || !rule.is_open;
                      const isSelected = cell.dateISO === selectedDate;
                      const isTodayDate = cell.dateISO === zonedToday.dateISO;

                      return (
                        <button
                          key={cell.dateISO}
                          type="button"
                          disabled={disabled}
                          onClick={() => setSelectedDate(cell.dateISO)}
                          className={`h-11 rounded-xl text-sm font-semibold tabular-nums transition flex items-center justify-center ${
                            isSelected
                              ? 'bg-teal-600 text-white shadow-sm'
                              : disabled
                                ? 'text-slate-300 bg-transparent cursor-not-allowed'
                                : isTodayDate
                                  ? 'bg-sky-100 text-sky-900 border border-sky-300 hover:bg-sky-200'
                                  : 'bg-white text-slate-700 border border-slate-200/80 hover:border-teal-400 hover:bg-teal-50/60'
                          }`}
                        >
                          {cell.dayNum}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Available Time Slots */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-800">
                      Available Times ·{' '}
                      <span className="text-teal-700 tabular-nums">
                        {selectedDate ? formatDateMMDDYYYY(selectedDate) : formatDateMMDDYYYY(formatDateISO(new Date()))}
                      </span>
                    </h3>
                    {selectedService && (
                      <span className="text-xs text-slate-500 tabular-nums">
                        {selectedService.duration_minutes} min session
                      </span>
                    )}
                  </div>

                  {loadingSlots ? (
                    <div className="py-10 flex items-center justify-center gap-2 text-sm text-slate-500 border border-dashed border-slate-200 rounded-xl">
                      <Loader2 className="w-4 h-4 animate-spin text-teal-600" />
                      Checking open time slots...
                    </div>
                  ) : slotsError ? (
                    <div className="py-6 px-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl">
                      {slotsError}
                    </div>
                  ) : slotResult.slots.length === 0 ? (
                    <div className="py-8 px-4 text-center text-sm text-slate-600 bg-slate-50 border border-dashed border-slate-200 rounded-xl">
                      {slotResult.reason || 'No open slots on this date. Please select another day.'}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                      {slotResult.slots.map((slot) => {
                        const active = selectedStartTime === slot.startTime24;
                        return (
                          <button
                            key={slot.startTime24}
                            type="button"
                            onClick={() => setSelectedStartTime(slot.startTime24)}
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
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
