// 商品图片输入控件：外链填写 + 本地选图上传（必须 ArrayBuffer，见 meoo-cloud storage 规范）
import { useRef, useState } from 'react';
import { ImagePlus, Loader2, Link2 } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/supabase/client';
import { PRODUCT_IMAGE_BUCKET_NAME } from '@/lib/queries';
import { ProductThumbnail } from '@/components/ProductThumbnail';

const MAX_BYTES = 5 * 1024 * 1024;

interface Props {
  value: string;
  onChange: (url: string) => void;
  purpose?: 'product' | 'cover' | 'announcement' | 'qr' | 'brand';
  onUploadingChange?: (loading: boolean) => void;
}

async function optimizeImage(source: Blob, maxSide: number): Promise<Blob> {
  const bitmap = await createImageBitmap(source);
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('暂时无法处理图片');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('图片压缩失败')), 'image/webp', 0.88);
    });
  } finally {
    bitmap.close();
  }
}

export function ImageUploadField({ value, onChange, purpose = 'product', onUploadingChange }: Props) {
  const product = purpose === 'product' || purpose === 'cover';
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  function pickFile() {
    if (!uploading) inputRef.current?.click();
  }

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ''; // 允许连续选同一文件
    if (!file) return;
    if (!(product ? file.type.startsWith('image/') : ['image/png','image/jpeg','image/webp','image/gif'].includes(file.type))) { toast.error('只能选择图片文件'); return; }
    if (file.size > MAX_BYTES) { toast.error(`图片过大（${(file.size / 1024 / 1024).toFixed(1)} MB），上限 5 MB`); return; }

    function setPending(pending: boolean) {
      setUploading(pending);
      onUploadingChange?.(pending);
    }
    setPending(true);
    void (async () => {
      try {
        let image: Blob = purpose === 'brand' ? await optimizeImage(file, 256) : file;
        if (purpose === 'cover' && file.size > 200_000 && ['image/png', 'image/jpeg'].includes(file.type)) {
          const preview = await optimizeImage(file, 1600).catch(() => file);
          if (preview.type === 'image/webp' && preview.size < file.size) image = preview;
        }
        const filenameExtension = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
        const ext = image !== file ? (image.type === 'image/webp' ? 'webp' : 'png') : filenameExtension;
        const stem = `${product || purpose === 'brand' ? 'products' : 'announcement'}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        let path = `${stem}.${ext}`;
        if (purpose === 'cover' && image.size > 80_000 && ['image/png', 'image/jpeg', 'image/webp'].includes(image.type)) {
          // A browser without WebP encoding support may return PNG. Use the
          // actual MIME type and leave the full upload usable if resizing fails.
          const thumb = await optimizeImage(image, 320).catch(() => null);
          if (thumb && thumb.size < image.size && ['image/webp', 'image/png'].includes(thumb.type)) {
            const format = thumb.type === 'image/webp' ? 'webp' : 'png';
            const result = await supabase.storage.from(PRODUCT_IMAGE_BUCKET_NAME)
              .upload(`${stem}-320.${format}`, await thumb.arrayBuffer(), { contentType: thumb.type, cacheControl: '31536000', upsert: false })
              .catch(() => null);
            if (result?.data) path = `${stem}-cover-${format}.${ext}`;
          }
        }
        const { data, error } = await supabase.storage
          .from(PRODUCT_IMAGE_BUCKET_NAME)
          .upload(path, await image.arrayBuffer(), { contentType: image.type, upsert: false,
            ...(purpose === 'brand' || purpose === 'cover' ? { cacheControl: '31536000' } : {}) });
        if (error) throw error;
        const { data: pub } = supabase.storage.from(PRODUCT_IMAGE_BUCKET_NAME).getPublicUrl(data.path);
        onChange(pub.publicUrl);
        toast.success('图片已上传');
      } catch (err) {
        toast.error(`上传失败：${err instanceof Error ? err.message : '未知错误'}`);
      } finally {
        setPending(false);
      }
    })();
  }

  return (
    <div className="space-y-2">
      <div className="flex items-start gap-3">
        {/* 预览 */}
        <button type="button" onClick={pickFile} disabled={uploading}
          className="group relative h-[76px] w-[114px] shrink-0 overflow-hidden rounded-xl border border-border bg-input transition-colors hover:border-primary/60">
          {value && purpose === 'cover' ? (
            <ProductThumbnail admin source={value} alt="商品封面预览" className="h-full w-full object-contain" />
          ) : value ? (
            <img src={value} alt={purpose === 'qr' ? '二维码预览' : '图片预览'} className={`h-full w-full ${product ? 'object-cover' : 'object-contain'}`}
              onError={(e) => { (e.currentTarget as HTMLImageElement).style.opacity = '0.25'; }} />
          ) : (
            <span className="flex h-full w-full flex-col items-center justify-center gap-1 text-muted-foreground group-hover:text-primary transition-colors">
              <ImagePlus size={16} />
              <span className="text-[10px]">选图上传</span>
            </span>
          )}
          {uploading && (
            <span className="absolute inset-0 flex items-center justify-center bg-background/70">
              <Loader2 size={18} className="animate-spin text-primary" />
            </span>
          )}
        </button>

        {/* URL 输入 */}
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="relative">
            <Link2 size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input value={value} onChange={(e) => onChange(e.target.value)} placeholder="或直接粘贴图片链接 https://…"
              className="w-full rounded-lg border border-border bg-input py-2 pl-8 pr-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none" />
          </div>
          <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
            <button type="button" onClick={pickFile} disabled={uploading} className="text-primary hover:underline disabled:opacity-50">
              {uploading ? '上传中…' : '本地上传'}
            </button>
            {value && (
              <button type="button" onClick={() => onChange('')} className="hover:text-danger transition-colors">清除图片</button>
            )}
            <span>支持 JPG/PNG，≤ 5 MB</span>
          </div>
        </div>
      </div>
      <input ref={inputRef} type="file" accept={product ? 'image/*' : 'image/png,image/jpeg,image/webp,image/gif'} onChange={onFile} className="hidden" />
    </div>
  );
}
