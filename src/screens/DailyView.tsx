import { useState, useEffect, useMemo, useCallback } from 'react';
import { useAuth } from '@/context/AuthContext';
import { getProfiles, getAppointmentsByDate, getTasks } from '@/lib/store';
import { Appointment, Profile, isLightColor, Task, TaskStatus } from '@/types';
import {
  DAY_NAMES_FULL,
  formatDateISO,
  formatDateMMDDYYYY,
  formatTime12,
  formatRecurrenceLabel,
  addDays,
  isEmbedded,
  isToday,
} from '@/lib/dateUtils';
import { SpiralSpine } from '@/components/PlannerBinder';
import { CATEGORY_COLORS, STATUS_COLORS } from '@/components/TaskDetailsModal';
import { isRecurringRule } from '@/utils/recurrenceEngine';
import { syncBirthdayTasksForDate, resolveDefaultAdminUserId } from '@/utils/birthdayTaskSync';
import {
  BirthdayLanguage,
  ParsedBirthdayTask,
  hasValidBirthdayEmail,
  hasValidBirthdayPhone,
  isBirthdayTask,
  parseBirthdayTask,
  resolveBirthdayTaskContextsBatch,
} from '@/utils/birthdayMessageHelper';
import {
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  Clock,
  Loader2,
  Plus,
  Lock,
  Repeat,
  MapPin,
  Phone,
  MessageCircle,
  Mail,
} from 'lucide-react';

export interface BirthdayPreviewLaunchOptions {
  focusBirthdayPreview?: boolean;
  birthdayLanguage?: BirthdayLanguage;
  birthdayChannel?: 'whatsapp' | 'email';
}

interface DailyViewProps {
  date: Date;
  onBackToMonthly: () => void;
  onPrevDay: () => void;
  onNextDay: () => void;
  onToday: () => void;
  onSlotClick: (date: Date, startTime: string) => void;
  onAppointmentClick: (appointment: Appointment) => void;
  onTaskClick: (taskId: string, options?: BirthdayPreviewLaunchOptions) => void;
  onAddTask: (defaultDate: Date) => void;
  dataVersion: number;
}

const STATUS_BORDER: Record<string, string> = {
  'Scheduled': 'ring-1 ring-slate-200',
  'Completed': 'ring-1 ring-green-300',
  'Cancelled': 'ring-1 ring-red-300 opacity-60',
  'No-show': 'ring-1 ring-amber-300',
  'no-show': 'ring-1 ring-amber-300',
  'no_show': 'ring-1 ring-amber-300',
  'Not_Shown': 'ring-1 ring-amber-300',
  'not_shown': 'ring-1 ring-amber-300',
  'Rescheduled': 'ring-1 ring-purple-300',
};

const INCOMPLETE_STATUSES: TaskStatus[] = ['Not Started', 'In Progress', 'On Hold'];

export function DailyView({
  date,
  onBackToMonthly,
  onPrevDay,
  onNextDay,
  onToday,
  onSlotClick,
  onAppointmentClick,
  onTaskClick,
  onAddTask,
  dataVersion,
}: DailyViewProps) {
  const { profile: currentUser } = useAuth();
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [dailyTasks, setDailyTasks] = useState<Task[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [profilesLoaded, setProfilesLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');



  const loadProfiles = useCallback(async () => {
    try {
      const p = await getProfiles();
      setProfiles(p);
      setProfilesLoaded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load users.');
    }
  }, []);

  const loadAppointments = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [a, t] = await Promise.all([
        getAppointmentsByDate(formatDateISO(date), currentUser?.id ?? null),
        getTasks(),
      ]);
      setAppointments(a);
      setDailyTasks(t);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load appointments.');
    } finally {
      setLoading(false);
    }
  }, [date, currentUser?.id]);

  useEffect(() => { loadProfiles(); }, [loadProfiles, dataVersion]);
  useEffect(() => { loadAppointments(); }, [loadAppointments, dataVersion]);

  const profileMap = useMemo(() => {
    const map = new Map<string, Profile>();
    profiles.forEach(p => map.set(p.id, p));
    return map;
  }, [profiles]);

  const selectedISO = formatDateISO(date);
  const realTodayISO = formatDateISO(new Date());
  const tomorrowOfSelectedISO = formatDateISO(addDays(date, 1));

  const defaultAdminUserId = useMemo(
    () => (profilesLoaded ? resolveDefaultAdminUserId(currentUser, profiles) : ''),
    [profilesLoaded, currentUser, profiles],
  );

  useEffect(() => {
    if (!currentUser?.id || !profilesLoaded || !defaultAdminUserId) return;
    let cancelled = false;

    (async () => {
      try {
        const insertedCount = await syncBirthdayTasksForDate(selectedISO, defaultAdminUserId);
        if (!cancelled && insertedCount > 0) {
          const freshTasks = await getTasks();
          if (!cancelled) {
            setDailyTasks(freshTasks);
          }
        }
      } catch {
        // Best-effort background sync — never disrupt DailyView
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedISO, currentUser?.id, profilesLoaded, defaultAdminUserId]);

  const [birthdayContextMap, setBirthdayContextMap] = useState<Map<string, ParsedBirthdayTask>>(new Map());

  const incompleteTasks = useMemo(
    () => dailyTasks.filter(t => INCOMPLETE_STATUSES.includes(t.status) && t.due_date !== null),
    [dailyTasks]
  );

  useEffect(() => {
    const birthdayTasks = incompleteTasks.filter((t) => isBirthdayTask(t));
    if (birthdayTasks.length === 0) {
      setBirthdayContextMap(new Map());
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const resolved = await resolveBirthdayTaskContextsBatch(birthdayTasks);
        if (!cancelled) {
          setBirthdayContextMap(resolved);
        }
      } catch {
        // Fallback to synchronous parsing in TaskPanelItem
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [incompleteTasks]);

  const sortByDueDate = (a: Task, b: Task) =>
    (a.due_date || '') < (b.due_date || '') ? -1 : (a.due_date || '') > (b.due_date || '') ? 1 : 0;

  const pastDueTasks = useMemo(
    () => incompleteTasks
      .filter(t => (t.due_date || '') < realTodayISO)
      .sort(sortByDueDate),
    [incompleteTasks, realTodayISO]
  );

  const todayTasks = useMemo(
    () => incompleteTasks
      .filter(t => (t.due_date || '') === selectedISO)
      .sort(sortByDueDate),
    [incompleteTasks, selectedISO]
  );

  const tomorrowTasks = useMemo(
    () => incompleteTasks
      .filter(t => (t.due_date || '') === tomorrowOfSelectedISO)
      .sort(sortByDueDate),
    [incompleteTasks, tomorrowOfSelectedISO]
  );

  const hasAnyTask = pastDueTasks.length > 0 || todayTasks.length > 0 || tomorrowTasks.length > 0;

  const timeSlots = useMemo(() => {
    const slots: { time: string; label: string }[] = [];
    for (let h = 7; h <= 19; h++) {
      for (let m = 0; m < 60; m += 30) {
        if (h === 19 && m > 0) break;
        const timeStr = `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:00`;
        slots.push({ time: timeStr, label: formatTime12(timeStr) });
      }
    }
    return slots;
  }, []);

  const { apptLane, laneCount } = useMemo(() => {
    const sorted = [...appointments].sort((a, b) =>
      a.start_time < b.start_time ? -1 : a.start_time > b.start_time ? 1 : 0
    );
    const lanes: string[] = [];
    const apptLaneMap = new Map<string, number>();
    for (const appt of sorted) {
      let assigned = -1;
      for (let i = 0; i < lanes.length; i++) {
        if (lanes[i] <= appt.start_time) {
          assigned = i;
          break;
        }
      }
      if (assigned === -1) {
        assigned = lanes.length;
        lanes.push(appt.end_time);
      } else {
        lanes[assigned] = appt.end_time;
      }
      apptLaneMap.set(appt.id, assigned);
    }
    return { apptLane: apptLaneMap, laneCount: Math.max(lanes.length, 1) };
  }, [appointments]);

  function toMinutes(timeStr: string): number {
    const [h, m] = timeStr.split(':').map(Number);
    return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
  }

  function getApptsStartingInSlot(slotTime: string): Appointment[] {
    const slotMins = toMinutes(slotTime);
    const nextSlotMins = slotMins + 30;
    return appointments.filter((a) => {
      const m = toMinutes(a.start_time);
      return m >= slotMins && m < nextSlotMins;
    });
  }

  function getApptsAtSlot(slotTime: string): Appointment[] {
    return appointments.filter(
      a => a.start_time <= slotTime && a.end_time > slotTime
    );
  }

  function getApptTopOffset(appt: Appointment, slotTime: string): number {
    const diffMins = Math.max(0, toMinutes(appt.start_time) - toMinutes(slotTime));
    return Math.round((diffMins / 30) * 48);
  }

  function getApptHeight(appt: Appointment): number {
    const slots = appt.duration_minutes / 30;
    return Math.max(Math.round(slots * 48), 44);
  }

  const embedded = isEmbedded();
  const viewingToday = isToday(date);

  function handleTodayClick() {
    if (viewingToday) return;
    onToday();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  return (
    <div className="w-full flex-1 flex flex-col">
      <div className={`w-full flex-1 flex flex-col ${embedded ? 'px-2 py-2' : 'px-3 lg:px-5 py-3.5'}`}>
        <div className="flex-1 flex flex-col lg:flex-row items-stretch gap-3 lg:gap-0">
          {/* Left Page: Daily Header & Hourly Time Grid */}
          <div className="w-full lg:flex-[3] min-w-0 lg:pr-3 flex flex-col">
            <div className="sticky top-14 z-10 bg-[#FCFBF9]/95 backdrop-blur-sm pb-3">
              <div className={`bg-white/95 rounded-xl border border-slate-200 ${embedded ? 'px-2.5 py-2' : 'px-3 sm:px-4 py-2.5'}`}>
                <div className="flex items-center justify-between gap-2">
                  {/* Far Left: Monthly navigation link */}
                  <div className="shrink-0 sm:flex-1 flex justify-start">
                    <button
                      type="button"
                      onClick={onBackToMonthly}
                      className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-sm font-medium text-teal-600 hover:bg-teal-50 rounded-lg transition whitespace-nowrap"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span className="hidden sm:inline">Monthly</span>
                    </button>
                  </div>

                  {/* Center: Previous Day, Date block & subtitle, Next Day, Today */}
                  <div className="flex items-center justify-center gap-1.5 sm:gap-2.5 lg:gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={onPrevDay}
                      aria-label="Previous Day"
                      className="flex items-center gap-1 px-2.5 sm:px-3 py-1.5 text-sm font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition shadow-sm shrink-0 whitespace-nowrap"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      <span className="hidden xl:inline">Previous Day</span>
                    </button>
                    <div className="text-center min-w-0 px-1">
                      <div className="text-sm sm:text-base md:text-lg font-semibold text-slate-800 leading-tight truncate">
                        {DAY_NAMES_FULL[date.getDay()]}, {formatDateMMDDYYYY(date)}
                      </div>
                      <div className="text-xs sm:text-sm text-slate-500 tabular-nums">
                        {appointments.filter(a => a.status !== 'Cancelled').length} appointment{appointments.filter(a => a.status !== 'Cancelled').length !== 1 ? 's' : ''} today
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onNextDay}
                      aria-label="Next Day"
                      className="flex items-center gap-1 px-2.5 sm:px-3 py-1.5 text-sm font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition shadow-sm shrink-0 whitespace-nowrap"
                    >
                      <span className="hidden xl:inline">Next Day</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={handleTodayClick}
                      disabled={viewingToday}
                      aria-current={viewingToday ? 'date' : undefined}
                      title={viewingToday ? 'Currently viewing today' : 'Jump to today'}
                      className={`px-2.5 sm:px-3 py-1.5 text-xs sm:text-sm font-medium rounded-lg border transition shrink-0 whitespace-nowrap ${
                        viewingToday
                          ? 'bg-teal-50 text-teal-700 border-teal-200 opacity-75 cursor-default'
                          : 'bg-white text-teal-700 border-teal-200 hover:bg-teal-50 hover:border-teal-300 shadow-sm cursor-pointer'
                      }`}
                    >
                      Today
                    </button>
                  </div>

                  {/* Far Right: Balancing spacer for true centering */}
                  <div className="hidden sm:flex sm:flex-1 justify-end pointer-events-none" aria-hidden="true" />
                </div>
              </div>
            </div>

            {error && (
              <div className="mb-3 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3">
                {error}
              </div>
            )}

            <div className="bg-white/95 rounded-xl border border-slate-200 overflow-hidden">
              {loading ? (
                <div className="text-center py-12 text-slate-400 flex items-center justify-center gap-2">
                  <Loader2 className="w-5 h-5 animate-spin" />
                  Loading appointments...
                </div>
              ) : (
                <div className="relative">
                  {timeSlots.map((slot) => {
                    const startingAppts = getApptsStartingInSlot(slot.time);
                    const occupyingAppts = getApptsAtSlot(slot.time);
                    const slotOccupied = occupyingAppts.some(a => !a.is_personal);
                    return (
                      <div
                        key={slot.time}
                        onClick={() => onSlotClick(date, slot.time)}
                        className="flex border-b border-slate-100 last:border-b-0 cursor-pointer hover:bg-teal-50/70 transition group"
                        style={{ minHeight: '48px' }}
                      >
                        <div className="w-20 shrink-0 px-2 py-1 text-xs text-slate-400 group-hover:text-teal-600 transition text-right border-r border-slate-100 flex items-start tabular-nums">
                          {slot.label}
                        </div>

                        <div
                          className="flex-1 relative"
                          style={{ display: 'flex' }}
                        >
                          {startingAppts.length > 0 ? (
                            startingAppts.map(appt => (
                              <AppointmentBlock
                                key={appt.id}
                                appt={appt}
                                profile={profileMap.get(appt.assigned_to)}
                                topOffset={getApptTopOffset(appt, slot.time)}
                                height={getApptHeight(appt)}
                                lane={apptLane.get(appt.id) || 0}
                                laneCount={laneCount}
                                onClick={() => onAppointmentClick(appt)}
                              />
                            ))
                          ) : !slotOccupied ? (
                            <div className="flex-1 flex items-center justify-center h-full">
                              <span className="opacity-0 group-hover:opacity-100 transition text-xs text-teal-600 font-medium">
                                + Book {slot.label}
                              </span>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Center Spine Crease & Metallic Spiral Rings */}
          <SpiralSpine ringCount={16} />

          {/* Right Page: Tasks Panel */}
          <aside className="w-full lg:flex-[2] min-w-0 lg:pl-3 lg:sticky lg:top-[72px] lg:self-start flex flex-col gap-3 lg:gap-4 lg:max-h-[calc(100dvh-110px)]">
            <div className="bg-white/95 rounded-xl border border-slate-200 p-4 flex flex-col flex-1 min-h-0">
              <div className="flex items-baseline justify-between gap-2 border-b border-slate-100 pb-2.5 mb-3 shrink-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold text-slate-700">My Tasks</h3>
                  {hasAnyTask && (
                    <span className="text-xs text-slate-400 tabular-nums">({pastDueTasks.length + todayTasks.length + tomorrowTasks.length})</span>
                  )}
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                    <Lock className="w-3 h-3" />
                    <span>Private to you</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => onAddTask(date)}
                    className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-teal-600 hover:bg-teal-700 rounded-lg transition whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Task</span>
                  </button>
                </div>
              </div>

              <div className="overflow-y-auto flex-1 min-h-0">
                {todayTasks.length > 0 && (
                  <div className="mb-3">
                    <h4 className="text-xs font-semibold text-slate-600 mb-1.5 uppercase tracking-wide">Today</h4>
                    <div className="space-y-2">
                      {todayTasks.map(task => (
                        <TaskPanelItem
                          key={task.id}
                          task={task}
                          resolvedBirthdayContext={birthdayContextMap.get(task.id)}
                          onTaskClick={onTaskClick}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {pastDueTasks.length > 0 && (
                  <div className="mb-3">
                    <h4 className="text-xs font-semibold text-red-600 mb-1.5 uppercase tracking-wide">Past Due</h4>
                    <div className="space-y-2">
                      {pastDueTasks.map(task => (
                        <TaskPanelItem
                          key={task.id}
                          task={task}
                          overdue
                          resolvedBirthdayContext={birthdayContextMap.get(task.id)}
                          onTaskClick={onTaskClick}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {tomorrowTasks.length > 0 && (
                  <div className="mb-3">
                    <h4 className="text-xs font-semibold text-slate-600 mb-1.5 uppercase tracking-wide">Tomorrow</h4>
                    <div className="space-y-2">
                      {tomorrowTasks.map(task => (
                        <TaskPanelItem
                          key={task.id}
                          task={task}
                          resolvedBirthdayContext={birthdayContextMap.get(task.id)}
                          onTaskClick={onTaskClick}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {!hasAnyTask && (
                  <p className="text-xs text-slate-400 text-center py-2">No pending tasks.</p>
                )}
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

interface TaskPanelItemProps {
  task: Task;
  overdue?: boolean;
  resolvedBirthdayContext?: ParsedBirthdayTask;
  onTaskClick: (taskId: string, options?: BirthdayPreviewLaunchOptions) => void;
}

function TaskPanelItem({ task, overdue, resolvedBirthdayContext, onTaskClick }: TaskPanelItemProps) {
  const titleColor = overdue ? 'text-red-600' : 'text-slate-800';
  const dateColor = overdue ? 'text-red-500 font-medium' : 'text-slate-400';
  const dueDateLabel = task.due_date ? formatDateMMDDYYYY(task.due_date) : '';
  const isRepeating = isRecurringRule(task.recurrence_rule, task.recurrence_group_id);
  const repeatLabel = formatRecurrenceLabel(task.recurrence_rule);
  const birthdayTask = isBirthdayTask(task);

  const parsedBirthday = useMemo(
    () => (birthdayTask ? (resolvedBirthdayContext || parseBirthdayTask(task)) : null),
    [birthdayTask, resolvedBirthdayContext, task],
  );

  const [language, setLanguage] = useState<BirthdayLanguage>(parsedBirthday?.language || 'es');
  const [langManuallyToggled, setLangManuallyToggled] = useState(false);

  useEffect(() => {
    if (!langManuallyToggled && parsedBirthday) {
      setLanguage(parsedBirthday.language);
    }
  }, [parsedBirthday, langManuallyToggled]);

  if (!birthdayTask || !parsedBirthday) {
    return (
      <button
        onClick={() => onTaskClick(task.id)}
        className="w-full bg-white rounded-lg border border-slate-200 hover:border-teal-300 hover:shadow-sm transition p-2 text-left flex items-center gap-2"
      >
        <div className={`w-2 h-2 rounded-full shrink-0 ${
          task.status === 'In Progress' ? 'bg-blue-500' :
          task.status === 'On Hold' ? 'bg-amber-500' :
          'bg-slate-300'
        }`} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1 min-w-0">
            <span className={`text-xs font-medium truncate ${titleColor}`}>
              {task.title}
            </span>
            {isRepeating && (
              <span
                title={repeatLabel ? `Repeats ${repeatLabel}` : 'Repeating task'}
                aria-label="Repeating task"
                className="text-xs leading-none font-semibold text-teal-600 shrink-0"
              >
                ↻
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 mt-0.5 flex-wrap">
            <span className={`text-[10px] px-1 py-0.5 rounded ${CATEGORY_COLORS[task.action_category]}`}>
              {task.action_category}
            </span>
            <span className={`text-[10px] px-1 py-0.5 rounded ${STATUS_COLORS[task.status]}`}>
              {task.status}
            </span>
            {dueDateLabel && (
              <span className={`text-[10px] ${dateColor}`}>
                {dueDateLabel}
              </span>
            )}
          </div>
        </div>
      </button>
    );
  }

  const canWhatsApp = hasValidBirthdayPhone(parsedBirthday.phone);
  const canEmail = hasValidBirthdayEmail(parsedBirthday.email);

  function handlePreviewWhatsApp(e: React.MouseEvent) {
    e.stopPropagation();
    if (!parsedBirthday || !canWhatsApp) return;
    onTaskClick(task.id, {
      focusBirthdayPreview: true,
      birthdayLanguage: language,
      birthdayChannel: 'whatsapp',
    });
  }

  function handlePreviewEmail(e: React.MouseEvent) {
    e.stopPropagation();
    if (!parsedBirthday || !canEmail) return;
    onTaskClick(task.id, {
      focusBirthdayPreview: true,
      birthdayLanguage: language,
      birthdayChannel: 'email',
    });
  }

  const whatsappTooltip = canWhatsApp
    ? `Preview & send WhatsApp (${language.toUpperCase()}) to ${parsedBirthday.phone}`
    : 'No valid phone number on file';

  const emailTooltip = canEmail
    ? `Preview & send Email (${language.toUpperCase()}) to ${parsedBirthday.email}`
    : 'No email address on file';

  return (
    <div className="w-full bg-white rounded-lg border border-amber-200/90 hover:border-teal-300 hover:shadow-sm transition p-2 text-left">
      <button
        type="button"
        onClick={() => onTaskClick(task.id, { focusBirthdayPreview: true, birthdayLanguage: language })}
        className="w-full text-left flex items-center gap-2"
      >
        <div className={`w-2 h-2 rounded-full shrink-0 ${
          task.status === 'In Progress' ? 'bg-blue-500' :
          task.status === 'On Hold' ? 'bg-amber-500' :
          'bg-amber-400'
        }`} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1 min-w-0">
            <span className={`text-xs font-medium truncate ${titleColor}`}>
              {task.title}
            </span>
            {isRepeating && (
              <span
                title={repeatLabel ? `Repeats ${repeatLabel}` : 'Repeating task'}
                aria-label="Repeating task"
                className="text-xs leading-none font-semibold text-teal-600 shrink-0"
              >
                ↻
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 mt-0.5 flex-wrap">
            <span className={`text-[10px] px-1 py-0.5 rounded ${CATEGORY_COLORS[task.action_category]}`}>
              {task.action_category}
            </span>
            <span className={`text-[10px] px-1 py-0.5 rounded ${STATUS_COLORS[task.status]}`}>
              {task.status}
            </span>
            {parsedBirthday.isUsingParentContact && (
              <span className="text-[10px] px-1 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">
                Parent Contact
              </span>
            )}
            {dueDateLabel && (
              <span className={`text-[10px] ${dateColor}`}>
                {dueDateLabel}
              </span>
            )}
          </div>
        </div>
      </button>

      <div className="flex items-center justify-between gap-1.5 mt-2 pt-1.5 border-t border-slate-100">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setLangManuallyToggled(true);
            setLanguage((prev) => (prev === 'es' ? 'en' : 'es'));
          }}
          title={`Greeting language: ${language.toUpperCase()} (click to switch ES/EN)`}
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold border border-slate-200 bg-slate-50 hover:bg-slate-100 transition"
        >
          <span className={language === 'es' ? 'text-teal-700 underline decoration-teal-500' : 'text-slate-400'}>ES</span>
          <span className="text-slate-300">/</span>
          <span className={language === 'en' ? 'text-teal-700 underline decoration-teal-500' : 'text-slate-400'}>EN</span>
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handlePreviewWhatsApp}
            disabled={!canWhatsApp}
            title={whatsappTooltip}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 transition disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <MessageCircle className="w-3 h-3" />
            <span>WhatsApp</span>
          </button>
          <button
            type="button"
            onClick={handlePreviewEmail}
            disabled={!canEmail}
            title={emailTooltip}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-teal-50 text-teal-700 border border-teal-200 hover:bg-teal-100 transition disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Mail className="w-3 h-3" />
            <span>Email</span>
          </button>
        </div>
      </div>
    </div>
  );
}

interface AppointmentBlockProps {
  appt: Appointment;
  profile?: Profile;
  topOffset: number;
  height: number;
  lane: number;
  laneCount: number;
  onClick: () => void;
}

function AppointmentBlock({ appt, profile, topOffset, height, lane, laneCount, onClick }: AppointmentBlockProps) {
  const color = profile?.calendar_color || '#6B7B8D';
  const widthPercent = 100 / laneCount;
  const light = isLightColor(color);
  const textColor = light ? 'text-slate-800' : 'text-white';
  const subTextColor = light ? 'text-slate-600' : 'text-white/80';
  const faintTextColor = light ? 'text-slate-500' : 'text-white/70';
  const dotColor = light ? 'bg-slate-400/60' : 'bg-white/70';

  const recurrenceLabel = formatRecurrenceLabel(appt.recurrence_rule);
  const isPhone = appt.meeting_type === 'phone';
  const subtitle = appt.is_personal
    ? `Personal · ${appt.appointment_type}`
    : (appt.title || appt.appointment_type);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`absolute rounded-lg shadow-sm px-3 py-1.5 text-left overflow-hidden transition hover:shadow-md hover:brightness-95 ${STATUS_BORDER[appt.status]}`}
      style={{
        top: `${topOffset}px`,
        height: `${height - 2}px`,
        left: `${lane * widthPercent}%`,
        width: `${widthPercent}%`,
        backgroundColor: color,
        zIndex: 1,
      }}
    >
      <div className="flex items-center justify-between gap-1.5">
        <div className={`font-semibold text-sm ${textColor} truncate flex items-center gap-1 min-w-0`}>
          {appt.is_personal && <Lock className="w-3.5 h-3.5 shrink-0 opacity-90" />}
          {recurrenceLabel && (
            <span title={`Repeats ${recurrenceLabel}`} className="inline-flex shrink-0 opacity-90">
              <Repeat className="w-3 h-3" />
            </span>
          )}
          <span className="truncate">{appt.client_name}</span>
        </div>
        {!appt.is_personal && (
          <span
            className={`inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 border shadow-xs ${
              isPhone
                ? 'bg-sky-50 text-sky-800 border-sky-200'
                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
            }`}
          >
            {isPhone ? <Phone className="w-2.5 h-2.5" /> : <MapPin className="w-2.5 h-2.5" />}
            <span>{isPhone ? 'Phone' : 'In-Person'}</span>
          </span>
        )}
      </div>
      <div className={`text-xs ${subTextColor} truncate`}>
        {subtitle}
        {recurrenceLabel ? ` · ${recurrenceLabel}` : ''}
      </div>
      {height >= 58 && (
        <div className={`text-xs ${faintTextColor} flex items-center gap-1 mt-0.5`}>
          <Clock className="w-3 h-3" />
          {formatTime12(appt.start_time)} – {formatTime12(appt.end_time)}
        </div>
      )}
      {height >= 80 && profile && (
        <div className="text-xs mt-0.5 flex items-center gap-1">
          <div className={`w-2 h-2 rounded-full ${dotColor}`} />
          <span className={`${subTextColor} truncate`}>{profile.full_name}</span>
        </div>
      )}
      {height >= 100 && (
        <div className={`text-xs ${faintTextColor} mt-0.5`}>{appt.status}</div>
      )}
    </button>
  );
}
