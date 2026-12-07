import { useState, useEffect, useRef, useCallback } from 'react';
import { MONTH_NAMES } from '@/lib/dateUtils';
import { Check, Plus, Trash2, Lock } from 'lucide-react';
import { supabase } from '@/lib/supabase';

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
  userId?: string;
  currentUser?: { id?: string; email?: string } | null;
  user?: { id?: string; email?: string } | null;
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

async function resolveUserId(
  userId?: string,
  currentUser?: { id?: string; email?: string } | null,
  user?: { id?: string; email?: string } | null
): Promise<string | null> {
  if (userId && typeof userId === 'string' && userId.trim()) {
    return userId.trim();
  }
  if (currentUser?.id) return currentUser.id;
  if (currentUser?.email) return currentUser.email;
  if (user?.id) return user.id;
  if (user?.email) return user.email;

  try {
    const { data: authData } = await supabase.auth.getUser();
    if (authData?.user?.id) return authData.user.id;
    if (authData?.user?.email) return authData.user.email;
  } catch {
    // ignore
  }

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    if (sessionData?.session?.user?.id) return sessionData.session.user.id;
    if (sessionData?.session?.user?.email) return sessionData.session.user.email;
  } catch {
    // ignore
  }

  return null;
}

export function MonthlyObjectivesPanel({ userId, currentUser, user, year, month }: MonthlyObjectivesPanelProps) {
  const [goals, setGoals] = useState<GoalItem[]>([]);
  const [notes, setNotes] = useState('');
  const [newGoalText, setNewGoalText] = useState('');
  const [syncStatus, setSyncStatus] = useState<'saved' | 'saving' | 'error'>('saved');
  const [lastErrorMsg, setLastErrorMsg] = useState('');

  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const saveToSupabase = useCallback(
    async (nextGoals: GoalItem[], nextNotes: string) => {
      const activeUserId = await resolveUserId(userId, currentUser, user);
      if (!activeUserId) {
        setSyncStatus('error');
        setLastErrorMsg('No active user found');
        return;
      }

      const ym = `${year}-${String(month + 1).padStart(2, '0')}`;
      setSyncStatus('saving');
      setLastErrorMsg('');

      const { error } = await supabase
        .from('calendar_monthly_objectives')
        .upsert(
          {
            user_id: activeUserId,
            month_key: ym,
            goals: nextGoals,
            notes: nextNotes,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,month_key' }
        );

      if (error) {
        console.error('Failed to save monthly objectives to Supabase:', error);
        setSyncStatus('error');
        setLastErrorMsg(error.message || 'Unknown error');
      } else {
        setSyncStatus('saved');
        setLastErrorMsg('');
      }
    },
    [userId, currentUser, user, year, month]
  );

  const triggerSave = useCallback(
    (nextGoals: GoalItem[], nextNotes: string, immediate = false) => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }

      if (immediate) {
        saveToSupabase(nextGoals, nextNotes);
      } else {
        setSyncStatus('saving');
        saveTimeoutRef.current = setTimeout(() => {
          saveToSupabase(nextGoals, nextNotes);
        }, 600);
      }
    },
    [saveToSupabase]
  );

  // Load from Supabase (with localStorage fallback migration) whenever user or month/year changes
  useEffect(() => {
    let isMounted = true;

    async function loadData() {
      const activeUserId = await resolveUserId(userId, currentUser, user);
      if (!activeUserId) {
        if (isMounted) {
          setGoals([]);
          setNotes('');
          setSyncStatus('saved');
        }
        return;
      }

      const ym = `${year}-${String(month + 1).padStart(2, '0')}`;

      const { data, error } = await supabase
        .from('calendar_monthly_objectives')
        .select('goals, notes')
        .eq('user_id', activeUserId)
        .eq('month_key', ym)
        .maybeSingle();

      if (!isMounted) return;

      if (data && !error) {
        setGoals(Array.isArray(data.goals) ? data.goals : []);
        setNotes(typeof data.notes === 'string' ? data.notes : '');
        setNewGoalText('');
        setSyncStatus('saved');
        setLastErrorMsg('');
      } else {
        // No row in Supabase yet; check old localStorage for migration
        const oldKey = getStorageKey(activeUserId, year, month);
        const localData = readObjectives(oldKey);

        if (localData.goals.length > 0 || localData.notes.trim()) {
          setGoals(localData.goals);
          setNotes(localData.notes);
          setNewGoalText('');
          // Migrate automatically on first load
          setSyncStatus('saving');
          const { error: upsertErr } = await supabase
            .from('calendar_monthly_objectives')
            .upsert(
              {
                user_id: activeUserId,
                month_key: ym,
                goals: localData.goals,
                notes: localData.notes,
                updated_at: new Date().toISOString(),
              },
              { onConflict: 'user_id,month_key' }
            );

          if (!upsertErr) {
            setSyncStatus('saved');
            setLastErrorMsg('');
          } else {
            setSyncStatus('error');
            setLastErrorMsg(upsertErr.message || 'Migration failed');
          }
        } else {
          setGoals([]);
          setNotes('');
          setNewGoalText('');
          setSyncStatus('saved');
          setLastErrorMsg('');
        }
      }
    }

    loadData();

    return () => {
      isMounted = false;
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
    };
  }, [userId, currentUser, user, year, month]);

  function handleAddGoal(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = newGoalText.trim();
    if (!trimmed) return;
    const item: GoalItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      text: trimmed,
      done: false,
    };
    const nextGoals = [...goals, item];
    setGoals(nextGoals);
    setNewGoalText('');
    triggerSave(nextGoals, notes, true);
  }

  function handleToggleGoal(id: string) {
    const nextGoals = goals.map(g => (g.id === id ? { ...g, done: !g.done } : g));
    setGoals(nextGoals);
    triggerSave(nextGoals, notes, true);
  }

  function handleDeleteGoal(id: string) {
    const nextGoals = goals.filter(g => g.id !== id);
    setGoals(nextGoals);
    triggerSave(nextGoals, notes, true);
  }

  function handleNotesChange(value: string) {
    setNotes(value);
    triggerSave(goals, value, false);
  }

  return (
    <section
      aria-label="Monthly Objectives"
      className="bg-white/90 rounded-xl border border-slate-200/90 p-4 flex flex-col gap-4"
    >
      {/* Header */}
      <div className="flex items-baseline justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-slate-800">Monthly Objectives</h3>
          <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium transition-colors ${
            syncStatus === 'saving' ? 'bg-amber-50 text-amber-600' :
            syncStatus === 'error' ? 'bg-red-50 text-red-600' :
            'bg-emerald-50 text-emerald-600'
          }`} title={syncStatus === 'error' ? lastErrorMsg : undefined}>
            {syncStatus === 'saving' ? 'Saving...' : syncStatus === 'error' ? `Save failed: ${lastErrorMsg || 'Unknown error'}` : 'Saved'}
          </span>
        </div>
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
