import type { AnnouncementConfig } from './types';

interface HomeBootstrap {
  announcement: AnnouncementConfig | null;
  brandName?: string;
  motion: boolean;
}

function readBootstrap(): HomeBootstrap | null {
  const json = document.getElementById('store-home-bootstrap')?.textContent;
  if (!json) return null;
  try { return JSON.parse(json) as HomeBootstrap; } catch { return null; }
}

export const homeBootstrap = readBootstrap();
