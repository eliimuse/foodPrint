import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import {
  formatFriendlyDate,
  getDayOfWeek,
  getEffectiveCutoffStatus,
  getTomorrowIST,
} from '../lib/istTime';
import {
  AttendanceRowRecord,
  AttendanceUpsertInput,
  MEAL_ORDER,
  fetchMenuItemsForDate,
  fetchUserAttendanceForDate,
  getMealDropdownOptions,
  upsertUserAttendance,
} from '../lib/attendanceService';
import { MealType, MenuItem } from '../types';
import {
  Clock,
  Lock,
  CheckCircle2,
  AlertCircle,
  Coffee,
  Sun,
  UtensilsCrossed,
  Moon,
  ChevronDown,
  History,
  Loader2,
  RefreshCw,
} from 'lucide-react';

interface MealFormState {
  attending: boolean;
  stapleId: string;
  sideId: string;
}

const MEALS_META: {
  type: MealType;
  label: string;
  timing: string;
  icon: React.ReactNode;
}[] = [
  {
    type: 'breakfast',
    label: 'Breakfast',
    timing: '7:30 AM – 9:30 AM',
    icon: <Coffee className="w-4 h-4 text-amber-600 dark:text-amber-400" />,
  },
  {
    type: 'lunch',
    label: 'Lunch',
    timing: '12:30 PM – 2:30 PM',
    icon: <Sun className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
  },
  {
    type: 'snacks',
    label: 'Snacks',
    timing: '5:00 PM – 6:30 PM',
    icon: <UtensilsCrossed className="w-4 h-4 text-sky-600 dark:text-sky-400" />,
  },
  {
    type: 'dinner',
    label: 'Dinner',
    timing: '7:45 PM – 9:45 PM',
    icon: <Moon className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />,
  },
];

function formatISTTimestamp(isoString: string): string {
  try {
    return new Date(isoString).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }) + ' IST';
  } catch {
    return isoString;
  }
}

function getAttendanceCacheKey(userId: string, mealDate: string): string {
  return `foodprint_saved_att_v1_${userId}_${mealDate}`;
}

function readAttendanceCache(userId: string, mealDate: string): AttendanceRowRecord[] | null {
  try {
    const raw = localStorage.getItem(getAttendanceCacheKey(userId, mealDate));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function writeAttendanceCache(userId: string, mealDate: string, records: AttendanceRowRecord[]): void {
  try {
    if (records.length > 0) {
      localStorage.setItem(getAttendanceCacheKey(userId, mealDate), JSON.stringify(records));
    } else {
      localStorage.removeItem(getAttendanceCacheKey(userId, mealDate));
    }
  } catch {
    // ignore storage quota errors
  }
}

function getLatestSavedTimestamp(records: AttendanceRowRecord[]): string | null {
  if (!records.length) return null;
  return records.reduce((latest, rec) => {
    if (!rec.submitted_at) return latest;
    return !latest || rec.submitted_at > latest ? rec.submitted_at : latest;
  }, '');
}

export const HostelerView: React.FC = () => {
  const { user, loading: authLoading } = useAuth();
  const { simulatedOffsetMinutes, attendanceOverride, refreshData } = useData();
  const refreshDataRef = useRef(refreshData);
  refreshDataRef.current = refreshData;

  // Live 1-second clock tick for the 8:00 PM IST countdown and automatic midnight rollover
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  useEffect(() => {
    const interval = setInterval(() => {
      setNowTick(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  const tomorrow = useMemo(
    () => getTomorrowIST(simulatedOffsetMinutes),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [simulatedOffsetMinutes, Math.floor(nowTick / 30000)]
  );
  const tomorrowDay = useMemo(() => getDayOfWeek(tomorrow), [tomorrow]);
  const cutoffInfo = useMemo(
    () => getEffectiveCutoffStatus(tomorrow, attendanceOverride, simulatedOffsetMinutes),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tomorrow, attendanceOverride, simulatedOffsetMinutes, nowTick]
  );

  // Server can also enforce cutoff independently of the browser clock
  const [serverLocked, setServerLocked] = useState<boolean>(false);
  const isReadOnly = cutoffInfo.isLocked || serverLocked;

  // Reset serverLocked if manager updates override or tomorrow date rolls over
  useEffect(() => {
    setServerLocked(false);
  }, [tomorrow, attendanceOverride, simulatedOffsetMinutes]);

  // Remote data states
  const [tomorrowMenu, setTomorrowMenu] = useState<MenuItem[]>([]);
  const [savedRecords, setSavedRecords] = useState<AttendanceRowRecord[]>([]);
  const [isLoadingData, setIsLoadingData] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Form states
  const [eatingTomorrow, setEatingTomorrow] = useState<boolean>(true);
  const [mealForms, setMealForms] = useState<Record<MealType, MealFormState>>({
    breakfast: { attending: true, stapleId: '', sideId: '' },
    lunch: { attending: true, stapleId: '', sideId: '' },
    snacks: { attending: true, stapleId: '', sideId: '' },
    dinner: { attending: true, stapleId: '', sideId: '' },
  });

  // Submission & confirmation summary states
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [hasUnsavedEdits, setHasUnsavedEdits] = useState<boolean>(false);
  const hasUnsavedEditsRef = useRef<boolean>(false);
  hasUnsavedEditsRef.current = hasUnsavedEdits;

  const [confirmationSummary, setConfirmationSummary] = useState<{
    records: AttendanceRowRecord[];
    savedAt: string;
    eatingTomorrow: boolean;
    justSubmitted: boolean;
  } | null>(null);

  const summaryRef = useRef<HTMLDivElement | null>(null);

  // Build dropdown options per meal from tomorrow's menu_items
  const mealOptions = useMemo(() => {
    return {
      breakfast: getMealDropdownOptions(tomorrowMenu, 'breakfast'),
      lunch: getMealDropdownOptions(tomorrowMenu, 'lunch'),
      snacks: getMealDropdownOptions(tomorrowMenu, 'snacks'),
      dinner: getMealDropdownOptions(tomorrowMenu, 'dinner'),
    };
  }, [tomorrowMenu]);

  // Lookup dish names by ID for confirmation summary
  const dishNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of tomorrowMenu) {
      map.set(item.id, item.dish_name);
    }
    return map;
  }, [tomorrowMenu]);

  // Apply fetched or cached records + menu into form & remembered summary state
  const hydrateFromRecords = useCallback(
    (fetchedMenu: MenuItem[], fetchedAtt: AttendanceRowRecord[], preserveJustSubmitted = false) => {
      setTomorrowMenu(fetchedMenu);
      setSavedRecords(fetchedAtt);

      const existingByMeal = new Map<MealType, AttendanceRowRecord>();
      fetchedAtt.forEach((rec) => existingByMeal.set(rec.meal_type, rec));

      const hasSavedSubmission = fetchedAtt.length > 0;
      const anySavedAttending = fetchedAtt.some((rec) => rec.is_attending);

      setEatingTomorrow(hasSavedSubmission ? anySavedAttending : true);

      const nextForms: Record<MealType, MealFormState> = {
        breakfast: { attending: true, stapleId: '', sideId: '' },
        lunch: { attending: true, stapleId: '', sideId: '' },
        snacks: { attending: true, stapleId: '', sideId: '' },
        dinner: { attending: true, stapleId: '', sideId: '' },
      };

      for (const mealType of MEAL_ORDER) {
        const { staples, sides } = getMealDropdownOptions(fetchedMenu, mealType);
        const saved = existingByMeal.get(mealType);

        const defaultStapleId = staples[0]?.id || '';
        const defaultSideId = sides[0]?.id || '';

        if (saved) {
          const matchedStapleById = saved.staple_item_id
            ? staples.find((s) => s.id === saved.staple_item_id)
            : undefined;
          const matchedStapleByName =
            !matchedStapleById && saved.staple_name
              ? staples.find(
                  (s) => s.dish_name.trim().toLowerCase() === saved.staple_name!.trim().toLowerCase()
                )
              : undefined;

          const matchedSideById = saved.side_item_id
            ? sides.find((s) => s.id === saved.side_item_id)
            : undefined;
          const matchedSideByName =
            !matchedSideById && saved.side_name
              ? sides.find(
                  (s) => s.dish_name.trim().toLowerCase() === saved.side_name!.trim().toLowerCase()
                )
              : undefined;

          nextForms[mealType] = {
            attending: saved.is_attending,
            stapleId: matchedStapleById?.id || matchedStapleByName?.id || defaultStapleId,
            sideId: matchedSideById?.id || matchedSideByName?.id || defaultSideId,
          };
        } else {
          nextForms[mealType] = {
            attending: true,
            stapleId: defaultStapleId,
            sideId: defaultSideId,
          };
        }
      }

      setMealForms(nextForms);
      setHasUnsavedEdits(false);

      if (hasSavedSubmission) {
        const latestAt = getLatestSavedTimestamp(fetchedAtt) || new Date().toISOString();
        setConfirmationSummary((prev) => ({
          records: fetchedAtt,
          savedAt: latestAt,
          eatingTomorrow: anySavedAttending,
          justSubmitted: preserveJustSubmitted ? Boolean(prev?.justSubmitted) : false,
        }));
      } else {
        setConfirmationSummary(null);
      }
    },
    []
  );

  // Load tomorrow's menu_items and existing attendance rows from Supabase
  const loadTomorrowData = useCallback(
    async (silent = false) => {
      if (!user?.id) {
        if (!authLoading) {
          setIsLoadingData(false);
        }
        return;
      }

      if (!silent) {
        setIsLoadingData(true);
      }
      setLoadError(null);

      // Warm hydrate from local cache immediately if available while fetching live Supabase data
      const cachedAtt = !silent ? readAttendanceCache(user.id, tomorrow) : null;
      if (cachedAtt && cachedAtt.length > 0) {
        hydrateFromRecords(tomorrowMenu, cachedAtt);
      }

      const [menuRes, attRes] = await Promise.all([
        fetchMenuItemsForDate(tomorrow),
        fetchUserAttendanceForDate(user.id, tomorrow),
      ]);

      if (menuRes.error || attRes.error) {
        setLoadError(menuRes.error || attRes.error || 'Failed to load attendance data.');
      }

      const fetchedMenu = menuRes.items;
      const fetchedAtt = attRes.records;

      if (!attRes.error) {
        writeAttendanceCache(user.id, tomorrow, fetchedAtt);
        hydrateFromRecords(fetchedMenu, fetchedAtt);
      } else if (cachedAtt && cachedAtt.length > 0) {
        hydrateFromRecords(fetchedMenu, cachedAtt);
      } else {
        setTomorrowMenu(fetchedMenu);
      }

      setIsLoadingData(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tomorrow, user?.id, authLoading, hydrateFromRecords]
  );

  useEffect(() => {
    loadTomorrowData();
  }, [loadTomorrowData]);

  // Re-sync saved attendance when returning to tab if there are no unsaved edits
  useEffect(() => {
    const syncOnFocus = () => {
      if (document.visibilityState === 'visible' && !hasUnsavedEditsRef.current) {
        loadTomorrowData(true);
      }
    };
    window.addEventListener('focus', syncOnFocus);
    document.addEventListener('visibilitychange', syncOnFocus);
    return () => {
      window.removeEventListener('focus', syncOnFocus);
      document.removeEventListener('visibilitychange', syncOnFocus);
    };
  }, [loadTomorrowData]);

  const handleMasterToggle = (willEat: boolean) => {
    if (isReadOnly) return;
    setSubmitError(null);
    setHasUnsavedEdits(true);
    setEatingTomorrow(willEat);

    if (willEat) {
      // If all 4 meals were off (e.g., switching back from "No"), restore all meals to attending
      setMealForms((prev) => {
        const anyOn = MEAL_ORDER.some((m) => prev[m].attending);
        if (anyOn) return prev;
        const restored = { ...prev };
        for (const m of MEAL_ORDER) {
          restored[m] = {
            ...restored[m],
            attending: true,
            stapleId: restored[m].stapleId || mealOptions[m].staples[0]?.id || '',
            sideId: restored[m].sideId || mealOptions[m].sides[0]?.id || '',
          };
        }
        return restored;
      });
    }
  };

  const handleMealToggle = (mealType: MealType) => {
    if (isReadOnly || !eatingTomorrow) return;
    setSubmitError(null);
    setHasUnsavedEdits(true);
    setMealForms((prev) => {
      const nextAttending = !prev[mealType].attending;
      return {
        ...prev,
        [mealType]: {
          ...prev[mealType],
          attending: nextAttending,
          stapleId:
            prev[mealType].stapleId || mealOptions[mealType].staples[0]?.id || '',
          sideId:
            prev[mealType].sideId || mealOptions[mealType].sides[0]?.id || '',
        },
      };
    });
  };

  const handleDropdownChange = (
    mealType: MealType,
    field: 'stapleId' | 'sideId',
    value: string
  ) => {
    if (isReadOnly) return;
    setSubmitError(null);
    setHasUnsavedEdits(true);
    setMealForms((prev) => ({
      ...prev,
      [mealType]: {
        ...prev[mealType],
        [field]: value,
      },
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id) return;

    if (isReadOnly) {
      setSubmitError(
        'Submissions closed. Today’s 8:00 PM IST cutoff has already passed.'
      );
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);

    const submittedAt = new Date().toISOString();
    const rows: AttendanceUpsertInput[] = MEAL_ORDER.map((mealType) => {
      const attending = eatingTomorrow && mealForms[mealType].attending;
      return {
        user_id: user.id,
        meal_date: tomorrow,
        meal_type: mealType,
        is_attending: attending,
        staple_item_id: attending && mealForms[mealType].stapleId ? mealForms[mealType].stapleId : null,
        side_item_id: attending && mealForms[mealType].sideId ? mealForms[mealType].sideId : null,
        submitted_at: submittedAt,
      };
    });

    const result = await upsertUserAttendance(rows);
    setIsSubmitting(false);

    if (!result.success) {
      if (result.isCutoffRejection) {
        setServerLocked(true);
      }
      setSubmitError(
        result.error || 'Unable to save your attendance. Please try again.'
      );
      return;
    }

    const persistedRecords: AttendanceRowRecord[] =
      result.records && result.records.length > 0
        ? result.records
        : rows.map((r) => ({
            id: `${r.user_id}-${r.meal_date}-${r.meal_type}`,
            user_id: r.user_id,
            meal_date: r.meal_date,
            meal_type: r.meal_type,
            is_attending: r.is_attending,
            staple_item_id: r.staple_item_id,
            side_item_id: r.side_item_id,
            staple_name: r.staple_item_id
              ? dishNameById.get(r.staple_item_id) || null
              : null,
            side_name: r.side_item_id
              ? dishNameById.get(r.side_item_id) || null
              : null,
            submitted_at: r.submitted_at,
          }));

    const effectiveEating = persistedRecords.some((rec) => rec.is_attending);
    writeAttendanceCache(user.id, tomorrow, persistedRecords);
    setSavedRecords(persistedRecords);
    setEatingTomorrow(effectiveEating);
    setHasUnsavedEdits(false);
    setConfirmationSummary({
      records: persistedRecords,
      savedAt: getLatestSavedTimestamp(persistedRecords) || submittedAt,
      eatingTomorrow: effectiveEating,
      justSubmitted: true,
    });

    // Keep global context synchronized for other pages
    refreshDataRef.current();

    setTimeout(() => {
      summaryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 60);
  };

  const attendingMealCount = eatingTomorrow
    ? MEAL_ORDER.filter((m) => mealForms[m].attending).length
    : 0;

  const lastSavedAt = getLatestSavedTimestamp(savedRecords);

  return (
    <div className="space-y-6">
      {/* Top Countdown & Cutoff Banner */}
      <section
        aria-label="Submission cutoff countdown"
        className={`rounded-xl border p-5 sm:p-6 transition-colors ${
          isReadOnly
            ? 'bg-rose-50/80 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/70'
            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-semibold text-orange-600 dark:text-orange-400">
                Tomorrow’s Mess Attendance
              </span>
              <span aria-hidden="true">·</span>
              <span>{tomorrowDay}, {formatFriendlyDate(tomorrow)}</span>
              {lastSavedAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Last saved {formatISTTimestamp(lastSavedAt)}</span>
                </>
              )}
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
              {serverLocked
                ? 'Server rejected submission'
                : isReadOnly
                ? 'Submissions closed for tomorrow'
                : `Confirm meals for ${formatFriendlyDate(tomorrow)}`}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
              {serverLocked
                ? 'The Supabase server rejected your attendance update because its 8:00 PM IST cutoff rule is active.'
                : isReadOnly
                ? cutoffInfo.isManagerOverride
                  ? 'Attendance submissions were closed by your mess manager. Your saved selections below are locked and read-only.'
                  : 'Today’s 8:00 PM IST cutoff has passed. Your saved selections below are locked and read-only while the kitchen finalizes prep.'
                : cutoffInfo.isManagerOverride
                ? 'Your mess manager opened the attendance form for tomorrow. Mark whether you will eat and pick one staple and one side per meal.'
                : 'Let the mess know whether you are dining tomorrow and choose one staple and one side per meal. You can edit and re-submit anytime before 8:00 PM IST.'}
            </p>
          </div>

          {/* Live Countdown Timer / Open / Closed Notice */}
          <div className="shrink-0 lg:text-right border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 pt-4 lg:pt-0 lg:pl-6">
            {isReadOnly ? (
              <div className="space-y-1">
                <div className="inline-flex items-center gap-2 text-sm font-bold text-rose-700 dark:text-rose-300">
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>Submissions closed</span>
                </div>
                <p className="text-xs text-rose-700/80 dark:text-rose-300/80 font-mono tabular-nums">
                  {serverLocked
                    ? 'Server cutoff enforced (8:00 PM IST)'
                    : cutoffInfo.isManagerOverride
                    ? 'Closed by Mess Manager'
                    : `8:00 PM IST cutoff · ${cutoffInfo.detailText}`}
                </p>
              </div>
            ) : cutoffInfo.isManagerOverride ? (
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Attendance Form Open</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Opened by Mess Manager for {formatFriendlyDate(tomorrow)}
                </p>
              </div>
            ) : (
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <Clock className="w-3.5 h-3.5 text-orange-600 dark:text-orange-400 shrink-0" />
                  <span>Closes today at 8:00 PM IST</span>
                </div>
                <div
                  className="text-2xl sm:text-3xl font-bold font-mono tabular-nums tracking-tight text-slate-900 dark:text-white"
                  aria-live="off"
                >
                  {cutoffInfo.timeRemaining}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Hours : Minutes : Seconds remaining
                </p>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Server Rejection / Error Banner */}
      {submitError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 p-4 flex items-start gap-3 text-sm text-rose-800 dark:text-rose-200"
        >
          <AlertCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-semibold">Unable to save attendance</p>
            <p className="text-xs text-rose-700 dark:text-rose-300 leading-relaxed">
              {submitError}
            </p>
          </div>
        </div>
      )}

      {/* Load Error Banner */}
      {loadError && (
        <div
          role="alert"
          className="rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/40 p-4 flex items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => loadTomorrowData(false)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 font-semibold hover:bg-amber-100/60 dark:hover:bg-amber-900/40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Confirmation Summary (shown right after saving AND remembered across reloads) */}
      {confirmationSummary && (
        <section
          ref={summaryRef}
          aria-label="Confirmation summary"
          className="rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/25 p-5 sm:p-6 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-emerald-200/70 dark:border-emerald-900/50">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {confirmationSummary.justSubmitted
                    ? `Attendance confirmed for ${formatFriendlyDate(tomorrow)}`
                    : `Saved attendance for ${formatFriendlyDate(tomorrow)}`}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 font-mono tabular-nums">
                  Saved at {formatISTTimestamp(confirmationSummary.savedAt)}
                  {hasUnsavedEdits
                    ? ' · Unsaved changes below — click Update Attendance to apply'
                    : !isReadOnly
                    ? ' · You can still edit below'
                    : ''}
                </p>
              </div>
            </div>
            <Link
              to="/history"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800 text-slate-800 dark:text-slate-200 hover:border-emerald-500 transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              <History className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>View Submission History</span>
            </Link>
          </div>

          {!confirmationSummary.eatingTomorrow ? (
            <p className="text-sm text-slate-700 dark:text-slate-300">
              Recorded as <strong>Not eating from the mess tomorrow</strong> — all four meals (Breakfast, Lunch, Snacks, Dinner) have been saved as not attending.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              {MEALS_META.map((meal) => {
                const rec = confirmationSummary.records.find(
                  (r) => r.meal_type === meal.type
                );
                const isGoing = Boolean(rec?.is_attending);
                const includedNames = mealOptions[meal.type].includedSides.map(
                  (d) => d.dish_name
                );
                const stapleLabel =
                  rec?.staple_name ||
                  (rec?.staple_item_id ? dishNameById.get(rec.staple_item_id) : null) ||
                  'No staple selected';
                const sideLabel =
                  rec?.side_name ||
                  (rec?.side_item_id ? dishNameById.get(rec.side_item_id) : null) ||
                  'No side selected';

                return (
                  <div
                    key={meal.type}
                    className="py-2.5 px-3 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-emerald-200/60 dark:border-emerald-900/40 space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {meal.label}
                      </span>
                      <span
                        className={`font-semibold ${
                          isGoing
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {isGoing ? 'Attending' : 'Not attending'}
                      </span>
                    </div>
                    {isGoing ? (
                      <div className="text-slate-600 dark:text-slate-400 space-y-0.5">
                        <p className="truncate">
                          <span className="text-slate-400 dark:text-slate-500">Staple:</span>{' '}
                          {stapleLabel}
                        </p>
                        {includedNames.length > 0 && (
                          <p className="truncate">
                            <span className="text-slate-400 dark:text-slate-500">Must-have:</span>{' '}
                            {includedNames.join(', ')}
                          </p>
                        )}
                        <p className="truncate">
                          <span className="text-slate-400 dark:text-slate-500">Side:</span>{' '}
                          {sideLabel}
                        </p>
                      </div>
                    ) : (
                      <p className="text-slate-400 dark:text-slate-500">Skipped</p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Loading Skeleton */}
      {isLoadingData ? (
        <div className="space-y-6" aria-busy="true" aria-label="Loading tomorrow's menu">
          <div className="h-24 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-56 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
              />
            ))}
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Master Toggle Card */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  I will eat from the mess tomorrow
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {eatingTomorrow
                    ? `${attendingMealCount} of 4 meals selected for ${formatFriendlyDate(tomorrow)}.`
                    : 'All four meals will be saved as not attending (is_attending = false).'}
                </p>
              </div>

              {/* Segmented Yes / No Control */}
              <div
                role="group"
                aria-label="I will eat from the mess tomorrow"
                className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 self-start sm:self-auto shrink-0"
              >
                <button
                  type="button"
                  disabled={isReadOnly}
                  aria-pressed={eatingTomorrow}
                  onClick={() => handleMasterToggle(true)}
                  className={`px-5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    isReadOnly ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'
                  } ${
                    eatingTomorrow
                      ? 'bg-orange-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Yes
                </button>
                <button
                  type="button"
                  disabled={isReadOnly}
                  aria-pressed={!eatingTomorrow}
                  onClick={() => handleMasterToggle(false)}
                  className={`px-5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    isReadOnly ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'
                  } ${
                    !eatingTomorrow
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  No
                </button>
              </div>
            </div>

            {!eatingTomorrow && (
              <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
                Opting out notifies the kitchen in advance so no portions are over-prepared for your breakfast, lunch, snacks, or dinner tomorrow. Click <strong>Submit Attendance</strong> below to save this choice.
              </div>
            )}
          </section>

          {/* Four Meal Cards (shown when Master Toggle is Yes) */}
          {eatingTomorrow && (
            <section aria-label="Meal selections for tomorrow" className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {MEALS_META.map((meal) => {
                const form = mealForms[meal.type];
                const { staples, sides, includedSides } = mealOptions[meal.type];
                const isAttending = form.attending;

                return (
                  <div
                    key={meal.type}
                    className={`rounded-xl border p-5 sm:p-6 transition-colors ${
                      isAttending
                        ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                        : 'bg-slate-50/70 dark:bg-slate-900/50 border-slate-200/70 dark:border-slate-800/70'
                    }`}
                  >
                    {/* Card Header with Attending Switch */}
                    <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                          {meal.icon}
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                            {meal.label}
                          </h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            {meal.timing}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <span
                          className={`text-xs font-semibold ${
                            isAttending
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {isAttending ? 'Attending' : 'Not attending'}
                        </span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isAttending}
                          aria-label={`Toggle attendance for ${meal.label}`}
                          disabled={isReadOnly}
                          onClick={() => handleMealToggle(meal.type)}
                          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600 ${
                            isReadOnly ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                          } ${
                            isAttending
                              ? 'bg-orange-600'
                              : 'bg-slate-300 dark:bg-slate-700'
                          }`}
                        >
                          <span
                            className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                              isAttending ? 'translate-x-6' : 'translate-x-1'
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    {/* Dropdowns when attending is ON */}
                    {isAttending ? (
                      <div className="mt-4 space-y-4">
                        {/* Must-have staples/sides automatically included in Lunch / Dinner */}
                        {includedSides.length > 0 && (
                          <div className="rounded-lg border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/25 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                            <span className="text-emerald-800 dark:text-emerald-300 font-medium">
                              Must-have (included):{' '}
                              <strong className="font-semibold">
                                {includedSides.map((d) => d.dish_name).join(' & ')}
                              </strong>
                            </span>
                            <span className="text-[11px] text-emerald-700/80 dark:text-emerald-400/80">
                              Served to all
                            </span>
                          </div>
                        )}

                        {/* Staple Select */}
                        <div>
                          <label
                            htmlFor={`staple-${meal.type}`}
                            className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                          >
                            <span>Staple</span>
                            <span className="font-normal text-slate-400 dark:text-slate-500">
                              {staples.length} {staples.length === 1 ? 'option' : 'options'}
                            </span>
                          </label>
                          <div className="relative">
                            <select
                              id={`staple-${meal.type}`}
                              disabled={isReadOnly || staples.length === 0}
                              value={form.stapleId}
                              onChange={(e) =>
                                handleDropdownChange(meal.type, 'stapleId', e.target.value)
                              }
                              className="w-full appearance-none rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 pl-3.5 pr-9 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
                            >
                              {staples.length === 0 ? (
                                <option value="">No staple published for tomorrow</option>
                              ) : (
                                staples.map((item) => (
                                  <option key={item.id} value={item.id}>
                                    {item.dish_name} {item.is_veg ? '(Veg)' : '(Non-Veg)'}
                                  </option>
                                ))
                              )}
                            </select>
                            <ChevronDown className="w-4 h-4 text-slate-400 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
                          </div>
                        </div>

                        {/* Side Select */}
                        <div>
                          <label
                            htmlFor={`side-${meal.type}`}
                            className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                          >
                            <span>Side</span>
                            <span className="font-normal text-slate-400 dark:text-slate-500">
                              {sides.length} {sides.length === 1 ? 'option' : 'options'}
                            </span>
                          </label>
                          <div className="relative">
                            <select
                              id={`side-${meal.type}`}
                              disabled={isReadOnly || sides.length === 0}
                              value={form.sideId}
                              onChange={(e) =>
                                handleDropdownChange(meal.type, 'sideId', e.target.value)
                              }
                              className="w-full appearance-none rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 pl-3.5 pr-9 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
                            >
                              {sides.length === 0 ? (
                                <option value="">
                                  {includedSides.length > 0
                                    ? 'Only must-have sides included for tomorrow'
                                    : 'No side published for tomorrow'}
                                </option>
                              ) : (
                                sides.map((item) => (
                                  <option key={item.id} value={item.id}>
                                    {item.dish_name} {item.is_veg ? '(Veg)' : '(Non-Veg)'}
                                  </option>
                                ))
                              )}
                            </select>
                            <ChevronDown className="w-4 h-4 text-slate-400 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                        You are marked as not attending {meal.label.toLowerCase()} tomorrow.
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          )}

          {/* Bottom Submit Bar */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-xs text-slate-600 dark:text-slate-400">
              {isReadOnly ? (
                <span>
                  <strong className="text-slate-900 dark:text-white">Read-only mode:</strong>{' '}
                  Submissions closed at 8:00 PM IST.
                </span>
              ) : eatingTomorrow ? (
                <span>
                  Saving <strong className="text-slate-900 dark:text-white">{attendingMealCount} attending</strong>{' '}
                  and <strong className="text-slate-900 dark:text-white">{4 - attendingMealCount} skipped</strong>{' '}
                  meals for {formatFriendlyDate(tomorrow)}.
                </span>
              ) : (
                <span>
                  Saving <strong className="text-slate-900 dark:text-white">Not eating tomorrow</strong>{' '}
                  across all 4 meals for {formatFriendlyDate(tomorrow)}.
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 self-end sm:self-auto">
              <Link
                to="/history"
                className="px-4 py-2.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                Past Submissions
              </Link>
              <button
                type="submit"
                disabled={isReadOnly || isSubmitting}
                className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : isReadOnly ? (
                  <>
                    <Lock className="w-3.5 h-3.5" />
                    <span>Submissions Closed</span>
                  </>
                ) : savedRecords.length > 0 ? (
                  <span>Update Attendance</span>
                ) : (
                  <span>Submit Attendance</span>
                )}
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
};
