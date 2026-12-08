import { useState } from 'react';

export function QuantityInput({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  return <input aria-label="购买数量" type="text" inputMode="numeric" pattern="[0-9]*"
    className="w-20 min-w-0 bg-transparent text-center text-base font-semibold"
    value={editing ?? value} onFocus={e => e.target.select()}
    onChange={e => {
      const raw = e.target.value;
      if (!/^\d*$/.test(raw) || Number(raw) > 2147483647) return;
      setEditing(raw);
      onChange(Math.max(1, Number(raw)));
    }} onBlur={() => setEditing(null)} />;
}
