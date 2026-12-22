import { useState, useEffect, useCallback, useRef } from 'react';
import {
  getActiveFocusSession,
  createFocusSession,
  updateFocusSession,
  deleteFocusSession,
} from '@/lib/store';
import {
  playHalfwayChime,
  startRepeatingCompletionChime,
  stopRepeatingCompletionChime,
  startTitleFlash,
  stopTitleFlash,
  sendDesktopNotification,
  requestNotificationPermission,
  unlockAudio,
} from '@/lib/alerts';
import { FocusSession, FocusSessionTask, Profile } from '@/types';

export interface SessionSummaryEntry {
  task: FocusSessionTask;
  outcome: 'completed' | 'skipped';
}

interface UseFocusSessionArgs {
  profile: Profile | null;
  authLoading: boolean;
}

interface SavedPauseState {
  taskIndex: number;
  remainingMs: number;
  pausedSinceMs?: number;
}

const PAUSE_STORAGE_PREFIX = 'focus-pause-';
const HALFWAY_STORAGE_PREFIX = 'focus-halfway-';
const EXPIRED_ACK_PREFIX = 'focus-expired-ack-';

function getPauseStorageKey(sessionId: string): string {
  return `${PAUSE_STORAGE_PREFIX}${sessionId}`;
}

function readSavedPause(sessionId: string, taskIndex: number): { remainingMs: number; pausedSinceMs?: number } | null {
  try {
    const raw = localStorage.getItem(getPauseStorageKey(sessionId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedPauseState;
    if (
      parsed &&
      parsed.taskIndex === taskIndex &&
      typeof parsed.remainingMs === 'number' &&
      parsed.remainingMs > 0
    ) {
      return {
        remainingMs: parsed.remainingMs,
        pausedSinceMs: typeof parsed.pausedSinceMs === 'number' ? parsed.pausedSinceMs : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeSavedPause(sessionId: string, taskIndex: number, remainingMs: number, pausedSinceMs: number): void {
  try {
    localStorage.setItem(
      getPauseStorageKey(sessionId),
      JSON.stringify({ taskIndex, remainingMs, pausedSinceMs } satisfies SavedPauseState),
    );
  } catch {
    // Ignore storage errors
  }
}

function computeDeltaSeconds(startMs: number | null | undefined, endMs: number): number {
  if (typeof startMs !== 'number' || !Number.isFinite(startMs)) return 0;
  return Math.max(0, Math.round((endMs - startMs) / 1000));
}

function clearSavedPause(sessionId: string): void {
  try {
    localStorage.removeItem(getPauseStorageKey(sessionId));
  } catch {
    // Ignore storage errors
  }
}

function getHalfwayStorageKey(sessionId: string, taskIndex: number): string {
  return `${HALFWAY_STORAGE_PREFIX}${sessionId}:${taskIndex}`;
}

function hasHalfwayFired(sessionId: string, taskIndex: number): boolean {
  try {
    return localStorage.getItem(getHalfwayStorageKey(sessionId, taskIndex)) === '1';
  } catch {
    return false;
  }
}

function markHalfwayFired(sessionId: string, taskIndex: number): void {
  try {
    localStorage.setItem(getHalfwayStorageKey(sessionId, taskIndex), '1');
  } catch {
    // Ignore storage errors
  }
}

function hasExpiredAck(notifyKey: string): boolean {
  try {
    return sessionStorage.getItem(`${EXPIRED_ACK_PREFIX}${notifyKey}`) === '1';
  } catch {
    return false;
  }
}

function markExpiredAck(notifyKey: string): void {
  try {
    sessionStorage.setItem(`${EXPIRED_ACK_PREFIX}${notifyKey}`, '1');
  } catch {
    // Ignore storage errors
  }
}

function clearSessionLocalState(session: FocusSession): void {
  clearSavedPause(session.id);
  try {
    for (let i = 0; i < session.tasks.length; i++) {
      localStorage.removeItem(getHalfwayStorageKey(session.id, i));
    }
  } catch {
    // Ignore storage errors
  }
}

export function useFocusSession({ profile, authLoading }: UseFocusSessionArgs) {
  const [session, setSession] = useState<FocusSession | null>(null);
  const [now, setNow] = useState(Date.now());
  const [isPaused, setIsPaused] = useState(false);
  const [pausedRemainingMs, setPausedRemainingMs] = useState<number | null>(null);
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  const sessionRef = useRef<FocusSession | null>(null);
  const loadRequestIdRef = useRef(0);
  const mutationSeqRef = useRef(0);
  const pausedSinceMsRef = useRef<number | null>(null);

  // Track which task expiration / halfway mark we've already triggered
  const notifiedKeyRef = useRef<string | null>(null);
  const halfwayKeyRef = useRef<string | null>(null);
  const [expiredTask, setExpiredTask] = useState<FocusSessionTask | null>(null);
  const [completionAlertTask, setCompletionAlertTask] = useState<FocusSessionTask | null>(null);
  const [halfwayAlertTask, setHalfwayAlertTask] = useState<FocusSessionTask | null>(null);

  sessionRef.current = session;

  const restorePauseState = useCallback((s: FocusSession | null) => {
    if (s && s.status === 'active') {
      const task = s.tasks[s.current_task_index];
      const saved = readSavedPause(s.id, s.current_task_index);
      const dbPausedSince = typeof task?.pausedSinceMs === 'number' ? task.pausedSinceMs : null;

      if (dbPausedSince !== null) {
        const fallbackRemaining = s.task_deadline_at
          ? Math.max(0, new Date(s.task_deadline_at).getTime() - dbPausedSince)
          : 0;
        const rem = saved ? saved.remainingMs : fallbackRemaining;
        pausedSinceMsRef.current = dbPausedSince;
        setPausedAt(dbPausedSince);
        setIsPaused(true);
        setPausedRemainingMs(rem);
        return;
      }

      if (saved !== null) {
        const restoredPausedAt = typeof saved.pausedSinceMs === 'number' ? saved.pausedSinceMs : Date.now();
        if (typeof saved.pausedSinceMs !== 'number') {
          writeSavedPause(s.id, s.current_task_index, saved.remainingMs, restoredPausedAt);
        }
        pausedSinceMsRef.current = restoredPausedAt;
        setPausedAt(restoredPausedAt);
        setIsPaused(true);
        setPausedRemainingMs(saved.remainingMs);
        return;
      }
    }
    pausedSinceMsRef.current = null;
    setPausedAt(null);
    setIsPaused(false);
    setPausedRemainingMs(null);
  }, []);

  // Tick every second while session is active (both running and paused) to refresh countdown and live paused duration
  const sessionId = session?.id;
  const sessionStatus = session?.status;
  useEffect(() => {
    if (!sessionId || sessionStatus !== 'active') return;
    setNow(Date.now());
    const interval = setInterval(() => setNow(Date.now()), 1000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        setNow(Date.now());
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [sessionId, sessionStatus]);

  // Clean up audio & title flash if hook unmounts
  useEffect(() => {
    return () => {
      stopRepeatingCompletionChime();
      stopTitleFlash('focus-complete');
      stopTitleFlash('focus-halfway');
    };
  }, []);

  // Load active session — only when authentication is ready
  const loadSession = useCallback(async () => {
    const requestId = ++loadRequestIdRef.current;
    try {
      const s = await getActiveFocusSession();
      if (requestId !== loadRequestIdRef.current) return;
      restorePauseState(s);
      setSession(s);
    } catch {
      if (requestId !== loadRequestIdRef.current) return;
      setSession(null);
      pausedSinceMsRef.current = null;
      setPausedAt(null);
      setIsPaused(false);
      setPausedRemainingMs(null);
    }
  }, [restorePauseState]);

  // Re-run loading when the authenticated user changes or becomes available
  useEffect(() => {
    if (authLoading) return;
    if (!profile) {
      ++loadRequestIdRef.current;
      setSession(null);
      pausedSinceMsRef.current = null;
      setPausedAt(null);
      setIsPaused(false);
      setPausedRemainingMs(null);
      notifiedKeyRef.current = null;
      halfwayKeyRef.current = null;
      setExpiredTask(null);
      setCompletionAlertTask(null);
      setHalfwayAlertTask(null);
      stopRepeatingCompletionChime();
      stopTitleFlash('focus-complete');
      stopTitleFlash('focus-halfway');
      return;
    }
    loadSession();
  }, [profile, authLoading, loadSession]);

  // Compute remaining time: frozen when paused, otherwise from saved deadline
  const remainingMs = isPaused && pausedRemainingMs !== null
    ? pausedRemainingMs
    : session?.task_deadline_at
      ? Math.max(0, new Date(session.task_deadline_at).getTime() - now)
      : 0;

  const isAtZero = !isPaused && remainingMs <= 0;

  const currentTask: FocusSessionTask | null =
    session && session.current_task_index < session.tasks.length
      ? session.tasks[session.current_task_index]
      : null;

  // Detect 50% halfway mark and fire gentle chime, tab title flash, & OS desktop notification once per task/session
  useEffect(() => {
    if (!session || session.status !== 'active' || !currentTask || !session.task_deadline_at || isPaused) {
      return;
    }

    const totalMs = (currentTask.hours * 60 + currentTask.minutes) * 60_000;
    if (totalMs <= 0) return;

    const halfwayMs = totalMs / 2;
    if (remainingMs > 0 && remainingMs <= halfwayMs) {
      const key = `${session.id}:${session.current_task_index}`;
      if (halfwayKeyRef.current !== key && !hasHalfwayFired(session.id, session.current_task_index)) {
        halfwayKeyRef.current = key;
        markHalfwayFired(session.id, session.current_task_index);
        setHalfwayAlertTask(currentTask);

        playHalfwayChime();
        startTitleFlash('⏳ Halfway there!', 'focus-halfway', 10_000);
        sendDesktopNotification('⏳ Halfway there!', {
          body: `50% time remaining on "${currentTask.title}".`,
          tag: `focus-halfway-${key}`,
          urgency: 'normal',
        });
      }
    }
  }, [session, currentTask, isPaused, remainingMs]);

  // Detect task expiration (00:00) and fire completion alerts
  useEffect(() => {
    if (!session || session.status !== 'active' || !currentTask || !session.task_deadline_at || isPaused) {
      if (!session || session.status !== 'active') {
        setExpiredTask(null);
        setCompletionAlertTask(null);
        stopRepeatingCompletionChime();
        stopTitleFlash('focus-complete');
      }
      return;
    }

    const deadlineMs = new Date(session.task_deadline_at).getTime();
    const isExpired = now >= deadlineMs;
    const notifyKey = `${session.id}:${session.current_task_index}:${session.task_deadline_at}`;

    if (isExpired) {
      if (notifiedKeyRef.current !== notifyKey && !hasExpiredAck(notifyKey)) {
        notifiedKeyRef.current = notifyKey;
        setExpiredTask(currentTask);
        setCompletionAlertTask(currentTask);

        startRepeatingCompletionChime();
        startTitleFlash('⏰ FOCUS DONE!', 'focus-complete');
        sendDesktopNotification('⏰ FOCUS DONE!', {
          body: `"${currentTask.title}" — Focus timer finished!`,
          tag: `focus-expired-${session.id}-${session.current_task_index}`,
          requireInteraction: true,
          urgency: 'high',
        });
      }
    } else {
      if (notifiedKeyRef.current === notifyKey) {
        notifiedKeyRef.current = null;
      }
      setExpiredTask(null);
      setCompletionAlertTask(null);
      stopRepeatingCompletionChime();
      stopTitleFlash('focus-complete');
    }
  }, [session, currentTask, isPaused, now]);

  const acknowledgeCompletionAlert = useCallback(() => {
    const s = sessionRef.current;
    if (s && s.task_deadline_at) {
      const notifyKey = `${s.id}:${s.current_task_index}:${s.task_deadline_at}`;
      markExpiredAck(notifyKey);
    }
    stopRepeatingCompletionChime();
    stopTitleFlash('focus-complete');
    setCompletionAlertTask(null);
    setExpiredTask(null);
  }, []);

  const acknowledgeHalfwayAlert = useCallback(() => {
    stopTitleFlash('focus-halfway');
    setHalfwayAlertTask(null);
  }, []);

  const dismissExpiredPopup = useCallback(() => {
    acknowledgeCompletionAlert();
  }, [acknowledgeCompletionAlert]);

  const startSession = useCallback(async (tasks: FocusSessionTask[]) => {
    if (tasks.length === 0) return;

    unlockAudio();
    void requestNotificationPermission();

    const existing = await getActiveFocusSession();
    if (existing) {
      restorePauseState(existing);
      setSession(existing);
      return existing;
    }

    const nowMs = Date.now();
    const startedAt = new Date(nowMs).toISOString();
    const totalMinutes = tasks[0].hours * 60 + tasks[0].minutes;
    const deadline = new Date(nowMs + totalMinutes * 60_000).toISOString();

    const initializedTasks: FocusSessionTask[] = tasks.map((task, idx) => ({
      ...task,
      activeSeconds: 0,
      pausedSeconds: 0,
      pausedSinceMs: null,
      lastResumedAtMs: idx === 0 ? nowMs : null,
    }));

    try {
      const s = await createFocusSession(initializedTasks, startedAt, deadline);
      notifiedKeyRef.current = null;
      halfwayKeyRef.current = null;
      pausedSinceMsRef.current = null;
      setPausedAt(null);
      setIsPaused(false);
      setPausedRemainingMs(null);
      setExpiredTask(null);
      setCompletionAlertTask(null);
      setNow(nowMs);
      sessionRef.current = s;
      setSession(s);
      return s;
    } catch (err) {
      const recovered = await getActiveFocusSession();
      if (recovered) {
        restorePauseState(recovered);
        sessionRef.current = recovered;
        setSession(recovered);
        return recovered;
      }
      throw err;
    }
  }, [restorePauseState]);

  const pauseSession = useCallback(async () => {
    const s = sessionRef.current;
    if (!s || s.status !== 'active' || isPaused || !s.task_deadline_at) return;
    const nowMs = Date.now();
    const exactRemainingMs = Math.max(0, new Date(s.task_deadline_at).getTime() - nowMs);
    if (exactRemainingMs <= 0) return;

    const seq = ++mutationSeqRef.current;
    unlockAudio();

    const taskIndex = s.current_task_index;
    const updatedTasks = s.tasks.map((task, idx) => {
      if (idx !== taskIndex) return task;
      const segmentStartMs =
        typeof task.lastResumedAtMs === 'number'
          ? task.lastResumedAtMs
          : s.task_started_at
            ? new Date(s.task_started_at).getTime()
            : nowMs;
      const activeDelta = computeDeltaSeconds(segmentStartMs, nowMs);
      return {
        ...task,
        activeSeconds: (task.activeSeconds ?? 0) + activeDelta,
        pausedSeconds: task.pausedSeconds ?? 0,
        pausedSinceMs: nowMs,
        lastResumedAtMs: null,
      };
    });

    pausedSinceMsRef.current = nowMs;
    writeSavedPause(s.id, taskIndex, exactRemainingMs, nowMs);

    const optimisticSession: FocusSession = { ...s, tasks: updatedTasks };
    sessionRef.current = optimisticSession;
    setPausedAt(nowMs);
    setNow(nowMs);
    setPausedRemainingMs(exactRemainingMs);
    setIsPaused(true);
    setSession(optimisticSession);

    try {
      const updated = await updateFocusSession(s.id, { tasks: updatedTasks });
      if (mutationSeqRef.current === seq) {
        sessionRef.current = updated;
        setSession(updated);
      }
    } catch {
      // Local state & localStorage still retain pause timing; subsequent resume/advance will persist it.
    }
  }, [isPaused]);

  const resumeSession = useCallback(async () => {
    const s = sessionRef.current;
    if (!s || s.status !== 'active' || !isPaused || pausedRemainingMs === null) return;

    const seq = ++mutationSeqRef.current;
    unlockAudio();
    const nowMs = Date.now();
    const newDeadline = new Date(nowMs + pausedRemainingMs).toISOString();
    const taskIndex = s.current_task_index;

    const updatedTasks = s.tasks.map((task, idx) => {
      if (idx !== taskIndex) return task;
      const pausedSince = typeof task.pausedSinceMs === 'number' ? task.pausedSinceMs : pausedSinceMsRef.current;
      const pausedDelta = computeDeltaSeconds(pausedSince, nowMs);
      return {
        ...task,
        activeSeconds: task.activeSeconds ?? 0,
        pausedSeconds: (task.pausedSeconds ?? 0) + pausedDelta,
        pausedSinceMs: null,
        lastResumedAtMs: nowMs,
      };
    });

    const updated = await updateFocusSession(s.id, {
      tasks: updatedTasks,
      task_deadline_at: newDeadline,
    });
    if (mutationSeqRef.current !== seq) return;

    clearSavedPause(s.id);
    pausedSinceMsRef.current = null;
    setPausedAt(null);
    setIsPaused(false);
    setPausedRemainingMs(null);
    setNow(nowMs);
    sessionRef.current = updated;
    setSession(updated);
  }, [isPaused, pausedRemainingMs]);

  const cancelSession = useCallback(async () => {
    const s = sessionRef.current;
    if (!s) return;

    ++mutationSeqRef.current;
    stopRepeatingCompletionChime();
    stopTitleFlash('focus-complete');
    stopTitleFlash('focus-halfway');
    clearSessionLocalState(s);

    await deleteFocusSession(s.id);
    notifiedKeyRef.current = null;
    halfwayKeyRef.current = null;
    pausedSinceMsRef.current = null;
    setPausedAt(null);
    setIsPaused(false);
    setPausedRemainingMs(null);
    setExpiredTask(null);
    setCompletionAlertTask(null);
    sessionRef.current = null;
    setSession(null);
  }, []);

  const advanceToNextTask = useCallback(async (outcome: 'completed' | 'skipped') => {
    const s = sessionRef.current;
    if (!s) return;
    const taskIndex = s.current_task_index;
    const activeTask = s.tasks[taskIndex];
    if (!activeTask) return;

    const seq = ++mutationSeqRef.current;
    const nowMs = Date.now();

    stopRepeatingCompletionChime();
    stopTitleFlash('focus-complete');
    stopTitleFlash('focus-halfway');
    clearSavedPause(s.id);

    const completedIds = outcome === 'completed'
      ? [...s.completed_task_ids, activeTask.taskId]
      : s.completed_task_ids;
    const skippedIds = outcome === 'skipped'
      ? [...s.skipped_task_ids, activeTask.taskId]
      : s.skipped_task_ids;

    const nextIndex = taskIndex + 1;
    const isSessionFinished = nextIndex >= s.tasks.length;

    const updatedTasks = s.tasks.map((task, idx) => {
      if (idx === taskIndex) {
        const pausedSince = typeof task.pausedSinceMs === 'number'
          ? task.pausedSinceMs
          : isPaused
            ? pausedSinceMsRef.current
            : null;
        if (pausedSince !== null) {
          const pausedDelta = computeDeltaSeconds(pausedSince, nowMs);
          return {
            ...task,
            activeSeconds: task.activeSeconds ?? 0,
            pausedSeconds: (task.pausedSeconds ?? 0) + pausedDelta,
            pausedSinceMs: null,
            lastResumedAtMs: null,
          };
        }
        const segmentStartMs =
          typeof task.lastResumedAtMs === 'number'
            ? task.lastResumedAtMs
            : s.task_started_at
              ? new Date(s.task_started_at).getTime()
              : nowMs;
        const activeDelta = computeDeltaSeconds(segmentStartMs, nowMs);
        return {
          ...task,
          activeSeconds: (task.activeSeconds ?? 0) + activeDelta,
          pausedSeconds: task.pausedSeconds ?? 0,
          pausedSinceMs: null,
          lastResumedAtMs: null,
        };
      }

      if (!isSessionFinished && idx === nextIndex) {
        return {
          ...task,
          activeSeconds: 0,
          pausedSeconds: 0,
          pausedSinceMs: null,
          lastResumedAtMs: nowMs,
        };
      }

      return task;
    });

    if (isSessionFinished) {
      const updated = await updateFocusSession(s.id, {
        tasks: updatedTasks,
        current_task_index: nextIndex,
        completed_task_ids: completedIds,
        skipped_task_ids: skippedIds,
        task_started_at: null,
        task_deadline_at: null,
        status: 'completed',
      });
      if (mutationSeqRef.current !== seq) return;
      notifiedKeyRef.current = null;
      halfwayKeyRef.current = null;
      pausedSinceMsRef.current = null;
      setPausedAt(null);
      setIsPaused(false);
      setPausedRemainingMs(null);
      setExpiredTask(null);
      setCompletionAlertTask(null);
      sessionRef.current = updated;
      setSession(updated);
      return;
    }

    const nextTask = updatedTasks[nextIndex];
    const nextMinutes = nextTask.hours * 60 + nextTask.minutes;
    const nextStartedAt = new Date(nowMs).toISOString();
    const nextDeadline = new Date(nowMs + nextMinutes * 60_000).toISOString();

    const updated = await updateFocusSession(s.id, {
      tasks: updatedTasks,
      current_task_index: nextIndex,
      completed_task_ids: completedIds,
      skipped_task_ids: skippedIds,
      task_started_at: nextStartedAt,
      task_deadline_at: nextDeadline,
    });
    if (mutationSeqRef.current !== seq) return;
    notifiedKeyRef.current = null;
    halfwayKeyRef.current = null;
    pausedSinceMsRef.current = null;
    setPausedAt(null);
    setIsPaused(false);
    setPausedRemainingMs(null);
    setExpiredTask(null);
    setCompletionAlertTask(null);
    setNow(nowMs);
    sessionRef.current = updated;
    setSession(updated);
  }, [isPaused]);

  const postpone = useCallback(async (extraMinutes: number) => {
    const s = sessionRef.current;
    if (!s || !s.task_deadline_at) return;

    const seq = ++mutationSeqRef.current;
    stopRepeatingCompletionChime();
    stopTitleFlash('focus-complete');

    const baseDeadline = new Date(s.task_deadline_at).getTime();
    const nowMs = Date.now();
    const startMs = baseDeadline < nowMs ? nowMs : baseDeadline;
    const newDeadline = new Date(startMs + extraMinutes * 60_000).toISOString();
    const taskIndex = s.current_task_index;

    const updatedTasks = s.tasks.map((task, idx) => {
      if (idx !== taskIndex) return task;
      const pausedSince = typeof task.pausedSinceMs === 'number'
        ? task.pausedSinceMs
        : isPaused
          ? pausedSinceMsRef.current
          : null;
      if (pausedSince !== null) {
        const pausedDelta = computeDeltaSeconds(pausedSince, nowMs);
        return {
          ...task,
          activeSeconds: task.activeSeconds ?? 0,
          pausedSeconds: (task.pausedSeconds ?? 0) + pausedDelta,
          pausedSinceMs: null,
          lastResumedAtMs: nowMs,
        };
      }
      const segmentStartMs =
        typeof task.lastResumedAtMs === 'number'
          ? task.lastResumedAtMs
          : s.task_started_at
            ? new Date(s.task_started_at).getTime()
            : nowMs;
      const activeDelta = computeDeltaSeconds(segmentStartMs, nowMs);
      return {
        ...task,
        activeSeconds: (task.activeSeconds ?? 0) + activeDelta,
        pausedSeconds: task.pausedSeconds ?? 0,
        pausedSinceMs: null,
        lastResumedAtMs: nowMs,
      };
    });

    const updated = await updateFocusSession(s.id, {
      tasks: updatedTasks,
      task_deadline_at: newDeadline,
    });
    if (mutationSeqRef.current !== seq) return;
    clearSavedPause(s.id);
    notifiedKeyRef.current = null;
    pausedSinceMsRef.current = null;
    setPausedAt(null);
    setIsPaused(false);
    setPausedRemainingMs(null);
    setExpiredTask(null);
    setCompletionAlertTask(null);
    setNow(nowMs);
    sessionRef.current = updated;
    setSession(updated);
  }, [isPaused]);

  const dismissSession = useCallback(async () => {
    const s = sessionRef.current;
    if (!s) return;

    ++mutationSeqRef.current;
    stopRepeatingCompletionChime();
    stopTitleFlash('focus-complete');
    stopTitleFlash('focus-halfway');
    clearSessionLocalState(s);

    await updateFocusSession(s.id, { status: 'completed' });
    notifiedKeyRef.current = null;
    halfwayKeyRef.current = null;
    pausedSinceMsRef.current = null;
    setPausedAt(null);
    setIsPaused(false);
    setPausedRemainingMs(null);
    setExpiredTask(null);
    setCompletionAlertTask(null);
    sessionRef.current = null;
    setSession(null);
  }, []);

  return {
    session,
    currentTask,
    remainingMs,
    isAtZero,
    isPaused,
    pausedAt,
    now,
    expiredTask,
    completionAlertTask,
    halfwayAlertTask,
    acknowledgeCompletionAlert,
    acknowledgeHalfwayAlert,
    dismissExpiredPopup,
    startSession,
    pauseSession,
    resumeSession,
    cancelSession,
    advanceToNextTask,
    postpone,
    dismissSession,
    reloadSession: loadSession,
  };
}
