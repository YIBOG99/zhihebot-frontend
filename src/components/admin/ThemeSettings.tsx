import { useState } from 'react';
import { Sun, Moon, Clock } from 'lucide-react';
import { useStoreTheme } from '@/lib/store-theme';
import { supabase } from '@/supabase/client';

const choices = [
  ['night', '固定夜间', Moon, 'from-indigo-950 to-slate-900'],
  ['day', '固定日间', Sun, 'from-sky-100 to-violet-100 text-indigo-950'],
  ['auto', '自动切换', Clock, 'from-teal-900 to-indigo-950'],
] as const;

export function ThemeSettings() {
  const { data, refetch } = useStoreTheme();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  return <section className="space-y-4 rounded-xl border border-border bg-card p-5">
    <h2 className="font-semibold">商店外观</h2>
    {!data ? <button type="button" onClick={() => void refetch()}>重新读取主题</button> :
      <form key={data.mode + data.start + data.end} className="space-y-4" onSubmit={async event => {
        event.preventDefault();
        if (busy) return;
        const form = event.currentTarget;
        const fields = new FormData(form);
        const _start = String(fields.get('start'));
        const _end = String(fields.get('end'));
        if (_start === _end) return setMessage('请设置不同的开始和结束时间');
        const password = form.elements.namedItem('password') as HTMLInputElement;
        const _password = password.value;
        password.value = '';
        setBusy(true);
        setMessage('');
        try {
          const { data: result, error } = await supabase.rpc('save_store_theme', {
            _mode: String(fields.get('mode')), _start, _end, _password,
          });
          if (error) throw error;
          if (result === 'ok') {
            await refetch();
            setMessage('已保存，已打开的前台页面将在一分钟内同步。');
          } else setMessage(result === 'wait' ? '请稍后再试' : '二级密码错误，请等待 5 秒后重试');
        } catch { setMessage('未能确认保存结果，请刷新后核对。'); }
        finally { setBusy(false); }
      }}>
        <fieldset disabled={busy} className="grid grid-cols-3 gap-2">
          <legend className="mb-3 text-sm text-muted-foreground">当前设置 · {choices.find(([id]) => id === data.mode)?.[1]}</legend>
          {choices.map(([id, label, Icon, style]) => <label key={id} className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-border bg-linear-to-br px-1 py-3 text-xs has-checked:ring-2 has-checked:ring-primary ${style}`}>
            <Icon size={20} />{label}<input type="radio" name="mode" value={id} defaultChecked={data.mode === id} />
          </label>)}
        </fieldset>
        <div className="grid grid-cols-2 gap-3 text-sm">
          {(['start','end'] as const).map(key => <label key={key} className="min-w-0">{key === 'start' ? '日间开始' : '夜间开始'}
            <input className="mt-1 block w-full min-w-0 rounded-lg border border-border bg-input p-2" type="time" name={key} defaultValue={data[key]} required />
          </label>)}
        </div>
        <p className="text-xs text-muted-foreground">仅自动模式使用以上时间，按北京时间每天切换，支持跨午夜。后台保持夜间外观。</p>
        <input type="password" aria-label="二级密码" autoComplete="off" required placeholder="每次保存都需输入二级密码" className="w-full rounded-lg border border-border bg-input p-3 text-sm" name="password" />
        <button disabled={busy} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy ? '验证中…' : '验证并保存外观'}</button>
      </form>}
    <p role="status" className="text-sm">{message}</p>
  </section>;
}
