import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Bot, Send, X } from 'lucide-react';
import { scrollToTopNow } from '@/lib/utils';
import { supabase } from '@/supabase/client';

export function StoreHelp() {
  const dialog = useRef<HTMLDialogElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const [showTop,setShowTop] = useState(false);
  const [question,setQuestion] = useState('');
  const [busy,setBusy] = useState(false);
  const [messages,setMessages] = useState<{question:string;answer:string}[]>([]);
  useEffect(()=>{
    function update(){setShowTop(window.scrollY > Math.min(500,window.innerHeight/2));}
    update(); window.addEventListener('scroll',update,{passive:true});
    return ()=>window.removeEventListener('scroll',update);
  },[]);
  useEffect(()=>{if(dialog.current?.open)end.current?.scrollIntoView({block:'nearest'});},[messages,busy]);
  async function send(event:React.FormEvent){
    event.preventDefault();
    const text=question.trim();
    if(!text || busy)return;
    setBusy(true);setQuestion('');
    setMessages(prev=>[...prev,{question:text,answer:''}]);
    let answer='连接失败，请稍后重试。';
    try{
      const {data:{session}}=await supabase.auth.getSession();
      const response=await fetch('/api/zpay/assistant',{method:'POST',headers:{'Content-Type':'application/json',...(session?{Authorization:'Bearer '+session.access_token}:{})},body:JSON.stringify({question:text})});
      const data=await response.json();
      answer=response.ok?data.answer:data.message || answer;
    }catch { /* Show the connection error in the conversation. */ }
    finally{setMessages(prev=>[...prev.slice(0,-1),{question:text,answer}]);setBusy(false);}
  }
  return <>
    <aside className="store-help-tools">
      <button onClick={()=>dialog.current?.showModal()}><Bot size={18}/>在线咨询</button>
      {showTop && <button aria-label="回到顶部" onClick={scrollToTopNow}><ArrowUp size={19}/></button>}
    </aside>
    <dialog ref={dialog} className="store-chat" aria-labelledby="store-chat-title">
      <header><strong id="store-chat-title">AI 在线咨询</strong><button aria-label="关闭咨询" onClick={()=>dialog.current?.close()}><X size={19}/></button></header>
      <div className="store-chat-log" role="log">
        <p>想了解商品、购买流程或售后？可以直接问我。请勿发送密码或卡密。</p>
        {messages.map((m,i)=><div key={i}><p className="store-question">{m.question}</p><p>{m.answer || '正在查询商店资料…'}</p></div>)}<div ref={end}/>
      </div>
      <form onSubmit={send}><input aria-label="咨询问题" placeholder="输入你的问题" value={question} maxLength={600} onChange={e=>setQuestion(e.target.value)}/><button aria-label="发送问题" disabled={busy||!question.trim()}><Send size={18}/></button></form>
      <a href="#store-support" onClick={()=>dialog.current?.close()}>联系人工客服</a>
    </dialog>
  </>;
}
