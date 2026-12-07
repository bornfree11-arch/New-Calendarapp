import { Profile, COLOR_PALETTE, isLightColor } from '@/types';
import { getInitials } from '@/lib/dateUtils';

export function ColorLegend({ profiles }: { profiles: Profile[] }) {
  const activeProfiles = profiles.filter(p => p.status === 'active');
  if (activeProfiles.length === 0) return null;

  return (
    <div
      aria-label="User color legend"
      className="flex items-center gap-4 overflow-x-auto no-scrollbar whitespace-nowrap"
    >
      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 shrink-0">
        Staff
      </span>
      <div className="flex items-center gap-4 shrink-0">
        {activeProfiles.map(p => {
          const colorName = COLOR_PALETTE.find(c => c.value === p.calendar_color)?.name || 'Custom';
          const light = isLightColor(p.calendar_color);
          return (
            <div
              key={p.id}
              title={`${p.full_name} (${colorName})`}
              className="flex items-center gap-1.5 shrink-0"
            >
              <span
                className={`w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-bold shrink-0 border border-slate-900/10 ${
                  light ? 'text-slate-800' : 'text-white'
                }`}
                style={{ backgroundColor: p.calendar_color }}
              >
                {getInitials(p.full_name)}
              </span>
              <span className="text-xs font-medium text-slate-700">{p.full_name}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
