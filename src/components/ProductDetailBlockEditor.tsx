import { ArrowDown, ArrowUp, ImagePlus, Plus, Trash2 } from 'lucide-react';
import { ImageUploadField } from '@/components/ImageUploadField';
import { getWebUrl } from '@/lib/channel-launch';
import type { ProductDetailDraftBlock } from '@/lib/types';

interface Props {
  label: string;
  blocks: ProductDetailDraftBlock[];
  uploading: Record<string, boolean>;
  onChange: (update: (blocks: ProductDetailDraftBlock[]) => ProductDetailDraftBlock[]) => void;
  onUploadingChange: (id: string, pending: boolean) => void;
}

const actionClass = 'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-border px-2.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-40';

export function ProductDetailBlockEditor({ label, blocks, uploading, onChange, onUploadingChange }: Props) {
  function add(kind: ProductDetailDraftBlock['kind']) {
    const id = crypto.randomUUID();
    onChange(current => [...current, { id, kind, value: '' }]);
  }

  function updateBlock(id: string, value: string) {
    onChange(current => current.map(block => block.id === id ? { ...block, value } : block));
  }

  function move(index: number, step: number) {
    onChange(current => {
      const next = current.slice();
      [next[index], next[index + step]] = [next[index + step], next[index]];
      return next;
    });
  }

  return <div className="space-y-2">
    <ol aria-label={label + '图文内容'} className="space-y-2">
      {blocks.map((block, index) => {
        const type = block.kind === 'image' ? '图片' : '文字';
        const name = `${label}第 ${index + 1} 块${type}`;
        return <li key={block.id} className="min-w-0 space-y-2 rounded-xl border border-border bg-card/70 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-semibold text-muted-foreground" htmlFor={block.kind === 'text' ? block.id : undefined}>
              {index + 1}. {type}
            </label>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" aria-label={`上移${name}`} className={actionClass} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={14} /></button>
              <button type="button" aria-label={`下移${name}`} className={actionClass} disabled={index === blocks.length - 1} onClick={() => move(index, 1)}><ArrowDown size={14} /></button>
              <button type="button" aria-label={`删除${name}`} className={actionClass} disabled={Boolean(uploading[block.id])}
                onClick={() => onChange(current => current.filter(item => item.id !== block.id))}><Trash2 size={14} /></button>
            </div>
          </div>
          {block.kind === 'text' ? <textarea id={block.id} aria-label={name} rows={3} value={block.value}
            onChange={event => updateBlock(block.id, event.target.value)} placeholder="输入说明文字，可换行"
            className="w-full resize-y rounded-xl border border-border bg-input px-3 py-2 text-sm text-foreground" />
            : <>
              <ImageUploadField value={block.value} onChange={url => updateBlock(block.id, url)}
                onUploadingChange={pending => onUploadingChange(block.id, pending)} />
              {block.value.trim() && !getWebUrl(block.value) && <p className="text-xs text-danger">请输入有效的 HTTP 或 HTTPS 图片链接。</p>}
            </>}
        </li>;
      })}
    </ol>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={actionClass} onClick={() => add('text')}><Plus size={14} /> 添加文字</button>
      <button type="button" className={actionClass} onClick={() => add('image')}><ImagePlus size={14} /> 添加图片</button>
    </div>
  </div>;
}
