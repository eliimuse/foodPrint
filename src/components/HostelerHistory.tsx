import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { formatFriendlyDate, getDayOfWeek } from '../lib/istTime';
import {
  AttendanceRowRecord,
  MEAL_ORDER,
  fetchUserAttendanceHistory,
} from '../lib/attendanceService';
import {
  CheckCircle2,
  XCircle,
  CalendarCheck,
  RefreshCw,
  AlertCircle,
  ArrowRight,
  Search,
} from 'lucide-react';

type StatusFilter = 'all' | 'attending' | 'skipped';

const MEAL_LABELS: Record<string, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  snacks: 'Snacks',
  dinner: 'Dinner',
};

function formatSubmittedIST(isoString: string): string {
  try {
    return new Date(isoString).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return '—';
  }
}

export const HostelerHistory: React.FC = () => {
  const { user } = useAuth();

  const [records, setRecords] = useState<AttendanceRowRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const loadHistory = useCallback(async () => {
    if (!user?.id) return;
    setIsLoading(true);
    setErrorMessage(null);

    const res = await fetchUserAttendanceHistory(user.id);
    if (res.error) {
      setErrorMessage(res.error);
    }
    setRecords(res.records);
    setIsLoading(false);
  }, [user?.id]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  // Summary metrics
  const attendedCount = useMemo(
    () => records.filter((r) => r.is_attending).length,
    [records]
  );
  const skippedCount = useMemo(
    () => records.filter((r) => !r.is_attending).length,
    [records]
  );
  const uniqueDays = useMemo(
    () => new Set(records.map((r) => r.meal_date)).size,
    [records]
  );
  const foodSavedKg = Math.round(skippedCount * 0.45 * 10) / 10;

  // Apply filter and search
  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((rec) => {
      if (statusFilter === 'attending' && !rec.is_attending) return false;
      if (statusFilter === 'skipped' && rec.is_attending) return false;
      if (!q) return true;

      const dateLabel = formatFriendlyDate(rec.meal_date).toLowerCase();
      const dayLabel = getDayOfWeek(rec.meal_date).toLowerCase();
      const mealLabel = (MEAL_LABELS[rec.meal_type] || rec.meal_type).toLowerCase();
      const staple = (rec.staple_name || '').toLowerCase();
      const side = (rec.side_name || '').toLowerCase();

      return (
        rec.meal_date.includes(q) ||
        dateLabel.includes(q) ||
        dayLabel.includes(q) ||
        mealLabel.includes(q) ||
        staple.includes(q) ||
        side.includes(q)
      );
    });
  }, [records, statusFilter, searchQuery]);

  // Group by meal_date (descending) for clean daily review
  const groupedByDate = useMemo(() => {
    const groups = new Map<string, AttendanceRowRecord[]>();
    for (const rec of filteredRecords) {
      const list = groups.get(rec.meal_date) || [];
      list.push(rec);
      groups.set(rec.meal_date, list);
    }
    return Array.from(groups.entries())
      .sort(([dateA], [dateB]) => (dateA > dateB ? -1 : 1))
      .map(([date, rows]) => ({
        date,
        rows: [...rows].sort(
          (a, b) => MEAL_ORDER.indexOf(a.meal_type) - MEAL_ORDER.indexOf(b.meal_type)
        ),
      }));
  }, [filteredRecords]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
            Attendance History & Impact
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Review your past mess confirmations, selected dishes, and food waste prevented.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={loadHistory}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-orange-600' : ''}`} />
            <span>Refresh</span>
          </button>
          <Link
            to="/attendance"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white transition-colors whitespace-nowrap shrink-0"
          >
            <span>Mark Tomorrow</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Days Logged</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            {isLoading ? '—' : uniqueDays}
          </p>
          <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
            {records.length} meal records total
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Meals Attending</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-1.5">
            {isLoading ? '—' : attendedCount}
          </p>
          <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
            Confirmed with dish selections
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Advance Opt-Outs</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            {isLoading ? '—' : skippedCount}
          </p>
          <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
            Skipped before 8:00 PM cutoff
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Est. Food Saved</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-orange-600 dark:text-orange-400 mt-1.5">
            {isLoading ? '—' : `${foodSavedKg} kg`}
          </p>
          <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
            ~450g saved per skipped meal
          </p>
        </div>
      </div>

      {/* Error Notice */}
      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 p-4 flex items-center justify-between gap-3 text-xs text-rose-800 dark:text-rose-200"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={loadHistory}
            className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-800 font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Filter & Search Toolbar + Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {/* Segmented Status Filter */}
          <div
            role="group"
            aria-label="Filter submissions by status"
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 self-start"
          >
            {(
              [
                { id: 'all', label: `All (${records.length})` },
                { id: 'attending', label: `Attending (${attendedCount})` },
                { id: 'skipped', label: `Not attending (${skippedCount})` },
              ] as { id: StatusFilter; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  statusFilter === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Search Input */}
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search date, meal, or dish..."
              className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500"
            />
          </div>
        </div>

        {/* Loading Skeleton */}
        {isLoading ? (
          <div className="divide-y divide-slate-100 dark:divide-slate-800" aria-busy="true">
            {[0, 1, 2, 3, 4].map((idx) => (
              <div key={idx} className="px-5 py-4 flex items-center justify-between gap-4 animate-pulse">
                <div className="h-4 w-28 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-4 w-20 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-4 w-24 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-4 w-32 rounded bg-slate-200 dark:bg-slate-800 hidden sm:block" />
                <div className="h-4 w-32 rounded bg-slate-200 dark:bg-slate-800 hidden md:block" />
              </div>
            ))}
          </div>
        ) : records.length === 0 ? (
          <div className="px-6 py-14 text-center space-y-3">
            <CalendarCheck className="w-8 h-8 text-slate-400 mx-auto" />
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                No attendance submissions yet
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                Once you submit your meal preferences for tomorrow, your complete submission history will appear here.
              </p>
            </div>
            <div className="pt-1">
              <Link
                to="/attendance"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-orange-600 hover:bg-orange-700 text-white transition-colors"
              >
                <span>Submit Tomorrow’s Attendance</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        ) : groupedByDate.length === 0 ? (
          <div className="px-6 py-12 text-center text-xs text-slate-500 dark:text-slate-400">
            No submissions match your current filter or search query.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-5 py-3 font-semibold">Meal Date</th>
                  <th className="px-5 py-3 font-semibold">Meal</th>
                  <th className="px-5 py-3 font-semibold">Status</th>
                  <th className="px-5 py-3 font-semibold">Staple</th>
                  <th className="px-5 py-3 font-semibold">Side</th>
                  <th className="px-5 py-3 font-semibold text-right">Submitted (IST)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                {groupedByDate.map(({ date, rows }) =>
                  rows.map((rec, rowIdx) => (
                    <tr
                      key={rec.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="px-5 py-3.5 whitespace-nowrap font-medium text-slate-900 dark:text-white">
                        {rowIdx === 0 ? (
                          <span>
                            {formatFriendlyDate(date)}
                          </span>
                        ) : (
                          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                            〃
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap font-medium text-slate-800 dark:text-slate-200">
                        {MEAL_LABELS[rec.meal_type] || rec.meal_type}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        {rec.is_attending ? (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>Attending</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 font-medium text-slate-400 dark:text-slate-500">
                            <XCircle className="w-3.5 h-3.5 shrink-0" />
                            <span>Not attending</span>
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-slate-700 dark:text-slate-300">
                        {rec.is_attending ? rec.staple_name || '—' : '—'}
                      </td>
                      <td className="px-5 py-3.5 text-slate-700 dark:text-slate-300">
                        {rec.is_attending ? rec.side_name || '—' : '—'}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatSubmittedIST(rec.submitted_at)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
