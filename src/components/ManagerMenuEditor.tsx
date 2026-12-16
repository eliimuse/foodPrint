import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useData } from '../context/DataContext';
import {
  addDays,
  formatFriendlyDate,
  formatShortDate,
  formatWeekRange,
  getWeekDates,
  getWeekStartMonday,
} from '../lib/istTime';
import { useCurrentISTDate } from '../hooks/useCurrentISTDate';
import {
  copyLastWeekMenuInSupabase,
  createMenuItemInSupabase,
  deleteMenuItemInSupabase,
  fetchWeeklyMenuItems,
  syncOutdatedMenuToCurrentWeek,
  updateMenuItemInSupabase,
} from '../lib/menuService';
import { MealType, MenuItem } from '../types';
import {
  Plus,
  Trash2,
  Edit2,
  Check,
  X,
  Copy,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Loader2,
  AlertCircle,
  CalendarOff,
  Calendar,
} from 'lucide-react';

const MEALS: { type: MealType; label: string }[] = [
  { type: 'breakfast', label: 'Breakfast' },
  { type: 'lunch', label: 'Lunch' },
  { type: 'snacks', label: 'Snacks' },
  { type: 'dinner', label: 'Dinner' },
];

type CategoryOption = 'staple' | 'side';

const WeeklyTableSkeleton: React.FC = () => (
  <div className="overflow-x-auto animate-pulse" aria-busy="true" aria-label="Loading weekly menu table">
    <table className="w-full text-left border-collapse min-w-[880px]">
      <thead>
        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
          <th className="px-4 py-3 w-36">
            <div className="h-3 w-12 rounded bg-slate-200 dark:bg-slate-700" />
          </th>
          {MEALS.map((m) => (
            <th key={m.type} className="px-4 py-3">
              <div className="h-3 w-20 rounded bg-slate-200 dark:bg-slate-700" />
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
        {[0, 1, 2, 3, 4, 5, 6].map((rowIdx) => (
          <tr key={rowIdx}>
            <td className="px-4 py-4 align-top">
              <div className="h-4 w-24 rounded bg-slate-200 dark:bg-slate-800 mb-1.5" />
              <div className="h-3 w-16 rounded bg-slate-100 dark:bg-slate-800/70" />
            </td>
            {MEALS.map((m) => (
              <td key={m.type} className="px-4 py-4 align-top">
                <div className="space-y-2">
                  <div className="h-2.5 w-10 rounded bg-slate-200 dark:bg-slate-800" />
                  <div className="h-3.5 w-32 rounded bg-slate-100 dark:bg-slate-800/80" />
                  <div className="h-2.5 w-8 rounded bg-slate-200 dark:bg-slate-800 mt-3" />
                  <div className="h-3.5 w-28 rounded bg-slate-100 dark:bg-slate-800/80" />
                </div>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

export const ManagerMenuEditor: React.FC = () => {
  const { refreshData } = useData();
  const today = useCurrentISTDate();
  const currentWeekStart = useMemo(() => getWeekStartMonday(today), [today]);

  const [weekStart, setWeekStart] = useState<string>(() => getWeekStartMonday(today));
  const weekDates = useMemo(() => getWeekDates(weekStart), [weekStart]);
  const weekEnd = weekDates[6];

  const [items, setItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Add / Edit Form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formDate, setFormDate] = useState<string>(today);
  const [formMealType, setFormMealType] = useState<MealType>('lunch');
  const [formCategory, setFormCategory] = useState<CategoryOption>('staple');
  const [formDishName, setFormDishName] = useState<string>('');
  const [formIsVeg, setFormIsVeg] = useState<boolean>(true);

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [copying, setCopying] = useState<boolean>(false);
  const [syncingDates, setSyncingDates] = useState<boolean>(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const dishInputRef = useRef<HTMLInputElement | null>(null);
  const formSectionRef = useRef<HTMLFormElement | null>(null);
  const prevTodayRef = useRef(today);
  const prevCurrentWeekRef = useRef(currentWeekStart);
  const refreshDataRef = useRef(refreshData);
  refreshDataRef.current = refreshData;

  // Keep formDate and weekStart aligned automatically when the real date rolls past midnight
  useEffect(() => {
    if (prevTodayRef.current !== today) {
      if (!editingId && formDate === prevTodayRef.current) {
        setFormDate(today);
      }
      prevTodayRef.current = today;
    }
    if (prevCurrentWeekRef.current !== currentWeekStart) {
      if (weekStart === prevCurrentWeekRef.current) {
        setWeekStart(currentWeekStart);
      }
      prevCurrentWeekRef.current = currentWeekStart;
    }
  }, [today, currentWeekStart, editingId, formDate, weekStart]);

  const loadWeek = useCallback(async () => {
    setLoading(true);
    setFetchError(null);
    const { items: fetched, error } = await fetchWeeklyMenuItems(weekStart, weekEnd);
    if (error) {
      setFetchError(error);
      setItems([]);
      setLoading(false);
      return;
    }

    // If the current week has no dishes yet, automatically update outdated Supabase menu_items
    // to this week's current dates so managers never have to update dates manually.
    if (fetched.length === 0 && weekStart === currentWeekStart) {
      const syncResult = await syncOutdatedMenuToCurrentWeek(currentWeekStart);
      if (syncResult.synced && syncResult.items.length > 0) {
        setItems(syncResult.items);
        setLoading(false);
        if (syncResult.persistedCount > 0) {
          setStatusMessage(
            `Updated ${syncResult.persistedCount} menu ${
              syncResult.persistedCount === 1 ? 'item' : 'items'
            } in Supabase to the current week (${formatWeekRange(currentWeekStart)}).`
          );
          refreshDataRef.current();
        } else if (syncResult.error) {
          setErrorMessage(
            `Shown for current week, but Supabase update was blocked: ${syncResult.error}`
          );
        }
        return;
      }
    }

    setItems(fetched);
    setLoading(false);
  }, [weekStart, weekEnd, currentWeekStart]);

  useEffect(() => {
    loadWeek();
  }, [loadWeek]);

  // Keep formDate inside the visible week when weekStart changes (unless actively editing)
  useEffect(() => {
    if (!editingId && !weekDates.includes(formDate)) {
      setFormDate(weekDates.includes(today) ? today : weekDates[0]);
    }
  }, [weekDates, formDate, editingId, today]);

  const showNotice = (msg: string) => {
    setStatusMessage(msg);
    setErrorMessage(null);
  };

  const showError = (msg: string) => {
    setErrorMessage(msg);
    setStatusMessage(null);
  };

  // Group items by date -> meal_type -> category (staple / side)
  const gridData = useMemo(() => {
    const map: Record<string, Record<MealType, { staples: MenuItem[]; sides: MenuItem[] }>> = {};
    for (const date of weekDates) {
      map[date] = {
        breakfast: { staples: [], sides: [] },
        lunch: { staples: [], sides: [] },
        snacks: { staples: [], sides: [] },
        dinner: { staples: [], sides: [] },
      };
    }

    for (const item of items) {
      const dateKey = item.menu_date;
      if (!dateKey || !map[dateKey]) continue;
      const cell = map[dateKey][item.meal_type];
      if (!cell) continue;
      if (item.category === 'side') {
        cell.sides.push(item);
      } else {
        cell.staples.push(item);
      }
    }

    return map;
  }, [items, weekDates]);

  const handleShiftWeek = (deltaDays: number) => {
    setWeekStart((prev) => addDays(prev, deltaDays));
    setConfirmDeleteId(null);
  };

  const handleJumpCurrentWeek = () => {
    setWeekStart(getWeekStartMonday(today));
    setConfirmDeleteId(null);
  };

  const handleQuickAddCell = (date: string, mealType: MealType) => {
    setEditingId(null);
    setFormDate(date);
    setFormMealType(mealType);
    setFormDishName('');
    setStatusMessage(null);
    setErrorMessage(null);
    formSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    setTimeout(() => dishInputRef.current?.focus(), 120);
  };

  const handleStartEdit = (item: MenuItem) => {
    setEditingId(item.id);
    setFormDate(item.menu_date || weekStart);
    setFormMealType(item.meal_type);
    setFormCategory(item.category === 'side' ? 'side' : 'staple');
    setFormDishName(item.dish_name);
    setFormIsVeg(item.is_veg);
    setConfirmDeleteId(null);
    setStatusMessage(null);
    setErrorMessage(null);
    formSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    setTimeout(() => dishInputRef.current?.focus(), 120);
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setFormDishName('');
    setFormIsVeg(true);
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = formDishName.trim();
    if (!trimmedName || !formDate) return;

    setSubmitting(true);
    setStatusMessage(null);
    setErrorMessage(null);

    if (editingId) {
      const { item: updated, error } = await updateMenuItemInSupabase(editingId, {
        menu_date: formDate,
        meal_type: formMealType,
        category: formCategory,
        dish_name: trimmedName,
        is_veg: formIsVeg,
      });

      setSubmitting(false);

      if (error || !updated) {
        showError(`Could not update dish: ${error || 'Unknown error'}`);
        return;
      }

      // If edited date moved to another week, jump weekStart so manager sees it; otherwise update in place
      if (!weekDates.includes(formDate)) {
        setWeekStart(getWeekStartMonday(formDate));
      } else {
        setItems((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      }

      setEditingId(null);
      setFormDishName('');
      showNotice(`Updated "${updated.dish_name}" for ${formatFriendlyDate(formDate)} (${formMealType}).`);
      refreshData();
    } else {
      const { item: created, error } = await createMenuItemInSupabase({
        menu_date: formDate,
        meal_type: formMealType,
        category: formCategory,
        dish_name: trimmedName,
        is_veg: formIsVeg,
      });

      setSubmitting(false);

      if (error || !created) {
        showError(`Could not add dish: ${error || 'Unknown error'}`);
        return;
      }

      if (!weekDates.includes(formDate)) {
        setWeekStart(getWeekStartMonday(formDate));
      } else {
        setItems((prev) => [...prev, created]);
      }

      setFormDishName('');
      showNotice(`Added "${created.dish_name}" (${formCategory}) to ${formatFriendlyDate(formDate)} ${formMealType}.`);
      refreshData();
      dishInputRef.current?.focus();
    }
  };

  const handleConfirmDelete = async (item: MenuItem) => {
    setDeletingId(item.id);
    setStatusMessage(null);
    setErrorMessage(null);

    const { success, error } = await deleteMenuItemInSupabase(item.id);
    setDeletingId(null);
    setConfirmDeleteId(null);

    if (!success) {
      showError(`Could not delete "${item.dish_name}": ${error || 'Unknown error'}`);
      return;
    }

    setItems((prev) => prev.filter((m) => m.id !== item.id));
    if (editingId === item.id) {
      handleCancelEdit();
    }
    showNotice(`Deleted "${item.dish_name}" from the menu.`);
    refreshData();
  };

  const handleCopyLastWeek = async () => {
    setCopying(true);
    setStatusMessage(null);
    setErrorMessage(null);

    const res = await copyLastWeekMenuInSupabase(weekStart);
    setCopying(false);

    if (!res.success) {
      showError(res.error || 'Could not copy last week menu.');
      return;
    }

    if ((res.copiedCount || 0) === 0) {
      showNotice(
        `All ${res.skippedCount || 0} dishes from last week are already present in ${formatWeekRange(weekStart)}.`
      );
      return;
    }

    if (res.copiedItems && res.copiedItems.length > 0) {
      setItems((prev) => [...prev, ...res.copiedItems!]);
    } else {
      await loadWeek();
    }

    const skippedNote =
      res.skippedCount && res.skippedCount > 0
        ? ` (${res.skippedCount} duplicate${res.skippedCount === 1 ? '' : 's'} skipped)`
        : '';
    showNotice(
      `Copied ${res.copiedCount} ${res.copiedCount === 1 ? 'dish' : 'dishes'} from last week into ${formatWeekRange(weekStart)}${skippedNote}.`
    );
    refreshDataRef.current();
  };

  const handleSyncDatesInSupabase = async () => {
    setSyncingDates(true);
    setStatusMessage(null);
    setErrorMessage(null);

    const syncRes = await syncOutdatedMenuToCurrentWeek(weekStart);
    setSyncingDates(false);

    if (!syncRes.synced) {
      if (syncRes.error) {
        showError(syncRes.error);
      } else {
        showNotice(`Menu dates in Supabase are already synced to ${formatWeekRange(weekStart)}.`);
      }
      return;
    }

    if (syncRes.persistedCount > 0) {
      await loadWeek();
      refreshDataRef.current();
      showNotice(
        `Updated ${syncRes.persistedCount} menu ${
          syncRes.persistedCount === 1 ? 'item' : 'items'
        } in Supabase to ${formatWeekRange(weekStart)}.`
      );
    } else {
      showError(
        syncRes.error ||
          'Supabase did not update any rows. Ensure your mess_manager UPDATE RLS policy is enabled on menu_items.'
      );
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Top Actions */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Weekly Menu Editor
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {formatWeekRange(weekStart)}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {loading ? 'Loading…' : `${items.length} ${items.length === 1 ? 'dish' : 'dishes'} scheduled`}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Week Switcher */}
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
              onClick={handleJumpCurrentWeek}
              className="px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              This Week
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

          <button
            type="button"
            onClick={handleCopyLastWeek}
            disabled={copying || loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border border-orange-300 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/40 text-orange-700 dark:text-orange-300 hover:bg-orange-100 dark:hover:bg-orange-950/70 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            {copying ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copying ? 'Copying…' : "Copy Last Week's Menu"}</span>
          </button>

          <button
            type="button"
            onClick={handleSyncDatesInSupabase}
            disabled={syncingDates || loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            title="Update existing menu_items dates in Supabase to this week"
          >
            {syncingDates ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-600" />
            ) : (
              <Calendar className="w-3.5 h-3.5 text-orange-600 dark:text-orange-400" />
            )}
            <span>{syncingDates ? 'Syncing…' : 'Sync Dates in Supabase'}</span>
          </button>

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

      {/* Inline Feedback Banners */}
      {statusMessage && (
        <div className="px-4 py-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>{statusMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="p-1 text-emerald-600 hover:text-emerald-900 dark:hover:text-emerald-200 cursor-pointer"
            aria-label="Dismiss message"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {(errorMessage || fetchError) && (
        <div className="px-4 py-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-800 dark:text-rose-300 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>{errorMessage || fetchError}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setErrorMessage(null);
              setFetchError(null);
            }}
            className="p-1 text-rose-600 hover:text-rose-900 dark:hover:text-rose-200 cursor-pointer"
            aria-label="Dismiss error"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Add / Edit Dish Form */}
      <form
        ref={formSectionRef}
        onSubmit={handleSubmitForm}
        className={`bg-white dark:bg-slate-900 border rounded-xl p-5 space-y-4 transition-colors ${
          editingId
            ? 'border-orange-400 dark:border-orange-700'
            : 'border-slate-200 dark:border-slate-800'
        }`}
      >
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              {editingId ? 'Edit Menu Item' : 'Add Menu Item'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {editingId
                ? 'Update the date, meal type, category, or dish name below.'
                : 'Choose a date, meal session, and category (Staple or Side) to publish a dish.'}
            </p>
          </div>
          {editingId && (
            <button
              type="button"
              onClick={handleCancelEdit}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              <X className="w-3.5 h-3.5" />
              <span>Cancel Edit</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-4 text-xs">
          {/* Date */}
          <div className="lg:col-span-2">
            <label
              htmlFor="menu-form-date"
              className="font-semibold text-slate-700 dark:text-slate-300 block mb-1.5"
            >
              Date
            </label>
            <div className="relative">
              <input
                id="menu-form-date"
                type="date"
                required
                value={formDate}
                onChange={(e) => setFormDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500"
              />
            </div>
          </div>

          {/* Meal Type */}
          <div className="lg:col-span-2">
            <label
              htmlFor="menu-form-meal"
              className="font-semibold text-slate-700 dark:text-slate-300 block mb-1.5"
            >
              Meal Type
            </label>
            <select
              id="menu-form-meal"
              value={formMealType}
              onChange={(e) => setFormMealType(e.target.value as MealType)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500"
            >
              {MEALS.map((m) => (
                <option key={m.type} value={m.type}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          {/* Category (Staple / Side) */}
          <div className="lg:col-span-2">
            <span className="font-semibold text-slate-700 dark:text-slate-300 block mb-1.5">
              Category
            </span>
            <div className="grid grid-cols-2 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setFormCategory('staple')}
                className={`py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  formCategory === 'staple'
                    ? 'bg-white dark:bg-slate-900 text-orange-600 dark:text-orange-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Staple
              </button>
              <button
                type="button"
                onClick={() => setFormCategory('side')}
                className={`py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  formCategory === 'side'
                    ? 'bg-white dark:bg-slate-900 text-orange-600 dark:text-orange-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Side
              </button>
            </div>
          </div>

          {/* Dish Name */}
          <div className="lg:col-span-4">
            <label
              htmlFor="menu-form-dish"
              className="font-semibold text-slate-700 dark:text-slate-300 block mb-1.5"
            >
              Dish Name
            </label>
            <input
              ref={dishInputRef}
              id="menu-form-dish"
              type="text"
              required
              placeholder={
                formCategory === 'staple'
                  ? 'e.g. Steamed Basmati Rice, Tawa Phulka'
                  : 'e.g. Dal Tadka, Paneer Butter Masala'
              }
              value={formDishName}
              onChange={(e) => setFormDishName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500"
            />
          </div>

          {/* Dietary */}
          <div className="lg:col-span-2">
            <span className="font-semibold text-slate-700 dark:text-slate-300 block mb-1.5">
              Diet
            </span>
            <div className="grid grid-cols-2 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setFormIsVeg(true)}
                className={`py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  formIsVeg
                    ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Veg
              </button>
              <button
                type="button"
                onClick={() => setFormIsVeg(false)}
                className={`py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  !formIsVeg
                    ? 'bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Non-Veg
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <span>
              Saving to{' '}
              <strong className="font-semibold text-slate-700 dark:text-slate-200">
                {formDate ? formatFriendlyDate(formDate) : 'selected date'}
              </strong>{' '}
              · <span className="capitalize">{formMealType}</span> ·{' '}
              <span className="capitalize">{formCategory}</span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            {editingId && (
              <button
                type="button"
                onClick={handleCancelEdit}
                className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={submitting || !formDishName.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : editingId ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Plus className="w-3.5 h-3.5" />
              )}
              <span>
                {submitting
                  ? 'Saving…'
                  : editingId
                  ? 'Save Changes'
                  : 'Add Dish'}
              </span>
            </button>
          </div>
        </div>
      </form>

      {/* Weekly Table View */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Weekly Menu Table · {formatWeekRange(weekStart)}
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Click + Add in any cell to pre-fill date &amp; meal
          </span>
        </div>

        {loading ? (
          <WeeklyTableSkeleton />
        ) : items.length === 0 ? (
          <div className="px-6 py-16 text-center space-y-3">
            <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 flex items-center justify-center mx-auto">
              <CalendarOff className="w-5 h-5" />
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              No menu published yet
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
              There are no dishes scheduled for {formatWeekRange(weekStart)}. Add your first dish using the form above or copy last week&apos;s menu in one click.
            </p>
            <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={handleCopyLastWeek}
                disabled={copying}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white transition-colors cursor-pointer disabled:opacity-60"
              >
                {copying ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>Copy Last Week&apos;s Menu</span>
              </button>
              <button
                type="button"
                onClick={() => handleQuickAddCell(weekDates.includes(today) ? today : weekDates[0], 'breakfast')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add First Dish</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[920px] text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-slate-600 dark:text-slate-400">
                  <th className="px-4 py-3 font-semibold w-40">Date</th>
                  {MEALS.map((meal) => (
                    <th key={meal.type} className="px-4 py-3 font-semibold">
                      {meal.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {weekDates.map((date) => {
                  const { weekdayShort, monthShort, dayNum } = formatShortDate(date);
                  const isToday = date === today;
                  const rowMeals = gridData[date];

                  return (
                    <tr
                      key={date}
                      className="hover:bg-slate-50/50 dark:hover:bg-slate-800/20 transition-colors"
                    >
                      {/* Date Column */}
                      <td className="px-4 py-4 align-top whitespace-nowrap border-r border-slate-100 dark:border-slate-800/70">
                        <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                          <span>
                            {weekdayShort}, {monthShort} {dayNum}
                          </span>
                        </div>
                        <div className="font-mono tabular-nums text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                          {date}
                        </div>
                        {isToday && (
                          <div className="text-[11px] font-semibold text-orange-600 dark:text-orange-400 mt-1">
                            Today
                          </div>
                        )}
                      </td>

                      {/* Meal Columns */}
                      {MEALS.map((meal) => {
                        const cell = rowMeals[meal.type];
                        const hasItems = cell.staples.length > 0 || cell.sides.length > 0;

                        return (
                          <td
                            key={meal.type}
                            className="px-4 py-3.5 align-top border-r last:border-r-0 border-slate-100 dark:border-slate-800/70"
                          >
                            {!hasItems ? (
                              <div className="flex items-center justify-between gap-2 text-slate-400 dark:text-slate-500 py-1">
                                <span>—</span>
                                <button
                                  type="button"
                                  onClick={() => handleQuickAddCell(date, meal.type)}
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-orange-600 dark:text-slate-400 dark:hover:text-orange-400 transition-colors cursor-pointer"
                                >
                                  <Plus className="w-3 h-3" />
                                  <span>Add</span>
                                </button>
                              </div>
                            ) : (
                              <div className="space-y-3">
                                {/* Staple Items */}
                                {cell.staples.length > 0 && (
                                  <div>
                                    <div className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 mb-1">
                                      Staple
                                    </div>
                                    <ul className="space-y-1.5">
                                      {cell.staples.map((dish) => (
                                        <DishRow
                                          key={dish.id}
                                          dish={dish}
                                          isEditing={editingId === dish.id}
                                          isConfirmingDelete={confirmDeleteId === dish.id}
                                          isDeleting={deletingId === dish.id}
                                          onEdit={() => handleStartEdit(dish)}
                                          onRequestDelete={() => setConfirmDeleteId(dish.id)}
                                          onCancelDelete={() => setConfirmDeleteId(null)}
                                          onConfirmDelete={() => handleConfirmDelete(dish)}
                                        />
                                      ))}
                                    </ul>
                                  </div>
                                )}

                                {/* Side Items */}
                                {cell.sides.length > 0 && (
                                  <div>
                                    <div className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 mb-1">
                                      Side
                                    </div>
                                    <ul className="space-y-1.5">
                                      {cell.sides.map((dish) => (
                                        <DishRow
                                          key={dish.id}
                                          dish={dish}
                                          isEditing={editingId === dish.id}
                                          isConfirmingDelete={confirmDeleteId === dish.id}
                                          isDeleting={deletingId === dish.id}
                                          onEdit={() => handleStartEdit(dish)}
                                          onRequestDelete={() => setConfirmDeleteId(dish.id)}
                                          onCancelDelete={() => setConfirmDeleteId(null)}
                                          onConfirmDelete={() => handleConfirmDelete(dish)}
                                        />
                                      ))}
                                    </ul>
                                  </div>
                                )}

                                <div className="pt-1">
                                  <button
                                    type="button"
                                    onClick={() => handleQuickAddCell(date, meal.type)}
                                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-orange-600 dark:text-slate-500 dark:hover:text-orange-400 transition-colors cursor-pointer"
                                  >
                                    <Plus className="w-3 h-3" />
                                    <span>Add dish</span>
                                  </button>
                                </div>
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

interface DishRowProps {
  dish: MenuItem;
  isEditing: boolean;
  isConfirmingDelete: boolean;
  isDeleting: boolean;
  onEdit: () => void;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}

const DishRow: React.FC<DishRowProps> = ({
  dish,
  isEditing,
  isConfirmingDelete,
  isDeleting,
  onEdit,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}) => {
  if (isConfirmingDelete) {
    return (
      <li className="flex items-center justify-between gap-2 py-1 px-2 rounded-md bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900">
        <span className="text-[11px] font-medium text-rose-800 dark:text-rose-200 truncate">
          Delete?
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onConfirmDelete}
            disabled={isDeleting}
            className="px-2 py-0.5 rounded text-[11px] font-semibold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer disabled:opacity-60"
          >
            {isDeleting ? '…' : 'Yes'}
          </button>
          <button
            type="button"
            onClick={onCancelDelete}
            disabled={isDeleting}
            className="px-1.5 py-0.5 rounded text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-800 cursor-pointer"
          >
            No
          </button>
        </div>
      </li>
    );
  }

  return (
    <li
      className={`group flex items-start justify-between gap-2 py-0.5 rounded transition-colors ${
        isEditing ? 'text-orange-600 dark:text-orange-400 font-semibold' : 'text-slate-800 dark:text-slate-200'
      }`}
    >
      <div className="min-w-0">
        <span className="font-medium leading-snug break-words">{dish.dish_name}</span>
        {!dish.is_veg && (
          <span className="ml-1.5 text-[10px] font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap">
            · Non-Veg
          </span>
        )}
      </div>

      <div className="flex items-center gap-0.5 shrink-0 opacity-70 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
        <button
          type="button"
          onClick={onEdit}
          className="p-1 rounded text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          title={`Edit ${dish.dish_name}`}
          aria-label={`Edit ${dish.dish_name}`}
        >
          <Edit2 className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={onRequestDelete}
          className="p-1 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
          title={`Delete ${dish.dish_name}`}
          aria-label={`Delete ${dish.dish_name}`}
        >
          <Trash2 className="w-3 h-3" />
        </button>
      </div>
    </li>
  );
};
