-- Restore the hosted channel while retaining its merchant-configured fee.
update public.site_settings
set value = (value - 'wechat_backup') || jsonb_build_object(
  'wechat', coalesce(value->'wechat', '{}'::jsonb) || '{"enabled":true}'::jsonb
), updated_at = now()
where key = 'checkout_channels';

-- Existing backup orders remain available to staff for manual reconciliation.
revoke execute on function public.worker_open_wechat_backup(text,uuid,text) from service_role;
