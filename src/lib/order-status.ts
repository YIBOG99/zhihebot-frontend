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
