import { useMemo } from 'react';
import {
  RecurrenceConfig,
  RecurrenceFrequency,
  MAX_RECURRENCE_OCCURRENCES,
  MAX_RECURRENCE_INTERVAL,
  WEEKDAY_SHORT_LABELS,
  addCalendarMonthsISO,
  getEndOfYearISO,
  getWeekdayForISO,
  isValidISODate,
  formatISOAsMMDDYYYY,
  formatRecurrenceSummary,
  generateRecurrenceDates,
  getUnitLabel,
  clampInterval,
  clampOccurrenceCount,
  computeDefaultEndDate,
} from '@/utils/recurrenceEngine';
import { Repeat, Calendar, Hash, AlertCircle } from 'lucide-react';

export interface RecurrenceCardProps {
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  config: RecurrenceConfig;
  onChange: (next: RecurrenceConfig) => void;
  startDate: string; // YYYY-MM-DD (may be empty if not selected yet)
  itemLabel?: 'task' | 'appointment';
  disabled?: boolean;
  hidePreview?: boolean;
}

const FREQUENCY_OPTIONS: { value: RecurrenceFrequency; label: string }[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'yearly', label: 'Yearly' },
];

export function RecurrenceCard({
  enabled,
  onEnabledChange,
  config,
  onChange,
  startDate,
  itemLabel = 'task',
  disabled = false,
  hidePreview = false,
}: RecurrenceCardProps) {
  const hasStartDate = isValidISODate(startDate);

  const presets = useMemo(() => {
    if (!hasStartDate) return [];
    return [
      { label: '+1M', date: addCalendarMonthsISO(startDate, 1) },
      { label: '+3M', date: addCalendarMonthsISO(startDate, 3) },
      { label: '+6M', date: addCalendarMonthsISO(startDate, 6) },
      { label: 'Year End', date: getEndOfYearISO(startDate) },
    ];
  }, [hasStartDate, startDate]);

  const previewDates = useMemo(() => {
    if (!enabled || !hasStartDate) return [];
    return generateRecurrenceDates(config, startDate);
  }, [enabled, hasStartDate, config, startDate]);

  const summaryText = useMemo(() => {
    if (!enabled) return '';
    return formatRecurrenceSummary(config, hasStartDate ? startDate : null);
  }, [enabled, config, hasStartDate, startDate]);

  const endBeforeStart =
    enabled &&
    hasStartDate &&
    config.endMode === 'date' &&
    isValidISODate(config.endDate) &&
    config.endDate < startDate;

  const hitSafetyCap =
    enabled &&
    hasStartDate &&
    config.endMode === 'date' &&
    previewDates.length >= MAX_RECURRENCE_OCCURRENCES;

  function handleFrequencyChange(nextFreq: RecurrenceFrequency) {
    const nextWeekdays =
      nextFreq === 'weekly'
        ? config.weekdays.length > 0
          ? config.weekdays
          : [hasStartDate ? getWeekdayForISO(startDate) : 1]
        : config.weekdays;

    const nextEndDate =
      config.endMode === 'date' && (!isValidISODate(config.endDate) || (hasStartDate && config.endDate < startDate))
        ? computeDefaultEndDate(hasStartDate ? startDate : '', nextFreq)
        : config.endDate;

    onChange({
      ...config,
      frequency: nextFreq,
      weekdays: nextWeekdays,
      endDate: nextEndDate,
    });
  }

  function handleIntervalChange(raw: string) {
    const parsed = parseInt(raw, 10);
    if (Number.isNaN(parsed)) {
      onChange({ ...config, interval: 1 });
      return;
    }
    onChange({ ...config, interval: clampInterval(parsed) });
  }

  function handleToggleWeekday(dayIndex: number) {
    const exists = config.weekdays.includes(dayIndex);
    if (exists && config.weekdays.length === 1) {
      // Always keep at least one weekday active
      return;
    }
    const nextDays = exists
      ? config.weekdays.filter((d) => d !== dayIndex)
      : [...config.weekdays, dayIndex].sort((a, b) => a - b);
    onChange({ ...config, weekdays: nextDays });
  }

  function handleEndModeChange(nextMode: 'date' | 'count') {
    if (nextMode === 'date') {
      const fallbackEnd =
        isValidISODate(config.endDate) && (!hasStartDate || config.endDate >= startDate)
          ? config.endDate
          : computeDefaultEndDate(hasStartDate ? startDate : '', config.frequency);
      onChange({ ...config, endMode: 'date', endDate: fallbackEnd });
    } else {
      onChange({
        ...config,
        endMode: 'count',
        count: clampOccurrenceCount(config.count || 10),
      });
    }
  }

  function handleCountChange(raw: string) {
    const parsed = parseInt(raw, 10);
    if (Number.isNaN(parsed)) {
      onChange({ ...config, count: 1 });
      return;
    }
    onChange({ ...config, count: clampOccurrenceCount(parsed) });
  }

  const unitLabel = getUnitLabel(config.frequency, config.interval);

  return (
    <div
      className={`border rounded-xl transition ${
        enabled
          ? 'border-teal-200 bg-teal-50/30'
          : 'border-slate-200 bg-slate-50/50'
      }`}
    >
      {/* Trigger Row */}
      <label
        className={`flex items-center justify-between gap-2 px-3.5 py-2.5 select-none ${
          disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <input
            type="checkbox"
            checked={enabled}
            disabled={disabled}
            onChange={(e) => onEnabledChange(e.target.checked)}
            className="w-4 h-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
          />
          <Repeat
            className={`w-4 h-4 shrink-0 ${
              enabled ? 'text-teal-600' : 'text-slate-400'
            }`}
          />
          <span className="text-sm font-medium text-slate-800 whitespace-nowrap">
            Repeat
          </span>
        </div>
        {!enabled && (
          <span className="text-xs text-slate-400 truncate">
            Does not repeat
          </span>
        )}
        {enabled && hasStartDate && previewDates.length > 0 && (
          <span className="text-xs font-medium text-teal-700 tabular-nums whitespace-nowrap shrink-0">
            {previewDates.length} {previewDates.length === 1 ? 'date' : 'dates'}
          </span>
        )}
      </label>

      {/* Expandable Card Body */}
      {enabled && (
        <div className="px-3.5 pb-3.5 pt-2.5 border-t border-teal-200/70 space-y-3.5">
          {/* Frequency Segmented Control */}
          <div>
            <div className="text-xs font-medium text-slate-600 mb-1.5">
              Frequency
            </div>
            <div
              role="group"
              aria-label="Repeat frequency"
              className="grid grid-cols-4 gap-1 p-1 bg-white border border-slate-200 rounded-lg"
            >
              {FREQUENCY_OPTIONS.map((opt) => {
                const active = config.frequency === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={disabled}
                    onClick={() => handleFrequencyChange(opt.value)}
                    className={`px-2 py-1.5 text-xs font-semibold rounded-md transition whitespace-nowrap ${
                      active
                        ? 'bg-teal-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-800'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Interval Row */}
          <div className="flex items-center gap-2.5 flex-wrap">
            <label
              htmlFor={`recurrence-interval-${itemLabel}`}
              className="text-xs font-medium text-slate-600 whitespace-nowrap"
            >
              Every
            </label>
            <input
              id={`recurrence-interval-${itemLabel}`}
              type="number"
              min={1}
              max={MAX_RECURRENCE_INTERVAL}
              disabled={disabled}
              value={config.interval}
              onChange={(e) => handleIntervalChange(e.target.value)}
              className="w-20 px-2.5 py-1.5 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none tabular-nums text-center"
            />
            <span className="text-sm text-slate-700 font-medium">
              {unitLabel}
            </span>
          </div>

          {/* Weekday Picker (when Weekly is active) */}
          {config.frequency === 'weekly' && (
            <div>
              <div className="text-xs font-medium text-slate-600 mb-1.5">
                Repeat on
              </div>
              <div
                role="group"
                aria-label="Days of the week"
                className="grid grid-cols-7 gap-1"
              >
                {WEEKDAY_SHORT_LABELS.map((dayLabel, idx) => {
                  const selected = config.weekdays.includes(idx);
                  return (
                    <button
                      key={dayLabel}
                      type="button"
                      disabled={disabled}
                      aria-pressed={selected}
                      onClick={() => handleToggleWeekday(idx)}
                      className={`py-1.5 px-1 text-xs font-semibold rounded-lg border transition whitespace-nowrap ${
                        selected
                          ? 'bg-teal-600 text-white border-teal-600 shadow-xs'
                          : 'bg-white text-slate-600 border-slate-200 hover:border-teal-300 hover:text-teal-700'
                      }`}
                    >
                      {dayLabel}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* End Range Condition */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-medium text-slate-600">Ends</span>
              <div className="inline-flex p-0.5 bg-white border border-slate-200 rounded-lg">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => handleEndModeChange('date')}
                  className={`flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md transition whitespace-nowrap ${
                    config.endMode === 'date'
                      ? 'bg-teal-600 text-white'
                      : 'text-slate-600 hover:text-slate-800'
                  }`}
                >
                  <Calendar className="w-3 h-3" />
                  Until date
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => handleEndModeChange('count')}
                  className={`flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md transition whitespace-nowrap ${
                    config.endMode === 'count'
                      ? 'bg-teal-600 text-white'
                      : 'text-slate-600 hover:text-slate-800'
                  }`}
                >
                  <Hash className="w-3 h-3" />
                  After X occurrences
                </button>
              </div>
            </div>

            {config.endMode === 'date' ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <input
                    type="date"
                    aria-label="Repeat until date"
                    disabled={disabled}
                    min={hasStartDate ? startDate : undefined}
                    value={config.endDate}
                    onChange={(e) =>
                      onChange({ ...config, endDate: e.target.value })
                    }
                    className="flex-1 min-w-[160px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none tabular-nums"
                  />
                  {isValidISODate(config.endDate) && (
                    <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {formatISOAsMMDDYYYY(config.endDate)}
                    </span>
                  )}
                </div>
                {presets.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {presets.map((preset) => {
                      const isActive = config.endDate === preset.date;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          disabled={disabled}
                          onClick={() =>
                            onChange({
                              ...config,
                              endMode: 'date',
                              endDate: preset.date,
                            })
                          }
                          className={`px-2.5 py-1 text-xs font-medium rounded-md border transition whitespace-nowrap ${
                            isActive
                              ? 'bg-teal-600 text-white border-teal-600'
                              : 'bg-white text-slate-600 border-slate-200 hover:border-teal-300 hover:text-teal-700'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="text-xs text-slate-600">After</span>
                <input
                  type="number"
                  aria-label="Number of occurrences"
                  min={1}
                  max={MAX_RECURRENCE_OCCURRENCES}
                  disabled={disabled}
                  value={config.count}
                  onChange={(e) => handleCountChange(e.target.value)}
                  className="w-20 px-2.5 py-1.5 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none tabular-nums text-center"
                />
                <span className="text-sm text-slate-700 font-medium">
                  {config.count === 1 ? 'occurrence' : 'occurrences'}
                </span>
                <span className="text-xs text-slate-400 tabular-nums">
                  (max {MAX_RECURRENCE_OCCURRENCES})
                </span>
              </div>
            )}
          </div>

          {/* Live Preview Banner */}
          {!hidePreview && (
            <div>
              {!hasStartDate ? (
                <div className="flex items-center gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>
                    Select a {itemLabel === 'task' ? 'due date' : 'start date'} above to preview repeating occurrences.
                  </span>
                </div>
              ) : endBeforeStart ? (
                <div className="flex items-center gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                  <span>
                    End date must be on or after {formatISOAsMMDDYYYY(startDate)}.
                  </span>
                </div>
              ) : (
                <div className="flex items-start gap-2 text-xs font-medium text-teal-900 bg-white border border-teal-200 rounded-lg px-3 py-2">
                  <Repeat className="w-3.5 h-3.5 text-teal-600 shrink-0 mt-0.5" />
                  <div className="min-w-0 leading-relaxed tabular-nums">
                    <span>{summaryText}</span>
                    {hitSafetyCap && (
                      <span className="text-slate-500 font-normal">
                        {' '}· capped at {MAX_RECURRENCE_OCCURRENCES} occurrences
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
