import { supabase } from './supabase';
import { getDayOfWeek } from './istTime';
import { deduplicateMenuItems } from './menuUtils';
import { DayOfWeek, DishCategory, MealType, MenuItem } from '../types';

export const MEAL_ORDER: MealType[] = ['breakfast', 'lunch', 'snacks', 'dinner'];

export interface AttendanceRowRecord {
  id: string;
  user_id: string;
  meal_date: string;
  meal_type: MealType;
  is_attending: boolean;
  staple_item_id: string | null;
  side_item_id: string | null;
  staple_name: string | null;
  side_name: string | null;
  submitted_at: string;
}

export interface AttendanceUpsertInput {
  user_id: string;
  meal_date: string;
  meal_type: MealType;
  is_attending: boolean;
  staple_item_id: string | null;
  side_item_id: string | null;
  submitted_at: string;
}

export interface UpsertAttendanceResult {
  success: boolean;
  records?: AttendanceRowRecord[];
  error?: string;
  isCutoffRejection?: boolean;
}

function mapMenuRow(row: any): MenuItem {
  const rawCategory = String(row.category || 'staple').toLowerCase();
  const normalizedCategory: DishCategory =
    rawCategory === 'side'
      ? 'side'
      : rawCategory === 'staple'
      ? 'staple'
      : (rawCategory as DishCategory);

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
    created_at: row.created_at,
  };
}

function mapAttendanceRow(row: any): AttendanceRowRecord {
  const stapleRel = Array.isArray(row.staple) ? row.staple[0] : row.staple;
  const sideRel = Array.isArray(row.side) ? row.side[0] : row.side;

  return {
    id: String(row.id),
    user_id: row.user_id,
    meal_date: row.meal_date,
    meal_type: String(row.meal_type || 'lunch').toLowerCase() as MealType,
    is_attending: Boolean(row.is_attending),
    staple_item_id: row.staple_item_id || null,
    side_item_id: row.side_item_id || null,
    staple_name: stapleRel?.dish_name || null,
    side_name: sideRel?.dish_name || null,
    submitted_at: row.submitted_at || new Date().toISOString(),
  };
}

/**
 * Detect whether a Supabase / Postgres error was caused by the server-side
 * 8:00 PM IST cutoff trigger or RLS policy.
 */
export function isServerCutoffError(error: { code?: string; message?: string; details?: string; hint?: string } | null | undefined): boolean {
  if (!error) return false;
  const combined = `${error.code || ''} ${error.message || ''} ${error.details || ''} ${error.hint || ''}`.toLowerCase();
  if (
    combined.includes('cutoff') ||
    combined.includes('cut-off') ||
    combined.includes('8:00 pm') ||
    combined.includes('8 pm') ||
    combined.includes('20:00') ||
    combined.includes('deadline') ||
    combined.includes('submissions closed') ||
    combined.includes('locked') ||
    combined.includes('after 8') ||
    combined.includes('past cutoff')
  ) {
    return true;
  }
  // Postgres RAISE EXCEPTION (P0001) or RLS check violation (42501) on attendance writes
  if (error.code === 'P0001' || error.code === '42501') {
    return true;
  }
  return false;
}

/**
 * Fetch tomorrow's menu_items directly from Supabase for exact meal_date.
 */
export async function fetchMenuItemsForDate(
  menuDate: string
): Promise<{ items: MenuItem[]; error?: string }> {
  try {
    const { data, error } = await supabase
      .from('menu_items')
      .select('id, dish_name, meal_type, category, is_veg, menu_date, created_at')
      .eq('menu_date', menuDate)
      .order('created_at', { ascending: true });

    if (error) {
      return { items: [], error: error.message };
    }

    const mapped = (data || []).map(mapMenuRow);
    return { items: deduplicateMenuItems(mapped) };
  } catch (err: any) {
    return { items: [], error: err?.message || 'Failed to load tomorrow’s menu.' };
  }
}

/**
 * Dal and Sabji are standard "must-have" accompaniments for Lunch and Dinner—
 * every attending hosteler gets them automatically, so they should not be
 * offered as mutually exclusive dropdown choices.
 */
export function isMustHaveSideDish(dishName: string, mealType: MealType): boolean {
  if (mealType !== 'lunch' && mealType !== 'dinner') return false;
  const normalized = dishName
    .trim()
    .toLowerCase()
    .replace(/\s*\((veg|non-veg)\)\s*$/i, '')
    .replace(/\s+/g, ' ');
  return normalized === 'dal' || normalized === 'sabji';
}

/**
 * Group a date's menu items into staple, selectable side, and must-have included
 * accompaniments for each meal_type.
 * If a meal has no items explicitly tagged category='side' (e.g. snacks with 'beverage'),
 * falls back to non-staple items so the hosteler can still pick an accompaniment.
 */
export function getMealDropdownOptions(
  items: MenuItem[],
  mealType: MealType
): { staples: MenuItem[]; sides: MenuItem[]; includedSides: MenuItem[] } {
  const mealItems = items.filter((item) => item.meal_type === mealType);
  const staples = deduplicateMenuItems(
    mealItems.filter((item) => item.category === 'staple')
  );
  const explicitSides = deduplicateMenuItems(
    mealItems.filter((item) => item.category === 'side')
  );
  const fallbackSides = deduplicateMenuItems(
    mealItems.filter((item) => item.category !== 'staple')
  );

  const rawSides = explicitSides.length > 0 ? explicitSides : fallbackSides;
  const includedSides = rawSides.filter((item) =>
    isMustHaveSideDish(item.dish_name, mealType)
  );
  const optionalSides = rawSides.filter(
    (item) => !isMustHaveSideDish(item.dish_name, mealType)
  );

  return {
    staples,
    sides: optionalSides,
    includedSides,
  };
}

/**
 * Fetch the current hosteler's existing attendance rows for a specific meal_date.
 */
export async function fetchUserAttendanceForDate(
  userId: string,
  mealDate: string
): Promise<{ records: AttendanceRowRecord[]; error?: string }> {
  try {
    const { data, error } = await supabase
      .from('attendance')
      .select(
        'id, user_id, meal_date, meal_type, is_attending, staple_item_id, side_item_id, submitted_at, staple:staple_item_id(id, dish_name), side:side_item_id(id, dish_name)'
      )
      .eq('user_id', userId)
      .eq('meal_date', mealDate);

    if (error) {
      return { records: [], error: error.message };
    }

    const records = (data || []).map(mapAttendanceRow);
    records.sort(
      (a, b) => MEAL_ORDER.indexOf(a.meal_type) - MEAL_ORDER.indexOf(b.meal_type)
    );
    return { records };
  } catch (err: any) {
    return {
      records: [],
      error: err?.message || 'Failed to load your saved attendance.',
    };
  }
}

/**
 * Upsert one attendance row per meal into Supabase public.attendance,
 * respecting UNIQUE(user_id, meal_date, meal_type).
 * Surfaces server-side cutoff / RLS rejections clearly.
 */
export async function upsertUserAttendance(
  rows: AttendanceUpsertInput[]
): Promise<UpsertAttendanceResult> {
  try {
    const { data, error } = await supabase
      .from('attendance')
      .upsert(rows, { onConflict: 'user_id,meal_date,meal_type' })
      .select(
        'id, user_id, meal_date, meal_type, is_attending, staple_item_id, side_item_id, submitted_at, staple:staple_item_id(id, dish_name), side:side_item_id(id, dish_name)'
      );

    if (error) {
      const cutoffRejected = isServerCutoffError(error);
      if (cutoffRejected) {
        return {
          success: false,
          isCutoffRejection: true,
          error: `Submissions closed on server (${error.message || error.code || '8:00 PM IST cutoff'}).`,
        };
      }
      return {
        success: false,
        isCutoffRejection: false,
        error: error.message || 'Could not save attendance to Supabase.',
      };
    }

    const records = (data || []).map(mapAttendanceRow);
    records.sort(
      (a, b) => MEAL_ORDER.indexOf(a.meal_type) - MEAL_ORDER.indexOf(b.meal_type)
    );

    return {
      success: true,
      records,
    };
  } catch (err: any) {
    const cutoffRejected = isServerCutoffError(err);
    return {
      success: false,
      isCutoffRejection: cutoffRejected,
      error: cutoffRejected
        ? 'Submissions closed: the server rejected your update because today’s 8:00 PM IST cutoff has already passed.'
        : err?.message || 'Unexpected error while saving attendance.',
    };
  }
}

/**
 * Fetch the hosteler's attendance submission history directly from Supabase,
 * ordered by meal_date descending and meal session order.
 */
export async function fetchUserAttendanceHistory(
  userId: string
): Promise<{ records: AttendanceRowRecord[]; error?: string }> {
  try {
    const { data, error } = await supabase
      .from('attendance')
      .select(
        'id, user_id, meal_date, meal_type, is_attending, staple_item_id, side_item_id, submitted_at, staple:staple_item_id(id, dish_name), side:side_item_id(id, dish_name)'
      )
      .eq('user_id', userId)
      .order('meal_date', { ascending: false })
      .order('submitted_at', { ascending: false });

    if (error) {
      return { records: [], error: error.message };
    }

    const records = (data || []).map(mapAttendanceRow);
    records.sort((a, b) => {
      if (a.meal_date !== b.meal_date) {
        return a.meal_date > b.meal_date ? -1 : 1;
      }
      return MEAL_ORDER.indexOf(a.meal_type) - MEAL_ORDER.indexOf(b.meal_type);
    });

    return { records };
  } catch (err: any) {
    return {
      records: [],
      error: err?.message || 'Failed to load attendance history.',
    };
  }
}
