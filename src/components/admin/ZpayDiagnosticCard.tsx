import { useEffect, useState } from 'react';
import { supabase } from '@/supabase/client';

export function ZpayDiagnosticCard() {
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState<'loading'|'enabled'|'disabled'|'unavailable'>('loading');
  useEffect(()=>{
    const controller=new AbortController();
    fetch('/api/zpay/channels',{cache:'no-store',signal:controller.signal})
      .then(async response=>{
        if(!response.ok) throw new Error('PAYMENT_STATUS_UNAVAILABLE');
        const body=await response.json();
        if(typeof body.enabled!=='boolean') throw new Error('PAYMENT_STATUS_INVALID');
        if(!controller.signal.aborted) setStatus(body.enabled?'enabled':'disabled');
      })
      .catch(()=>{if(!controller.signal.aborted) setStatus('unavailable');});
    return ()=>controller.abort();
  },[]);
  const [result,setResult]=useState<{ok:boolean;message:string}|null>(null);
  async function check() {
    setBusy(true);setResult(null);
    try {
      const {data}=await supabase.auth.getSession();
      if(!data.session) throw new Error('请重新登录管理员账号');
      const response=await fetch('/api/zpay/admin/check',{method:'POST',headers:{Authorization:'Bearer '+data.session.access_token},cache:'no-store'});
      const r=await response.json().catch(()=>null);
      if(!response.ok){
        const errors:Record<string,string>={
          AUTH_REQUIRED:'未收到管理员登录凭证',
          SESSION_REJECTED:'登录会话未通过服务端验证，请重新登录',
          AUTH_SERVICE_ERROR:'Supabase 身份验证服务返回异常',
          ROLE_SERVICE_ERROR:'Supabase 管理员角色查询接口异常',
          AUTH_SERVICE_UNREACHABLE:'Worker 无法连接 Supabase 身份验证或角色服务',
          ROLE_DENIED:'服务端确认当前账号无管理员权限',
          ORIGIN_REJECTED:'请求来源校验未通过',
          FORBIDDEN:'旧版服务端拒绝请求，请核对部署版本'
        };
        const code=typeof r?.error==='string'?r.error:'HTTP_'+response.status;
        throw new Error((errors[code]||'检测接口暂不可用')+'（'+code+'）');
      }
      if(!r||typeof r.ok!=='boolean') throw new Error('检测接口响应格式异常');
      const reasons:Record<string,string>={KEY_NOT_CONFIGURED:'Worker 未读取到商户密钥',GATEWAY_REJECTED:'ZPAY 未确认商户鉴权，请检查商户配置',GATEWAY_UNREACHABLE:'ZPAY 网关暂不可访问或响应异常',GATEWAY_TIMEOUT:'ZPAY 网关请求超时',GATEWAY_NETWORK_ERROR:'Worker 无法建立 ZPAY 网络连接',GATEWAY_REDIRECT:'ZPAY 返回重定向，已阻止密钥转发',GATEWAY_INVALID_RESPONSE:'ZPAY 返回非预期 JSON 响应'};
      setResult({ok:r.ok===true,message:r.ok===true?'商户鉴权成功，余额查询接口正常。尚未验证各渠道下单。':(reasons[String(r.reason)]||'ZPAY 请求失败')+'（'+String(r.reason||'UNKNOWN')+'）'});
    }catch(e){setResult({ok:false,message:e instanceof Error?e.message:'检测失败'});}
    finally{setBusy(false);}
  }
  return <section className="rounded-xl border border-primary/25 bg-card p-5 space-y-3">
    <h2 className="text-base font-semibold text-foreground">ZPAY 支付设置</h2>
    <p className="text-sm text-muted-foreground">支付宝 1（25824） · 支付宝 2（27251） · 微信支付（27730）</p>
    <p className="text-xs text-muted-foreground">{{loading:'正在读取支付状态…',enabled:'正式收款已开启',disabled:'正式收款尚未开启',unavailable:'暂时无法读取支付状态'}[status]}</p>
    <button type="button" onClick={()=>void check()} disabled={busy} className="rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy?'正在检测…':'测试 ZPAY 网关连通性'}</button>
    {result&&<p role="status" className={result.ok?'text-sm text-success':'text-sm text-warning'}>{result.message}</p>}
  </section>;
}
