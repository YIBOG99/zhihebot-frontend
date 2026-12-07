import { getWebUrl } from './channel-launch';
import type { Product, ProductDetailBlock, ProductDetailDraftBlock, ProductDetailImages, ProductImageSection } from './types';

export const productDetailSections = [
  ['tips', '商品详情'],
  ['risk', '使用说明'],
  ['official', '风险提示'],
  ['support', '售后说明'],
] as const;

type DetailSource = Partial<Pick<Product, 'detail_images' | 'tips_body' | 'risk_body' | 'official_body' | 'support_body'>>;

export function readProductDetailBlocks(product: DetailSource, section: ProductImageSection): ProductDetailBlock[] {
  const stored = product.detail_images?.blocks?.[section];
  if (Array.isArray(stored)) return stored.filter(block =>
    (block?.kind === 'text' || block?.kind === 'image') && typeof block.value === 'string');

  const blocks: ProductDetailBlock[] = [];
  const body = product[`${section}_body`];
  const image = product.detail_images?.[section];
  if (typeof body === 'string' && body.trim()) blocks.push({ kind: 'text', value: body });
  if (typeof image === 'string' && image.trim()) blocks.push({ kind: 'image', value: image });
  return blocks;
}

export function draftProductDetailBlocks(product: DetailSource): Record<ProductImageSection, ProductDetailDraftBlock[]> {
  return Object.fromEntries(productDetailSections.map(([section]) => [
    section, readProductDetailBlocks(product, section).map((block, index) => ({ ...block, id: `${section}-${index}` })),
  ])) as Record<ProductImageSection, ProductDetailDraftBlock[]>;
}

export function encodeProductDetailBlocks(draft: Record<ProductImageSection, ProductDetailDraftBlock[]>) {
  const blocks: NonNullable<ProductDetailImages['blocks']> = {};
  const images: ProductDetailImages = { blocks };
  const bodies: Partial<Record<`${ProductImageSection}_body`, string | null>> = {};
  for (const [section] of productDetailSections) {
    const items = draft[section].flatMap<ProductDetailBlock>(({ kind, value }) => {
      const content = kind === 'image' ? getWebUrl(value) : value.trim();
      return content ? [{ kind, value: content }] : [];
    });
    blocks[section] = items;
    // Keep a basic text/image preview for storefront tabs still running an older bundle.
    const image = items.find(item => item.kind === 'image');
    if (image) images[section] = image.value;
    bodies[`${section}_body`] = items.find(item => item.kind === 'text')?.value ?? null;
  }
  return { detail_images: images, ...bodies };
}
