import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { supabase } from '@/supabase/client';

type Schedule = { mode: 'day' | 'night' | 'auto'; start: string; end: string; offset: number };
const cacheKey = 'store-theme-v1';

export function isDay(schedule: Schedule, now: number) {
  const { mode, start, end, offset } = schedule;
  if (mode !== 'auto') return mode === 'day';
  const time = new Date(now + offset + 8 * 3600000).toISOString().slice(11, 16);
  return start < end ? time >= start && time < end : time >= start || time < end;
}

function firstSchedule() {
  const el = document.getElementById('store-schedule');
  if (!el) return;
  el.remove();
  if (performance.now() > 15000 || location.pathname.startsWith('/admin')) return;
  try {
    const value = JSON.parse(el.textContent || '');
    if (['day', 'night', 'auto'].includes(value?.mode) && typeof value.start === 'string' &&
        typeof value.end === 'string' && Number.isFinite(value.now)) return value;
  } catch { /* Use the live RPC. */ }
}

export function useStoreTheme() {
  return useQuery({
    queryKey: [cacheKey],
    queryFn: async (): Promise<Schedule> => {
      const initial = firstSchedule();
      const { data, error } = initial ? {data:initial, error:null} : await supabase.rpc('read_store_theme', {});
      if (error || !data?.mode) throw new Error('读取主题失败');
      const { mode, start, end, now } = data;
      const schedule = { mode, start, end, offset: now - Date.now() };
      try { localStorage.setItem(cacheKey, JSON.stringify(schedule)); } catch { /* private browsing */ }
      return schedule;
    },
    staleTime: 0, refetchInterval: 60000, retry: 1,
  });
}

export function useDaylight() {
  const { data } = useStoreTheme();
  const [day, setDay] = useState(() => {
    try { return isDay(JSON.parse(localStorage.getItem(cacheKey) || 'null'), Date.now()); }
    catch { return false; }
  });
  useEffect(() => {
    if (!data) return;
    let timer: number;
    function tick(schedule: Schedule) {
      clearTimeout(timer);
      const now = Date.now();
      setDay(isDay(schedule, now));
      if (schedule.mode === 'auto') timer = window.setTimeout(() => tick(schedule), 60000 - (now + schedule.offset) % 60000);
    }
    const sync = () => tick(data);
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', sync); };
  }, [data]);
  return day;
}
