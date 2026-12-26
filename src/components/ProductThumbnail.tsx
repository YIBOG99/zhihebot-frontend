import { useState } from 'react';
import { productThumbnail, recoverProductCover } from '@/lib/product-cover';

type Props = { source: string; alt: string; className: string; admin?: boolean };

export function ProductThumbnail(props: Props) {
  // Reset the error state even when the editor replaces the image in place.
  return <Thumbnail key={props.source} {...props} />;
}

function Thumbnail({ source, alt, className, admin }: Props) {
  const [failed, setFailed] = useState(false);
  if (failed) return (
    <span role="img" aria-label={alt + '加载失败'} className={className + ' flex items-center justify-center bg-surface-2 text-center text-[11px] text-warning'}>
      图片失效
    </span>
  );
  return <img src={productThumbnail(source)} alt={alt} className={className}
    loading="lazy" decoding="async"
    onError={event => { if (!recoverProductCover(event.currentTarget, source, admin)) setFailed(true); }} />;
}
