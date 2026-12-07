import { useState } from 'react';
import { supabase } from '@/supabase/client';

export function ZpayDiagnosticCard() {
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<{ok:boolean;message:string}|null>(null);
  async function check() {
    setBusy(true);setResult(null);
    try {
      const {data}=await supabase.auth.getSession();
      if(!data.session) throw new Error('请重新登录管理员账号');
      const response=await fetch('/api/zpay/admin/check',{method:'POST',headers:{Authorization:'Bearer '+data.session.access_token},cache:'no-store'});
      if(response.status===403) throw new Error('管理员权限校验失败，请重新登录');
      if(!response.ok) throw new Error('检测接口暂不可用，请确认最新部署已生效');
      const r=await response.json();
      const reasons:Record<string,string>={KEY_NOT_CONFIGURED:'Worker 未读取到商户密钥',GATEWAY_REJECTED:'ZPAY 未确认商户鉴权，请检查商户配置',GATEWAY_UNREACHABLE:'ZPAY 网关暂不可访问或响应异常'};
      setResult({ok:r.ok===true,message:r.ok===true?'商户鉴权成功，余额查询接口正常。尚未验证各渠道下单。':reasons[String(r.reason)]||'检测失败'});
    }catch(e){setResult({ok:false,message:e instanceof Error?e.message:'检测失败'});}
    finally{setBusy(false);}
  }
  return <section className="rounded-xl border border-primary/25 bg-card p-5 space-y-3">
    <h2 className="text-base font-semibold text-foreground">ZPAY · 新支付通道联调</h2>
    <p className="text-sm text-muted-foreground">支付宝 1（25824） · 支付宝 2（27251） · 微信支付（27730）</p>
    <p className="text-xs text-muted-foreground">正式收款暂未启用。本检测只验证商户鉴权，不创建订单，不扣款，不显示商户密钥或余额。</p>
    <button type="button" onClick={()=>void check()} disabled={busy} className="rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy?'正在检测…':'测试 ZPAY 网关连通性'}</button>
    {result&&<p role="status" className={result.ok?'text-sm text-success':'text-sm text-warning'}>{result.message}</p>}
  </section>;
}
