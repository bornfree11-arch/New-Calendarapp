import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '@/context/AuthContext';
import {
  Task,
  Subtask,
  TaskStatusHistoryEntry,
  TaskActionCategory,
  TaskStatus,
  TASK_ACTION_CATEGORIES,
  TASK_STATUSES,
} from '@/types';
import {
  getTaskDetails,
  createTask,
  createRecurringTasks,
  updateTask,
  updateRecurringTasks,
  deleteTask,
  deleteRecurringTasks,
  addSubtask,
  updateSubtask,
  deleteSubtask,
  createSubtasksBulk,
} from '@/lib/store';
import { formatDateLong, formatDateMMDDYYYY } from '@/lib/dateUtils';
import { RecurrenceCard } from '@/components/RecurrenceCard';
import {
  RecurrenceConfig,
  createDefaultRecurrenceConfig,
  computeDefaultEndDate,
  formatCompactRecurrenceLabel,
  generateRecurrenceDates,
  getTodayNYISO,
  getWeekdayForISO,
  isValidISODate,
  parseRecurrenceRule,
  isRecurringRule,
} from '@/utils/recurrenceEngine';
import {
  BirthdayLanguage,
  ParsedBirthdayTask,
  buildBirthdayGreeting,
  getFirstName,
  hasValidBirthdayEmail,
  hasValidBirthdayPhone,
  isBirthdayTask,
  parseBirthdayTask,
  resolveBirthdaySenderName,
  resolveBirthdayTaskContext,
  sendBirthdayEmail,
  sendBirthdayWhatsApp,
} from '@/utils/birthdayMessageHelper';
import {
  X,
  Plus,
  Trash2,
  Check,
  Calendar as CalendarIcon,
  Tag,
  Loader2,
  History,
  Cake,
  MessageCircle,
  Mail,
  Send,
  CheckCircle2,
  AlertCircle,
  Phone,
  Repeat,
} from 'lucide-react';

interface TaskDetailsModalProps {
  taskId: string | null;
  isNew: boolean;
  defaultDueDate?: string;
  focusBirthdayPreview?: boolean;
  initialBirthdayLanguage?: BirthdayLanguage;
  initialBirthdayChannel?: 'whatsapp' | 'email';
  onClose: () => void;
  onChanged: () => void;
}

const CATEGORY_COLORS: Record<TaskActionCategory, string> = {
  Call: 'bg-blue-100 text-blue-700',
  Email: 'bg-teal-100 text-teal-700',
  Text: 'bg-amber-100 text-amber-700',
  Personal: 'bg-rose-100 text-rose-700',
  Other: 'bg-slate-100 text-slate-700',
};

const STATUS_COLORS: Record<TaskStatus, string> = {
  'Not Started': 'bg-slate-100 text-slate-600',
  'In Progress': 'bg-blue-100 text-blue-700',
  'On Hold': 'bg-amber-100 text-amber-700',
  'Cancelled': 'bg-red-100 text-red-700',
  'Completed': 'bg-green-100 text-green-700',
};

export function TaskDetailsModal({
  taskId,
  isNew,
  defaultDueDate,
  focusBirthdayPreview,
  initialBirthdayLanguage,
  initialBirthdayChannel,
  onClose,
  onChanged,
}: TaskDetailsModalProps) {
  const { profile: currentUser } = useAuth();
  const senderName = resolveBirthdaySenderName(currentUser?.full_name);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [task, setTask] = useState<Task | null>(null);
  const [subtasks, setSubtasks] = useState<Subtask[]>([]);
  const [history, setHistory] = useState<TaskStatusHistoryEntry[]>([]);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<TaskActionCategory>('Other');
  const [notes, setNotes] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [status, setStatus] = useState<TaskStatus>('Not Started');
  const [newSubtask, setNewSubtask] = useState('');
  const [pendingSubtasks, setPendingSubtasks] = useState<{ title: string }[]>([]);

  const [recurrenceEnabled, setRecurrenceEnabled] = useState(false);
  const [recurrenceConfig, setRecurrenceConfig] = useState<RecurrenceConfig>(() =>
    createDefaultRecurrenceConfig(defaultDueDate || getTodayNYISO()),
  );
  const [weekdaysCustomized, setWeekdaysCustomized] = useState(false);
  const [updateScope, setUpdateScope] = useState<'single' | 'future'>('single');
  const [showDeleteScopeConfirm, setShowDeleteScopeConfirm] = useState(false);

  const [birthdayContext, setBirthdayContext] = useState<ParsedBirthdayTask | null>(null);
  const [greetingLanguage, setGreetingLanguage] = useState<BirthdayLanguage>('es');
  const [addressToParent, setAddressToParent] = useState(false);
  const [greetingSubject, setGreetingSubject] = useState('');
  const [greetingMessage, setGreetingMessage] = useState('');
  const [greetingEdited, setGreetingEdited] = useState(false);
  const [sendingChannel, setSendingChannel] = useState<'whatsapp' | 'email' | null>(null);
  const [sentChannels, setSentChannels] = useState<{ whatsapp?: boolean; email?: boolean }>({});
  const [greetingFeedback, setGreetingFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const greetingInteractedRef = useRef(false);
  const hasAutoFocusedBirthdayRef = useRef(false);
  const birthdaySectionRef = useRef<HTMLDivElement | null>(null);
  const greetingSubjectInputRef = useRef<HTMLInputElement | null>(null);
  const greetingMessageTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const load = useCallback(async () => {
    if (isNew) {
      const initialDue = defaultDueDate || '';
      setTask(null);
      setTitle('');
      setCategory('Other');
      setNotes('');
      setDueDate(initialDue);
      setStatus('Not Started');
      setSubtasks([]);
      setPendingSubtasks([]);
      setHistory([]);
      setRecurrenceEnabled(false);
      setRecurrenceConfig(createDefaultRecurrenceConfig(initialDue || getTodayNYISO()));
      setWeekdaysCustomized(false);
      setUpdateScope('single');
      setShowDeleteScopeConfirm(false);
      setBirthdayContext(null);
      setGreetingSubject('');
      setGreetingMessage('');
      setGreetingEdited(false);
      greetingInteractedRef.current = false;
      setSentChannels({});
      setGreetingFeedback(null);
      setLoading(false);
      return;
    }
    if (!taskId) return;
    setLoading(true);
    setError('');
    setGreetingFeedback(null);
    setSentChannels({});
    setShowDeleteScopeConfirm(false);
    setUpdateScope('single');
    greetingInteractedRef.current = false;
    try {
      const { task: t, subtasks: st, history: h } = await getTaskDetails(taskId);
      if (!t) {
        setError('Task not found.');
        setLoading(false);
        return;
      }
      setTask(t);
      setTitle(t.title);
      setCategory(t.action_category);
      setNotes(t.notes);
      setDueDate(t.due_date || '');
      setStatus(t.status);
      setSubtasks(st);
      setHistory(h);

      const parsedRec = parseRecurrenceRule(t.recurrence_rule, t.recurrence_end_date, t.due_date);
      setRecurrenceEnabled(Boolean(parsedRec));
      setRecurrenceConfig(parsedRec || createDefaultRecurrenceConfig(t.due_date || getTodayNYISO()));
      setWeekdaysCustomized(Boolean(parsedRec && parsedRec.frequency === 'weekly'));

      if (isBirthdayTask(t)) {
        const initialParsed = parseBirthdayTask(t);
        const initialLang = initialBirthdayLanguage ?? initialParsed.language;
        const initialAddressToParent =
          initialParsed.role === 'Dependent' || initialParsed.isUsingParentContact;
        const initialGreeting = buildBirthdayGreeting({
          fullName: initialParsed.fullName,
          firstName: getFirstName(initialParsed.firstName || initialParsed.fullName),
          role: initialParsed.role,
          language: initialLang,
          addressToParent: initialAddressToParent,
          senderName,
        });
        setBirthdayContext(initialParsed);
        setGreetingLanguage(initialLang);
        setAddressToParent(initialAddressToParent);
        setGreetingSubject(initialGreeting.subject);
        setGreetingMessage(initialGreeting.message);
        setGreetingEdited(false);

        resolveBirthdayTaskContext(t)
          .then((resolved) => {
            setBirthdayContext(resolved);
            if (!greetingInteractedRef.current) {
              const resolvedLang = initialBirthdayLanguage ?? resolved.language;
              const resolvedAddressToParent =
                resolved.role === 'Dependent' || resolved.isUsingParentContact;
              const resolvedGreeting = buildBirthdayGreeting({
                fullName: resolved.fullName,
                firstName: getFirstName(resolved.firstName || resolved.fullName),
                role: resolved.role,
                language: resolvedLang,
                addressToParent: resolvedAddressToParent,
                senderName,
              });
              setGreetingLanguage(resolvedLang);
              setAddressToParent(resolvedAddressToParent);
              setGreetingSubject(resolvedGreeting.subject);
              setGreetingMessage(resolvedGreeting.message);
            }
          })
          .catch(() => {
            // Keep initial parsed notes
          });
      } else {
        setBirthdayContext(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load task.');
    } finally {
      setLoading(false);
    }
  }, [taskId, isNew, defaultDueDate, initialBirthdayLanguage, senderName]);

  useEffect(() => {
    hasAutoFocusedBirthdayRef.current = false;
    load();
  }, [load]);

  useEffect(() => {
    if (loading || isNew || !birthdayContext || hasAutoFocusedBirthdayRef.current) return;
    if (!focusBirthdayPreview) return;

    hasAutoFocusedBirthdayRef.current = true;
    const rafId = requestAnimationFrame(() => {
      birthdaySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const targetInput =
        initialBirthdayChannel === 'email'
          ? greetingSubjectInputRef.current
          : greetingMessageTextareaRef.current;
      targetInput?.focus({ preventScroll: true });
    });

    return () => cancelAnimationFrame(rafId);
  }, [loading, isNew, birthdayContext, focusBirthdayPreview, initialBirthdayChannel]);

  function handleGreetingLanguageChange(nextLang: BirthdayLanguage) {
    if (!birthdayContext) return;
    greetingInteractedRef.current = true;
    setGreetingLanguage(nextLang);
    setGreetingFeedback(null);
    const updatedGreeting = buildBirthdayGreeting({
      fullName: birthdayContext.fullName,
      firstName: getFirstName(birthdayContext.firstName || birthdayContext.fullName),
      role: birthdayContext.role,
      language: nextLang,
      addressToParent,
      senderName,
    });
    setGreetingSubject(updatedGreeting.subject);
    setGreetingMessage(updatedGreeting.message);
    setGreetingEdited(false);
  }

  function handleAddressToParentChange(nextVal: boolean) {
    if (!birthdayContext) return;
    greetingInteractedRef.current = true;
    setAddressToParent(nextVal);
    setGreetingFeedback(null);
    const updatedGreeting = buildBirthdayGreeting({
      fullName: birthdayContext.fullName,
      firstName: getFirstName(birthdayContext.firstName || birthdayContext.fullName),
      role: birthdayContext.role,
      language: greetingLanguage,
      addressToParent: nextVal,
      senderName,
    });
    setGreetingSubject(updatedGreeting.subject);
    setGreetingMessage(updatedGreeting.message);
    setGreetingEdited(false);
  }

  async function handleSendWhatsAppGreeting() {
    if (!task || !birthdayContext) return;
    setSendingChannel('whatsapp');
    setGreetingFeedback(null);
    try {
      const { updatedTask } = await sendBirthdayWhatsApp({
        task,
        parsed: birthdayContext,
        language: greetingLanguage,
        message: greetingMessage,
        subject: greetingSubject,
        senderName,
      });
      setTask(updatedTask);
      setStatus(updatedTask.status);
      setSentChannels((prev) => ({ ...prev, whatsapp: true }));
      setGreetingFeedback({
        kind: 'success',
        text: `WhatsApp greeting opened for ${birthdayContext.phone} and logged. Task marked as ${updatedTask.status}.`,
      });
      onChanged();
    } catch (err) {
      setGreetingFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to send WhatsApp greeting.',
      });
    } finally {
      setSendingChannel(null);
    }
  }

  async function handleSendEmailGreeting() {
    if (!task || !birthdayContext) return;
    setSendingChannel('email');
    setGreetingFeedback(null);
    try {
      const { updatedTask } = await sendBirthdayEmail({
        task,
        parsed: birthdayContext,
        language: greetingLanguage,
        subject: greetingSubject,
        message: greetingMessage,
      });
      setTask(updatedTask);
      setStatus(updatedTask.status);
      setSentChannels((prev) => ({ ...prev, email: true }));
      setGreetingFeedback({
        kind: 'success',
        text: `Birthday email sent to ${birthdayContext.email} and logged. Task marked as ${updatedTask.status}.`,
      });
      onChanged();
    } catch (err) {
      setGreetingFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to send birthday email.',
      });
    } finally {
      setSendingChannel(null);
    }
  }

  const isOriginallyRecurring = Boolean(
    !isNew && task && isRecurringRule(task.recurrence_rule, task.recurrence_group_id),
  );
  const existingRecurrenceBadge = task ? formatCompactRecurrenceLabel(task.recurrence_rule) : '';

  function handleDueDateChange(nextDate: string) {
    setDueDate(nextDate);
    if (isValidISODate(nextDate)) {
      setRecurrenceConfig((prev) => {
        const nextWeekdays = weekdaysCustomized ? prev.weekdays : [getWeekdayForISO(nextDate)];
        const nextEndDate =
          prev.endMode === 'date' && (!isValidISODate(prev.endDate) || prev.endDate < nextDate)
            ? computeDefaultEndDate(nextDate, prev.frequency)
            : prev.endDate;
        return {
          ...prev,
          weekdays: nextWeekdays,
          endDate: nextEndDate,
        };
      });
    }
  }

  function handleRecurrenceEnabledChange(nextEnabled: boolean) {
    setRecurrenceEnabled(nextEnabled);
    if (nextEnabled) {
      const baseDate = isValidISODate(dueDate) ? dueDate : getTodayNYISO();
      if (!isValidISODate(dueDate)) {
        setDueDate(baseDate);
      }
      setRecurrenceConfig((prev) => {
        const nextWeekdays = weekdaysCustomized ? prev.weekdays : [getWeekdayForISO(baseDate)];
        const nextEndDate =
          prev.endMode === 'date' && (!isValidISODate(prev.endDate) || prev.endDate < baseDate)
            ? computeDefaultEndDate(baseDate, prev.frequency)
            : prev.endDate;
        return {
          ...prev,
          weekdays: nextWeekdays,
          endDate: nextEndDate,
        };
      });
    }
  }

  function handleRecurrenceConfigChange(next: RecurrenceConfig) {
    if (
      next.frequency === 'weekly' &&
      JSON.stringify(next.weekdays) !== JSON.stringify(recurrenceConfig.weekdays)
    ) {
      setWeekdaysCustomized(true);
    }
    setRecurrenceConfig(next);
  }

  async function handleSave() {
    setError('');
    if (!title.trim()) {
      setError('Title is required.');
      return;
    }

    const dueDateValue = dueDate || null;
    if (recurrenceEnabled) {
      if (!dueDateValue || !isValidISODate(dueDateValue)) {
        setError('Please select a due date for a repeating task.');
        return;
      }
      if (
        recurrenceConfig.endMode === 'date' &&
        isValidISODate(recurrenceConfig.endDate) &&
        recurrenceConfig.endDate < dueDateValue
      ) {
        setError('Repeat end date must be on or after the due date.');
        return;
      }
      const preview = generateRecurrenceDates(recurrenceConfig, dueDateValue);
      if (preview.length === 0) {
        setError('No repeating dates match the selected range.');
        return;
      }
    }

    setSaving(true);
    try {
      if (isNew || !task) {
        if (recurrenceEnabled && dueDateValue) {
          await createRecurringTasks({
            user_id: currentUser?.id,
            title: title.trim(),
            action_category: category,
            notes: notes.trim(),
            start_date: dueDateValue,
            status,
            recurrence: recurrenceConfig,
            subtasks: pendingSubtasks.map((s) => s.title),
          });
        } else {
          const created = await createTask({
            user_id: currentUser?.id,
            title: title.trim(),
            action_category: category,
            notes: notes.trim(),
            due_date: dueDateValue,
            status,
          });
          if (pendingSubtasks.length > 0) {
            await createSubtasksBulk(created.id, pendingSubtasks.map(s => s.title));
          }
        }
      } else if (isOriginallyRecurring) {
        await updateRecurringTasks(
          task,
          {
            title: title.trim(),
            action_category: category,
            notes: notes.trim(),
            due_date: dueDateValue,
            status,
          },
          updateScope,
          updateScope === 'future' ? (recurrenceEnabled ? recurrenceConfig : null) : undefined,
        );
      } else if (recurrenceEnabled && dueDateValue) {
        await updateRecurringTasks(
          task,
          {
            title: title.trim(),
            action_category: category,
            notes: notes.trim(),
            due_date: dueDateValue,
            status,
          },
          'future',
          recurrenceConfig,
        );
      } else {
        await updateTask(task.id, {
          title: title.trim(),
          action_category: category,
          notes: notes.trim(),
          due_date: dueDateValue,
          status,
        });
      }
      onChanged();
      onClose();
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      const isDev = import.meta.env.DEV;
      setError(isDev ? `Failed to save task: ${detail}` : 'Failed to save task. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(scope?: 'single' | 'future') {
    if (!task) return;
    if (isOriginallyRecurring && task.recurrence_group_id && !scope) {
      setShowDeleteScopeConfirm(true);
      return;
    }
    setSaving(true);
    setError('');
    try {
      if (isOriginallyRecurring && task.recurrence_group_id && scope) {
        await deleteRecurringTasks(task, scope);
      } else {
        await deleteTask(task.id);
      }
      onChanged();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete task.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddSubtask() {
    if (!newSubtask.trim()) return;
    if (isNew || !task) {
      setPendingSubtasks(prev => [...prev, { title: newSubtask.trim() }]);
      setNewSubtask('');
      return;
    }
    try {
      const st = await addSubtask(task.id, newSubtask.trim());
      setSubtasks(prev => [...prev, st]);
      setNewSubtask('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add subtask.');
    }
  }

  function handleDeletePendingSubtask(index: number) {
    setPendingSubtasks(prev => prev.filter((_, i) => i !== index));
  }


  async function handleToggleSubtask(st: Subtask) {
    try {
      const updated = await updateSubtask(st.id, { completed: !st.completed });
      setSubtasks(prev => prev.map(s => (s.id === st.id ? updated : s)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update subtask.');
    }
  }

  async function handleDeleteSubtask(st: Subtask) {
    try {
      await deleteSubtask(st.id);
      setSubtasks(prev => prev.filter(s => s.id !== st.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove subtask.');
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 sticky top-0 bg-white z-10">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-lg font-semibold text-slate-800 whitespace-nowrap">
              {isNew ? 'New Task' : 'Task Details'}
            </h2>
            {!isNew && isOriginallyRecurring && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 truncate">
                <span aria-hidden="true">·</span>
                <Repeat className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{existingRecurrenceBadge || 'Repeating'}</span>
              </span>
            )}
          </div>
          <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition">
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-12 text-slate-400">
            <Loader2 className="w-5 h-5 animate-spin" />
          </div>
        ) : (
          <div className="px-6 py-4 space-y-5">
            {error && (
              <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3">
                {error}
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Title</label>
              <input
                type="text"
                value={title}
                onChange={e => setTitle(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none transition"
                placeholder="Task title"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Category</label>
                <div className="relative">
                  <Tag className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                  <select
                    value={category}
                    onChange={e => setCategory(e.target.value as TaskActionCategory)}
                    className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none transition appearance-none bg-white"
                  >
                    {TASK_ACTION_CATEGORIES.map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Status</label>
                <select
                  value={status}
                  onChange={e => setStatus(e.target.value as TaskStatus)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none transition appearance-none bg-white"
                >
                  {TASK_STATUSES.map(s => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Due Date
                {dueDate && (
                  <span className="ml-1.5 text-xs font-normal text-slate-400 tabular-nums">
                    ({formatDateMMDDYYYY(dueDate)})
                  </span>
                )}
              </label>
              <div className="relative">
                <CalendarIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                <input
                  type="date"
                  value={dueDate}
                  onChange={e => handleDueDateChange(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none transition"
                />
              </div>
            </div>

            {/* Repeat / Recurrence Card */}
            <div className="space-y-3">
              <RecurrenceCard
                enabled={recurrenceEnabled}
                onEnabledChange={handleRecurrenceEnabledChange}
                config={recurrenceConfig}
                onChange={handleRecurrenceConfigChange}
                startDate={dueDate}
                itemLabel="task"
                disabled={isOriginallyRecurring && updateScope === 'single'}
              />

              {isOriginallyRecurring && (
                <div className="border border-teal-200 bg-teal-50/50 rounded-xl p-3.5 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-teal-900">
                    <Repeat className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                    <span>Apply edits to</span>
                  </div>
                  <div className="space-y-1.5">
                    <label className="flex items-center gap-2.5 cursor-pointer select-none text-sm text-slate-800">
                      <input
                        type="radio"
                        name="taskUpdateScope"
                        value="single"
                        checked={updateScope === 'single'}
                        onChange={() => setUpdateScope('single')}
                        className="text-teal-600 focus:ring-teal-500 w-4 h-4"
                      />
                      <span className="font-medium">This task only</span>
                    </label>
                    <label className="flex items-center gap-2.5 cursor-pointer select-none text-sm text-slate-800">
                      <input
                        type="radio"
                        name="taskUpdateScope"
                        value="future"
                        checked={updateScope === 'future'}
                        onChange={() => setUpdateScope('future')}
                        className="text-teal-600 focus:ring-teal-500 w-4 h-4"
                      />
                      <span className="font-medium">This and all future tasks</span>
                    </label>
                  </div>
                  {updateScope === 'single' && (
                    <p className="text-[11px] text-slate-500">
                      Select &ldquo;This and all future tasks&rdquo; to edit the repeat pattern across future occurrences.
                    </p>
                  )}
                </div>
              )}
            </div>

            {!isNew && task && birthdayContext && (
              <div
                ref={birthdaySectionRef}
                tabIndex={-1}
                className={`rounded-xl border bg-gradient-to-br from-amber-50/70 via-white to-teal-50/50 p-4 space-y-3 outline-none transition ${
                  focusBirthdayPreview ? 'border-teal-400 ring-2 ring-teal-400/50' : 'border-amber-200'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                      <Cake className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-slate-800">Quick Birthday Greeting</h3>
                      <p className="text-xs text-slate-500">
                        {birthdayContext.fullName} · {birthdayContext.role}
                        {birthdayContext.isUsingParentContact && (
                          <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-medium">
                            Parent/Taxpayer Contact
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                    <button
                      type="button"
                      onClick={() => handleGreetingLanguageChange('es')}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md transition ${
                        greetingLanguage === 'es'
                          ? 'bg-teal-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-800'
                      }`}
                    >
                      ES
                    </button>
                    <button
                      type="button"
                      onClick={() => handleGreetingLanguageChange('en')}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md transition ${
                        greetingLanguage === 'en'
                          ? 'bg-teal-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-800'
                      }`}
                    >
                      EN
                    </button>
                  </div>
                </div>

                {birthdayContext.role === 'Dependent' && (
                  <div className="flex items-center justify-between gap-2 text-xs bg-white/80 border border-amber-200/70 rounded-lg px-3 py-1.5">
                    <span className="text-slate-600">
                      Recipient tone:{' '}
                      <strong className="text-slate-800">
                        {addressToParent ? 'Addressing Parent/Taxpayer' : 'Direct to Recipient'}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleAddressToParentChange(!addressToParent)}
                      className="text-teal-700 hover:text-teal-800 font-medium underline underline-offset-2"
                    >
                      {addressToParent ? 'Switch to Direct' : 'Address Parent'}
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                    <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wide text-slate-400">
                        {birthdayContext.isUsingParentPhone ? 'Parent/Taxpayer Phone' : 'Phone'}
                      </div>
                      <div className={`truncate font-medium ${hasValidBirthdayPhone(birthdayContext.phone) ? 'text-slate-700' : 'text-slate-400 italic'}`}>
                        {hasValidBirthdayPhone(birthdayContext.phone) ? birthdayContext.phone : 'Not on file'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                    <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wide text-slate-400">
                        {birthdayContext.isUsingParentEmail ? 'Parent/Taxpayer Email' : 'Email'}
                      </div>
                      <div className={`truncate font-medium ${hasValidBirthdayEmail(birthdayContext.email) ? 'text-slate-700' : 'text-slate-400 italic'}`}>
                        {hasValidBirthdayEmail(birthdayContext.email) ? birthdayContext.email : 'Not on file'}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Email Subject</label>
                    <input
                      ref={greetingSubjectInputRef}
                      type="text"
                      value={greetingSubject}
                      onChange={(e) => {
                        greetingInteractedRef.current = true;
                        setGreetingSubject(e.target.value);
                        setGreetingEdited(true);
                      }}
                      className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none transition"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-medium text-slate-600">
                        Message ({greetingLanguage === 'es' ? 'Español' : 'English'})
                      </label>
                      {greetingEdited && (
                        <button
                          type="button"
                          onClick={() => handleGreetingLanguageChange(greetingLanguage)}
                          className="text-[11px] text-teal-700 hover:underline"
                        >
                          Reset template
                        </button>
                      )}
                    </div>
                    <textarea
                      ref={greetingMessageTextareaRef}
                      value={greetingMessage}
                      onChange={(e) => {
                        greetingInteractedRef.current = true;
                        setGreetingMessage(e.target.value);
                        setGreetingEdited(true);
                      }}
                      rows={7}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none transition resize-y"
                    />
                  </div>
                </div>

                {greetingFeedback && (
                  <div
                    className={`flex items-start gap-2 text-xs rounded-lg px-3 py-2 border ${
                      greetingFeedback.kind === 'success'
                        ? 'bg-green-50 text-green-700 border-green-200'
                        : 'bg-red-50 text-red-700 border-red-200'
                    }`}
                  >
                    {greetingFeedback.kind === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <span>{greetingFeedback.text}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleSendWhatsAppGreeting}
                    disabled={!hasValidBirthdayPhone(birthdayContext.phone) || !greetingMessage.trim() || sendingChannel !== null}
                    title={
                      hasValidBirthdayPhone(birthdayContext.phone)
                        ? `Open WhatsApp greeting to ${birthdayContext.phone}`
                        : 'No valid phone number on file'
                    }
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition shadow-xs disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    {sendingChannel === 'whatsapp' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : sentChannels.whatsapp ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <MessageCircle className="w-3.5 h-3.5" />
                    )}
                    <span>{sentChannels.whatsapp ? 'WhatsApp Sent' : 'Send via WhatsApp'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSendEmailGreeting}
                    disabled={!hasValidBirthdayEmail(birthdayContext.email) || !greetingMessage.trim() || !greetingSubject.trim() || sendingChannel !== null}
                    title={
                      hasValidBirthdayEmail(birthdayContext.email)
                        ? `Send birthday email to ${birthdayContext.email}`
                        : 'No valid email address on file'
                    }
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-teal-600 hover:bg-teal-700 text-white transition shadow-xs disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    {sendingChannel === 'email' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : sentChannels.email ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {sendingChannel === 'email'
                        ? 'Sending...'
                        : sentChannels.email
                          ? 'Email Sent'
                          : 'Send via Email'}
                    </span>
                  </button>
                </div>
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Notes</label>
              <textarea
                value={notes}
                onChange={e => setNotes(e.target.value)}
                rows={3}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none transition resize-none"
                placeholder="Optional notes..."
              />
            </div>

            {/* Subtasks */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="block text-sm font-medium text-slate-700">Subtasks</label>
                {!isNew && (
                  <span className="text-xs text-slate-400">
                    {subtasks.filter(s => s.completed).length}/{subtasks.length} done
                  </span>
                )}
              </div>
              <div className="space-y-1.5">
                {!isNew && subtasks.map(st => (
                  <div key={st.id} className="flex items-center gap-2 group">
                    <button
                      onClick={() => handleToggleSubtask(st)}
                      className={`w-5 h-5 rounded border flex items-center justify-center transition shrink-0 ${
                        st.completed
                          ? 'bg-teal-600 border-teal-600 text-white'
                          : 'border-slate-300 hover:border-teal-500'
                      }`}
                    >
                      {st.completed && <Check className="w-3.5 h-3.5" />}
                    </button>
                    <input
                      type="text"
                      value={st.title}
                      onChange={e => {
                        const val = e.target.value;
                        setSubtasks(prev => prev.map(s => (s.id === st.id ? { ...s, title: val } : s)));
                      }}
                      onBlur={async () => {
                        try { await updateSubtask(st.id, { title: st.title }); } catch { /* ignore */ }
                      }}
                      className={`flex-1 px-2 py-1 text-sm border border-transparent rounded focus:border-slate-300 outline-none transition ${
                        st.completed ? 'line-through text-slate-400' : 'text-slate-700'
                      }`}
                    />
                    <button
                      onClick={() => handleDeleteSubtask(st)}
                      className="p-1 text-slate-300 hover:text-red-500 transition opacity-0 group-hover:opacity-100"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
                {isNew && pendingSubtasks.map((st, index) => (
                  <div key={index} className="flex items-center gap-2 group">
                    <div className="w-5 h-5 rounded border border-slate-300 shrink-0" />
                    <span className="flex-1 px-2 py-1 text-sm text-slate-700">{st.title}</span>
                    <button
                      onClick={() => handleDeletePendingSubtask(index)}
                      className="p-1 text-slate-300 hover:text-red-500 transition opacity-0 group-hover:opacity-100"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
                <div className="flex items-center gap-2 mt-2">
                  <input
                    type="text"
                    value={newSubtask}
                    onChange={e => setNewSubtask(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAddSubtask(); } }}
                    placeholder="Add a subtask..."
                    className="flex-1 px-2 py-1.5 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none transition"
                  />
                  <button
                    onClick={handleAddSubtask}
                    disabled={!newSubtask.trim()}
                    className="p-1.5 text-teal-600 hover:bg-teal-50 rounded-lg transition disabled:opacity-40"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {/* Status history */}
            {!isNew && history.length > 0 && (
              <div>
                <div className="flex items-center gap-1.5 mb-2">
                  <History className="w-4 h-4 text-slate-400" />
                  <label className="block text-sm font-medium text-slate-700">Status History</label>
                </div>
                <div className="space-y-1.5 bg-slate-50 rounded-lg p-3 border border-slate-100">
                  {history.map(h => {
                    const d = new Date(h.changed_at);
                    const dateLabel = formatDateLong(d);
                    const isCreate = h.from_status === null;
                    return (
                      <div key={h.id} className="text-sm text-slate-600 flex items-start gap-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-teal-500 mt-1.5 shrink-0" />
                        <span>
                          {isCreate ? (
                            <>Created — <span className="text-slate-400">{dateLabel}</span></>
                          ) : (
                            <>
                              Changed from <strong className="text-slate-700">{h.from_status}</strong> to{' '}
                              <strong className="text-slate-700">{h.to_status}</strong> —{' '}
                              <span className="text-slate-400">{dateLabel}</span>
                            </>
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Inline Recurring Delete Scope Confirmation */}
            {showDeleteScopeConfirm && !isNew && task && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-slate-800">
                      Delete Repeating Task
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Choose whether to delete only this task or this and all future tasks in the series.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setShowDeleteScopeConfirm(false)}
                    className="p-1 text-slate-400 hover:text-slate-600 rounded"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleDelete('single')}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 transition disabled:opacity-50"
                  >
                    {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    This task only
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleDelete('future')}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-red-600 hover:bg-red-700 text-white transition disabled:opacity-50"
                  >
                    {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    This and all future tasks
                  </button>
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="flex items-center justify-between pt-2">
              {!isNew && task ? (
                <button
                  type="button"
                  onClick={() => handleDelete()}
                  disabled={saving}
                  className="flex items-center gap-1.5 text-sm text-red-600 hover:bg-red-50 px-3 py-2 rounded-lg transition disabled:opacity-50"
                >
                  <Trash2 className="w-4 h-4" /> Delete
                </button>
              ) : <div />}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-teal-600 hover:bg-teal-700 rounded-lg transition shadow-sm disabled:opacity-50 flex items-center gap-1.5"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  {isNew ? 'Create' : 'Save'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export { CATEGORY_COLORS, STATUS_COLORS };
