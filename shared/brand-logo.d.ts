export const defaultLogo: string;
export const defaultFavicon: string;
export const defaultBrowserTitle: string;
export function brandLogoUrl(brand: { logo_url?: string; logo_version?: string }, origin: string): string;
export const brandIconUrl: typeof brandLogoUrl;
export function syncIconLink(link: Pick<Element, 'getAttribute' | 'setAttribute' | 'removeAttribute'>, icon: string): void;
