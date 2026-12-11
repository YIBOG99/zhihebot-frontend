import { isWechatH5Cashier } from '../../shared/wechat-h5.js';
import { purchaseDevice } from '@/lib/device-fingerprint';
import { useQuery } from '@tanstack/react-query';
import { useAuthSession } from '@/hooks/use-auth-session';
import { supabase } from '@/supabase/client';
import type { CheckoutChannel, CheckoutChannelRules } from '@/lib/types';
import { isPaymentVisible, type ChannelMeta, type PayChannel } from '@/lib/pay-channels';

const CHANNELS = { alipay5: 'alipay5', alipay_backup: 'alipay_backup', alipay: 'alipay1', alipay_qr: 'alipay2', wechat: 'wechat' } as const;
const LOCKED_CHANNELS: Record<string, PayChannel> = {
  alipay5: 'alipay5', alipay_backup: 'alipay_backup', zpay_alipay1: 'alipay', zpay_alipay2: 'alipay_qr', zpay_wechat: 'wechat',
};

export function useZpayEnabled() {
  const { user } = useAuthSession();
  const { data } = useQuery({
    queryKey: ['zpay', 'enabled', user?.id],
    queryFn: async () => {
      const { data } = await supabase.auth.getSession();
      const response = await fetch('/api/zpay/channels', {
        headers: data.session ? { Authorization: `Bearer ${data.session.access_token}` } : undefined,
        cache: 'no-store',
        signal: AbortSignal.timeout(10_000),
      });
      return response.ok && (await response.json()).enabled === true;
    },
    staleTime: 30_000,
  });
  return data === true;
}

export function lockedZpayChannel(method?: string | null) {
  return method ? LOCKED_CHANNELS[method] : undefined;
}

export function checkoutChannels(channels: ChannelMeta[], zpay: boolean) {
  if (!zpay) return channels;
  return channels.filter(({ id }) => id === 'balance' || Object.hasOwn(CHANNELS, id)).map(channel => {
    if (channel.id === 'balance' || (channel.id === 'alipay5' || channel.id === 'alipay_backup')) return channel;
    return {
      ...channel,
      label: channel.id === 'wechat' ? '微信支付' : channel.label,
      badge: '自动核账',
      desc: channel.id === 'wechat' ? '微信网页支付（H5），需服务商开通。到账后自动核账。' : '跳转到支付平台，到账后自动处理订单。',
    };
  });
}

export function availableCheckoutChannels(channels: ChannelMeta[], rules: CheckoutChannelRules | undefined, allowed: string[], zpayEnabled = true) {
  return checkoutChannels(channels, true).filter((channel) =>
    (zpayEnabled || (channel.id === 'alipay5' || channel.id === 'alipay_backup')) && Object.hasOwn(CHANNELS, channel.id) && isPaymentVisible(channel.id, rules) && allowed.includes(channel.id));
}

export function checkoutChannelFee(amount: number, rate: number) {
  const cents = Math.round(amount * 100);
  const basisPoints = Math.round(rate * 100);
  return Math.floor((cents * basisPoints + 5000) / 10000) / 100;
}

export async function checkZpayStatus(providerOrder: string) {
  const { data: { session } } = await supabase.auth.getSession();
  const response = await fetch('/api/zpay/status?out_trade_no=' + encodeURIComponent(providerOrder), {
    headers: session ? { Authorization: 'Bearer ' + session.access_token } : undefined,
    cache: 'no-store', signal: AbortSignal.timeout(22_000),
  });
  if (!response.ok) throw new Error('付款状态暂不可用');
  return await response.json() as { state: string; order?: string };
}

export function checkoutPaymentAttempt(orderNo: string) {
  try { return sessionStorage.getItem('zpay:attempt:' + orderNo); }
  catch { return null; }
}

export async function openZpay(channel: PayChannel, orderNo: string, passwordHash?: string | null, expectedAmount?: number) {
  if (!Object.hasOwn(CHANNELS, channel)) throw new Error('该支付方式暂不可用');
  const { data } = await supabase.auth.getSession();
  const response = await fetch((channel === 'alipay5' || channel === 'alipay_backup') ? '/api/chpay/start' : '/api/zpay/start', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Purchase-Device': await purchaseDevice(),
      ...(data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {}),
    },
    body: JSON.stringify({ orderNo, channel: CHANNELS[channel as keyof typeof CHANNELS], passwordHash, expectedAmount }),
    cache: 'no-store',
    signal: AbortSignal.timeout(channel === 'wechat' ? 35_000 : 18_000),
  }).catch(() => { throw new Error('暂时无法打开收银台，订单已保留，请重试。'); });
  const checkout = await response.json();
  if (!response.ok) {
    if (checkout.error === 'WECHAT_H5_UNAVAILABLE') throw new Error('服务商未提供可用的微信 H5 入口。已扣款请先查单。确认未扣款后，可取消订单并重新下单选择其他方式。');
    if (checkout.error === 'WECHAT_CREATE_REJECTED') throw new Error('服务商未受理微信 H5 付款请求，请联系客服核实通道状态。');
    if (checkout.error === 'ACCESS_BLOCKED') throw new Error('当前设备或账号暂时无法购买，请联系客服。');
    if (checkout.error === 'DEVICE_REQUIRED') throw new Error('请刷新页面后重新发起付款。');
    if (checkout.error === 'QUOTE_CHANGED') throw new Error('该通道金额已更新，请刷新支付选项后重试。');
    if (checkout.error === 'CHANNEL_HIDDEN') throw new Error('该支付方式已停用，请选择其他支付方式。');
    throw new Error(checkout.error === 'PAYMENT_CHANNEL_LOCKED'
      ? '此订单已绑定支付通道，请使用原通道继续支付。'
      : checkout.error === 'ORDER_UNAVAILABLE'
        ? '订单已失效或无法使用此通道，请查单核实。'
        : '支付暂不可用，请稍后重试。');
  }
  const wechat = channel === 'wechat';
  const providerOrder = wechat ? checkout.orderNo : checkout.fields?.out_trade_no;
  const validDestination = wechat
    ? checkout.method === 'GET' && isWechatH5Cashier(checkout.action)
    : checkout.method === 'POST' && checkout.action === ((channel === 'alipay5' || channel === 'alipay_backup') ? 'https://www.chpay.cc/submit.php' : 'https://zpayz.cn/submit.php');
  if (!validDestination || typeof providerOrder !== 'string' || !/^(?:[0-9]{32}|ZH[0-9]{8}[A-Z0-9]{6})$/.test(providerOrder)) {
    throw new Error('未能打开支付平台，请稍后重试。');
  }
  try {
    sessionStorage.setItem('zpay:' + providerOrder, orderNo);
    sessionStorage.setItem('zpay:attempt:' + orderNo, providerOrder);
  } catch { /* Order lookup also works without browser storage. */ }
  if (wechat) {
    window.location.assign(checkout.action);
    return;
  }
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = checkout.action;
  for (const [name, value] of Object.entries(checkout.fields)) {
    if (typeof value !== 'string') continue;
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.append(input);
  }
  document.body.append(form);
  form.submit();
}
