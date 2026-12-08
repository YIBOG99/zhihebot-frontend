type PaymentState = {
  status: string;
  payment_status?: string | null;
  paid_at?: string | null;
  confirmed_at?: string | null;
  closed_from_status?: string | null;
};

export function isDelivered(order: PaymentState) {
  return order.status === 'completed' ||
    (order.status === 'closed' && order.closed_from_status === 'completed');
}

export function isPaymentConfirmed(order: PaymentState) {
  return order.payment_status === 'confirmed' || Boolean(order.paid_at || order.confirmed_at) ||
    order.status === 'paid_pending_delivery' || isDelivered(order);
}

export function isAwaitingPayment(order: PaymentState) {
  return (order.status === 'pending_payment' || order.status === 'pay_processing') && !isPaymentConfirmed(order);
}

export function orderStatusLabel(order: PaymentState) {
  if (order.status === 'closed') return '已关闭';
  if (isDelivered(order)) return '已交付';
  if (isPaymentConfirmed(order)) return '已收款，待交付';
  return order.status === 'pay_processing' ? '支付核实中' : '待付款';
}


export type OrderCloseReason = 'customer_cancel' | 'timeout_auto' | 'manual_admin' | 'admin_manual';

export function orderCloseReasonLabel(reason?: string | null): string {
  switch (reason) {
    case 'customer_cancel': return '客户主动取消';
    case 'timeout_auto': return '超时未支付，自动关闭';
    case 'manual_admin':
    case 'admin_manual': return '管理员手动关闭';
    default: return '订单已关闭';
  }
}

export function customerCanCancel(order: PaymentState & { payment_method?: string | null }) {
  return order.status === 'pending_payment' && !isPaymentConfirmed(order) && !order.payment_method;
}
