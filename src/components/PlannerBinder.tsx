import React from 'react';
import { MONTH_NAMES } from '@/lib/dateUtils';

const MONTH_TAB_LABELS = [
  'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
  'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC',
];

// Soft pastel paper tab palette (no orange hues)
const MONTH_PASTEL_COLORS = [
  { bg: '#E3EEF8', activeBg: '#D4E6F6', border: '#B9D3EC', accent: '#3B6E9C' }, // JAN - Powder Blue
  { bg: '#F5E4EC', activeBg: '#EED4E0', border: '#DFB6C9', accent: '#9B4D70' }, // FEB - Blush Rose
  { bg: '#E1F2EB', activeBg: '#CFEADF', border: '#AED8C7', accent: '#2E7D63' }, // MAR - Soft Mint
  { bg: '#EDE6F7', activeBg: '#E0D5F2', border: '#C7B5E6', accent: '#6B4E9B' }, // APR - Lavender
  { bg: '#E7F3E2', activeBg: '#D8EAD0', border: '#BAD8AE', accent: '#487A3B' }, // MAY - Sage
  { bg: '#F6F0DC', activeBg: '#EFE5C5', border: '#DDD0A3', accent: '#8A7430' }, // JUN - Soft Cream
  { bg: '#DFEFF4', activeBg: '#CEE5ED', border: '#ABD0DC', accent: '#2E6F82' }, // JUL - Ice Teal
  { bg: '#EFE6F2', activeBg: '#E4D5E9', border: '#CBB4D4', accent: '#754C84' }, // AUG - Lilac
  { bg: '#E5EFEA', activeBg: '#D5E5DE', border: '#B4CFC3', accent: '#3E6E5B' }, // SEP - Eucalyptus
  { bg: '#EDEAE4', activeBg: '#E2DDD4', border: '#C9C2B5', accent: '#6D6455' }, // OCT - Warm Stone
  { bg: '#E4EBF5', activeBg: '#D4E0F0', border: '#B6C9E3', accent: '#3F5E8C' }, // NOV - Periwinkle
  { bg: '#EBE8F4', activeBg: '#DDD8EC', border: '#C2B9DB', accent: '#5D518A' }, // DEC - Mist Violet
];

interface PlannerBinderProps {
  activeMonth: number; // 0-11
  activeYear: number;
  onSelectMonth: (monthIndex: number) => void;
  footer?: React.ReactNode;
  embedded?: boolean;
  children: React.ReactNode;
}

export function PlannerBinder({
  activeMonth,
  activeYear,
  onSelectMonth,
  footer,
  embedded = false,
  children,
}: PlannerBinderProps) {
  const leftMonths = MONTH_TAB_LABELS
    .map((label, idx) => ({ label, idx }))
    .filter(({ idx }) => idx <= activeMonth);

  const rightMonths = MONTH_TAB_LABELS
    .map((label, idx) => ({ label, idx }))
    .filter(({ idx }) => idx > activeMonth);

  return (
    <div className={`w-full flex-1 flex flex-col ${embedded ? 'p-1.5 sm:p-2' : 'p-2 sm:p-3 lg:p-4'}`}>
      {/* Outer Soft Neutral Binder Backing */}
      <div className="bg-slate-200/70 p-2 md:p-4 rounded-2xl flex-1 flex flex-col shadow-inner border border-slate-300/60">
        {/* Mobile Horizontal Month Tab Strip */}
        <div
          className="flex md:hidden items-center gap-1 overflow-x-auto no-scrollbar pb-2 px-0.5"
          role="tablist"
          aria-label="Months"
        >
          {MONTH_TAB_LABELS.map((label, idx) => {
            const palette = MONTH_PASTEL_COLORS[idx];
            const isActive = idx === activeMonth;
            return (
              <button
                key={label}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-label={`${MONTH_NAMES[idx]} ${activeYear}`}
                onClick={() => onSelectMonth(idx)}
                style={{
                  backgroundColor: isActive ? palette.activeBg : palette.bg,
                  borderColor: palette.border,
                }}
                className={`px-2.5 py-1.5 rounded-t-lg border text-[11px] font-semibold tracking-wider shrink-0 transition ${
                  isActive
                    ? 'text-slate-900 shadow-sm ring-1 ring-slate-400/40'
                    : 'text-slate-600 hover:text-slate-900 opacity-85 hover:opacity-100'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* Desktop Spread Row: Left Tabs + Paper Sheet + Right Tabs */}
        <div className="flex-1 flex items-stretch min-w-0">
          {/* Left Edge Pastel Month Tabs (<= activeMonth) */}
          <nav
            aria-label="Past and current months"
            className="hidden md:flex flex-col justify-start pt-6 gap-1 shrink-0 z-10 -mr-px"
          >
            {leftMonths.map(({ label, idx }) => {
              const palette = MONTH_PASTEL_COLORS[idx];
              const isActive = idx === activeMonth;
              return (
                <button
                  key={label}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  aria-label={`View ${MONTH_NAMES[idx]} ${activeYear}`}
                  title={`${MONTH_NAMES[idx]} ${activeYear}`}
                  onClick={() => onSelectMonth(idx)}
                  style={{
                    backgroundColor: isActive ? '#FCFBF9' : palette.bg,
                    borderColor: isActive ? '#CBD5E1' : palette.border,
                    boxShadow: isActive
                      ? '-2px 2px 5px rgba(15, 23, 42, 0.08)'
                      : '-1px 1px 2px rgba(15, 23, 42, 0.05)',
                  }}
                  className={`relative w-10 py-2 rounded-l-lg border border-r-0 text-[10px] tracking-wider transition-all select-none flex items-center justify-center ${
                    isActive
                      ? 'font-bold text-slate-900 -ml-1 w-11 z-20'
                      : 'font-semibold text-slate-700 hover:text-slate-900 hover:-translate-x-0.5'
                  }`}
                >
                  <span
                    className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r-full"
                    style={{ backgroundColor: palette.accent, opacity: isActive ? 1 : 0.45 }}
                  />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          {/* Crisp Off-White Paper Sheet */}
          <div className="flex-1 min-w-0 bg-[#FCFBF9] rounded-xl shadow-md border border-slate-200 flex flex-col overflow-x-clip relative z-10">
            <div className="flex-1 flex flex-col min-w-0">{children}</div>

            {footer && (
              <footer className="border-t border-slate-200/80 bg-[#F7F5F0]/80 rounded-b-xl px-3 sm:px-5 py-2.5 shrink-0">
                {footer}
              </footer>
            )}
          </div>

          {/* Right Edge Pastel Month Tabs (> activeMonth) */}
          {rightMonths.length > 0 && (
            <nav
              aria-label="Upcoming months"
              className="hidden md:flex flex-col justify-start pt-6 gap-1 shrink-0 z-10 -ml-px"
            >
              {rightMonths.map(({ label, idx }) => {
                const palette = MONTH_PASTEL_COLORS[idx];
                return (
                  <button
                    key={label}
                    type="button"
                    aria-label={`View ${MONTH_NAMES[idx]} ${activeYear}`}
                    title={`${MONTH_NAMES[idx]} ${activeYear}`}
                    onClick={() => onSelectMonth(idx)}
                    style={{
                      backgroundColor: palette.bg,
                      borderColor: palette.border,
                      boxShadow: '1px 1px 2px rgba(15, 23, 42, 0.05)',
                    }}
                    className="relative w-10 py-2 rounded-r-lg border border-l-0 text-[10px] font-semibold tracking-wider text-slate-700 hover:text-slate-900 hover:translate-x-0.5 transition-all select-none flex items-center justify-center"
                  >
                    <span
                      className="absolute right-0 top-1.5 bottom-1.5 w-1 rounded-l-full"
                      style={{ backgroundColor: palette.accent, opacity: 0.45 }}
                    />
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>
          )}
        </div>
      </div>
    </div>
  );
}

interface SpiralSpineProps {
  ringCount?: number;
  className?: string;
}

/**
 * Center spine crease with realistic metallic brushed gold spiral rings
 * (strictly metallic gold/silver stops, never orange).
 */
export function SpiralSpine({ ringCount = 15, className = '' }: SpiralSpineProps) {
  return (
    <div
      aria-hidden="true"
      className={`hidden lg:flex flex-col justify-between items-center w-9 xl:w-10 shrink-0 relative py-5 select-none ${className}`}
    >
      {/* Left & Right Page Fold Shadows + Center Spine Crease */}
      <div className="pointer-events-none absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-transparent to-slate-900/[0.045]" />
      <div className="pointer-events-none absolute inset-y-0 right-0 w-3 bg-gradient-to-l from-transparent to-slate-900/[0.045]" />
      <div className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 w-[2px] bg-gradient-to-b from-slate-200/60 via-slate-300/90 to-slate-200/60 shadow-[0_0_4px_rgba(15,23,42,0.12)]" />

      {/* Punched Holes + Metallic Brushed Gold Spiral Rings */}
      {Array.from({ length: ringCount }).map((_, idx) => (
        <div key={idx} className="relative w-full flex items-center justify-between px-0.5 h-5">
          {/* Left Page Punched Hole */}
          <span
            className="w-2.5 h-2.5 rounded-full bg-slate-300/85 border border-slate-400/40 shrink-0"
            style={{ boxShadow: 'inset 0 1px 2px rgba(15, 23, 42, 0.28)' }}
          />
          {/* Right Page Punched Hole */}
          <span
            className="w-2.5 h-2.5 rounded-full bg-slate-300/85 border border-slate-400/40 shrink-0"
            style={{ boxShadow: 'inset 0 1px 2px rgba(15, 23, 42, 0.28)' }}
          />

          {/* Metallic Brushed Gold Double-Coil Wire Ring */}
          <div className="pointer-events-none absolute left-1 right-1 top-1/2 -translate-y-1/2 flex flex-col gap-[2px]">
            <div
              className="h-[4px] rounded-full"
              style={{
                background:
                  'linear-gradient(90deg, #8F6B14 0%, #D4AF37 22%, #F3E5AB 48%, #D4AF37 74%, #9E7B1C 100%)',
                boxShadow:
                  '0 1.5px 2.5px rgba(15, 23, 42, 0.28), inset 0 0.5px 0.5px rgba(255, 255, 255, 0.7)',
              }}
            />
            <div
              className="h-[3px] rounded-full mx-[1px]"
              style={{
                background:
                  'linear-gradient(90deg, #9E7B1C 0%, #CBD5E1 12%, #E8D58E 46%, #F8FAFC 62%, #B8860B 100%)',
                boxShadow: '0 1px 2px rgba(15, 23, 42, 0.2)',
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
