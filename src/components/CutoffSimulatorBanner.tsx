import React, { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import {
  getEffectiveCutoffStatus,
  getISTTimeString,
  getTomorrowIST,
} from '../lib/istTime';
import { Clock, ShieldAlert, CheckCircle2, RotateCcw } from 'lucide-react';

export const CutoffSimulatorBanner: React.FC = () => {
  const { role } = useAuth();
  const {
    simulatedOffsetMinutes,
    attendanceOverride,
    setAttendanceOverride,
    toggleSimulateLockedCutoff,
  } = useData();
  const [currentTimeStr, setCurrentTimeStr] = useState<string>('');

  const isManager = role === 'mess_manager';

  const tomorrow = getTomorrowIST(simulatedOffsetMinutes);
  const cutoffInfo = getEffectiveCutoffStatus(
    tomorrow,
    attendanceOverride,
    simulatedOffsetMinutes
  );

  useEffect(() => {
    const updateTime = () => {
      setCurrentTimeStr(getISTTimeString(simulatedOffsetMinutes));
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, [simulatedOffsetMinutes]);

  const isOverridden = attendanceOverride !== 'auto';

  const [isUpdating, setIsUpdating] = useState<boolean>(false);
  const [toggleError, setToggleError] = useState<string | null>(null);

  const handleToggle = async () => {
    setIsUpdating(true);
    setToggleError(null);
    const res = await toggleSimulateLockedCutoff();
    setIsUpdating(false);
    if (!res.success && res.error) {
      setToggleError(res.error);
    }
  };

  const handleReset = async () => {
    setIsUpdating(true);
    setToggleError(null);
    const res = await setAttendanceOverride('auto');
    setIsUpdating(false);
    if (!res.success && res.error) {
      setToggleError(res.error);
    }
  };

  return (
    <div
      className={`px-4 py-2.5 border-b text-xs transition-colors ${
        cutoffInfo.isManagerOverride
          ? 'bg-amber-500/10 border-amber-500/30 text-amber-900 dark:text-amber-200'
          : 'bg-slate-100 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-300'
      }`}
    >
      <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 font-medium">
            <Clock className="w-3.5 h-3.5 text-orange-600 dark:text-orange-400" />
            <span>IST Clock:</span>
            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
              {currentTimeStr || 'Loading...'}
            </span>
          </div>

          <span className="text-slate-300 dark:text-slate-600 hidden sm:inline">|</span>

          <div className="flex items-center gap-1.5">
            {cutoffInfo.isLocked ? (
              <span className="inline-flex items-center gap-1 font-semibold text-rose-600 dark:text-rose-400">
                <ShieldAlert className="w-3.5 h-3.5" />
                Locked for Tomorrow ({tomorrow})
                {cutoffInfo.isManagerOverride ? ' · Closed by Manager' : ''}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 font-semibold text-orange-600 dark:text-orange-400">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Submissions Open for Tomorrow ({tomorrow}) · {cutoffInfo.statusText}
              </span>
            )}
          </div>
        </div>

        {isManager && (
          <div className="flex items-center gap-2">
            {toggleError && (
              <span className="text-rose-600 dark:text-rose-400 text-[11px] font-medium">
                {toggleError}
              </span>
            )}
            <button
              type="button"
              disabled={isUpdating}
              onClick={handleToggle}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60 ${
                cutoffInfo.isLocked
                  ? 'bg-orange-600 hover:bg-orange-700 text-white'
                  : 'bg-amber-600 hover:bg-amber-700 text-white'
              }`}
            >
              {isUpdating
                ? 'Saving...'
                : cutoffInfo.isLocked
                ? 'Open Attendance Form'
                : 'Close Attendance Form'}
            </button>

            {isOverridden && (
              <button
                type="button"
                disabled={isUpdating}
                onClick={handleReset}
                title="Reset to automatic 8:00 PM IST schedule"
                className="p-1 rounded text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 transition-colors cursor-pointer disabled:opacity-60"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
