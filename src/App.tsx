import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { supabase } from '@/lib/supabase';
import {
  getProfiles,
  getCompanies,
  getTypeMappings,
  deleteAppointment as storeDeleteAppointment,
} from '@/lib/store';
import { Appointment, Profile, Company, AppointmentTypeMapping } from '@/types';
import { getUnacknowledgedFailureCount } from '@/lib/store';
import { SetupScreen } from '@/screens/SetupScreen';
import { LoginScreen } from '@/screens/LoginScreen';
import { MonthlyView } from '@/screens/MonthlyView';
import { DailyView, BirthdayPreviewLaunchOptions } from '@/screens/DailyView';
import { AllAppointmentsView } from '@/screens/AllAppointmentsView';
import { AppointmentForm } from '@/components/AppointmentForm';
import { AppointmentDetails } from '@/components/AppointmentDetails';
import { DeleteConfirmDialog } from '@/components/DeleteConfirmDialog';
import { SearchModal } from '@/components/SearchModal';
import { UserManagement } from '@/screens/UserManagement';
import { CompanyManagement } from '@/screens/CompanyManagement';
import { AuditLog } from '@/screens/AuditLog';
import { ExportCSV } from '@/screens/ExportCSV';
import { ReminderStatus } from '@/screens/ReminderStatus';
import { ResetPasswordScreen } from '@/screens/ResetPasswordScreen';
import { TasksScreen } from '@/screens/TasksScreen';
import { TaskDetailsModal } from '@/components/TaskDetailsModal';
import { MessageStatusCenter } from '@/screens/MessageStatusCenter';
import { CustomerDirectory } from '@/screens/CustomerDirectory';
import { FocusModeWindow } from '@/screens/FocusModeWindow';
import { AppHeader } from '@/components/AppHeader';
import { AppSidebar } from '@/components/AppSidebar';
import { YearSidebar } from '@/components/YearSidebar';
import { PlannerBinder } from '@/components/PlannerBinder';
import { ColorLegend } from '@/components/ColorLegend';
import { TimerExpiredPopup } from '@/components/TimerExpiredPopup';
import { ImportantContactsModal } from '@/components/ImportantContactsModal';
import { useFocusSession } from '@/lib/useFocusSession';
import { useAppointmentAlerts } from '@/lib/useAppointmentAlerts';
import { getNotificationPermission, requestNotificationPermission } from '@/lib/alerts';
import { addDays, parseDateISO, formatDateISO, formatTime12, isEmbedded, getDaysInMonth } from '@/lib/dateUtils';
import { parsePublicBookingRoute } from '@/lib/bookingUtils';
import { syncBirthdayTasksWindow, getTodayEasternISO, resolveDefaultAdminUserId } from '@/utils/birthdayTaskSync';
import { PublicBookingPage } from '@/screens/PublicBookingPage';
import { PublicManagePage } from '@/screens/PublicManagePage';
import { Loader2, Clock, VolumeX, BellRing, X } from 'lucide-react';

type View = 'monthly' | 'daily' | 'allAppointments' | 'tasks';
type Modal = 'search' | 'userManagement' | 'companyManagement' | 'settings' | 'customerDirectory' | 'auditLog' | 'exportCSV' | 'reminderStatus' | 'taskDetails' | 'messageStatus' | null;

function AppContent() {
  const { profile, loading, passwordRecovery, clearPasswordRecovery, signOut } = useAuth();
  const [needsSetup, setNeedsSetup] = useState(false);
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [view, setView] = useState<View>('monthly');
  const [selectedDate, setSelectedDate] = useState(new Date());
  const embedded = isEmbedded();

  useEffect(() => {
    if (embedded) {
      document.documentElement.classList.add('is-embedded');
      document.body.classList.add('is-embedded');
    }
  }, [embedded]);
  const [formState, setFormState] = useState<{
    open: boolean;
    appointment: Appointment | null;
    date: Date | null;
    startTime: string | null;
    rescheduleMode?: boolean;
  }>({ open: false, appointment: null, date: null, startTime: null, rescheduleMode: false });
  const [detailsAppointment, setDetailsAppointment] = useState<Appointment | null>(null);
  const [deleteAppointment, setDeleteAppointment] = useState<Appointment | null>(null);
  const [modal, setModal] = useState<Modal>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [profilesLoaded, setProfilesLoaded] = useState(false);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [typeMappings, setTypeMappings] = useState<AppointmentTypeMapping[]>([]);
  const [dataVersion, setDataVersion] = useState(0);
  const [dataError, setDataError] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [taskModalId, setTaskModalId] = useState<string | null>(null);
  const [taskModalIsNew, setTaskModalIsNew] = useState(false);
  const [taskModalDefaultDueDate, setTaskModalDefaultDueDate] = useState<string | undefined>(undefined);
  const [taskModalBirthdayOptions, setTaskModalBirthdayOptions] = useState<BirthdayPreviewLaunchOptions | undefined>(undefined);
  const [messageFailureCount, setMessageFailureCount] = useState(0);
  const [focusOpen, setFocusOpen] = useState(false);
  const [importantContactsOpen, setImportantContactsOpen] = useState(false);
  const lastAppLoadSyncRef = useRef<string | null>(null);
  const focusSession = useFocusSession({ profile, authLoading: loading });
  const { upcomingAlerts, dismissUpcomingAlert } = useAppointmentAlerts({
    profile,
    authLoading: loading,
    dataVersion,
  });

  const loadReferenceData = useCallback(async () => {
    try {
      setDataError('');
      const [p, c, m] = await Promise.all([
        getProfiles(),
        getCompanies(),
        getTypeMappings(),
      ]);
      setProfiles(p);
      setProfilesLoaded(true);
      setCompanies(c);
      setTypeMappings(m);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Failed to load data.');
    }
  }, []);

  useEffect(() => {
    if (!profile) {
      setNeedsSetup(false);
      setProfilesLoaded(false);
      lastAppLoadSyncRef.current = null;
      return;
    }
    setNeedsSetup(false);
    loadReferenceData();
  }, [profile, dataVersion, loadReferenceData]);

  const defaultAdminUserId = useMemo(
    () => (profilesLoaded ? resolveDefaultAdminUserId(profile, profiles) : ''),
    [profilesLoaded, profile, profiles],
  );

  useEffect(() => {
    if (!profile || !profilesLoaded || !defaultAdminUserId) return;
    const todayEasternISO = getTodayEasternISO();
    const syncKey = `${profile.id}:${todayEasternISO}`;
    if (lastAppLoadSyncRef.current === syncKey) return;

    let cancelled = false;

    (async () => {
      try {
        const insertedCount = await syncBirthdayTasksWindow(todayEasternISO, defaultAdminUserId, 3, 3);
        if (cancelled) return;
        lastAppLoadSyncRef.current = syncKey;
        if (insertedCount > 0) {
          setDataVersion((v) => v + 1);
        }
      } catch {
        // Best-effort background sync — never block calendar UI
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [profile, profilesLoaded, defaultAdminUserId]);

  // Load unacknowledged failure count and subscribe to realtime changes
  useEffect(() => {
    if (!profile) return;

    let channel: ReturnType<typeof supabase.channel> | null = null;

    async function loadCount() {
      try {
        const count = await getUnacknowledgedFailureCount();
        setMessageFailureCount(count);
      } catch {
        // Best-effort — don't surface errors for the indicator
      }
    }

    loadCount();

    channel = supabase
      .channel('delivery-alerts-changes')
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'delivery_alerts' },
        () => { loadCount(); }
      )
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'reminder_attempts' },
        () => { loadCount(); }
      )
      .subscribe();

    return () => {
      if (channel) supabase.removeChannel(channel);
    };
  }, [profile]);

  // Check if an admin already exists before showing onboarding
  useEffect(() => {
    if (loading) return;
    if (profile) return;
    (async () => {
      const { data, error } = await supabase.rpc('admin_exists');
      if (!error && data === false) {
        setNeedsSetup(true);
      }
    })();
  }, [loading, profile]);

  // Surface the password-recovery screen when Supabase emits the event
  useEffect(() => {
    if (passwordRecovery) setShowResetPassword(true);
  }, [passwordRecovery]);

  // Request OS browser notification permission upfront when authenticated app loads
  useEffect(() => {
    if (loading || !profile) return;
    if (getNotificationPermission() === 'default') {
      void requestNotificationPermission();
    }
  }, [loading, profile]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-teal-600 animate-spin" />
      </div>
    );
  }

  if (showResetPassword) {
    return (
      <ResetPasswordScreen
        onDone={() => {
          setShowResetPassword(false);
          clearPasswordRecovery();
        }}
        onBackToLogin={() => {
          supabase.auth.signOut();
          setShowResetPassword(false);
          clearPasswordRecovery();
        }}
      />
    );
  }

  if (!profile) {
    if (needsSetup) {
      return <SetupScreen />;
    }
    return <LoginScreen onSetup={() => setNeedsSetup(true)} />;
  }

  const profileMap = new Map(profiles.map(p => [p.id, p]));
  const companyMap = new Map(companies.map(c => [c.id, c]));

  function handleSelectDate(date: Date) {
    setSelectedDate(date);
    setView('daily');
  }

  function handleSelectMonth(monthIdx: number) {
    setSelectedDate((prev) => {
      const year = prev.getFullYear();
      const maxDay = getDaysInMonth(year, monthIdx);
      const day = Math.min(prev.getDate(), maxDay);
      return new Date(year, monthIdx, day);
    });
  }

  function handleSlotClick(date: Date, startTime: string) {
    setFormState({ open: true, appointment: null, date, startTime, rescheduleMode: false });
    setDetailsAppointment(null);
  }

  function handleAppointmentClick(appointment: Appointment) {
    setDetailsAppointment(appointment);
  }

  function handleEditAppointment() {
    if (detailsAppointment) {
      setFormState({
        open: true,
        appointment: detailsAppointment,
        date: parseDateISO(detailsAppointment.appointment_date),
        startTime: detailsAppointment.start_time,
        rescheduleMode: false,
      });
      setDetailsAppointment(null);
    }
  }

  function handleRescheduleAppointment(target?: Appointment) {
    const appt = target || detailsAppointment;
    if (appt) {
      setFormState({
        open: true,
        appointment: appt,
        date: parseDateISO(appt.appointment_date),
        startTime: appt.start_time,
        rescheduleMode: true,
      });
      setDetailsAppointment(null);
    }
  }

  async function handleDeleteAppointment() {
    if (!deleteAppointment) return;
    setDeleteLoading(true);
    try {
      await storeDeleteAppointment(deleteAppointment.id, profile?.id || null);
      setDeleteAppointment(null);
      setDetailsAppointment(null);
      setDataVersion(v => v + 1);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Failed to delete appointment.');
    } finally {
      setDeleteLoading(false);
    }
  }

  function handleFormClose() {
    setFormState({ open: false, appointment: null, date: null, startTime: null, rescheduleMode: false });
  }

  function handleFormSaved() {
    setFormState({ open: false, appointment: null, date: null, startTime: null, rescheduleMode: false });
    setDataVersion(v => v + 1);
  }

  function handleSearchResultClick(appointment: Appointment) {
    setModal(null);
    const apptDate = parseDateISO(appointment.appointment_date);
    setSelectedDate(apptDate);
    setDetailsAppointment(appointment);
    setView('daily');
  }

  return (
    <>
      {dataError && (
        <div className="fixed top-0 left-0 right-0 z-50 bg-red-600 text-white text-sm px-4 py-2 text-center">
          {dataError}
        </div>
      )}

      <AppHeader
        focusSession={focusSession.session}
        focusCurrentTask={focusSession.currentTask}
        focusRemainingMs={focusSession.remainingMs}
        focusIsPaused={focusSession.isPaused}
        focusPausedAt={focusSession.pausedAt}
        focusNow={focusSession.now}
        onOpenFocus={() => setFocusOpen(true)}
        onOpenImportantContacts={() => setImportantContactsOpen(true)}
      />

      <div className="flex min-h-[calc(100vh-3.5rem)] bg-slate-50">
        <AppSidebar
          activeView={view}
          activeModal={modal}
          isFocusOpen={focusOpen}
          isFocusActive={focusSession.session?.status === 'active'}
          isFocusPaused={focusSession.isPaused}
          onSelectView={(nextView) => setView(nextView)}
          onOpenTasks={() => setView('tasks')}
          onOpenFocus={() => setFocusOpen(true)}
          onOpenMessageStatus={() => setModal('messageStatus')}
          onOpenCustomerDirectory={() => setModal('customerDirectory')}
          onOpenSearch={() => setModal('search')}
          onOpenUserManagement={() => setModal('userManagement')}
          onOpenCompanyManagement={() => setModal('companyManagement')}
          onOpenSettings={() => setModal('settings')}
          onOpenAuditLog={() => setModal('auditLog')}
          onOpenReminderStatus={() => setModal('reminderStatus')}
          onOpenExport={() => setModal('exportCSV')}
          messageFailureCount={messageFailureCount}
        />

        <div className="flex-1 min-w-0 flex flex-col lg:flex-row items-stretch">
          <YearSidebar
            selectedDate={selectedDate}
            onSelectDate={handleSelectDate}
            dataVersion={dataVersion}
          />

          <main className="flex-1 min-w-0 flex flex-col">
            <PlannerBinder
              activeMonth={selectedDate.getMonth()}
              activeYear={selectedDate.getFullYear()}
              onSelectMonth={handleSelectMonth}
              footer={<ColorLegend profiles={profiles} />}
              embedded={embedded}
            >
          {(focusSession.halfwayAlertTask || focusSession.completionAlertTask || upcomingAlerts.length > 0) && (
            <div className="sticky top-14 z-20">
              {focusSession.halfwayAlertTask && (
                <div className="bg-gradient-to-r from-amber-500 to-amber-600 text-white border-b border-amber-700 shadow-md">
                  <div className="max-w-[1600px] mx-auto px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Clock className="w-5 h-5 shrink-0 animate-pulse" />
                      <div className="min-w-0">
                        <span className="text-sm font-bold">
                          HALFWAY WARNING
                        </span>{' '}
                        <span className="text-sm text-amber-100">
                          ⏳ Halfway through &ldquo;{focusSession.halfwayAlertTask.title}&rdquo;!
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => setFocusOpen(true)}
                        className="px-3 py-1.5 text-xs font-semibold bg-white/15 hover:bg-white/25 text-white rounded-lg transition"
                      >
                        Open Focus
                      </button>
                      <button
                        onClick={() => focusSession.acknowledgeHalfwayAlert()}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white text-amber-800 hover:bg-amber-50 rounded-lg transition shadow-sm"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {focusSession.completionAlertTask && (
                <div className="bg-gradient-to-r from-red-600 to-red-700 text-white border-b border-red-800 shadow-md">
                  <div className="max-w-[1600px] mx-auto px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Clock className="w-5 h-5 shrink-0 animate-pulse" />
                      <div className="min-w-0">
                        <span className="text-sm font-bold">
                          FOCUS DONE!
                        </span>{' '}
                        <span className="text-sm text-red-100">
                          Timer finished for &ldquo;{focusSession.completionAlertTask.title}&rdquo;.
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => setFocusOpen(true)}
                        className="px-3 py-1.5 text-xs font-semibold bg-white/15 hover:bg-white/25 text-white rounded-lg transition"
                      >
                        Open Focus
                      </button>
                      <button
                        onClick={() => focusSession.acknowledgeCompletionAlert()}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white text-red-700 hover:bg-red-50 rounded-lg transition shadow-sm"
                      >
                        <VolumeX className="w-3.5 h-3.5" />
                        Acknowledge &amp; Silence
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {upcomingAlerts.map((alert) => {
                const assignedProfile = profileMap.get(alert.appointment.assigned_to);
                return (
                  <div
                    key={alert.appointment.id}
                    className="bg-amber-50 border-b border-amber-200 text-amber-950 shadow-sm"
                  >
                    <div className="max-w-[1600px] mx-auto px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <BellRing className="w-4 h-4 text-amber-600 shrink-0" />
                        <div className="text-sm min-w-0">
                          <span className="font-semibold">
                            Upcoming Appointment in {alert.minutesUntil > 0 ? `${alert.minutesUntil} min` : '10 min'}:
                          </span>{' '}
                          <span className="font-medium">{alert.appointment.client_name}</span>{' '}
                          at <span className="font-semibold">{formatTime12(alert.appointment.start_time)}</span>
                          <span className="text-amber-700 text-xs ml-2">
                            ({alert.appointment.appointment_type}
                            {assignedProfile ? ` · ${assignedProfile.full_name}` : ''})
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => {
                            setSelectedDate(parseDateISO(alert.appointment.appointment_date));
                            setDetailsAppointment(alert.appointment);
                          }}
                          className="px-2.5 py-1 text-xs font-medium bg-amber-600 text-white hover:bg-amber-700 rounded-lg transition"
                        >
                          View
                        </button>
                        <button
                          onClick={() => dismissUpcomingAlert(alert.appointment.id)}
                          className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-200/70 rounded-lg transition"
                          title="Dismiss alert"
                        >
                          <X className="w-3.5 h-3.5" />
                          Dismiss
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {view === 'monthly' && (
            <MonthlyView
              activeDate={selectedDate}
              onMonthChange={setSelectedDate}
              onSelectDate={handleSelectDate}
              onOpenTasks={() => setView('tasks')}
              onOpenTask={(id) => { setTaskModalId(id); setTaskModalIsNew(false); }}
              onNewTask={() => { setTaskModalDefaultDueDate(formatDateISO(new Date())); setTaskModalId(null); setTaskModalIsNew(true); }}
              dataVersion={dataVersion}
            />
          )}

          {view === 'tasks' && (
            <TasksScreen
              onBackToCalendar={() => setView('monthly')}
              onSignOut={() => signOut()}
              onOpenFocus={() => setFocusOpen(true)}
            />
          )}

          {view === 'daily' && (
            <DailyView
              date={selectedDate}
              onBackToMonthly={() => setView('monthly')}
              onPrevDay={() => setSelectedDate(addDays(selectedDate, -1))}
              onNextDay={() => setSelectedDate(addDays(selectedDate, 1))}
              onToday={() => setSelectedDate(new Date())}
              onSlotClick={handleSlotClick}
              onAppointmentClick={handleAppointmentClick}
              onTaskClick={(id, options) => {
                setTaskModalId(id);
                setTaskModalIsNew(false);
                setTaskModalBirthdayOptions(options);
              }}
              onAddTask={(defaultDate) => { setTaskModalDefaultDueDate(formatDateISO(defaultDate)); setTaskModalId(null); setTaskModalIsNew(true); setTaskModalBirthdayOptions(undefined); }}
              dataVersion={dataVersion}
            />
          )}

          {view === 'allAppointments' && (
            <AllAppointmentsView
              profiles={profiles}
              companies={companies}
              dataVersion={dataVersion}
              onOpenAppointment={handleAppointmentClick}
              onNewAppointment={() => handleSlotClick(new Date(), '09:00:00')}
              onStatusUpdated={() => setDataVersion(v => v + 1)}
            />
          )}
            </PlannerBinder>
          </main>
        </div>
      </div>

      {formState.open && formState.date && (
        <AppointmentForm
          appointment={formState.appointment}
          initialDate={formState.date}
          initialStartTime={formState.startTime}
          profiles={profiles}
          companies={companies}
          typeMappings={typeMappings}
          rescheduleMode={formState.rescheduleMode}
          onClose={handleFormClose}
          onSaved={handleFormSaved}
        />
      )}

      {detailsAppointment && (
        <AppointmentDetails
          appointment={detailsAppointment}
          profile={profileMap.get(detailsAppointment.assigned_to)}
          creatorProfile={profileMap.get(detailsAppointment.created_by || detailsAppointment.assigned_to)}
          company={detailsAppointment.company_id ? companyMap.get(detailsAppointment.company_id) || null : null}
          onEdit={handleEditAppointment}
          onReschedule={() => handleRescheduleAppointment(detailsAppointment)}
          onDelete={() => { setDeleteAppointment(detailsAppointment); setDetailsAppointment(null); }}
          onClose={() => setDetailsAppointment(null)}
          onCustomerLinked={() => setDataVersion(v => v + 1)}
          onSeriesChanged={() => { setDetailsAppointment(null); setDataVersion(v => v + 1); }}
        />
      )}

      {deleteAppointment && (
        <DeleteConfirmDialog
          appointment={deleteAppointment}
          profile={profileMap.get(deleteAppointment.assigned_to)}
          onConfirm={handleDeleteAppointment}
          onCancel={() => setDeleteAppointment(null)}
          loading={deleteLoading}
        />
      )}

      {modal === 'search' && (
        <SearchModal
          profiles={profiles}
          onClose={() => setModal(null)}
          onResultClick={handleSearchResultClick}
        />
      )}

      {modal === 'userManagement' && profile.role === 'admin' && (
        <UserManagement onClose={() => setModal(null)} onDataChange={() => setDataVersion(v => v + 1)} />
      )}

      {(modal === 'companyManagement' || modal === 'settings') && profile.role === 'admin' && (
        <CompanyManagement
          key={modal}
          initialTab={modal === 'settings' ? 'booking' : 'companies'}
          onClose={() => setModal(null)}
          onDataChange={() => setDataVersion(v => v + 1)}
        />
      )}

      {modal === 'customerDirectory' && (
        <CustomerDirectory
          onClose={() => setModal(null)}
          onDataChange={() => setDataVersion(v => v + 1)}
          onOpenAppointment={(appointment) => {
            setModal(null);
            setDetailsAppointment(appointment);
          }}
          dataVersion={dataVersion}
        />
      )}

      {modal === 'auditLog' && profile.role === 'admin' && (
        <AuditLog onClose={() => setModal(null)} />
      )}

      {modal === 'exportCSV' && profile.role === 'admin' && (
        <ExportCSV profiles={profiles} companies={companies} onClose={() => setModal(null)} />
      )}

      {modal === 'reminderStatus' && profile.role === 'admin' && (
        <ReminderStatus onClose={() => setModal(null)} />
      )}

      {modal === 'messageStatus' && profile.role === 'admin' && (
        <MessageStatusCenter onClose={() => setModal(null)} />
      )}

      {(taskModalIsNew || taskModalId) && (
        <TaskDetailsModal
          taskId={taskModalId}
          isNew={taskModalIsNew}
          defaultDueDate={taskModalDefaultDueDate}
          focusBirthdayPreview={taskModalBirthdayOptions?.focusBirthdayPreview}
          initialBirthdayLanguage={taskModalBirthdayOptions?.birthdayLanguage}
          initialBirthdayChannel={taskModalBirthdayOptions?.birthdayChannel}
          onClose={() => {
            setTaskModalId(null);
            setTaskModalIsNew(false);
            setTaskModalDefaultDueDate(undefined);
            setTaskModalBirthdayOptions(undefined);
          }}
          onChanged={() => setDataVersion(v => v + 1)}
        />
      )}

      {focusOpen && (
        <FocusModeWindow
          onClose={() => setFocusOpen(false)}
          focusSession={focusSession}
        />
      )}

      {focusSession.expiredTask && !focusOpen && (
        <TimerExpiredPopup
          task={focusSession.expiredTask}
          onPostpone={(m) => focusSession.postpone(m)}
          onSkip={() => focusSession.advanceToNextTask('skipped')}
          onDismiss={focusSession.dismissExpiredPopup}
          onOpenFocus={() => setFocusOpen(true)}
        />
      )}

      {importantContactsOpen && (
        <ImportantContactsModal
          onClose={() => setImportantContactsOpen(false)}
        />
      )}
    </>
  );
}

function App() {
  const publicRoute =
    typeof window !== 'undefined'
      ? parsePublicBookingRoute(window.location.pathname, window.location.search)
      : null;

  useEffect(() => {
    if (publicRoute?.isEmbed) {
      document.documentElement.classList.add('is-embedded');
      document.body.classList.add('is-embedded');
    }
  }, [publicRoute?.isEmbed]);

  if (publicRoute?.mode === 'book') {
    return (
      <PublicBookingPage
        companySlug={publicRoute.companySlug}
        invalidSlug={publicRoute.invalidSlug}
        isEmbed={publicRoute.isEmbed}
      />
    );
  }

  if (publicRoute?.mode === 'manage') {
    return (
      <PublicManagePage
        token={publicRoute.token}
        isEmbed={publicRoute.isEmbed}
      />
    );
  }

  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}

export default App;
