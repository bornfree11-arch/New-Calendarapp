import { useState, useEffect } from 'react';
import { MONTH_NAMES } from '@/lib/dateUtils';
import { Check, Plus, Trash2, Lock } from 'lucide-react';

interface GoalItem {
  id: string;
  text: string;
  done: boolean;
}

interface StoredObjectives {
  goals: GoalItem[];
  notes: string;
}

interface MonthlyObjectivesPanelProps {
  userId: string;
  year: number;
  month: number; // 0-11
}

function getStorageKey(userId: string, year: number, month: number): string {
  const ym = `${year}-${String(month + 1).padStart(2, '0')}`;
  return `planner_monthly_objectives:${userId}:${ym}`;
}

function readObjectives(key: string): StoredObjectives {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { goals: [], notes: '' };
    const parsed = JSON.parse(raw) as Partial<StoredObjectives>;
    return {
      goals: Array.isArray(parsed.goals)
        ? parsed.goals.filter(
            (g): g is GoalItem =>
              Boolean(g) &&
              typeof g.id === 'string' &&
              typeof g.text === 'string' &&
              typeof g.done === 'boolean',
          )
        : [],
      notes: typeof parsed.notes === 'string' ? parsed.notes : '',
    };
  } catch {
    return { goals: [], notes: '' };
  }
}

export function MonthlyObjectivesPanel({ userId, year, month }: MonthlyObjectivesPanelProps) {
  const [goals, setGoals] = useState<GoalItem[]>([]);
  const [notes, setNotes] = useState('');
  const [newGoalText, setNewGoalText] = useState('');

  const storageKey = userId ? getStorageKey(userId, year, month) : '';

  // Load strictly scoped to current authenticated userId + YYYY-MM
  useEffect(() => {
    if (!storageKey) {
      setGoals([]);
      setNotes('');
      return;
    }
    const data = readObjectives(storageKey);
    setGoals(data.goals);
    setNotes(data.notes);
    setNewGoalText('');
  }, [storageKey]);

  function persist(nextGoals: GoalItem[], nextNotes: string) {
    if (!storageKey) return;
    try {
      const payload: StoredObjectives = { goals: nextGoals, notes: nextNotes };
      localStorage.setItem(storageKey, JSON.stringify(payload));
    } catch {
      // Ignore quota errors cleanly
    }
  }

  function handleAddGoal(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = newGoalText.trim();
    if (!trimmed || !storageKey) return;
    const item: GoalItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      text: trimmed,
      done: false,
    };
    const nextGoals = [...goals, item];
    setGoals(nextGoals);
    setNewGoalText('');
    persist(nextGoals, notes);
  }

  function handleToggleGoal(id: string) {
    const nextGoals = goals.map(g => (g.id === id ? { ...g, done: !g.done } : g));
    setGoals(nextGoals);
    persist(nextGoals, notes);
  }

  function handleDeleteGoal(id: string) {
    const nextGoals = goals.filter(g => g.id !== id);
    setGoals(nextGoals);
    persist(nextGoals, notes);
  }

  function handleNotesChange(value: string) {
    setNotes(value);
    persist(goals, value);
  }

  if (!userId) return null;

  return (
    <section
      aria-label="Monthly Objectives"
      className="bg-white/90 rounded-xl border border-slate-200/90 p-4 flex flex-col gap-4"
    >
      {/* Header */}
      <div className="flex items-baseline justify-between gap-2 border-b border-slate-100 pb-2.5">
        <h3 className="text-sm font-semibold text-slate-800">Monthly Objectives</h3>
        <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
          <Lock className="w-3 h-3" />
          <span>{MONTH_NAMES[month]} {year} · Private to you</span>
        </span>
      </div>

      {/* Top Goals */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <h4 className="text-xs font-semibold text-slate-600 tracking-wide">Top Goals</h4>
          {goals.length > 0 && (
            <span className="text-[11px] text-slate-400 tabular-nums">
              {goals.filter(g => g.done).length}/{goals.length} done
            </span>
          )}
        </div>

        <form onSubmit={handleAddGoal} className="flex items-center gap-1.5 mb-2.5">
          <input
            type="text"
            value={newGoalText}
            onChange={(e) => setNewGoalText(e.target.value)}
            placeholder="Add a goal for this month..."
            maxLength={140}
            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-[#FCFBF9] border border-slate-200 rounded-lg text-slate-700 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-500"
          />
          <button
            type="submit"
            disabled={!newGoalText.trim()}
            className="px-2.5 py-1.5 text-xs font-medium text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-40 disabled:cursor-not-allowed rounded-lg transition inline-flex items-center gap-1 shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add</span>
          </button>
        </form>

        {goals.length === 0 ? (
          <p className="text-xs text-slate-400 py-2">
            No goals set for {MONTH_NAMES[month]} yet.
          </p>
        ) : (
          <ul className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
            {goals.map(goal => (
              <li
                key={goal.id}
                className="group flex items-start gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-50 transition"
              >
                <button
                  type="button"
                  onClick={() => handleToggleGoal(goal.id)}
                  aria-label={goal.done ? `Mark "${goal.text}" incomplete` : `Mark "${goal.text}" complete`}
                  className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition ${
                    goal.done
                      ? 'bg-teal-600 border-teal-600 text-white'
                      : 'border-slate-300 bg-white hover:border-teal-500'
                  }`}
                >
                  {goal.done && <Check className="w-3 h-3" />}
                </button>
                <span
                  className={`flex-1 text-xs leading-relaxed break-words ${
                    goal.done ? 'line-through text-slate-400' : 'text-slate-700'
                  }`}
                >
                  {goal.text}
                </span>
                <button
                  type="button"
                  onClick={() => handleDeleteGoal(goal.id)}
                  aria-label={`Remove "${goal.text}"`}
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-0.5 text-slate-400 hover:text-red-500 rounded transition shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Personal Notes */}
      <div className="border-t border-slate-100 pt-3">
        <label
          htmlFor={`personal-notes-${year}-${month}`}
          className="block text-xs font-semibold text-slate-600 tracking-wide mb-1.5"
        >
          Personal Notes
        </label>
        <textarea
          id={`personal-notes-${year}-${month}`}
          value={notes}
          onChange={(e) => handleNotesChange(e.target.value)}
          rows={5}
          placeholder={`Private notes for ${MONTH_NAMES[month]} ${year}...`}
          className="w-full px-3 py-2 text-xs leading-6 text-slate-700 bg-[#FCFBF9] border border-slate-200 rounded-lg resize-y placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-500"
          style={{
            backgroundImage:
              'repeating-linear-gradient(to bottom, transparent, transparent 23px, rgba(203, 213, 225, 0.35) 23px, rgba(203, 213, 225, 0.35) 24px)',
            backgroundAttachment: 'local',
          }}
        />
      </div>
    </section>
  );
}
