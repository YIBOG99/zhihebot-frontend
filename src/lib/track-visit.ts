// 日活埋点：每浏览器生成持久 visitor_id，服务端按上海时区日历日去重。
// 只记录随机访客 ID 和已登录用户 ID，不收集 IP 或设备指纹。
import { supabase } from '@/supabase/client';

const KEY = 'zh_visitor_id';

function getVisitorId(): string {
  try {
    let id = localStorage.getItem(KEY);
    if (!id || !/^[A-Za-z0-9-]{8,64}$/.test(id)) {
      id = (crypto.randomUUID?.() ?? `v${Date.now()}${Math.random().toString(36).slice(2, 10)}`).replace(/[^A-Za-z0-9-]/g, '');
      localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    // 隐私模式等拿不到 localStorage：使用会话内随机 ID，失败不影响页面。
    return `tmp${Date.now()}${Math.floor(Math.random() * 1e6)}`;
  }
}

let initialized = false;

/** 静默上报访问；重复上报由数据库唯一键去重，不阻断页面功能。 */
export function trackVisit(): void {
  if (initialized) return;
  initialized = true;
  const visitorId = getVisitorId();

  let lastDay = '';
  const report = (force = false) => {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
    if (!force && day === lastDay) return;
    lastDay = day;
    void supabase.rpc('stat_track_visit', { _visitor_id: visitorId }).then(({ error }) => {
      if (error) {
        if (lastDay === day) lastDay = '';
        console.warn('[track-visit] report failed:', error.message);
      }
    });
  };

  // Schedule after the first render. The database retains the daily uniqueness check.
  window.setTimeout(() => report(), 250);
  window.addEventListener('pageshow', () => report());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') report();
  });
  supabase.auth.onAuthStateChange((event, session) => {
    if (session && (event === 'INITIAL_SESSION' || event === 'SIGNED_IN')) {
      window.setTimeout(() => report(true), 250);
    }
  });
}
