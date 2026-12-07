import type { AnnouncementLink } from './types';

const fixedContacts: AnnouncementLink[] = [
  { action: 'wechat', label: '微信客服', description: '订单咨询 · 售后服务', icon: 'chat', url: '' },
  { action: 'qq_group', label: 'QQ 通知交流群', description: '补货通知 · 使用答疑', icon: 'qq', url: '' },
];

export function announcementContacts(links: AnnouncementLink[] = []): AnnouncementLink[] {
  const remaining = [...links];
  const fixed = fixedContacts.map((defaults) => {
    const index = remaining.findIndex((link) => link.action === defaults.action);
    return index === -1 ? { ...defaults } : { ...defaults, ...remaining.splice(index, 1)[0] };
  });
  return [...fixed, ...remaining];
}
