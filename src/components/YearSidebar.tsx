import { useState, useEffect, useRef } from 'react';
import { useAuth } from '@/context/AuthContext';
import { getAppointmentDatesForYear } from '@/lib/store';
import {
  MONTH_NAMES,
  DAY_NAMES_MIN,
  formatDateISO,
  getDaysInMonth,
  getFirstDayOfMonth,
  isSameDay,
  isToday,
} from '@/lib/dateUtils';
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Calendar,
} from 'lucide-react';

interface YearSidebarProps {
  selectedDate: Date;
  onSelectDate: (date: Date) => void;
  dataVersion: number;
}

export function YearSidebar({
  selectedDate,
  onSelectDate,
  dataVersion,
}: YearSidebarProps) {
  const { profile: currentUser } = useAuth();
  const [miniCalendarYear, setMiniCalendarYear] = useState(() => selectedDate.getFullYear());
  const [mobileMiniCalOpen, setMobileMiniCalOpen] = useState(false);
  const [appointmentDates, setAppointmentDates] = useState<Set<string>>(() => new Set());
  const miniCalScrollRef = useRef<HTMLDivElement | null>(null);
  const mobileCalScrollRef = useRef<HTMLDivElement | null>(null);
  const monthRefs = useRef<(HTMLDivElement | null)[]>([]);

  const selectedYear = selectedDate.getFullYear();
  const selectedMonth = selectedDate.getMonth();
  const selectedISO = formatDateISO(selectedDate);

  useEffect(() => {
    setMiniCalendarYear(selectedYear);
  }, [selectedYear]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const dates = await getAppointmentDatesForYear(miniCalendarYear, currentUser?.id ?? null);
        if (active) {
          setAppointmentDates(dates);
        }
      } catch {
        // Best-effort — keep previous set on transient failure
      }
    })();
    return () => {
      active = false;
    };
  }, [miniCalendarYear, currentUser?.id, dataVersion]);

  useEffect(() => {
    if (miniCalendarYear !== selectedYear) return;
    const container = miniCalScrollRef.current;
    const monthEl = monthRefs.current[selectedMonth];
    if (!container || !monthEl) return;
    const elTop = monthEl.offsetTop;
    const elBottom = elTop + monthEl.offsetHeight;
    const viewTop = container.scrollTop;
    const viewBottom = viewTop + container.clientHeight;
    if (elTop < viewTop + 8 || elBottom > viewBottom - 8) {
      container.scrollTo({
        top: Math.max(0, elTop - 8),
        behavior: 'smooth',
      });
    }
  }, [selectedISO, miniCalendarYear, selectedYear, selectedMonth]);

  function handleDayClick(cellDate: Date) {
    setMobileMiniCalOpen(false);
    onSelectDate(cellDate);
  }

  function renderCalendarBody(scrollRef?: React.RefObject<HTMLDivElement | null>, trackMonthRefs = false) {
    return (
      <>
        <div className="bg-white border-b border-slate-200 px-3 py-2 flex items-center justify-between shrink-0">
          <button
            type="button"
            onClick={() => setMiniCalendarYear((y) => y - 1)}
            aria-label="Previous Year"
            className="p-1 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-sm font-semibold text-slate-800 tabular-nums">
            {miniCalendarYear}
          </span>
          <button
            type="button"
            onClick={() => setMiniCalendarYear((y) => y + 1)}
            aria-label="Next Year"
            className="p-1 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div
          ref={scrollRef}
          className="relative flex-1 overflow-y-auto p-2.5 pr-1.5 space-y-3"
        >
          {MONTH_NAMES.map((monthName, monthIdx) => {
            const daysInMonth = getDaysInMonth(miniCalendarYear, monthIdx);
            const firstDay = getFirstDayOfMonth(miniCalendarYear, monthIdx);

            return (
              <div
                key={monthName}
                ref={
                  trackMonthRefs
                    ? (el) => {
                        monthRefs.current[monthIdx] = el;
                      }
                    : undefined
                }
              >
                <div className="text-xs font-semibold text-slate-700 mb-1 px-1">
                  {monthName}
                </div>
                <div className="grid grid-cols-7 mb-0.5">
                  {DAY_NAMES_MIN.map((d, idx) => (
                    <div
                      key={idx}
                      className="text-center text-[10px] font-medium text-slate-400"
                    >
                      {d}
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-y-0.5">
                  {Array.from({ length: firstDay }).map((_, idx) => (
                    <div key={`empty-${idx}`} className="h-6" />
                  ))}
                  {Array.from({ length: daysInMonth }, (_, idx) => idx + 1).map((dayNum) => {
                    const cellDate = new Date(miniCalendarYear, monthIdx, dayNum);
                    const cellISO = formatDateISO(cellDate);
                    const isSelected = isSameDay(cellDate, selectedDate);
                    const isCellToday = isToday(cellDate);
                    const hasAppts = appointmentDates.has(cellISO);

                    let buttonClasses = 'text-slate-700 hover:bg-slate-100';
                    if (isCellToday && isSelected) {
                      buttonClasses = 'bg-slate-900 text-white font-bold ring-2 ring-sky-400 hover:bg-slate-800';
                    } else if (isCellToday) {
                      buttonClasses = 'bg-slate-900 text-white font-bold hover:bg-slate-800';
                    } else if (isSelected) {
                      buttonClasses = 'bg-sky-200 text-slate-900 font-semibold ring-1 ring-sky-400 hover:bg-sky-300';
                    }

                    let numberClasses = 'leading-none';
                    if (hasAppts) {
                      if (isCellToday) {
                        numberClasses = 'leading-none underline decoration-2 underline-offset-2 decoration-teal-300';
                      } else if (isSelected) {
                        numberClasses = 'leading-none underline decoration-2 underline-offset-2 decoration-slate-900';
                      } else {
                        numberClasses = 'leading-none font-medium text-slate-900 underline decoration-2 underline-offset-2 decoration-teal-600';
                      }
                    }

                    return (
                      <button
                        key={dayNum}
                        type="button"
                        onClick={() => handleDayClick(cellDate)}
                        aria-current={isSelected ? 'date' : undefined}
                        className={`h-6 w-6 mx-auto flex items-center justify-center rounded-full text-[11px] tabular-nums transition ${buttonClasses}`}
                      >
                        <span className={numberClasses}>{dayNum}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </>
    );
  }

  return (
    <>
      {/* Mobile Collapsible 12-Month Jump */}
      <div className="lg:hidden px-3 pt-2.5 pb-1 bg-slate-50">
        <button
          type="button"
          onClick={() => setMobileMiniCalOpen((prev) => !prev)}
          aria-expanded={mobileMiniCalOpen}
          className="w-full flex items-center justify-between px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-700 hover:bg-slate-50 transition shadow-sm"
        >
          <span className="flex items-center gap-2">
            <Calendar className="w-3.5 h-3.5 text-teal-600" />
            <span>12-Month Calendar ({miniCalendarYear})</span>
          </span>
          {mobileMiniCalOpen ? (
            <ChevronUp className="w-4 h-4 text-slate-400" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400" />
          )}
        </button>

        {mobileMiniCalOpen && (
          <div className="mt-2 bg-white rounded-xl border border-slate-200 overflow-hidden flex flex-col max-h-[60vh]">
            {renderCalendarBody(mobileCalScrollRef, false)}
          </div>
        )}
      </div>

      {/* Desktop Persistent 12-Month Sidebar */}
      <aside
        aria-label="12-Month Mini Calendar"
        className="hidden lg:flex lg:flex-col lg:w-60 xl:w-64 shrink-0 lg:sticky lg:top-14 lg:self-start lg:h-[calc(100vh-3.5rem)] bg-white border-r border-slate-200 select-none"
      >
        {renderCalendarBody(miniCalScrollRef, true)}
      </aside>
    </>
  );
}
