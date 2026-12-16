import { supabase } from './supabase';
import { MealType, MenuItem } from '../types';
import { deduplicateMenuItems } from './menuUtils';
import { getDayOfWeek } from './istTime';

export interface DashboardAttendanceRow {
  id: string;
  user_id: string;
  meal_date: string;
  meal_type: MealType;
  is_attending: boolean;
  staple_item_id: string | null;
  side_item_id: string | null;
  staple_name: string | null;
  side_name: string | null;
}

export interface DashboardConsumptionLog {
  id: string;
  meal_date: string;
  meal_type: MealType;
  actual_headcount: number;
  food_prepared_kg: number;
  food_wasted_kg: number;
  logged_by: string | null;
  created_at?: string;
}

export interface LogConsumptionInput {
  meal_date: string;
  meal_type: MealType;
  actual_headcount: number;
  food_prepared_kg: number;
  food_wasted_kg: number;
  logged_by: string;
}

/**
 * Fetch total count of registered hostelers from public.profiles
 */
export async function fetchRegisteredHostelerCount(): Promise<{
  count: number;
  error?: string;
}> {
  try {
    const { count, error } = await supabase
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'hosteler');

    if (error) {
      return { count: 0, error: error.message };
    }
    return { count: count ?? 0 };
  } catch (err: any) {
    return { count: 0, error: err?.message || 'Failed to count registered hostelers.' };
  }
}

/**
 * Fetch menu_items for a single meal_date
 */
export async function fetchDashboardMenuForDate(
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

    const mapped: MenuItem[] = (data || []).map((row: any) => {
      const rawCat = String(row.category || 'staple').toLowerCase();
      return {
        id: String(row.id),
        dish_name: row.dish_name || 'Dish',
        meal_type: String(row.meal_type || 'lunch').toLowerCase() as MealType,
        category: rawCat === 'side' ? 'side' : rawCat === 'staple' ? 'staple' : (rawCat as any),
        is_veg: row.is_veg !== false,
        menu_date: row.menu_date,
        day_of_week: row.menu_date ? getDayOfWeek(row.menu_date) : 'Monday',
        prep_grams_per_person: rawCat === 'side' ? 140 : 180,
        created_at: row.created_at,
      };
    });

    return { items: deduplicateMenuItems(mapped) };
  } catch (err: any) {
    return { items: [], error: err?.message || 'Failed to load menu items.' };
  }
}

/**
 * Fetch all attendance rows in [startDate, endDate] with staple/side dish joins
 */
export async function fetchAttendanceInRange(
  startDate: string,
  endDate: string
): Promise<{ rows: DashboardAttendanceRow[]; error?: string }> {
  try {
    const { data, error } = await supabase
      .from('attendance')
      .select(
        'id, user_id, meal_date, meal_type, is_attending, staple_item_id, side_item_id, staple:staple_item_id(id, dish_name), side:side_item_id(id, dish_name)'
      )
      .gte('meal_date', startDate)
      .lte('meal_date', endDate);

    if (error) {
      return { rows: [], error: error.message };
    }

    const rows: DashboardAttendanceRow[] = (data || []).map((r: any) => {
      const stapleRel = Array.isArray(r.staple) ? r.staple[0] : r.staple;
      const sideRel = Array.isArray(r.side) ? r.side[0] : r.side;
      return {
        id: String(r.id),
        user_id: r.user_id,
        meal_date: r.meal_date,
        meal_type: String(r.meal_type || 'lunch').toLowerCase() as MealType,
        is_attending: Boolean(r.is_attending),
        staple_item_id: r.staple_item_id || null,
        side_item_id: r.side_item_id || null,
        staple_name: stapleRel?.dish_name || null,
        side_name: sideRel?.dish_name || null,
      };
    });

    return { rows };
  } catch (err: any) {
    return { rows: [], error: err?.message || 'Failed to fetch attendance rows.' };
  }
}

/**
 * Fetch consumption_logs for [startDate, endDate]
 */
export async function fetchConsumptionLogsInRange(
  startDate: string,
  endDate: string
): Promise<{ logs: DashboardConsumptionLog[]; error?: string }> {
  try {
    const { data, error } = await supabase
      .from('consumption_logs')
      .select(
        'id, meal_date, meal_type, actual_headcount, food_prepared_kg, food_wasted_kg, logged_by, created_at'
      )
      .gte('meal_date', startDate)
      .lte('meal_date', endDate)
      .order('meal_date', { ascending: false })
      .order('created_at', { ascending: false });

    if (error) {
      return { logs: [], error: error.message };
    }

    const logs: DashboardConsumptionLog[] = (data || []).map((r: any) => ({
      id: String(r.id),
      meal_date: r.meal_date,
      meal_type: String(r.meal_type || 'lunch').toLowerCase() as MealType,
      actual_headcount: Number(r.actual_headcount ?? 0),
      food_prepared_kg: Number(r.food_prepared_kg ?? 0),
      food_wasted_kg: Number(r.food_wasted_kg ?? 0),
      logged_by: r.logged_by || null,
      created_at: r.created_at,
    }));

    return { logs };
  } catch (err: any) {
    return { logs: [], error: err?.message || 'Failed to load consumption logs.' };
  }
}

/**
 * Save or update actual consumption for a past meal in public.consumption_logs.
 * Checks if a row exists for (meal_date, meal_type) so it works with or without a unique constraint.
 */
export async function saveConsumptionLog(
  input: LogConsumptionInput
): Promise<{ log?: DashboardConsumptionLog; updated?: boolean; error?: string }> {
  try {
    const { data: existing, error: findErr } = await supabase
      .from('consumption_logs')
      .select('id')
      .eq('meal_date', input.meal_date)
      .eq('meal_type', input.meal_type)
      .limit(1)
      .maybeSingle();

    if (findErr) {
      return { error: findErr.message };
    }

    const payload = {
      meal_date: input.meal_date,
      meal_type: input.meal_type,
      actual_headcount: input.actual_headcount,
      food_prepared_kg: input.food_prepared_kg,
      food_wasted_kg: input.food_wasted_kg,
      logged_by: input.logged_by,
    };

    if (existing?.id) {
      const { data, error } = await supabase
        .from('consumption_logs')
        .update(payload)
        .eq('id', existing.id)
        .select(
          'id, meal_date, meal_type, actual_headcount, food_prepared_kg, food_wasted_kg, logged_by, created_at'
        )
        .single();

      if (error) {
        return { error: error.message };
      }

      return {
        updated: true,
        log: {
          id: String(data.id),
          meal_date: data.meal_date,
          meal_type: String(data.meal_type).toLowerCase() as MealType,
          actual_headcount: Number(data.actual_headcount),
          food_prepared_kg: Number(data.food_prepared_kg),
          food_wasted_kg: Number(data.food_wasted_kg),
          logged_by: data.logged_by || null,
          created_at: data.created_at,
        },
      };
    }

    const { data, error } = await supabase
      .from('consumption_logs')
      .insert([payload])
      .select(
        'id, meal_date, meal_type, actual_headcount, food_prepared_kg, food_wasted_kg, logged_by, created_at'
      )
      .single();

    if (error) {
      return { error: error.message };
    }

    return {
      updated: false,
      log: {
        id: String(data.id),
        meal_date: data.meal_date,
        meal_type: String(data.meal_type).toLowerCase() as MealType,
        actual_headcount: Number(data.actual_headcount),
        food_prepared_kg: Number(data.food_prepared_kg),
        food_wasted_kg: Number(data.food_wasted_kg),
        logged_by: data.logged_by || null,
        created_at: data.created_at,
      },
    };
  } catch (err: any) {
    return { error: err?.message || 'Failed to save consumption log.' };
  }
}
