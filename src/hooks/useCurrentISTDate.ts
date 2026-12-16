import { useState, useEffect } from 'react';
import { getTodayIST } from '../lib/istTime';

/**
 * Returns the live current IST date (YYYY-MM-DD) and automatically updates
 * whenever midnight IST passes or the browser tab regains focus.
 */
export function useCurrentISTDate(offsetMinutes = 0): string {
  const [today, setToday] = useState<string>(() => getTodayIST(offsetMinutes));

  useEffect(() => {
    const syncDate = () => {
      const current = getTodayIST(offsetMinutes);
      setToday((prev) => (prev !== current ? current : prev));
    };

    syncDate();
    const interval = setInterval(syncDate, 60_000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncDate();
      }
    };

    window.addEventListener('focus', syncDate);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', syncDate);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [offsetMinutes]);

  return today;
}
