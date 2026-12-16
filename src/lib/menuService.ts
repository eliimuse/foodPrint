import { supabase } from './supabase';
import { addDays, getDayOfWeek } from './istTime';
import { DayOfWeek, DishCategory, MealType, MenuItem } from '../types';

export interface MenuItemInput {
  menu_date: string;
  meal_type: MealType;
  category: 'staple' | 'side';
  dish_name: string;
  is_veg: boolean;
}

function mapSupabaseMenuRow(row: any): MenuItem {
  const rawCategory = String(row.category || 'staple').toLowerCase();
  const normalizedCategory: DishCategory =
    rawCategory === 'side' ? 'side' : rawCategory === 'staple' ? 'staple' : (rawCategory as DishCategory);

  const rawMeal = String(row.meal_type || 'lunch').toLowerCase() as MealType;
  const derivedDay: DayOfWeek =
    row.day_of_week || (row.menu_date ? getDayOfWeek(row.menu_date) : 'Monday');

  return {
    id: String(row.id),
    dish_name: row.dish_name || row.name || 'Dish',
    meal_type: rawMeal,
    category: normalizedCategory,
    is_veg: row.is_veg !== false,
    menu_date: row.menu_date || undefined,
    day_of_week: derivedDay,
    prep_grams_per_person:
      Number(row.prep_grams_per_person) || (normalizedCategory === 'staple' ? 180 : 140),
    description: row.description || '',
    calories: row.calories,
    allergens: row.allergens || [],
    created_at: row.created_at,
  };
}

/**
 * Fetch menu_items directly from Supabase for an inclusive date range [startDate, endDate]
 */
export async function fetchWeeklyMenuItems(
  startDate: string,
  endDate: string
): Promise<{ items: MenuItem[]; error?: string }> {
  try {
    const { data, error } = await supabase
      .from('menu_items')
      .select('*')
      .gte('menu_date', startDate)
      .lte('menu_date', endDate)
      .order('menu_date', { ascending: true })
      .order('created_at', { ascending: true });

    if (error) {
      return { items: [], error: error.message };
    }

    return { items: (data || []).map(mapSupabaseMenuRow) };
  } catch (err: any) {
    return { items: [], error: err?.message || 'Failed to fetch weekly menu.' };
  }
}

/**
 * Find the most recent menu_date published in Supabase menu_items (for empty-week guidance)
 */
export async function fetchLatestPublishedMenuDate(): Promise<string | null> {
  try {
    const { data, error } = await supabase
      .from('menu_items')
      .select('menu_date')
      .not('menu_date', 'is', null)
      .order('menu_date', { ascending: false })
      .limit(1);

    if (error || !data || data.length === 0) return null;
    return data[0].menu_date || null;
  } catch {
    return null;
  }
}

const WEEKDAYS_ORDER: DayOfWeek[] = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

/**
 * Map a set of menu items onto targetWeekStart..targetWeekStart+6 by matching each item's weekday
 */
export function projectItemsToWeek(items: MenuItem[], targetWeekStart: string): MenuItem[] {
  return items.map((item) => {
    const dayIdx = WEEKDAYS_ORDER.indexOf(item.day_of_week);
    const safeIdx = dayIdx >= 0 ? dayIdx : 0;
    const mappedDate = addDays(targetWeekStart, safeIdx);
    return {
      ...item,
      menu_date: mappedDate,
      day_of_week: WEEKDAYS_ORDER[safeIdx],
    };
  });
}

/**
 * Fetch the most recent 7-day rolling window of published menu_items ending on the latest menu_date.
 * Using [latestDate - 6, latestDate] captures all 7 weekdays regardless of which day it was created.
 */
export async function fetchLatestPublishedCycleItems(): Promise<{
  items: MenuItem[];
  latestDate: string | null;
  error?: string;
}> {
  const latestDate = await fetchLatestPublishedMenuDate();
  if (!latestDate) {
    return { items: [], latestDate: null };
  }

  const windowStart = addDays(latestDate, -6);
  const { items, error } = await fetchWeeklyMenuItems(windowStart, latestDate);
  if (error) {
    return { items: [], latestDate, error };
  }

  return { items, latestDate };
}

/**
 * Find the most recent 7-day cycle in Supabase menu_items that lies outside targetWeekStart..targetWeekEnd
 * and update those rows' menu_date values in Supabase to the target week's matching weekdays (Mon–Sun).
 * Keeps row IDs intact (no duplicate rows) and verifies actual rows modified via .select().
 */
export async function syncOutdatedMenuToCurrentWeek(
  targetWeekStart: string
): Promise<{
  synced: boolean;
  persisted: boolean;
  persistedCount: number;
  items: MenuItem[];
  updatedCount: number;
  error?: string;
}> {
  try {
    const targetWeekEnd = addDays(targetWeekStart, 6);
    const { items: latestItems, latestDate, error } = await fetchLatestPublishedCycleItems();
    if (error || !latestDate || latestItems.length === 0) {
      return {
        synced: false,
        persisted: false,
        persistedCount: 0,
        items: [],
        updatedCount: 0,
        error,
      };
    }

    // Filter to items that are not already in the target week
    const offWeekItems = latestItems.filter(
      (item) => !item.menu_date || item.menu_date < targetWeekStart || item.menu_date > targetWeekEnd
    );

    if (offWeekItems.length === 0) {
      return {
        synced: false,
        persisted: true,
        persistedCount: 0,
        items: latestItems,
        updatedCount: 0,
      };
    }

    // Check existing items in target week so we never trigger unique constraint (menu_date, meal_type, dish_name)
    const { items: existingTargetItems } = await fetchWeeklyMenuItems(
      targetWeekStart,
      targetWeekEnd
    );
    const existingKeys = new Set(
      existingTargetItems.map(
        (item) =>
          `${item.menu_date}|${item.meal_type}|${item.dish_name.trim().toLowerCase()}`
      )
    );

    const projectedAll = projectItemsToWeek(offWeekItems, targetWeekStart);
    const projected: MenuItem[] = [];
    for (const item of projectedAll) {
      const key = `${item.menu_date}|${item.meal_type}|${item.dish_name.trim().toLowerCase()}`;
      if (existingKeys.has(key)) continue;
      existingKeys.add(key);
      projected.push(item);
    }

    if (projected.length === 0) {
      return {
        synced: false,
        persisted: true,
        persistedCount: 0,
        items: existingTargetItems,
        updatedCount: 0,
      };
    }

    // Update each row's menu_date in Supabase in batches and verify updated rows with .select()
    const BATCH_SIZE = 10;
    let persistedCount = 0;
    let firstError: string | undefined;

    for (let i = 0; i < projected.length; i += BATCH_SIZE) {
      const batch = projected.slice(i, i + BATCH_SIZE);
      const results = await Promise.all(
        batch.map((item) =>
          supabase
            .from('menu_items')
            .update({ menu_date: item.menu_date })
            .eq('id', item.id)
            .select('id, menu_date')
        )
      );

      for (const res of results) {
        if (res.error) {
          if (!firstError) firstError = res.error.message;
        } else if (res.data && res.data.length > 0) {
          persistedCount += res.data.length;
        }
      }
    }

    const persisted = persistedCount === projected.length && !firstError;
    if (persistedCount === 0 && !firstError) {
      firstError =
        'Supabase did not update any rows (check UPDATE RLS policy on public.menu_items).';
    }

    return {
      synced: true,
      persisted,
      persistedCount,
      items: [...existingTargetItems, ...projected],
      updatedCount: projected.length,
      error: firstError,
    };
  } catch (err: any) {
    return {
      synced: false,
      persisted: false,
      persistedCount: 0,
      items: [],
      updatedCount: 0,
      error: err?.message,
    };
  }
}

/**
 * Create a menu item in Supabase menu_items
 */
export async function createMenuItemInSupabase(
  input: MenuItemInput
): Promise<{ item?: MenuItem; error?: string }> {
  try {
    const payload = {
      menu_date: input.menu_date,
      meal_type: input.meal_type,
      category: input.category,
      dish_name: input.dish_name.trim(),
      is_veg: input.is_veg,
    };

    const { data, error } = await supabase
      .from('menu_items')
      .insert([payload])
      .select()
      .single();

    if (error) {
      return { error: error.message };
    }

    return { item: mapSupabaseMenuRow(data) };
  } catch (err: any) {
    return { error: err?.message || 'Failed to add menu item.' };
  }
}

/**
 * Update an existing menu item in Supabase menu_items
 */
export async function updateMenuItemInSupabase(
  id: string,
  input: MenuItemInput
): Promise<{ item?: MenuItem; error?: string }> {
  try {
    const payload = {
      menu_date: input.menu_date,
      meal_type: input.meal_type,
      category: input.category,
      dish_name: input.dish_name.trim(),
      is_veg: input.is_veg,
    };

    const { data, error } = await supabase
      .from('menu_items')
      .update(payload)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      return { error: error.message };
    }

    return { item: mapSupabaseMenuRow(data) };
  } catch (err: any) {
    return { error: err?.message || 'Failed to update menu item.' };
  }
}

/**
 * Delete a menu item by ID from Supabase menu_items
 */
export async function deleteMenuItemInSupabase(
  id: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await supabase.from('menu_items').delete().eq('id', id);
    if (error) {
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to delete menu item.' };
  }
}

/**
 * Copy all menu_items from the previous 7-day week into targetWeekStart..targetWeekEnd,
 * shifting each item's menu_date by +7 days and skipping exact duplicates already present.
 */
export async function copyLastWeekMenuInSupabase(
  targetWeekStart: string
): Promise<{
  success: boolean;
  copiedItems?: MenuItem[];
  copiedCount?: number;
  skippedCount?: number;
  error?: string;
}> {
  try {
    const prevWeekStart = addDays(targetWeekStart, -7);
    const prevWeekEnd = addDays(targetWeekStart, -1);
    const targetWeekEnd = addDays(targetWeekStart, 6);

    // 1. Fetch previous week's items
    const { items: prevItems, error: prevErr } = await fetchWeeklyMenuItems(
      prevWeekStart,
      prevWeekEnd
    );
    if (prevErr) {
      return { success: false, error: prevErr };
    }
    if (prevItems.length === 0) {
      return {
        success: false,
        copiedCount: 0,
        error: `No menu items found in last week (${prevWeekStart} to ${prevWeekEnd}) to copy.`,
      };
    }

    // 2. Fetch existing items in the target week to prevent duplicates
    const { items: existingItems, error: existingErr } = await fetchWeeklyMenuItems(
      targetWeekStart,
      targetWeekEnd
    );
    if (existingErr) {
      return { success: false, error: existingErr };
    }

    const existingKeys = new Set(
      existingItems.map(
        (item) =>
          `${item.menu_date}|${item.meal_type}|${item.category}|${item.dish_name.trim().toLowerCase()}`
      )
    );

    // 3. Build shifted payloads
    const toInsert: MenuItemInput[] = [];
    let skippedCount = 0;

    for (const item of prevItems) {
      if (!item.menu_date) continue;
      const shiftedDate = addDays(item.menu_date, 7);
      const category: 'staple' | 'side' = item.category === 'side' ? 'side' : 'staple';
      const key = `${shiftedDate}|${item.meal_type}|${category}|${item.dish_name.trim().toLowerCase()}`;

      if (existingKeys.has(key)) {
        skippedCount += 1;
        continue;
      }

      existingKeys.add(key);
      toInsert.push({
        menu_date: shiftedDate,
        meal_type: item.meal_type,
        category,
        dish_name: item.dish_name.trim(),
        is_veg: item.is_veg,
      });
    }

    if (toInsert.length === 0) {
      return {
        success: true,
        copiedItems: [],
        copiedCount: 0,
        skippedCount,
      };
    }

    const { data, error: insertError } = await supabase
      .from('menu_items')
      .insert(toInsert)
      .select();

    if (insertError) {
      return { success: false, error: insertError.message };
    }

    const inserted = (data || []).map(mapSupabaseMenuRow);
    return {
      success: true,
      copiedItems: inserted,
      copiedCount: inserted.length,
      skippedCount,
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to copy last week menu.' };
  }
}
