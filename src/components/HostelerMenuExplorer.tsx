import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  addDays,
  formatFriendlyDate,
  formatShortDate,
  formatWeekRange,
  getWeekDates,
  getWeekStartMonday,
} from '../lib/istTime';
import { useAuth } from '../context/AuthContext';
import { useCurrentISTDate } from '../hooks/useCurrentISTDate';
import {
  fetchLatestPublishedCycleItems,
  fetchLatestPublishedMenuDate,
  fetchWeeklyMenuItems,
  projectItemsToWeek,
  syncOutdatedMenuToCurrentWeek,
} from '../lib/menuService';
import { deduplicateMenuItems } from '../lib/menuUtils';
import { MealType, MenuItem } from '../types';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Coffee,
  Sun,
  UtensilsCrossed,
  Moon,
  RefreshCw,
  AlertCircle,
  CalendarOff,
} from 'lucide-react';

const MEAL_SESSIONS: {
  type: MealType;
  label: string;
  timing: string;
  icon: React.ReactNode;
}[] = [
  {
    type: 'breakfast',
    label: 'Breakfast',
    timing: '7:30 – 9:30 AM',
    icon: <Coffee className="w-4 h-4 text-amber-600 dark:text-amber-400" />,
  },
  {
    type: 'lunch',
    label: 'Lunch',
    timing: '12:30 – 2:30 PM',
    icon: <Sun className="w-4 h-4 text-orange-600 dark:text-orange-400" />,
  },
  {
    type: 'snacks',
    label: 'Snacks',
    timing: '5:00 – 6:30 PM',
    icon: <UtensilsCrossed className="w-4 h-4 text-sky-600 dark:text-sky-400" />,
  },
  {
    type: 'dinner',
    label: 'Dinner',
    timing: '7:45 – 9:45 PM',
    icon: <Moon className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />,
  },
];

type GroupedMeal = {
  staples: MenuItem[];
  sides: MenuItem[];
};

type GroupedByDate = Record<string, Record<MealType, GroupedMeal>>;

const MenuLoadingSkeleton: React.FC = () => (
  <div className="space-y-8 animate-pulse" aria-busy="true" aria-label="Loading weekly menu">
    {[0, 1].map((sectionIdx) => (
      <div key={sectionIdx} className="space-y-4">
        <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
          <div className="h-5 w-48 rounded bg-slate-200 dark:bg-slate-800" />
          <div className="h-4 w-20 rounded bg-slate-200 dark:bg-slate-800" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {[0, 1, 2, 3].map((cardIdx) => (
            <div
              key={cardIdx}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-slate-200 dark:bg-slate-800" />
                  <div className="space-y-1.5">
                    <div className="h-3.5 w-24 rounded bg-slate-200 dark:bg-slate-800" />
                    <div className="h-2.5 w-28 rounded bg-slate-100 dark:bg-slate-800/80" />
                  </div>
                </div>
                <div className="h-3 w-12 rounded bg-slate-100 dark:bg-slate-800" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2.5">
                  <div className="h-3 w-14 rounded bg-slate-200 dark:bg-slate-800" />
                  <div className="h-4 w-36 rounded bg-slate-100 dark:bg-slate-800/80" />
                  <div className="h-4 w-28 rounded bg-slate-100 dark:bg-slate-800/80" />
                </div>
                <div className="space-y-2.5">
                  <div className="h-3 w-12 rounded bg-slate-200 dark:bg-slate-800" />
                  <div className="h-4 w-32 rounded bg-slate-100 dark:bg-slate-800/80" />
                  <div className="h-4 w-24 rounded bg-slate-100 dark:bg-slate-800/80" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    ))}
  </div>
);

export const HostelerMenuExplorer: React.FC = () => {
  const { role } = useAuth();
  const isManager = role === 'mess_manager';
  const today = useCurrentISTDate();
  const currentWeekStart = useMemo(() => getWeekStartMonday(today), [today]);
  const [weekStart, setWeekStart] = useState<string>(() => getWeekStartMonday(today));
  const [selectedDate, setSelectedDate] = useState<string | 'all'>('all');

  const [items, setItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [latestPublishedDate, setLatestPublishedDate] = useState<string | null>(null);

  const weekDates = useMemo(() => getWeekDates(weekStart), [weekStart]);
  const weekEnd = weekDates[6];

  // If the calendar rolls into a new week while viewing the previous current week, advance automatically
  const prevCurrentWeekRef = React.useRef(currentWeekStart);
  useEffect(() => {
    if (prevCurrentWeekRef.current !== currentWeekStart) {
      if (weekStart === prevCurrentWeekRef.current) {
        setWeekStart(currentWeekStart);
      }
      prevCurrentWeekRef.current = currentWeekStart;
    }
  }, [currentWeekStart, weekStart]);

  const loadWeek = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { items: fetched, error: fetchError } = await fetchWeeklyMenuItems(weekStart, weekEnd);
    if (fetchError) {
      setError(fetchError);
      setItems([]);
      setLoading(false);
      return;
    }

    // If the current week has no exact-date rows yet, sync in Supabase (for managers) or
    // align the latest weekly menu to the current week's live dates automatically.
    if (fetched.length === 0 && weekStart === currentWeekStart) {
      if (role === 'mess_manager') {
        const syncRes = await syncOutdatedMenuToCurrentWeek(currentWeekStart);
        if (syncRes.synced && syncRes.items.length > 0) {
          setItems(syncRes.items);
          setLoading(false);
          return;
        }
      } else {
        const { items: latestItems } = await fetchLatestPublishedCycleItems();
        if (latestItems.length > 0) {
          setItems(projectItemsToWeek(latestItems, currentWeekStart));
          setLoading(false);
          return;
        }
      }
    }

    setItems(fetched);
    setLoading(false);
  }, [weekStart, weekEnd, currentWeekStart, role]);

  useEffect(() => {
    loadWeek();
  }, [loadWeek]);

  useEffect(() => {
    fetchLatestPublishedMenuDate().then((d) => setLatestPublishedDate(d));
  }, []);

  // Group items hierarchically: date -> meal_type -> category (staple / side)
  const groupedByDate: GroupedByDate = useMemo(() => {
    const result: GroupedByDate = {};
    for (const date of weekDates) {
      result[date] = {
        breakfast: { staples: [], sides: [] },
        lunch: { staples: [], sides: [] },
        snacks: { staples: [], sides: [] },
        dinner: { staples: [], sides: [] },
      };
    }

    for (const item of items) {
      const dateKey = item.menu_date;
      if (!dateKey || !result[dateKey]) continue;
      const mealBucket = result[dateKey][item.meal_type];
      if (!mealBucket) continue;

      if (item.category === 'side') {
        mealBucket.sides.push(item);
      } else {
        mealBucket.staples.push(item);
      }
    }

    // Deduplicate dish names per date -> meal_type -> category
    for (const date of weekDates) {
      for (const meal of MEAL_SESSIONS) {
        result[date][meal.type].staples = deduplicateMenuItems(result[date][meal.type].staples);
        result[date][meal.type].sides = deduplicateMenuItems(result[date][meal.type].sides);
      }
    }

    return result;
  }, [items, weekDates]);

  const countForDate = useCallback(
    (date: string) => {
      const dayGroup = groupedByDate[date];
      if (!dayGroup) return 0;
      return MEAL_SESSIONS.reduce(
        (sum, m) => sum + dayGroup[m.type].staples.length + dayGroup[m.type].sides.length,
        0
      );
    },
    [groupedByDate]
  );

  const totalWeekItems = useMemo(
    () => weekDates.reduce((sum, date) => sum + countForDate(date), 0),
    [weekDates, countForDate]
  );

  const visibleDates = useMemo(() => {
    if (selectedDate !== 'all') {
      return weekDates.includes(selectedDate) ? [selectedDate] : [weekDates[0]];
    }
    return weekDates;
  }, [selectedDate, weekDates]);

  const visibleItemCount = useMemo(
    () => visibleDates.reduce((sum, d) => sum + countForDate(d), 0),
    [visibleDates, countForDate]
  );

  const handleShiftWeek = (deltaDays: number) => {
    const nextStart = addDays(weekStart, deltaDays);
    setWeekStart(nextStart);
    setSelectedDate('all');
  };

  const handleJumpToday = () => {
    setWeekStart(getWeekStartMonday(today));
    setSelectedDate(today);
  };

  const handleDateInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.value;
    if (!picked) return;
    setWeekStart(getWeekStartMonday(picked));
    setSelectedDate(picked);
  };

  const handleJumpToLatest = () => {
    if (!latestPublishedDate) return;
    setWeekStart(getWeekStartMonday(latestPublishedDate));
    setSelectedDate('all');
  };

  return (
    <div className="space-y-6">
      {/* Header & Date Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Weekly Mess Menu
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {formatWeekRange(weekStart)}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {loading ? 'Loading…' : `${totalWeekItems} ${totalWeekItems === 1 ? 'dish' : 'dishes'} published`}
            </span>
          </div>
        </div>

        {/* Week Pager + Date Picker */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-0.5">
            <button
              type="button"
              onClick={() => handleShiftWeek(-7)}
              className="p-2 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="Previous week"
              title="Previous week"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleJumpToday}
              className="px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => handleShiftWeek(7)}
              className="p-2 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="Next week"
              title="Next week"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200">
            <Calendar className="w-3.5 h-3.5 text-orange-600 dark:text-orange-400 shrink-0" />
            <span className="sr-only">Jump to date</span>
            <input
              type="date"
              value={
                selectedDate === 'all'
                  ? weekDates.includes(today)
                    ? today
                    : weekStart
                  : selectedDate
              }
              onChange={handleDateInputChange}
              className="bg-transparent text-xs font-mono tabular-nums text-slate-800 dark:text-slate-100 focus:outline-none cursor-pointer"
            />
          </label>

          <button
            type="button"
            onClick={loadWeek}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-orange-600' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Date Selector Bar */}
      <div className="flex items-center gap-1 overflow-x-auto p-1 bg-slate-100 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setSelectedDate('all')}
          className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            selectedDate === 'all'
              ? 'bg-white dark:bg-slate-800 text-orange-600 dark:text-orange-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          Full Week
        </button>

        {weekDates.map((date) => {
          const { weekdayShort, dayNum, monthShort } = formatShortDate(date);
          const isSelected = selectedDate === date;
          const isToday = date === today;
          const count = countForDate(date);

          return (
            <button
              key={date}
              type="button"
              onClick={() => setSelectedDate(date)}
              className={`flex-1 min-w-[92px] px-3 py-2 rounded-lg text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center justify-center gap-2 ${
                isSelected
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span>
                {weekdayShort}, {monthShort} {dayNum}
              </span>
              {isToday && (
                <span className="text-[10px] font-semibold text-orange-600 dark:text-orange-400">
                  · Today
                </span>
              )}
              {isManager && !loading && count > 0 && (
                <span className="font-mono tabular-nums text-[11px] text-slate-400 dark:text-slate-500">
                  ({count})
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Error Notice */}
      {error && (
        <div className="p-4 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>Could not load menu items: {error}</span>
          </div>
          <button
            type="button"
            onClick={loadWeek}
            className="font-semibold underline hover:no-underline whitespace-nowrap cursor-pointer"
          >
            Try again
          </button>
        </div>
      )}

      {/* Main Content: Loading Skeleton | Empty State | Grouped Menu */}
      {loading ? (
        <MenuLoadingSkeleton />
      ) : visibleItemCount === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-6 py-16 text-center space-y-3">
          <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 flex items-center justify-center mx-auto">
            <CalendarOff className="w-5 h-5" />
          </div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            No menu published yet
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
            {selectedDate === 'all'
              ? `No dishes have been published for the week of ${formatWeekRange(weekStart)}.`
              : `No dishes have been published for ${formatFriendlyDate(selectedDate)}.`}
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
            {selectedDate !== 'all' && totalWeekItems > 0 && (
              <button
                type="button"
                onClick={() => setSelectedDate('all')}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white transition-colors cursor-pointer"
              >
                View Full Week ({totalWeekItems} dishes)
              </button>
            )}
            {latestPublishedDate &&
              getWeekStartMonday(latestPublishedDate) !== weekStart && (
                <button
                  type="button"
                  onClick={handleJumpToLatest}
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white transition-colors cursor-pointer"
                >
                  Jump to Latest Menu ({formatFriendlyDate(latestPublishedDate)})
                </button>
              )}
          </div>
        </div>
      ) : (
        <div className="space-y-10">
          {visibleDates.map((date) => {
            const dayCount = countForDate(date);
            // In full-week mode, skip empty dates only? Show a compact row if empty so week structure is transparent
            const isToday = date === today;
            const dayGroup = groupedByDate[date];

            return (
              <section key={date} className="space-y-4">
                {/* Date Header */}
                <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
                  <div className="flex items-baseline gap-2.5">
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      {formatFriendlyDate(date)}
                    </h2>
                    {isToday && (
                      <span className="text-xs font-semibold text-orange-600 dark:text-orange-400">
                        · Today
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    {date} · {dayCount} {dayCount === 1 ? 'dish' : 'dishes'}
                  </div>
                </div>

                {dayCount === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
                    No menu published yet for this date.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {MEAL_SESSIONS.map((meal) => {
                      const mealData = dayGroup[meal.type];
                      const mealTotal = mealData.staples.length + mealData.sides.length;

                      return (
                        <div
                          key={meal.type}
                          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5"
                        >
                          {/* Meal Type Header */}
                          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700/70 flex items-center justify-center shrink-0">
                                {meal.icon}
                              </div>
                              <div>
                                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                                  {meal.label}
                                </h3>
                                <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                  {meal.timing}
                                </p>
                              </div>
                            </div>
                            <span className="text-xs font-mono tabular-nums text-slate-400 dark:text-slate-500">
                              {mealTotal} {mealTotal === 1 ? 'item' : 'items'}
                            </span>
                          </div>

                          {/* Category Breakdown: Staple / Side */}
                          {mealTotal === 0 ? (
                            <p className="py-6 text-center text-xs text-slate-400 dark:text-slate-500">
                              No menu published yet for {meal.label.toLowerCase()}.
                            </p>
                          ) : (
                            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-5">
                              {/* Staple Category */}
                              <div>
                                <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400 pb-2 border-b border-slate-100 dark:border-slate-800">
                                  Staple
                                </h4>
                                {mealData.staples.length === 0 ? (
                                  <p className="pt-2.5 text-xs text-slate-400 dark:text-slate-500">
                                    None listed
                                  </p>
                                ) : (
                                  <ul className="divide-y divide-slate-100 dark:divide-slate-800/70">
                                    {mealData.staples.map((dish) => (
                                      <li
                                        key={dish.id}
                                        className="py-2.5 flex items-baseline justify-between gap-2 text-xs"
                                      >
                                        <span className="font-medium text-slate-900 dark:text-slate-100">
                                          {dish.dish_name}
                                        </span>
                                        <span
                                          className={`text-[11px] font-medium whitespace-nowrap shrink-0 ${
                                            dish.is_veg
                                              ? 'text-emerald-700 dark:text-emerald-400'
                                              : 'text-amber-700 dark:text-amber-400'
                                          }`}
                                        >
                                          {dish.is_veg ? 'Veg' : 'Non-Veg'}
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>

                              {/* Side Category */}
                              <div>
                                <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400 pb-2 border-b border-slate-100 dark:border-slate-800">
                                  Side
                                </h4>
                                {mealData.sides.length === 0 ? (
                                  <p className="pt-2.5 text-xs text-slate-400 dark:text-slate-500">
                                    None listed
                                  </p>
                                ) : (
                                  <ul className="divide-y divide-slate-100 dark:divide-slate-800/70">
                                    {mealData.sides.map((dish) => (
                                      <li
                                        key={dish.id}
                                        className="py-2.5 flex items-baseline justify-between gap-2 text-xs"
                                      >
                                        <span className="font-medium text-slate-900 dark:text-slate-100">
                                          {dish.dish_name}
                                        </span>
                                        <span
                                          className={`text-[11px] font-medium whitespace-nowrap shrink-0 ${
                                            dish.is_veg
                                              ? 'text-emerald-700 dark:text-emerald-400'
                                              : 'text-amber-700 dark:text-amber-400'
                                          }`}
                                        >
                                          {dish.is_veg ? 'Veg' : 'Non-Veg'}
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};
