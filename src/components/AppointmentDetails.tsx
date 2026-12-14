import { useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { Appointment, Profile, Company, Customer } from '@/types';
import { formatTime12, formatDateMMDDYYYY, formatRecurrenceLabel, getInitials, isDummyPhoneNumber } from '@/lib/dateUtils';
import { supabase } from '@/lib/supabase';
import { findMatchingCustomer, saveCustomer, searchCustomers, logCalendarSentEmail, linkAppointmentCustomer, normalizeAppointmentStatus, formatAppointmentStatusLabel, deleteRecurringAppointments, cancelRecurringAppointments, updateAppointmentStatus } from '@/lib/store';
import { X, Edit2, Trash2, MapPin, Phone, Mail, Clock, Building, Send, MessageSquare, CheckCircle2, AlertCircle, BookUser, Link2, Loader2, Search, Globe, CalendarClock, Lock, Repeat, XCircle } from 'lucide-react';

interface AppointmentDetailsProps {
  appointment: Appointment;
  profile?: Profile;
  creatorProfile?: Profile;
  company?: Company | null;
  onEdit: () => void;
  onReschedule?: () => void;
  onDelete: () => void;
  onClose: () => void;
  onCustomerLinked?: (customerId: string) => void;
  onSeriesChanged?: () => void;
  onStatusUpdated?: () => void;
}

const STATUS_BADGE: Record<string, string> = {
  scheduled: 'bg-blue-100 text-blue-700',
  completed: 'bg-green-100 text-green-700',
  cancelled: 'bg-red-100 text-red-700',
  'no-show': 'bg-amber-100 text-amber-700',
  'no_show': 'bg-amber-100 text-amber-700',
  'not_shown': 'bg-amber-100 text-amber-700',
  rescheduled: 'bg-purple-100 text-purple-700',
};

export function AppointmentDetails({
  appointment,
  profile,
  creatorProfile,
  company,
  onEdit,
  onReschedule,
  onDelete,
  onClose,
  onCustomerLinked,
  onSeriesChanged,
  onStatusUpdated,
}: AppointmentDetailsProps) {
  const { profile: currentUser } = useAuth();
  const isPersonal = Boolean(appointment.is_personal);
  const recurrenceLabel = formatRecurrenceLabel(appointment.recurrence_rule);
  const isRecurring = Boolean(appointment.recurrence_group_id) || Boolean(recurrenceLabel);
  const isAlreadyCancelled = normalizeAppointmentStatus(appointment.status) === 'cancelled';
  const ownerProfile = profile || creatorProfile || currentUser || undefined;
  const [reminderStatus, setReminderStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [reminderError, setReminderError] = useState('');
  const [smsStatus, setSmsStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [smsError, setSmsError] = useState('');
  const [savingToBook, setSavingToBook] = useState(false);
  const [linkError, setLinkError] = useState('');
  const [linkedCustomerId, setLinkedCustomerId] = useState<string | null>(appointment.customer_id || null);
  const [showLinkSearch, setShowLinkSearch] = useState(false);
  const [linkQuery, setLinkQuery] = useState('');
  const [linkResults, setLinkResults] = useState<Customer[]>([]);
  const [linkLoading, setLinkLoading] = useState(false);
  const [seriesAction, setSeriesAction] = useState<'delete' | 'cancel' | null>(null);
  const [seriesLoading, setSeriesLoading] = useState(false);
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [seriesError, setSeriesError] = useState('');

  async function handleSendReminder() {
    const targetEmail = isPersonal ? (ownerProfile?.email || '') : (appointment.client_email || '');
    if (!targetEmail) {
      setReminderStatus('error');
      setReminderError(isPersonal ? 'No email address found for your profile.' : 'No client email address on file.');
      return;
    }
    setReminderStatus('sending');
    setReminderError('');
    try {
      const { data, error } = await supabase.functions.invoke('send-reminder', {
        method: 'POST',
        body: JSON.stringify({
          manual: true,
          recipient_type: isPersonal ? 'coworker' : 'client',
          recipient_address: targetEmail,
          appointment: {
            id: appointment.id,
            appointment_date: appointment.appointment_date,
            start_time: appointment.start_time,
            end_time: appointment.end_time,
            appointment_type: appointment.appointment_type,
            title: appointment.title ?? null,
            meeting_type: appointment.meeting_type ?? 'in_person',
            manage_token: appointment.manage_token ?? null,
            client_name: appointment.client_name,
            client_phone: isPersonal ? '' : appointment.client_phone,
            client_email: isPersonal ? '' : appointment.client_email,
            notes: appointment.notes,
            assigned_to: appointment.assigned_to,
            created_by: appointment.created_by,
            is_personal: isPersonal,
            customer_id: isPersonal ? null : (linkedCustomerId || appointment.customer_id || null),
            company_id: appointment.company_id || null,
            company_snapshot: appointment.company_snapshot,
          },
          profile: ownerProfile
            ? { full_name: ownerProfile.full_name, email: ownerProfile.email }
            : null,
        }),
      });
      if (error) throw error;
      if (data?.status === 'sent') {
        if (!isPersonal && !data?.sent_email_logged) {
          const compLabel = company?.name || appointment.company_snapshot?.name || 'Our Office';
          await logCalendarSentEmail({
            customer_id: linkedCustomerId || appointment.customer_id || null,
            appointment_id: appointment.id,
            channel: 'email',
            recipient_email: appointment.client_email,
            recipient_phone: appointment.client_phone || null,
            recipient_name: appointment.client_name,
            subject: `Appointment Confirmation – ${compLabel}`,
            body: `Appointment reminder email sent to ${appointment.client_name} (${appointment.client_email}) for ${formatDateMMDDYYYY(appointment.appointment_date)} at ${formatTime12(appointment.start_time)}.`,
            status: 'sent',
          });
        }
        setReminderStatus('sent');
      } else {
        setReminderStatus('error');
        setReminderError(data?.error || 'The email service could not send the reminder.');
      }
    } catch (err) {
      setReminderStatus('error');
      setReminderError(err instanceof Error ? err.message : 'Failed to send reminder.');
    }
  }

  async function handleSendSMS() {
    const targetPhone = isPersonal ? (ownerProfile?.phone || '') : (appointment.client_phone || '');
    if (!targetPhone || isDummyPhoneNumber(targetPhone)) {
      setSmsStatus('error');
      setSmsError(isPersonal ? 'No valid phone number found on your profile.' : 'No client phone number on file.');
      return;
    }
    setSmsStatus('sending');
    setSmsError('');
    try {
      const smsApptPayload = {
        id: appointment.id,
        appointment_date: appointment.appointment_date,
        start_time: appointment.start_time,
        end_time: appointment.end_time,
        appointment_type: appointment.appointment_type,
        title: appointment.title ?? null,
        meeting_type: appointment.meeting_type ?? 'in_person',
        client_name: appointment.client_name,
        client_phone: isPersonal ? '' : appointment.client_phone,
        client_email: isPersonal ? '' : appointment.client_email,
        notes: appointment.notes,
        assigned_to: appointment.assigned_to,
        created_by: appointment.created_by,
        is_personal: isPersonal,
        customer_id: isPersonal ? null : (linkedCustomerId || appointment.customer_id || null),
        company_id: appointment.company_id || null,
        company_snapshot: appointment.company_snapshot,
      };
      const { data, error } = await supabase.functions.invoke('send-reminder', {
        method: 'POST',
        body: JSON.stringify({
          manual: true,
          channel: 'sms',
          recipient_type: isPersonal ? 'coworker' : 'client',
          recipient_address: targetPhone,
          appointment: smsApptPayload,
          profile: ownerProfile
            ? { full_name: ownerProfile.full_name, email: ownerProfile.email, phone: ownerProfile.phone }
            : null,
        }),
      });
      if (error) throw error;
      if (data?.status === 'sent') {
        if (!isPersonal && !data?.sent_email_logged) {
          const compLabel = company?.name || appointment.company_snapshot?.name || 'Our Office';
          await logCalendarSentEmail({
            customer_id: linkedCustomerId || appointment.customer_id || null,
            appointment_id: appointment.id,
            channel: 'whatsapp',
            recipient_email: appointment.client_email || '',
            recipient_phone: appointment.client_phone,
            recipient_name: appointment.client_name,
            subject: `WhatsApp Appointment Confirmation – ${compLabel}`,
            body: `WhatsApp confirmation sent to ${appointment.client_name} (${appointment.client_phone}) for ${formatDateMMDDYYYY(appointment.appointment_date)} at ${formatTime12(appointment.start_time)}.`,
            status: 'sent',
          });
        }
        if (!isPersonal && (profile?.notify_day_of_whatsapp || profile?.notify_20min_before)) {
          try {
            await supabase.functions.invoke('send-reminder', {
              method: 'POST',
              body: JSON.stringify({
                manual: true,
                channel: 'sms',
                recipient_type: 'coworker',
                best_effort: true,
                recipient_address: profile?.phone || '',
                appointment: smsApptPayload,
                profile: profile
                  ? {
                      id: profile.id,
                      full_name: profile.full_name,
                      email: profile.email,
                      phone: profile.phone,
                      notify_day_of_whatsapp: profile.notify_day_of_whatsapp,
                      notify_20min_before: profile.notify_20min_before,
                    }
                  : null,
              }),
            });
          } catch {
            // Staff reminder failure must not block customer notification status
          }
        }
        setSmsStatus('sent');
      } else if (data?.status === 'skipped') {
        setSmsStatus('error');
        setSmsError(data?.error || data?.softFail ? 'SMS skipped — WhatsApp is disabled for this customer or the phone number is not a valid mobile number.' : 'SMS could not be sent (account restriction or insufficient funds).');
      } else {
        setSmsStatus('error');
        setSmsError(data?.error || 'The SMS service could not send the text.');
      }
    } catch (err) {
      setSmsStatus('error');
      setSmsError(err instanceof Error ? err.message : 'Failed to send text notification.');
    }
  }

  async function handleSaveToBook() {
    setSavingToBook(true);
    setLinkError('');
    try {
      const name = (appointment.client_name || '').trim();
      if (!name) { setLinkError('No client name on this appointment.'); return; }
      const phoneDigits = (appointment.client_phone || '').replace(/\D/g, '');
      const hasRealPhone = phoneDigits.length === 10 && !isDummyPhoneNumber(phoneDigits);
      const match = await findMatchingCustomer(
        name,
        hasRealPhone ? appointment.client_phone : '',
        appointment.client_email || '',
        appointment.company_id,
      );
      let customerId: string;
      if (match) {
        customerId = match.id;
      } else {
        if (!appointment.company_id) {
          setLinkError('Assign a company to this appointment before saving to the customer book.');
          return;
        }
        const newCust = await saveCustomer({
          full_name: name,
          phone: hasRealPhone ? appointment.client_phone : '',
          email: appointment.client_email || '',
          notes: '',
          tags: [],
          company_id: appointment.company_id,
          assigned_user_id: appointment.assigned_to || null,
          is_global: false,
          send_whatsapp: hasRealPhone && appointment.send_whatsapp,
        }, currentUser?.id || null);
        customerId = newCust.id;
      }
      await linkAppointmentCustomer(appointment.id, customerId, currentUser?.id || null);
      setLinkedCustomerId(customerId);
      onCustomerLinked?.(customerId);
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : 'Failed to save to customer book.');
    } finally {
      setSavingToBook(false);
    }
  }

  async function handleLinkExisting(customer: Customer) {
    setSavingToBook(true);
    setLinkError('');
    try {
      await linkAppointmentCustomer(appointment.id, customer.id, currentUser?.id || null);
      setLinkedCustomerId(customer.id);
      setShowLinkSearch(false);
      onCustomerLinked?.(customer.id);
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : 'Failed to link customer.');
    } finally {
      setSavingToBook(false);
    }
  }

  async function handleSeriesScopeConfirm(scope: 'single' | 'future') {
    if (!seriesAction) return;
    setSeriesLoading(true);
    setSeriesError('');
    try {
      if (seriesAction === 'delete') {
        await deleteRecurringAppointments(appointment, scope, currentUser?.id || null);
      } else {
        await cancelRecurringAppointments(appointment, scope, currentUser?.id || null);
      }
      setSeriesAction(null);
      onSeriesChanged?.();
    } catch (err) {
      setSeriesError(err instanceof Error ? err.message : 'Failed to update recurring appointment.');
    } finally {
      setSeriesLoading(false);
    }
  }

  async function handleCancelSingleNonRecurring() {
    setSeriesLoading(true);
    setSeriesError('');
    try {
      await updateAppointmentStatus(appointment.id, 'Cancelled', currentUser?.id || null);
      onSeriesChanged?.();
    } catch (err) {
      setSeriesError(err instanceof Error ? err.message : 'Failed to cancel appointment.');
    } finally {
      setSeriesLoading(false);
    }
  }

  // Parse company snapshot for display
  const snapshot = appointment.company_snapshot;
  const companyName = company?.name || snapshot?.name || 'No company assigned';
  const companyAddress = [
    company?.address_line1 || snapshot?.address_line1,
    company?.address_line2 || snapshot?.address_line2,
  ].filter(Boolean).join(' ');
  const companyCityState = [
    company?.city || snapshot?.city,
    company?.state || snapshot?.state,
    company?.zip_code || snapshot?.zip_code,
  ].filter(Boolean).join(', ');
  const companyPhone = company?.phone || snapshot?.phone;

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full my-8 max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div className="flex items-center gap-3">
            {profile && (
              <div
                className="w-10 h-10 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0"
                style={{ backgroundColor: profile.calendar_color }}
              >
                {getInitials(profile.full_name)}
              </div>
            )}
            <div>
              <h2 className="text-lg font-semibold text-slate-800">{appointment.client_name}</h2>
              <div className="text-sm text-slate-500">
                {appointment.title ? `${appointment.title} · ${appointment.appointment_type}` : appointment.appointment_type}
              </div>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 hover:bg-slate-100 rounded-lg transition">
            <X className="w-5 h-5 text-slate-500" />
          </button>
        </div>

        <div className="px-6 py-4 space-y-4">
          {/* Status & meeting format badges */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className={`inline-flex items-center px-3 py-1 rounded-full text-sm font-medium ${STATUS_BADGE[normalizeAppointmentStatus(appointment.status)] || 'bg-slate-100 text-slate-700'}`}>
              {formatAppointmentStatusLabel(appointment.status)}
            </div>
            {!isPersonal && (
              appointment.meeting_type === 'phone' ? (
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-sky-50 text-sky-700 border border-sky-200">
                  <Phone className="w-3 h-3" />
                  Phone
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <MapPin className="w-3 h-3" />
                  In-Person
                </div>
              )
            )}
            {isPersonal && (
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-slate-800 text-white">
                <Lock className="w-3 h-3" />
                Personal (Private)
              </div>
            )}
            {isRecurring && (
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-teal-50 text-teal-700 border border-teal-200">
                <Repeat className="w-3 h-3" />
                <span>{recurrenceLabel || 'Recurring'}</span>
                {appointment.recurrence_end_date && (
                  <span className="text-teal-600/80">
                    · Until {formatDateMMDDYYYY(appointment.recurrence_end_date)}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Quick status update selector */}
          <div className="border border-slate-200 bg-slate-50/70 rounded-xl p-3 space-y-2">
            <div className="text-xs font-semibold text-slate-600 uppercase tracking-wide">Quick Status Update</div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { label: 'Scheduled', value: 'Scheduled', color: 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100' },
                  { label: 'Completed', value: 'Completed', color: 'bg-green-50 text-green-700 border-green-200 hover:bg-green-100' },
                  { label: 'No-Show', value: 'No-show', color: 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100' },
                  { label: 'Rescheduled', value: 'Rescheduled', color: 'bg-purple-50 text-purple-700 border-purple-200 hover:bg-purple-100' },
                  { label: 'Cancelled', value: 'Cancelled', color: 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100' },
                ] as const
              ).map((st) => {
                const isCurrent = normalizeAppointmentStatus(appointment.status) === normalizeAppointmentStatus(st.value);
                return (
                  <button
                    key={st.value}
                    type="button"
                    disabled={statusUpdating || isCurrent}
                    onClick={async () => {
                      setStatusUpdating(true);
                      setSeriesError('');
                      try {
                        const updated = await updateAppointmentStatus(appointment.id, st.value as AppointmentStatus, currentUser?.id || null);
                        appointment.status = updated.status;
                        setStatusUpdating(false);
                        onStatusUpdated?.();
                        onSeriesChanged?.();
                      } catch (err) {
                        setSeriesError(err instanceof Error ? err.message : 'Failed to update status.');
                        setStatusUpdating(false);
                      }
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition flex items-center gap-1 ${
                      isCurrent
                        ? 'bg-slate-800 text-white border-slate-800 cursor-default shadow-xs'
                        : `${st.color} disabled:opacity-50`
                    }`}
                  >
                    {statusUpdating && isCurrent && <Loader2 className="w-3 h-3 animate-spin" />}
                    {st.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Date and time */}
          <div className="flex items-center gap-2 text-slate-700">
            <Clock className="w-4 h-4 text-slate-400 shrink-0" />
            <span className="text-sm">
              {formatDateMMDDYYYY(appointment.appointment_date)} ·{' '}
              {formatTime12(appointment.start_time)} – {formatTime12(appointment.end_time)}
            </span>
          </div>

          {/* Duration */}
          <div className="text-sm text-slate-500">
            Duration: {appointment.duration_minutes} minutes
          </div>

          {/* Assigned coworker */}
          <div className="border-t border-slate-100 pt-3">
            <div className="text-xs font-medium text-slate-400 uppercase tracking-wide mb-1">Assigned Coworker</div>
            <div className="text-sm text-slate-700">{profile?.full_name || 'Unknown'}</div>
          </div>

          {/* Client contact / Privacy note */}
          {isPersonal ? (
            <div className="border-t border-slate-100 pt-3">
              <div className="text-xs text-teal-800 bg-teal-50 border border-teal-200 rounded-lg px-3 py-2 flex items-center gap-2">
                <Lock className="w-3.5 h-3.5 shrink-0 text-teal-700" />
                <span>Private to you. Does not block team slots; reminders go only to you.</span>
              </div>
            </div>
          ) : (
            <div className="border-t border-slate-100 pt-3 space-y-1.5">
              <div className="text-xs font-medium text-slate-400 uppercase tracking-wide mb-1">Client Contact</div>
              <div className="flex items-center gap-2 text-sm text-slate-700">
                <Phone className="w-4 h-4 text-slate-400" />
                {appointment.client_phone}
              </div>
              {appointment.client_email && (
                <div className="flex items-center gap-2 text-sm text-slate-700">
                  <Mail className="w-4 h-4 text-slate-400" />
                  {appointment.client_email}
                </div>
              )}
            </div>
          )}

          {/* Company info */}
          <div className="border-t border-slate-100 pt-3">
            <div className="text-xs font-medium text-slate-400 uppercase tracking-wide mb-1.5">Associated Company</div>
            <div className="flex items-start gap-2 text-sm text-slate-700">
              <Building className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-medium">{companyName}</div>
                {companyAddress && (
                  <div className="flex items-start gap-1 text-slate-600 mt-1">
                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                    <div>
                      <div>{companyAddress}</div>
                      <div>{companyCityState}</div>
                    </div>
                  </div>
                )}
                {companyPhone && (
                  <div className="flex items-center gap-1 text-slate-600 mt-1">
                    <Phone className="w-3.5 h-3.5 text-slate-400" />
                    {companyPhone}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Notes */}
          {appointment.notes && (
            <div className="border-t border-slate-100 pt-3">
              <div className="text-xs font-medium text-slate-400 uppercase tracking-wide mb-1">Notes</div>
              <div className="text-sm text-slate-600 whitespace-pre-wrap">{appointment.notes}</div>
            </div>
          )}

          {/* Customer book status (hidden for personal appointments) */}
          {!isPersonal && (linkedCustomerId ? (
            <div className="border-t border-slate-100 pt-3">
              <div className="inline-flex items-center gap-1.5 text-sm text-teal-700 bg-teal-50 border border-teal-200 rounded-lg px-3 py-1.5 font-medium">
                <BookUser className="w-4 h-4" />
                Saved in Customer Book
              </div>
            </div>
          ) : (
            <div className="border-t border-slate-100 pt-3 space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={handleSaveToBook}
                  disabled={savingToBook}
                  className="flex items-center gap-1.5 bg-teal-50 hover:bg-teal-100 text-teal-700 font-medium py-2 px-3 rounded-lg transition text-sm disabled:opacity-50"
                >
                  {savingToBook ? <Loader2 className="w-4 h-4 animate-spin" /> : <BookUser className="w-4 h-4" />}
                  Save to Customer Book
                </button>
                <button
                  onClick={() => setShowLinkSearch(!showLinkSearch)}
                  disabled={savingToBook}
                  className="flex items-center gap-1.5 bg-slate-50 hover:bg-slate-100 text-slate-700 font-medium py-2 px-3 rounded-lg transition text-sm disabled:opacity-50"
                >
                  <Link2 className="w-4 h-4" />
                  Link Existing
                </button>
              </div>
              {linkError && (
                <div className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{linkError}</div>
              )}
              {showLinkSearch && (
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={linkQuery}
                      onChange={(e) => {
                        setLinkQuery(e.target.value);
                        if (e.target.value.trim().length >= 1) {
                          setLinkLoading(true);
                          searchCustomers(e.target.value, appointment.company_id)
                            .then(r => { setLinkResults(r); setLinkLoading(false); })
                            .catch(() => { setLinkResults([]); setLinkLoading(false); });
                        } else {
                          setLinkResults([]);
                        }
                      }}
                      placeholder="Search customers by name, phone, or email..."
                      className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none"
                    />
                    {linkLoading && (
                      <div className="absolute right-3 top-1/2 -translate-y-1/2">
                        <Loader2 className="w-4 h-4 text-slate-400 animate-spin" />
                      </div>
                    )}
                  </div>
                  {linkResults.length > 0 && (
                    <div className="border border-slate-200 rounded-lg max-h-40 overflow-y-auto">
                      {linkResults.map(c => (
                        <button
                          key={c.id}
                          onClick={() => handleLinkExisting(c)}
                          className="w-full text-left px-3 py-2 hover:bg-slate-50 border-b border-slate-100 last:border-b-0 text-sm"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-slate-700">{c.full_name}</span>
                            {(c.is_global || c.company_id === null) && (
                              <span className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 bg-blue-50 text-blue-700 rounded-full font-medium">
                                <Globe className="w-2.5 h-2.5" /> Global
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-400">
                            {c.phone && c.phone} {c.phone && c.email && '· '} {c.email && c.email}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Reminder status feedback */}
        {reminderStatus === 'sent' && (
          <div className="mx-6 mb-2 flex items-center gap-2 text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg px-4 py-2.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {isPersonal
              ? `Personal reminder email sent to ${ownerProfile?.email || 'your email'}`
              : `Reminder email sent to ${appointment.client_email}`}
          </div>
        )}
        {reminderStatus === 'error' && (
          <div className="mx-6 mb-2 flex items-center gap-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {reminderError || 'Failed to send reminder.'}
          </div>
        )}
        {smsStatus === 'sent' && (
          <div className="mx-6 mb-2 flex items-center gap-2 text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg px-4 py-2.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {isPersonal
              ? `Personal text reminder sent to ${ownerProfile?.phone || 'your phone'}`
              : `Text notification sent to ${appointment.client_phone}`}
          </div>
        )}
        {smsStatus === 'error' && (
          <div className="mx-6 mb-2 flex items-center gap-2 text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {smsError || 'Failed to send text notification.'}
          </div>
        )}

        {seriesError && (
          <div className="mx-6 mb-2 flex items-center gap-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {seriesError}
          </div>
        )}

        {seriesAction && (
          <div className="mx-6 mb-3 bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-slate-800">
                  {seriesAction === 'delete' ? 'Delete Recurring Appointment' : 'Cancel Recurring Appointment'}
                </div>
                <p className="text-xs text-slate-600 mt-0.5">
                  {seriesAction === 'delete'
                    ? 'Choose whether to delete only this date or this and all future occurrences.'
                    : 'Choose whether to cancel only this date or this and all future occurrences.'}
                </p>
              </div>
              <button
                type="button"
                disabled={seriesLoading}
                onClick={() => { setSeriesAction(null); setSeriesError(''); }}
                className="p-1 text-slate-400 hover:text-slate-600 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                disabled={seriesLoading}
                onClick={() => handleSeriesScopeConfirm('single')}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 transition disabled:opacity-50"
              >
                {seriesLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                This Occurrence Only
              </button>
              <button
                type="button"
                disabled={seriesLoading}
                onClick={() => handleSeriesScopeConfirm('future')}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-red-600 hover:bg-red-700 text-white transition disabled:opacity-50"
              >
                {seriesLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                This &amp; All Future Occurrences
              </button>
            </div>
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-wrap gap-2.5 px-6 py-4 border-t border-slate-200">
          {onReschedule && (
            <button
              onClick={onReschedule}
              className="flex items-center justify-center gap-2 bg-purple-600 hover:bg-purple-700 text-white font-medium py-2.5 px-4 rounded-lg transition text-sm shadow-sm"
              title="Reschedule this appointment to a new date and time"
            >
              <CalendarClock className="w-4 h-4" />
              Reschedule
            </button>
          )}
          <button
            onClick={handleSendReminder}
            disabled={reminderStatus === 'sending' || (isPersonal && !ownerProfile?.email)}
            className="flex items-center justify-center gap-2 bg-teal-50 hover:bg-teal-100 text-teal-700 font-medium py-2.5 px-3.5 rounded-lg transition text-sm disabled:opacity-50"
            title={
              isPersonal
                ? (ownerProfile?.email ? `Send personal reminder email to ${ownerProfile.email}` : 'No email on your profile')
                : (appointment.client_email ? `Send reminder email to ${appointment.client_email}` : 'No client email on file')
            }
          >
            <Send className="w-4 h-4" />
            {reminderStatus === 'sending' ? 'Sending...' : 'Reminder'}
          </button>
          <button
            onClick={handleSendSMS}
            disabled={
              isPersonal
                ? (smsStatus === 'sending' || !ownerProfile?.phone || isDummyPhoneNumber(ownerProfile.phone))
                : (smsStatus === 'sending' || appointment.send_whatsapp === false || !appointment.client_phone || isDummyPhoneNumber(appointment.client_phone))
            }
            className="flex items-center justify-center gap-2 bg-blue-50 hover:bg-blue-100 text-blue-700 font-medium py-2.5 px-3.5 rounded-lg transition text-sm disabled:opacity-50"
            title={
              isPersonal
                ? (!ownerProfile?.phone || isDummyPhoneNumber(ownerProfile.phone) ? 'No valid phone number on your profile' : `Send personal text reminder to ${ownerProfile.phone}`)
                : (appointment.send_whatsapp === false ? 'WhatsApp is disabled for this customer' : !appointment.client_phone ? 'No client phone on file' : isDummyPhoneNumber(appointment.client_phone) ? 'Phone number is not a valid mobile number' : `Send text to ${appointment.client_phone}`)
            }
          >
            <MessageSquare className="w-4 h-4" />
            {smsStatus === 'sending' ? 'Sending...' : 'Text'}
          </button>
          <button
            onClick={onEdit}
            className="flex-1 flex items-center justify-center gap-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium py-2.5 px-3.5 rounded-lg transition text-sm"
          >
            <Edit2 className="w-4 h-4" />
            Edit
          </button>
          {!isAlreadyCancelled && (
            <button
              type="button"
              disabled={seriesLoading}
              onClick={() => {
                setSeriesError('');
                if (isRecurring) {
                  setSeriesAction('cancel');
                } else {
                  handleCancelSingleNonRecurring();
                }
              }}
              className="flex items-center justify-center gap-2 bg-amber-50 hover:bg-amber-100 text-amber-700 font-medium py-2.5 px-3.5 rounded-lg transition text-sm disabled:opacity-50"
            >
              <XCircle className="w-4 h-4" />
              Cancel Appt
            </button>
          )}
          <button
            type="button"
            disabled={seriesLoading}
            onClick={() => {
              setSeriesError('');
              if (isRecurring) {
                setSeriesAction('delete');
              } else {
                onDelete();
              }
            }}
            className="flex items-center justify-center gap-2 bg-red-50 hover:bg-red-100 text-red-600 font-medium py-2.5 px-3.5 rounded-lg transition text-sm disabled:opacity-50"
          >
            <Trash2 className="w-4 h-4" />
            Delete
          </button>
          <button
            onClick={onClose}
            className="px-4 py-2.5 font-medium text-slate-600 bg-slate-50 hover:bg-slate-100 rounded-lg transition text-sm"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
