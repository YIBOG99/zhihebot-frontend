-- The Worker checks buyer credentials and device restrictions before opening a QR order.
grant execute on function public.worker_open_wechat_backup(text, uuid, text) to service_role;

update public.site_settings
set value = jsonb_set(value, '{wechat_backup}', '{"enabled":true,"rate":0}'::jsonb),
    updated_at = now()
where key = 'checkout_channels'
  and exists (
    select 1 from public.site_settings as payment
    where payment.key = 'payment'
      and payment.value->'wechat_backup'->>'qr_url' ~ '^https://[^[:space:]]+$'
  );
