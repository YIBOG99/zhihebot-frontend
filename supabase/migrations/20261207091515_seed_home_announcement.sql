insert into public.site_settings(key,value)
values ('announcement',jsonb_build_object(
  'enabled',true,
  'title','智核商城公告',
  'subtitle','欢迎来到智核商城',
  'security_note','仅通过网站公布的官方联系方式处理售后，谨防冒充。',
  'warning_note','下单前请阅读商品说明和售后规则。'
))
on conflict(key) do nothing;
