'use client';
import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Plus, PanelLeftClose, PanelLeftOpen, Search, Image as ImageIcon, Globe, BrainCircuit, Paperclip, Code2, ShieldCheck, Sparkles, ChevronDown, X, Download, LogIn, LogOut, UserRound, FileArchive, Trash2, ExternalLink } from 'lucide-react';
import { supabase } from '@/lib/supabase';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8080';
type Msg = { role:'user'|'assistant'; content:string; model?:string };
const models = [{id:'infra',name:'INFRA',desc:'Advanced reasoning',effort:'high'},{id:'verno',name:'VERNO',desc:'Balanced assistant',effort:'medium'},{id:'indra',name:'INDRA',desc:'Fast responses',effort:'low'}] as const;

export default function Home() {
  const [model,setModel] = useState<'infra'|'verno'|'indra'>('verno');
  const [effort,setEffort] = useState('medium');
  const [messages,setMessages] = useState<Msg[]>([]);
  const [prompt,setPrompt] = useState('');
  const [busy,setBusy] = useState(false);
  const [sidebar,setSidebar] = useState(true);
  const [web,setWeb] = useState(false);
  const [deep,setDeep] = useState(false);
  const [files,setFiles] = useState<any[]>([]);
  const [modal,setModal] = useState<'image'|'remove'|'security'|'preview'|'auth'|null>(null);
  const [toolInput,setToolInput] = useState('');
  const [toolResult,setToolResult] = useState<any>(null);
  const [user,setUser] = useState<any>(null);
  const [authEmail,setAuthEmail] = useState('');
  const [authPassword,setAuthPassword] = useState('');
  const [authMode,setAuthMode] = useState<'login'|'signup'>('login');
  const [toast,setToast] = useState('');
  const [history,setHistory] = useState<Msg[][]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(()=>{ if(!supabase) return; supabase.auth.getUser().then(({data})=>setUser(data.user)); const {data}=supabase.auth.onAuthStateChange((_e,s)=>setUser(s?.user||null)); return ()=>data.subscription.unsubscribe(); },[]);
  useEffect(()=>{ bottomRef.current?.scrollIntoView({behavior:'smooth'}); },[messages,busy]);
  function notify(s:string){ setToast(s); window.setTimeout(()=>setToast(''),2800); }
  async function send(text=prompt) {
    if(!text.trim() || busy) return;
    const next=[...messages,{role:'user' as const,content:text}];
    setMessages(next); setPrompt(''); setBusy(true);
    try {
      const r=await fetch(`${API}/api/chat`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({message:text,model,effort:deep?'maximum':effort,webSearch:web,history:messages.slice(-20)})});
      const data=await r.json(); if(!r.ok) throw new Error(data.error||'Request failed');
      setMessages([...next,{role:'assistant',content:data.answer,model:data.model}]);
    } catch(e:any){ setMessages([...next,{role:'assistant',content:`Tidak dapat menghubungi TUNDRA API: ${e.message}. Periksa konfigurasi backend dan API key.`}]); }
    finally{setBusy(false);}
  }
  async function upload(list:FileList|null) {
    if(!list?.length) return;
    const fd=new FormData(); Array.from(list).forEach(f=>fd.append('files',f));
    try { const r=await fetch(`${API}/api/files/upload`,{method:'POST',body:fd}); const d=await r.json(); if(!r.ok) throw new Error(d.error); setFiles(v=>[...v,...(d.files||[])]); notify(`${list.length} file berhasil diproses`); }
    catch(e:any){notify(e.message||'Upload gagal');}
  }
  async function runTool() {
    setToolResult(null);
    try {
      if(modal==='security') { const r=await fetch(`${API}/api/security/check-url`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({url:toolInput})}); const d=await r.json(); if(!r.ok) throw new Error(d.error); setToolResult(d); }
      if(modal==='image') { const r=await fetch(`${API}/api/images/generate`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({prompt:toolInput})}); const d=await r.json(); if(!r.ok) throw new Error(d.error); setToolResult(d); }
      if(modal==='remove') { const f=fileRef.current?.files?.[0]; if(!f) throw new Error('Pilih gambar terlebih dahulu'); const fd=new FormData(); fd.append('image',f); const r=await fetch(`${API}/api/images/remove-background`,{method:'POST',body:fd}); if(!r.ok) throw new Error((await r.json()).error); const blob=await r.blob(); setToolResult({image:URL.createObjectURL(blob)}); }
    } catch(e:any){setToolResult({error:e.message});}
  }
  async function authAction(){ if(!supabase){notify('Isi konfigurasi Supabase terlebih dahulu');return;} const fn=authMode==='login'?supabase.auth.signInWithPassword({email:authEmail,password:authPassword}):supabase.auth.signUp({email:authEmail,password:authPassword}); const {error}=await fn; if(error) notify(error.message); else {setModal(null);notify(authMode==='login'?'Berhasil masuk':'Periksa email untuk konfirmasi');} }
  async function google(){ if(!supabase){notify('Isi konfigurasi Supabase terlebih dahulu');return;} const {error}=await supabase.auth.signInWithOAuth({provider:'google',options:{redirectTo:window.location.origin}}); if(error) notify(error.message); }
  async function downloadZip() {
    const code=messages.filter(m=>m.role==='assistant').at(-1)?.content || '';
    const match=code.match(/```(?:\w+)?\s*([\s\S]*?)```/);
    if(!match){notify('Belum ada code block pada jawaban terakhir');return;}
    const r=await fetch(`${API}/api/files/zip`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({files:[{path:'generated-code.txt',content:match[1]}]})});
    if(!r.ok){notify('ZIP gagal dibuat');return;} const blob=await r.blob(); const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='tundra-generated-code.zip';a.click();URL.revokeObjectURL(a.href);
  }
  const active=models.find(m=>m.id===model)!;

  return <main className="app-shell">
    <aside className={`sidebar ${sidebar?'':'closed'}`}>
      <div className="brand"><div className="brand-mark"><Sparkles size={19}/></div><span>TUNDRA<span className="brand-light"> AI</span></span><button className="icon-btn collapse" onClick={()=>setSidebar(false)} aria-label="Close sidebar"><PanelLeftClose size={18}/></button></div>
      <button className="new-chat" onClick={()=>{setMessages([]);setFiles([]);}}><Plus size={17}/> New chat</button>
      <div className="side-label">WORKSPACE</div>
      <button className="side-item active"><Search size={17}/> Explore</button>
      <button className="side-item" onClick={()=>setModal('image')}><ImageIcon size={17}/> Image studio</button>
      <button className="side-item" onClick={()=>setModal('security')}><ShieldCheck size={17}/> Link security</button>
      <div className="side-label recent-label">RECENT</div>
      {history.map((h,i)=><button className="history-item" key={i} onClick={()=>setMessages(h)}>{h.find(x=>x.role==='user')?.content.slice(0,28)||'Conversation'}</button>)}
      <div className="side-bottom">
        <div className="plan-card"><div className="plan-icon"><Sparkles size={16}/></div><div><b>TUNDRA workspace</b><small>Multi-model intelligence</small></div></div>
        {user?<button className="profile" onClick={()=>supabase?.auth.signOut()}><div className="avatar">{(user.email||'U')[0].toUpperCase()}</div><span>{user.email}</span><LogOut size={16}/></button>:<button className="profile" onClick={()=>setModal('auth')}><div className="avatar"><UserRound size={16}/></div><span>Guest workspace</span><LogIn size={16}/></button>}
      </div>
    </aside>
    <section className="main-panel">
      <header className="topbar">
        <div className="top-left">{!sidebar&&<button className="icon-btn" onClick={()=>setSidebar(true)}><PanelLeftOpen size={18}/></button>}<div className="model-select"><select value={model} onChange={e=>{const v=e.target.value as any;setModel(v);setEffort(models.find(x=>x.id===v)!.effort);}}>{models.map(m=><option key={m.id} value={m.id}>{m.name} · {m.desc}</option>)}</select><ChevronDown size={14}/></div><span className="status-dot"/></div>
        <div className="top-actions"><button className="top-link" onClick={()=>setModal('preview')}>Web preview</button>{user?<button className="login-btn" onClick={()=>supabase?.auth.signOut()}>Sign out</button>:<button className="login-btn" onClick={()=>setModal('auth')}>Log in</button>}</div>
      </header>
      <div className="chat-scroll">
        {messages.length===0?<div className="welcome"><div className="welcome-symbol"><Sparkles size={26}/></div><div className="eyebrow">TUNDRA AI WORKSPACE</div><h1>What can I help you<br/><span>create today?</span></h1><p>Think deeper. Build faster. Explore further.</p><div className="suggestions">
          <button onClick={()=>{setModal('image');setToolInput('A cinematic landscape of snowy mountains at sunrise');}}><ImageIcon/><b>Generate an image</b><small>Turn ideas into visuals</small></button>
          <button onClick={()=>{setWeb(true);setPrompt('Research the latest developments in artificial intelligence');}}><Globe/><b>Search the web</b><small>Find current information</small></button>
          <button onClick={()=>{setDeep(true);setPrompt('Help me solve this complex problem step by step: ');}}><BrainCircuit/><b>Deep thinking</b><small>Reason through hard tasks</small></button>
          <button onClick={()=>setModal('security')}><ShieldCheck/><b>Check a link</b><small>Inspect URL reputation</small></button>
        </div></div>:<div className="messages">{messages.map((m,i)=><article className={`message ${m.role}`} key={i}><div className="message-avatar">{m.role==='assistant'?<Sparkles size={16}/>:<UserRound size={16}/>}</div><div className="message-body"><div className="message-name">{m.role==='assistant'?'TUNDRA AI': 'You'} {m.model&&<span>{m.model.toUpperCase()}</span>}</div><div className="message-content">{m.content.split(/(```[\s\S]*?```)/g).map((part,j)=>part.startsWith('```')?<pre key={j}><code>{part.replace(/^```[^\n]*\n?/,'').replace(/```$/,'')}</code></pre>:<p key={j}>{part}</p>)}</div></div></article>)}{busy&&<article className="message assistant"><div className="message-avatar"><Sparkles size={16}/></div><div className="typing"><i/><i/><i/> Thinking with {active.name}</div></article>}<div ref={bottomRef}/></div>}
      </div>
      <div className="composer-wrap">
        {files.length>0&&<div className="file-chips">{files.map((f,i)=><span key={i}><FileArchive size={13}/>{f.name}<button onClick={()=>setFiles(v=>v.filter((_,j)=>j!==i))}><X size={12}/></button></span>)}</div>}
        <div className="composer">
          <textarea value={prompt} onChange={e=>setPrompt(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();send();}}} placeholder={`Message ${active.name}...`} rows={2}/>
          <div className="composer-bottom"><div className="tools">
            <button className="tool-btn" onClick={()=>fileRef.current?.click()} title="Attach files"><Paperclip size={17}/></button><input ref={fileRef} hidden type="file" multiple onChange={e=>upload(e.target.files)}/><input ref={folderRef} hidden type="file" multiple {...({webkitdirectory:''} as any)} onChange={e=>upload(e.target.files)}/>
            <button className="tool-btn" onClick={()=>folderRef.current?.click()} title="Upload folder"><FileArchive size={17}/></button>
            <button className={`tool-btn ${web?'selected':''}`} onClick={()=>setWeb(!web)} title="Web search"><Globe size={17}/></button>
            <button className={`tool-btn ${deep?'selected':''}`} onClick={()=>setDeep(!deep)} title="Deep thinking"><BrainCircuit size={17}/></button>
            <button className="tool-btn" onClick={()=>setModal('image')} title="Generate image"><ImageIcon size={17}/></button>
            <button className="tool-btn" onClick={()=>setModal('remove')} title="Remove background"><Trash2 size={17}/></button>
            <button className="tool-btn" onClick={()=>setModal('security')} title="Check phishing"><ShieldCheck size={17}/></button>
            <select className="effort-select" value={effort} onChange={e=>setEffort(e.target.value)}><option value="low">Low effort</option><option value="medium">Medium effort</option><option value="high">High effort</option><option value="maximum">Max effort</option></select>
          </div><button className="send-btn" disabled={!prompt.trim()||busy} onClick={()=>send()}><ArrowUp size={19}/></button></div>
        </div><div className="disclaimer">TUNDRA AI can make mistakes. Verify important information.</div>
      </div>
    </section>
    {modal&&<div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget){setModal(null);setToolResult(null);}}}><div className="modal">
      <div className="modal-head"><div><b>{modal==='image'?'Image generation':modal==='remove'?'Background remover':modal==='security'?'Link security':modal==='preview'?'Web preview':'Your TUNDRA account'}</b><small>{modal==='security'?'Check a URL against Google Safe Browsing':modal==='preview'?'Preview a public website in a sandboxed frame':'TUNDRA AI tools'}</small></div><button className="icon-btn" onClick={()=>{setModal(null);setToolResult(null);}}><X size={18}/></button></div>
      {modal==='auth'?<div className="modal-content"><div className="auth-tabs"><button className={authMode==='login'?'chosen':''} onClick={()=>setAuthMode('login')}>Log in</button><button className={authMode==='signup'?'chosen':''} onClick={()=>setAuthMode('signup')}>Create account</button></div><input placeholder="Email address" value={authEmail} onChange={e=>setAuthEmail(e.target.value)}/><input placeholder="Password" type="password" value={authPassword} onChange={e=>setAuthPassword(e.target.value)}/><button className="primary-action" onClick={authAction}>{authMode==='login'?'Log in':'Create account'}</button><div className="or">OR</div><button className="secondary-action" onClick={google}>Continue with Google</button></div>
      :modal==='preview'?<div className="modal-content"><input placeholder="https://example.com" value={toolInput} onChange={e=>setToolInput(e.target.value)}/><p className="helper">Some websites block embedding. Only preview sites you trust.</p><button className="primary-action" onClick={()=>setToolResult({preview:true})}>Load preview</button>{toolResult?.preview&&<iframe className="preview-frame" sandbox="allow-scripts allow-forms allow-same-origin" src={toolInput.startsWith('https://')||toolInput.startsWith('http://')?toolInput:undefined} title="Website preview"/>}</div>
      :<div className="modal-content">{modal==='remove'?<input type="file" accept="image/*" ref={fileRef}/>:<input placeholder={modal==='image'?'Describe the image you want to create':'Paste URL to check'} value={toolInput} onChange={e=>setToolInput(e.target.value)}/>}<button className="primary-action" onClick={runTool}>{modal==='image'?'Generate image':modal==='remove'?'Remove background':'Check URL'}</button>{toolResult&&<div className="tool-result">{toolResult.error?<p className="error">{toolResult.error}</p>:toolResult.image?<img src={toolResult.image} alt="Tool output"/>:toolResult.verdict?<><b className={toolResult.safe?'safe':'unsafe'}>{toolResult.safe?'No known threat detected':'Potential threat detected'}</b><p>{toolResult.note}</p></>:null}</div>}</div>}
    </div></div>}
    {toast&&<div className="toast">{toast}</div>}
  </main>;
}
