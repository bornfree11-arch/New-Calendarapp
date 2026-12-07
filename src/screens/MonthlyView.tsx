import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/context/AuthContext';
import { getProfiles, getAppointmentsByDateRange, getTasksByDateRange } from '@/lib/store';
import { Appointment, Profile, Task } from '@/types';
import { MonthCalendar } from '@/components/MonthCalendar';
import { CompactTaskList } from '@/components/CompactTaskList';
import { MonthlyObjectivesPanel } from '@/components/MonthlyObjectivesPanel';
import { SpiralSpine } from '@/components/PlannerBinder';
import {
  addMonths,
  formatDateISO,
  MONTH_NAMES,
  isEmbedded,
} from '@/lib/dateUtils';
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
} from 'lucide-react';

interface MonthlyViewProps {
  activeDate?: Date;
  onMonthChange?: (date: Date) => void;
  onSelectDate: (date: Date) => void;
  onOpenTasks: () => void;
  onOpenTask: (taskId: string) => void;
  onNewTask: () => void;
  dataVersion: number;
}

export function MonthlyView({
  activeDate,
  onMonthChange,
  onSelectDate,
  onOpenTasks,
  onOpenTask,
  onNewTask,
  dataVersion,
}: MonthlyViewProps) {
  const { profile: currentUser } = useAuth();
  const [internalDate, setInternalDate] = useState(new Date());
  const centerDate = activeDate ?? internalDate;

  const setCenterDate = useCallback(
    (next: Date) => {
      setInternalDate(next);
      onMonthChange?.(next);
    },
    [onMonthChange],
  );

  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [isMobile, setIsMobile] = useState(window.innerWidth < 1024);
  const embedded = isEmbedded();

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 1024);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const loadProfiles = useCallback(async () => {
    try {
      const p = await getProfiles();
      setProfiles(p);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load users.');
    }
  }, []);

  const loadAppointments = useCallback(async () => {
    setLoading(true);
    setError('');
    const prevMonth = addMonths(centerDate, -1);
    const nextMonth = addMonths(centerDate, 1);
    const startDate = new Date(prevMonth.getFullYear(), prevMonth.getMonth(), 1);
    const endDate = new Date(nextMonth.getFullYear(), nextMonth.getMonth() + 1, 0);

    try {
      const [a, t] = await Promise.all([
        getAppointmentsByDateRange(formatDateISO(startDate), formatDateISO(endDate), currentUser?.id ?? null),
        getTasksByDateRange(formatDateISO(startDate), formatDateISO(endDate)),
      ]);
      setAppointments(a);
      setTasks(t);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load appointments.');
    } finally {
      setLoading(false);
    }
  }, [centerDate, currentUser?.id]);

  useEffect(() => { loadProfiles(); }, [loadProfiles, dataVersion]);
  useEffect(() => { loadAppointments(); }, [loadAppointments, dataVersion]);

  const prevMonth = addMonths(centerDate, -1);
  const nextMonth = addMonths(centerDate, 1);

  function handleMonthNav(direction: -1 | 1) {
    setCenterDate(addMonths(centerDate, direction));
  }

  function handleToday() {
    setCenterDate(new Date());
  }

  function handleSideMonthClick(date: Date) {
    const newCenter = new Date(date.getFullYear(), date.getMonth(), 15);
    setCenterDate(newCenter);
  }

  function handleDateClick(date: Date) {
    setSelectedDate(date);
    setCenterDate(new Date(date.getFullYear(), date.getMonth(), 15));
    onSelectDate(date);
  }

  return (
    <div className="w-full flex-1 flex flex-col">
      <div className={`w-full flex-1 flex flex-col ${embedded ? 'px-2 lg:px-3 py-2.5' : 'px-3 lg:px-6 py-4'}`}>
        {/* Month Navigation Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4 pb-3 border-b border-slate-200/80">
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => handleMonthNav(-1)}
              className="w-9 h-9 flex items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-slate-50 transition"
              aria-label="Previous month"
            >
              <ChevronLeft className="w-5 h-5 text-slate-600" />
            </button>
            <h2 className="text-lg font-semibold text-slate-800 min-w-[160px] text-center">
              {MONTH_NAMES[centerDate.getMonth()]} {centerDate.getFullYear()}
            </h2>
            <button
              type="button"
              onClick={() => handleMonthNav(1)}
              className="w-9 h-9 flex items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-slate-50 transition"
              aria-label="Next month"
            >
              <ChevronRight className="w-5 h-5 text-slate-600" />
            </button>
          </div>
          <button
            type="button"
            onClick={handleToday}
            className="px-4 py-1.5 text-sm font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition"
          >
            Today
          </button>
        </div>

        {error && (
          <div className="mb-4 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3">
            {error}
          </div>
        )}

        {/* Two-Page Spiral Planner Spread */}
        <div className={`flex-1 grid gap-4 lg:gap-0 items-stretch ${isMobile ? 'grid-cols-1' : 'lg:grid-cols-[1.55fr_auto_1fr]'}`}>
          {/* Left Page: Main Monthly Calendar Grid + Compact Prev/Next Previews */}
          <div className="flex flex-col gap-4 lg:pr-3 min-w-0">
            <div className="bg-white/90 rounded-xl border border-slate-200/90 p-3 sm:p-4 lg:p-5">
              {loading && (
                <div className="text-center py-6 text-slate-400 text-sm flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading calendar...
                </div>
              )}
              <MonthCalendar
                year={centerDate.getFullYear()}
                month={centerDate.getMonth()}
                appointments={appointments}
                profiles={profiles}
                tasks={tasks}
                selectedDate={selectedDate}
                onDateClick={handleDateClick}
                onTaskClick={onOpenTask}
              />
            </div>

            {!isMobile && (
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-white/90 rounded-xl border border-slate-200/90 p-3.5">
                  <MonthCalendar
                    year={prevMonth.getFullYear()}
                    month={prevMonth.getMonth()}
                    appointments={appointments}
                    profiles={profiles}
                    tasks={tasks}
                    selectedDate={selectedDate}
                    onDateClick={handleDateClick}
                    onHeaderClick={() => handleSideMonthClick(prevMonth)}
                    compact
                  />
                </div>
                <div className="bg-white/90 rounded-xl border border-slate-200/90 p-3.5">
                  <MonthCalendar
                    year={nextMonth.getFullYear()}
                    month={nextMonth.getMonth()}
                    appointments={appointments}
                    profiles={profiles}
                    tasks={tasks}
                    selectedDate={selectedDate}
                    onDateClick={handleDateClick}
                    onHeaderClick={() => handleSideMonthClick(nextMonth)}
                    compact
                  />
                </div>
              </div>
            )}
          </div>

          {/* Center Spine Crease & Metallic Spiral Rings */}
          {!isMobile && <SpiralSpine ringCount={15} />}

          {/* Right Page: Private Monthly Objectives + Compact Task List */}
          <div className="flex flex-col gap-4 lg:pl-3 min-w-0">
            <MonthlyObjectivesPanel
              userId={currentUser?.id ?? ''}
              currentUser={currentUser}
              year={centerDate.getFullYear()}
              month={centerDate.getMonth()}
            />

            <CompactTaskList
              onOpenTask={onOpenTask}
              onOpenTasksScreen={onOpenTasks}
              onNewTask={onNewTask}
              dataVersion={dataVersion}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
