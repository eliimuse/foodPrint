import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { useTheme } from '../context/ThemeContext';
import {
  addDays,
  formatFriendlyDate,
  getDayOfWeek,
  getTodayIST,
  getTomorrowIST,
} from '../lib/istTime';
import { computeMockPredictedTurnout, getPrediction } from '../lib/mlService';
import {
  DashboardAttendanceRow,
  DashboardConsumptionLog,
  fetchAttendanceInRange,
  fetchConsumptionLogsInRange,
  fetchDashboardMenuForDate,
  fetchRegisteredHostelerCount,
  saveConsumptionLog,
} from '../lib/dashboardService';
import { isMustHaveSideDish } from '../lib/attendanceService';
import { MealType, MenuItem, MLPredictionResult } from '../types';
import {
  Users,
  TrendingUp,
  Scale,
  UserMinus,
  Printer,
  RefreshCw,
  Calendar,
  CheckCircle2,
  AlertCircle,
  RotateCcw,
  Loader2,
  ClipboardEdit,
} from 'lucide-react';
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  AreaChart,
  Area,
  LineChart,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';

const MEAL_TABS: { type: MealType; label: string }[] = [
  { type: 'breakfast', label: 'Breakfast' },
  { type: 'lunch', label: 'Lunch' },
  { type: 'snacks', label: 'Snacks' },
  { type: 'dinner', label: 'Dinner' },
];

const DEFAULT_GRAMS_STORAGE_KEY = 'foodprint_dashboard_grams_config_v1';

interface GramsConfig {
  stapleDefault: number;
  sideDefault: number;
  otherDefault: number;
  usePredictedBasis: boolean;
  overrides: Record<string, number>;
}

const DEFAULT_GRAMS_CONFIG: GramsConfig = {
  stapleDefault: 180,
  sideDefault: 140,
  otherDefault: 120,
  usePredictedBasis: true,
  overrides: {},
};

function loadGramsConfig(): GramsConfig {
  try {
    const raw = localStorage.getItem(DEFAULT_GRAMS_STORAGE_KEY);
    if (!raw) return DEFAULT_GRAMS_CONFIG;
    const parsed = JSON.parse(raw);
    return {
      stapleDefault: Number(parsed.stapleDefault) > 0 ? Number(parsed.stapleDefault) : 180,
      sideDefault: Number(parsed.sideDefault) > 0 ? Number(parsed.sideDefault) : 140,
      otherDefault: Number(parsed.otherDefault) > 0 ? Number(parsed.otherDefault) : 120,
      usePredictedBasis: parsed.usePredictedBasis !== false,
      overrides: parsed.overrides && typeof parsed.overrides === 'object' ? parsed.overrides : {},
    };
  } catch {
    return DEFAULT_GRAMS_CONFIG;
  }
}

function formatWeight(totalGrams: number): string {
  if (totalGrams <= 0) return '0 kg';
  if (totalGrams >= 1000) {
    return `${(totalGrams / 1000).toFixed(2).replace(/\.?0+$/, '')} kg`;
  }
  return `${Math.round(totalGrams)} g`;
}

function formatShortChartDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

export const ManagerDashboard: React.FC = () => {
  const { user } = useAuth();
  const { simulatedOffsetMinutes } = useData();
  const { isDarkMode } = useTheme();

  const todayIST = getTodayIST(simulatedOffsetMinutes);
  const tomorrowIST = getTomorrowIST(simulatedOffsetMinutes);

  // Selected Date + Meal (defaults to tomorrow / lunch)
  const [selectedDate, setSelectedDate] = useState<string>(tomorrowIST);
  const [selectedMeal, setSelectedMeal] = useState<MealType>('lunch');

  // Update default selectedDate if tomorrow rolls over when user hasn't manually changed away
  useEffect(() => {
    setSelectedDate(tomorrowIST);
  }, [tomorrowIST]);

  // Configurable grams/person state
  const [gramsConfig, setGramsConfig] = useState<GramsConfig>(loadGramsConfig);
  useEffect(() => {
    try {
      localStorage.setItem(DEFAULT_GRAMS_STORAGE_KEY, JSON.stringify(gramsConfig));
    } catch {
      // ignore storage quota errors
    }
  }, [gramsConfig]);

  // Remote Supabase Data States
  const [registeredHostelers, setRegisteredHostelers] = useState<number>(0);
  const [selectedMenu, setSelectedMenu] = useState<MenuItem[]>([]);
  const [selectedAttendance, setSelectedAttendance] = useState<DashboardAttendanceRow[]>([]);
  const [historyAttendance, setHistoryAttendance] = useState<DashboardAttendanceRow[]>([]);
  const [consumptionLogs, setConsumptionLogs] = useState<DashboardConsumptionLog[]>([]);
  const [prediction, setPrediction] = useState<MLPredictionResult>({
    meal_type: 'lunch',
    confirmed_count: 0,
    predicted_turnout: 0,
    confidence_interval: [0, 0],
    predicted_waste_kg_without_prep_adjustment: 0,
    recommended_prep_servings: 0,
    is_ml_service_active: false,
  });

  const [isLoadingSelected, setIsLoadingSelected] = useState<boolean>(true);
  const [isLoadingHistory, setIsLoadingHistory] = useState<boolean>(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Chart filter scope: 'meal' (selectedMeal) vs 'all' (all 4 meals daily)
  const [chartScope, setChartScope] = useState<'all' | 'meal'>('all');

  // "Log actual consumption" form state (past meals only, default today or yesterday)
  const yesterdayIST = addDays(todayIST, -1);
  const [logDate, setLogDate] = useState<string>(yesterdayIST);
  const [logMeal, setLogMeal] = useState<MealType>('lunch');
  const [actualHeadcountInput, setActualHeadcountInput] = useState<string>('');
  const [foodPreparedInput, setFoodPreparedInput] = useState<string>('');
  const [foodWastedInput, setFoodWastedInput] = useState<string>('');
  const [isSavingLog, setIsSavingLog] = useState<boolean>(false);
  const [logFeedback, setLogFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const historyStartDate = useMemo(() => addDays(todayIST, -13), [todayIST]);

  // Load selected date's menu + attendance + registered hosteler count
  const loadSelectedDateData = useCallback(async () => {
    setIsLoadingSelected(true);
    setFetchError(null);

    const [hostelerRes, menuRes, attRes] = await Promise.all([
      fetchRegisteredHostelerCount(),
      fetchDashboardMenuForDate(selectedDate),
      fetchAttendanceInRange(selectedDate, selectedDate),
    ]);

    if (hostelerRes.error || menuRes.error || attRes.error) {
      setFetchError(
        hostelerRes.error || menuRes.error || attRes.error || 'Failed to load dashboard data.'
      );
    }

    setRegisteredHostelers(hostelerRes.count);
    setSelectedMenu(menuRes.items);
    setSelectedAttendance(attRes.rows);
    setIsLoadingSelected(false);
  }, [selectedDate]);

  // Load 14-day historical attendance + consumption logs
  const loadHistoryData = useCallback(async () => {
    setIsLoadingHistory(true);
    const [attHistRes, logsRes] = await Promise.all([
      fetchAttendanceInRange(historyStartDate, todayIST),
      fetchConsumptionLogsInRange(historyStartDate, todayIST),
    ]);

    if (attHistRes.error || logsRes.error) {
      setFetchError((prev) => prev || attHistRes.error || logsRes.error || null);
    }

    setHistoryAttendance(attHistRes.rows);
    setConsumptionLogs(logsRes.logs);
    setIsLoadingHistory(false);
  }, [historyStartDate, todayIST]);

  useEffect(() => {
    loadSelectedDateData();
  }, [loadSelectedDateData]);

  useEffect(() => {
    loadHistoryData();
  }, [loadHistoryData]);

  // Derived metrics for (selectedDate, selectedMeal)
  const mealAttendanceRows = useMemo(
    () => selectedAttendance.filter((r) => r.meal_type === selectedMeal),
    [selectedAttendance, selectedMeal]
  );

  const confirmedHeadcount = useMemo(
    () => mealAttendanceRows.filter((r) => r.is_attending).length,
    [mealAttendanceRows]
  );

  const skippedHeadcount = useMemo(
    () => mealAttendanceRows.filter((r) => !r.is_attending).length,
    [mealAttendanceRows]
  );

  const uniqueRespondersCount = useMemo(
    () => new Set(mealAttendanceRows.map((r) => r.user_id)).size,
    [mealAttendanceRows]
  );

  const notRespondedCount = useMemo(
    () => Math.max(0, registeredHostelers - uniqueRespondersCount),
    [registeredHostelers, uniqueRespondersCount]
  );

  // Fetch predicted turnout from getPrediction() whenever confirmedHeadcount / date / meal changes
  useEffect(() => {
    let active = true;
    getPrediction({
      mealDate: selectedDate,
      mealType: selectedMeal,
      confirmedCount: confirmedHeadcount,
      dayOfWeek: getDayOfWeek(selectedDate),
    }).then((res) => {
      if (active) setPrediction(res);
    });
    return () => {
      active = false;
    };
  }, [selectedDate, selectedMeal, confirmedHeadcount]);

  // Build Per-Dish Demand rows combining selected meal's menu_items & attendance selections
  interface DishDemandRow {
    id: string;
    dishName: string;
    category: 'staple' | 'side' | 'other';
    isVeg: boolean;
    isMustHave: boolean;
    confirmedCount: number;
    predictedCount: number;
    gramsPerPerson: number;
    recommendedGrams: number;
    isOverridden: boolean;
  }

  const dishDemandRows: DishDemandRow[] = useMemo(() => {
    const turnoutRatio =
      confirmedHeadcount > 0 ? prediction.predicted_turnout / confirmedHeadcount : 0.9;

    const dishMap = new Map<
      string,
      {
        id: string;
        dishName: string;
        category: 'staple' | 'side' | 'other';
        isVeg: boolean;
        isMustHave: boolean;
        confirmedCount: number;
      }
    >();

    // Seed with all menu items scheduled for (selectedDate, selectedMeal)
    for (const item of selectedMenu) {
      if (item.meal_type !== selectedMeal) continue;
      const cat: 'staple' | 'side' | 'other' =
        item.category === 'staple'
          ? 'staple'
          : item.category === 'side'
          ? 'side'
          : 'other';
      const mustHave = isMustHaveSideDish(item.dish_name, selectedMeal);

      dishMap.set(item.id, {
        id: item.id,
        dishName: item.dish_name,
        category: cat,
        isVeg: item.is_veg,
        isMustHave: mustHave,
        confirmedCount: mustHave ? confirmedHeadcount : 0,
      });
    }

    // Tally attendance selections
    for (const row of mealAttendanceRows) {
      if (!row.is_attending) continue;

      if (row.staple_item_id) {
        const existing = dishMap.get(row.staple_item_id);
        if (existing) {
          if (!existing.isMustHave) {
            existing.confirmedCount += 1;
          }
        } else {
          dishMap.set(row.staple_item_id, {
            id: row.staple_item_id,
            dishName: row.staple_name || 'Selected Staple',
            category: 'staple',
            isVeg: true,
            isMustHave: false,
            confirmedCount: 1,
          });
        }
      }

      if (row.side_item_id) {
        const existing = dishMap.get(row.side_item_id);
        if (existing) {
          if (!existing.isMustHave) {
            existing.confirmedCount += 1;
          }
        } else {
          const name = row.side_name || 'Selected Side';
          const mustHave = isMustHaveSideDish(name, selectedMeal);
          dishMap.set(row.side_item_id, {
            id: row.side_item_id,
            dishName: name,
            category: 'side',
            isVeg: true,
            isMustHave: mustHave,
            confirmedCount: mustHave ? confirmedHeadcount : 1,
          });
        }
      }
    }

    const categoryOrder: Record<'staple' | 'side' | 'other', number> = {
      staple: 0,
      side: 1,
      other: 2,
    };

    return Array.from(dishMap.values())
      .map((entry) => {
        const defaultGrams =
          entry.category === 'staple'
            ? gramsConfig.stapleDefault
            : entry.category === 'side'
            ? gramsConfig.sideDefault
            : gramsConfig.otherDefault;

        const overrideVal = gramsConfig.overrides[entry.id];
        const isOverridden = typeof overrideVal === 'number' && overrideVal > 0;
        const gramsPerPerson = isOverridden ? overrideVal : defaultGrams;

        const predictedCount =
          entry.confirmedCount > 0
            ? Math.max(0, Math.round(entry.confirmedCount * turnoutRatio))
            : 0;

        const effectiveHeadcount = gramsConfig.usePredictedBasis
          ? predictedCount
          : entry.confirmedCount;

        return {
          ...entry,
          predictedCount,
          gramsPerPerson,
          recommendedGrams: effectiveHeadcount * gramsPerPerson,
          isOverridden,
        };
      })
      .sort((a, b) => {
        if (categoryOrder[a.category] !== categoryOrder[b.category]) {
          return categoryOrder[a.category] - categoryOrder[b.category];
        }
        if (a.confirmedCount !== b.confirmedCount) {
          return b.confirmedCount - a.confirmedCount;
        }
        return a.dishName.localeCompare(b.dishName);
      });
  }, [
    selectedMenu,
    selectedMeal,
    mealAttendanceRows,
    confirmedHeadcount,
    prediction.predicted_turnout,
    gramsConfig,
  ]);

  // Total recommended prep quantity (uses dish demand sum when selections exist,
  // or predicted headcount * (staple + side default grams) as fallback)
  const totalDishRecommendedGrams = useMemo(
    () => dishDemandRows.reduce((sum, r) => sum + r.recommendedGrams, 0),
    [dishDemandRows]
  );

  const basisHeadcountForKPI = gramsConfig.usePredictedBasis
    ? prediction.predicted_turnout
    : confirmedHeadcount;

  const fallbackTotalGrams =
    basisHeadcountForKPI * (gramsConfig.stapleDefault + gramsConfig.sideDefault);

  const recommendedPrepTotalGrams =
    totalDishRecommendedGrams > 0 ? totalDishRecommendedGrams : fallbackTotalGrams;

  // Build 14-day Recharts data series [today - 13 .. today]
  const chartSeries14Days = useMemo(() => {
    const days: string[] = Array.from({ length: 14 }, (_, idx) =>
      addDays(historyStartDate, idx)
    );

    return days.map((dateStr) => {
      const attForDay = historyAttendance.filter(
        (r) =>
          r.meal_date === dateStr &&
          (chartScope === 'all' || r.meal_type === selectedMeal)
      );
      const logsForDay = consumptionLogs.filter(
        (l) =>
          l.meal_date === dateStr &&
          (chartScope === 'all' || l.meal_type === selectedMeal)
      );

      const confirmed = attForDay.filter((r) => r.is_attending).length;
      const predicted = computeMockPredictedTurnout(confirmed);

      const hasLog = logsForDay.length > 0;
      const actual = hasLog
        ? logsForDay.reduce((sum, l) => sum + l.actual_headcount, 0)
        : null;
      const foodPreparedKg = hasLog
        ? Math.round(logsForDay.reduce((sum, l) => sum + l.food_prepared_kg, 0) * 100) / 100
        : null;
      const foodWastedKg = hasLog
        ? Math.round(logsForDay.reduce((sum, l) => sum + l.food_wasted_kg, 0) * 100) / 100
        : null;

      let noShowRate: number | null = null;
      if (hasLog && actual !== null && confirmed > 0) {
        const rawRate = ((confirmed - actual) / confirmed) * 100;
        noShowRate = Math.max(0, Math.round(rawRate * 10) / 10);
      }

      return {
        date: dateStr,
        label: formatShortChartDate(dateStr),
        confirmed,
        predicted,
        actual,
        food_prepared_kg: foodPreparedKg,
        food_wasted_kg: foodWastedKg,
        no_show_rate: noShowRate,
      };
    });
  }, [historyStartDate, historyAttendance, consumptionLogs, chartScope, selectedMeal]);

  const hasAnyHeadcountActivity = useMemo(
    () => chartSeries14Days.some((d) => d.confirmed > 0 || d.actual !== null),
    [chartSeries14Days]
  );

  const hasAnyConsumptionLogs = useMemo(
    () => chartSeries14Days.some((d) => d.food_wasted_kg !== null),
    [chartSeries14Days]
  );

  const hasAnyNoShowData = useMemo(
    () => chartSeries14Days.some((d) => d.no_show_rate !== null),
    [chartSeries14Days]
  );

  // Handlers for configurable grams/person
  const handleCategoryGramsChange = (
    key: 'stapleDefault' | 'sideDefault',
    rawVal: string
  ) => {
    const num = Number(rawVal);
    if (Number.isNaN(num) || num < 0) return;
    setGramsConfig((prev) => ({
      ...prev,
      [key]: Math.min(2000, Math.round(num)),
    }));
  };

  const handleDishGramsOverride = (dishId: string, rawVal: string) => {
    const num = Number(rawVal);
    if (Number.isNaN(num) || num < 0) return;
    setGramsConfig((prev) => ({
      ...prev,
      overrides: {
        ...prev.overrides,
        [dishId]: Math.min(2000, Math.round(num)),
      },
    }));
  };

  const handleResetGramsConfig = () => {
    setGramsConfig(DEFAULT_GRAMS_CONFIG);
  };

  // Pre-fill consumption form if manager clicks an existing log to edit
  const handleSelectLogForEdit = (log: DashboardConsumptionLog) => {
    setLogDate(log.meal_date);
    setLogMeal(log.meal_type);
    setActualHeadcountInput(String(log.actual_headcount));
    setFoodPreparedInput(String(log.food_prepared_kg));
    setFoodWastedInput(String(log.food_wasted_kg));
    setLogFeedback(null);
  };

  // Submit actual consumption to public.consumption_logs
  const handleLogConsumptionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id) return;
    setLogFeedback(null);

    if (!logDate) {
      setLogFeedback({ type: 'error', message: 'Please select a meal date.' });
      return;
    }

    if (logDate > todayIST) {
      setLogFeedback({
        type: 'error',
        message: 'Actual consumption can only be logged for today or a past meal date.',
      });
      return;
    }

    const actualHeadcount = Number(actualHeadcountInput);
    const foodPreparedKg = Number(foodPreparedInput);
    const foodWastedKg = Number(foodWastedInput);

    if (
      actualHeadcountInput.trim() === '' ||
      Number.isNaN(actualHeadcount) ||
      actualHeadcount < 0
    ) {
      setLogFeedback({
        type: 'error',
        message: 'Enter a valid non-negative integer for actual headcount.',
      });
      return;
    }

    if (
      foodPreparedInput.trim() === '' ||
      Number.isNaN(foodPreparedKg) ||
      foodPreparedKg < 0
    ) {
      setLogFeedback({
        type: 'error',
        message: 'Enter a valid non-negative number for food prepared (kg).',
      });
      return;
    }

    if (
      foodWastedInput.trim() === '' ||
      Number.isNaN(foodWastedKg) ||
      foodWastedKg < 0
    ) {
      setLogFeedback({
        type: 'error',
        message: 'Enter a valid non-negative number for food wasted (kg).',
      });
      return;
    }

    if (foodWastedKg > foodPreparedKg) {
      setLogFeedback({
        type: 'error',
        message: 'Food wasted (kg) cannot exceed food prepared (kg).',
      });
      return;
    }

    setIsSavingLog(true);
    const res = await saveConsumptionLog({
      meal_date: logDate,
      meal_type: logMeal,
      actual_headcount: Math.round(actualHeadcount),
      food_prepared_kg: Math.round(foodPreparedKg * 100) / 100,
      food_wasted_kg: Math.round(foodWastedKg * 100) / 100,
      logged_by: user.id,
    });
    setIsSavingLog(false);

    if (res.error) {
      setLogFeedback({ type: 'error', message: res.error });
      return;
    }

    setLogFeedback({
      type: 'success',
      message: `${res.updated ? 'Updated' : 'Logged'} actual consumption for ${formatFriendlyDate(
        logDate
      )} (${logMeal}).`,
    });

    await loadHistoryData();
  };

  const tooltipStyles = {
    backgroundColor: isDarkMode ? '#0f172a' : '#ffffff',
    borderColor: isDarkMode ? '#334155' : '#e2e8f0',
    borderRadius: '8px',
    fontSize: '12px',
    color: isDarkMode ? '#f8fafc' : '#0f172a',
  };

  const gridStroke = isDarkMode ? '#1e293b' : '#e2e8f0';
  const axisTickColor = isDarkMode ? '#94a3b8' : '#64748b';

  const activeMealLabel =
    MEAL_TABS.find((m) => m.type === selectedMeal)?.label || selectedMeal;

  const liveWastePercent = useMemo(() => {
    const prep = Number(foodPreparedInput);
    const wasted = Number(foodWastedInput);
    if (!Number.isFinite(prep) || prep <= 0 || !Number.isFinite(wasted) || wasted < 0) {
      return null;
    }
    return Math.round((wasted / prep) * 1000) / 10;
  }, [foodPreparedInput, foodWastedInput]);

  return (
    <div className="space-y-6">
      {/* Header & Date + Meal Selector */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
              <span className="font-semibold text-orange-600 dark:text-orange-400">
                Kitchen Operations Dashboard
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {getDayOfWeek(selectedDate)}, {formatFriendlyDate(selectedDate)}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {prediction.is_ml_service_active
                  ? 'Live ML Prediction'
                  : 'Mock Forecast (0.90 × confirmed)'}
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
              Headcount Forecast & Kitchen Prep Plan
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                loadSelectedDateData();
                loadHistoryData();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  isLoadingSelected || isLoadingHistory ? 'animate-spin text-orange-600' : ''
                }`}
              />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Prep Sheet</span>
            </button>
          </div>
        </div>

        {/* Date + Meal Selector Toolbar */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
          {/* Date Picker + Quick Jumps */}
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor="dashboard-date-picker"
              className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5"
            >
              <Calendar className="w-3.5 h-3.5 text-orange-600 dark:text-orange-400" />
              <span>Meal Date</span>
            </label>
            <input
              id="dashboard-date-picker"
              type="date"
              value={selectedDate}
              onChange={(e) => {
                if (e.target.value) setSelectedDate(e.target.value);
              }}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500"
            />
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setSelectedDate(todayIST)}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  selectedDate === todayIST
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setSelectedDate(tomorrowIST)}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  selectedDate === tomorrowIST
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Tomorrow
              </button>
            </div>
          </div>

          {/* Meal Selector Segmented Control */}
          <div
            role="tablist"
            aria-label="Select meal session"
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 self-start md:self-auto"
          >
            {MEAL_TABS.map((tab) => {
              const active = selectedMeal === tab.type;
              return (
                <button
                  key={tab.type}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedMeal(tab.type)}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-orange-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Error Notice */}
      {fetchError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 p-4 flex items-center justify-between gap-3 text-xs text-rose-800 dark:text-rose-200"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>{fetchError}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              loadSelectedDateData();
              loadHistoryData();
            }}
            className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-800 font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* 1. Four KPI Cards */}
      <section aria-label="Meal forecast metrics" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Confirmed Headcount */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Confirmed Headcount</span>
            <Users className="w-4 h-4 text-slate-400 shrink-0" />
          </div>
          <div className="mt-2 text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {isLoadingSelected ? '—' : confirmedHeadcount}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 font-mono tabular-nums">
            {isLoadingSelected
              ? 'Loading responses...'
              : `${confirmedHeadcount} attending · ${skippedHeadcount} skipped`}
          </p>
        </div>

        {/* Predicted Actual Turnout */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Predicted Actual Turnout</span>
            <TrendingUp className="w-4 h-4 text-orange-600 dark:text-orange-400 shrink-0" />
          </div>
          <div className="mt-2 text-3xl font-bold font-mono tabular-nums text-orange-600 dark:text-orange-400">
            {isLoadingSelected ? '—' : prediction.predicted_turnout}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 font-mono tabular-nums">
            {confirmedHeadcount > 0
              ? `Range ${prediction.confidence_interval[0]}–${prediction.confidence_interval[1]} · ~${prediction.predicted_waste_kg_without_prep_adjustment} kg saved`
              : 'Via getPrediction() (0.90 factor)'}
          </p>
        </div>

        {/* Recommended Prep Quantity */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Recommended Prep Qty</span>
            <Scale className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          </div>
          <div className="mt-2 text-3xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {isLoadingSelected ? '—' : formatWeight(recommendedPrepTotalGrams)}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 font-mono tabular-nums">
            For {basisHeadcountForKPI} {gramsConfig.usePredictedBasis ? 'predicted' : 'confirmed'} diners
          </p>
        </div>

        {/* Not-Responded Count */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Not-Responded Count</span>
            <UserMinus className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          </div>
          <div className="mt-2 text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {isLoadingSelected ? '—' : notRespondedCount}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 font-mono tabular-nums">
            {registeredHostelers} registered · {uniqueRespondersCount} responded
          </p>
        </div>
      </section>

      {/* 2. Per-Dish Demand Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-slate-800 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Per-Dish Demand & Prep Quantities · {activeMealLabel}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Tallied from attendance staple and side selections for {formatFriendlyDate(selectedDate)}. Configure assumed grams per person below.
            </p>
          </div>

          {/* Configurable Grams/Person & Basis Controls */}
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="flex items-center gap-1.5">
              <label htmlFor="staple-grams-default" className="text-slate-600 dark:text-slate-300 font-medium whitespace-nowrap">
                Staple g/person
              </label>
              <input
                id="staple-grams-default"
                type="number"
                min={10}
                max={2000}
                step={10}
                value={gramsConfig.stapleDefault}
                onChange={(e) => handleCategoryGramsChange('stapleDefault', e.target.value)}
                className="w-20 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/30"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <label htmlFor="side-grams-default" className="text-slate-600 dark:text-slate-300 font-medium whitespace-nowrap">
                Side g/person
              </label>
              <input
                id="side-grams-default"
                type="number"
                min={10}
                max={2000}
                step={10}
                value={gramsConfig.sideDefault}
                onChange={(e) => handleCategoryGramsChange('sideDefault', e.target.value)}
                className="w-20 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/30"
              />
            </div>

            <div
              role="group"
              aria-label="Headcount multiplier basis"
              className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800"
            >
              <button
                type="button"
                onClick={() => setGramsConfig((p) => ({ ...p, usePredictedBasis: true }))}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  gramsConfig.usePredictedBasis
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Predicted (×0.9)
              </button>
              <button
                type="button"
                onClick={() => setGramsConfig((p) => ({ ...p, usePredictedBasis: false }))}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  !gramsConfig.usePredictedBasis
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Confirmed
              </button>
            </div>

            <button
              type="button"
              onClick={handleResetGramsConfig}
              title="Reset grams/person defaults"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        {isLoadingSelected ? (
          <div className="p-6 space-y-3" aria-busy="true">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="h-10 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
            ))}
          </div>
        ) : dishDemandRows.length === 0 ? (
          <div className="px-6 py-12 text-center space-y-1.5">
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              No menu items or dish selections found for {activeMealLabel} on {formatFriendlyDate(selectedDate)}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Publish dishes in the Menu Editor or wait for hostelers to submit attendance selections.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-5 py-3 font-semibold">Dish</th>
                  <th className="px-5 py-3 font-semibold">Category</th>
                  <th className="px-5 py-3 font-semibold text-right">Confirmed Count</th>
                  <th className="px-5 py-3 font-semibold text-right">Predicted Headcount</th>
                  <th className="px-5 py-3 font-semibold text-right">Assumed g / Person</th>
                  <th className="px-5 py-3 font-semibold text-right">Recommended Quantity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                {dishDemandRows.map((row) => (
                  <tr
                    key={row.id}
                    className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                  >
                    <td className="px-5 py-3.5 font-medium text-slate-900 dark:text-white">
                      <span>{row.dishName}</span>
                      <span className="ml-2 text-[11px] font-normal text-slate-400 dark:text-slate-500">
                        · {row.isVeg ? 'Veg' : 'Non-Veg'}
                        {row.isMustHave ? ' · Must-have (All)' : ''}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 capitalize text-slate-600 dark:text-slate-400">
                      {row.category}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-white">
                      {row.confirmedCount}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono tabular-nums text-orange-600 dark:text-orange-400 font-semibold">
                      {row.predictedCount}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <input
                          type="number"
                          min={10}
                          max={2000}
                          step={10}
                          aria-label={`Assumed grams per person for ${row.dishName}`}
                          value={row.gramsPerPerson}
                          onChange={(e) => handleDishGramsOverride(row.id, e.target.value)}
                          className={`w-20 px-2 py-1 text-right rounded-md border font-mono tabular-nums text-xs focus:outline-none focus:ring-2 focus:ring-orange-500/30 ${
                            row.isOverridden
                              ? 'border-orange-400 dark:border-orange-600 bg-orange-50/50 dark:bg-orange-950/30 text-slate-900 dark:text-white'
                              : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white'
                          }`}
                        />
                        <span className="text-slate-400 font-mono">g</span>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400 text-sm">
                      {formatWeight(row.recommendedGrams)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50/80 dark:bg-slate-800/40 border-t border-slate-200 dark:border-slate-800 font-semibold">
                <tr>
                  <td colSpan={2} className="px-5 py-3 text-slate-700 dark:text-slate-300">
                    Total Combined Prep ({gramsConfig.usePredictedBasis ? 'Predicted' : 'Confirmed'} basis)
                  </td>
                  <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-900 dark:text-white">
                    {dishDemandRows.reduce((s, r) => s + r.confirmedCount, 0)} picks
                  </td>
                  <td className="px-5 py-3 text-right font-mono tabular-nums text-orange-600 dark:text-orange-400">
                    {dishDemandRows.reduce((s, r) => s + r.predictedCount, 0)} picks
                  </td>
                  <td className="px-5 py-3 text-right text-slate-400 font-normal">
                    {gramsConfig.stapleDefault}g / {gramsConfig.sideDefault}g
                  </td>
                  <td className="px-5 py-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 text-sm">
                    {formatWeight(totalDishRecommendedGrams)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      {/* 3. Analytics Charts (Last 14 Days) */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              14-Day Attendance, Waste & No-Show Trends
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {formatFriendlyDate(historyStartDate)} – {formatFriendlyDate(todayIST)} · Combining Supabase attendance with logged actual consumption
            </p>
          </div>

          <div
            role="group"
            aria-label="Filter charts by meal scope"
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 self-start sm:self-auto"
          >
            <button
              type="button"
              onClick={() => setChartScope('all')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                chartScope === 'all'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              All Meals Daily
            </button>
            <button
              type="button"
              onClick={() => setChartScope('meal')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                chartScope === 'meal'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {activeMealLabel} Only
            </button>
          </div>
        </div>

        {/* Chart 1: Confirmed vs Predicted vs Actual (Full width) */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Confirmed vs Predicted vs Actual Turnout (Last 14 Days)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Compare student confirmations against getPrediction() and actual headcount logged after service
              </p>
            </div>
          </div>

          <div className="h-72 w-full mt-4">
            {isLoadingHistory ? (
              <div className="h-full rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
            ) : !hasAnyHeadcountActivity ? (
              <div className="h-full flex items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg px-4">
                No attendance confirmations or consumption headcounts recorded in the last 14 days yet. Log a past meal below to populate actual turnout.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartSeries14Days} margin={{ top: 10, right: 16, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: axisTickColor }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: axisTickColor }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip contentStyle={tooltipStyles} />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar
                    dataKey="confirmed"
                    name="Confirmed"
                    fill="#94a3b8"
                    radius={[4, 4, 0, 0]}
                    barSize={18}
                  />
                  <Line
                    type="monotone"
                    dataKey="predicted"
                    name="Predicted (0.9×)"
                    stroke="#ea580c"
                    strokeWidth={2.5}
                    dot={{ r: 3 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="actual"
                    name="Actual Headcount"
                    stroke="#16a34a"
                    strokeWidth={2.5}
                    connectNulls
                    dot={{ r: 4 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Chart 2 & Chart 3 Side-by-Side */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Waste Trend (food_wasted_kg over time) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
            <div className="pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Waste Trend (kg over time)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Daily food wasted (food_wasted_kg) logged across the last 14 days
              </p>
            </div>

            <div className="h-64 w-full mt-4">
              {isLoadingHistory ? (
                <div className="h-full rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
              ) : !hasAnyConsumptionLogs ? (
                <div className="h-full flex items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg px-4">
                  No consumption logs recorded in the last 14 days. Use the form below to log wasted food kg.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartSeries14Days} margin={{ top: 10, right: 16, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: axisTickColor }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: axisTickColor }}
                      axisLine={false}
                      tickLine={false}
                      unit=" kg"
                    />
                    <Tooltip
                      contentStyle={tooltipStyles}
                      formatter={(val: any, name: any) => [`${val} kg`, name]}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Area
                      type="monotone"
                      dataKey="food_prepared_kg"
                      name="Food Prepared"
                      stroke="#64748b"
                      fill="#64748b"
                      fillOpacity={0.12}
                      strokeWidth={1.5}
                      connectNulls
                    />
                    <Area
                      type="monotone"
                      dataKey="food_wasted_kg"
                      name="Food Wasted"
                      stroke="#dc2626"
                      fill="#dc2626"
                      fillOpacity={0.2}
                      strokeWidth={2.5}
                      connectNulls
                    />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          {/* No-Show Rate Trend */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
            <div className="pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                No-Show Rate Trend (%)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Percentage of confirmed diners who did not show up ((confirmed − actual) / confirmed)
              </p>
            </div>

            <div className="h-64 w-full mt-4">
              {isLoadingHistory ? (
                <div className="h-full rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
              ) : !hasAnyNoShowData ? (
                <div className="h-full flex items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg px-4">
                  No-show rate requires both confirmed attendance and a logged actual headcount on the same day.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartSeries14Days} margin={{ top: 10, right: 16, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: axisTickColor }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: axisTickColor }}
                      axisLine={false}
                      tickLine={false}
                      unit="%"
                      domain={[0, 'auto']}
                    />
                    <Tooltip
                      contentStyle={tooltipStyles}
                      formatter={(val: any) => [`${val}%`, 'No-Show Rate']}
                    />
                    <Line
                      type="monotone"
                      dataKey="no_show_rate"
                      name="No-Show Rate"
                      stroke="#d97706"
                      strokeWidth={2.5}
                      connectNulls
                      dot={{ r: 4 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 4. Log Actual Consumption Form + Recent Logs Table */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Form */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
          <div className="pb-4 border-b border-slate-100 dark:border-slate-800">
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ClipboardEdit className="w-4 h-4 text-orange-600 dark:text-orange-400 shrink-0" />
              <span>Log Actual Consumption</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Record post-meal headcount, prepared weight, and leftover waste for a past meal into <code className="font-mono text-orange-600 dark:text-orange-400">consumption_logs</code>.
            </p>
          </div>

          <form onSubmit={handleLogConsumptionSubmit} className="mt-4 space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="log-meal-date"
                  className="font-semibold text-slate-700 dark:text-slate-300 block mb-1.5"
                >
                  Past Meal Date
                </label>
                <input
                  id="log-meal-date"
                  type="date"
                  max={todayIST}
                  value={logDate}
                  onChange={(e) => setLogDate(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500"
                />
              </div>

              <div>
                <label
                  htmlFor="log-meal-type"
                  className="font-semibold text-slate-700 dark:text-slate-300 block mb-1.5"
                >
                  Meal Session
                </label>
                <select
                  id="log-meal-type"
                  value={logMeal}
                  onChange={(e) => setLogMeal(e.target.value as MealType)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500"
                >
                  {MEAL_TABS.map((m) => (
                    <option key={m.type} value={m.type}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="log-actual-headcount"
                className="font-semibold text-slate-700 dark:text-slate-300 block mb-1.5"
              >
                Actual Headcount (plates served)
              </label>
              <input
                id="log-actual-headcount"
                type="number"
                min={0}
                step={1}
                placeholder="e.g. 142"
                value={actualHeadcountInput}
                onChange={(e) => setActualHeadcountInput(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="log-food-prepared"
                  className="font-semibold text-slate-700 dark:text-slate-300 block mb-1.5"
                >
                  Food Prepared (kg)
                </label>
                <input
                  id="log-food-prepared"
                  type="number"
                  min={0}
                  step="0.1"
                  placeholder="e.g. 52.5"
                  value={foodPreparedInput}
                  onChange={(e) => setFoodPreparedInput(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500"
                />
              </div>

              <div>
                <label
                  htmlFor="log-food-wasted"
                  className="font-semibold text-slate-700 dark:text-slate-300 block mb-1.5"
                >
                  Food Wasted (kg)
                </label>
                <input
                  id="log-food-wasted"
                  type="number"
                  min={0}
                  step="0.1"
                  placeholder="e.g. 3.2"
                  value={foodWastedInput}
                  onChange={(e) => setFoodWastedInput(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500"
                />
              </div>
            </div>

            {liveWastePercent !== null && (
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                Calculated waste share: <strong className="text-slate-900 dark:text-white">{liveWastePercent}%</strong> of prepared food
              </p>
            )}

            {logFeedback && (
              <div
                role={logFeedback.type === 'error' ? 'alert' : 'status'}
                className={`p-3 rounded-lg border flex items-start gap-2 text-xs ${
                  logFeedback.type === 'success'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900/70 text-emerald-800 dark:text-emerald-200'
                    : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900/70 text-rose-800 dark:text-rose-200'
                }`}
              >
                {logFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                )}
                <span>{logFeedback.message}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isSavingLog}
              className="w-full py-2.5 px-4 rounded-lg font-semibold text-white bg-orange-600 hover:bg-orange-700 disabled:opacity-60 transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              {isSavingLog ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Saving Consumption Log...</span>
                </>
              ) : (
                <span>Save Actual Consumption</span>
              )}
            </button>
          </form>
        </div>

        {/* Recent Consumption Logs Table */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Recent Consumption Logs (Last 14 Days)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Click Edit on any row to update its recorded headcount or waste figures
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {consumptionLogs.length} entries
            </span>
          </div>

          {isLoadingHistory ? (
            <div className="p-5 space-y-3" aria-busy="true">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-9 rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
              ))}
            </div>
          ) : consumptionLogs.length === 0 ? (
            <div className="px-6 py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              No consumption logs saved in the last 14 days yet. Submit the form on the left after serving a meal.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Date</th>
                    <th className="px-4 py-3 font-semibold">Meal</th>
                    <th className="px-4 py-3 font-semibold text-right">Actual</th>
                    <th className="px-4 py-3 font-semibold text-right">Prepared</th>
                    <th className="px-4 py-3 font-semibold text-right">Wasted</th>
                    <th className="px-4 py-3 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                  {consumptionLogs.map((log) => (
                    <tr
                      key={log.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="px-4 py-3 font-medium text-slate-900 dark:text-white whitespace-nowrap">
                        {formatFriendlyDate(log.meal_date)}
                      </td>
                      <td className="px-4 py-3 capitalize whitespace-nowrap">
                        {log.meal_type}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                        {log.actual_headcount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {log.food_prepared_kg} kg
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400 font-semibold">
                        {log.food_wasted_kg} kg
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleSelectLogForEdit(log)}
                          className="text-orange-600 dark:text-orange-400 hover:underline font-semibold cursor-pointer"
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
