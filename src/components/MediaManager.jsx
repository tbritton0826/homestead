import {useState,useEffect,useRef} from 'react';
import {createPortal} from 'react-dom';
import './TorrentManager.css';
import './MediaManager.css';

export function openManager(library, key, bin=false, after) {
  window.dispatchEvent(new CustomEvent('homestead-manage-video',{detail:{library,key,bin,after}}));
}
const labels={hide:'Remove from library',trash:'Move to recycle bin',delete:'Delete permanently',restore:'Restore',purge:'Delete permanently',retention:'Save retention'};
const size=n=>n>1073741824?(n/1073741824).toFixed(2)+' GB':Math.round(n/1048576)+' MB';

export default function MediaManager({refresh}) {
  const dialog=useRef(null);
  const [view,setView]=useState(null), [items,setItems]=useState([]), [selected,pick]=useState(new Set());
  const [pending,ask]=useState(''), [busy,setBusy]=useState(false), [message,say]=useState('');
  const [query,search]=useState(''),[days,setDays]=useState(0);
  const [removeProvider,provider]=useState(false),[clearHistory,history]=useState(false);
  useEffect(()=>{
    const open=e=>{ if(!dialog.current.open){dialog.current.showModal();load(e.detail);} };
    window.addEventListener('homestead-manage-video',open);
    return ()=>window.removeEventListener('homestead-manage-video',open);
  },[]);
  async function post(body) {
    const r=await fetch('/api/media-management',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await r.json();
    if(!r.ok || !data.ok) throw Error(data.message || 'Request failed.');
    return data;
  }
  async function load(target,note='') {
    setView(target);ask('');pick(new Set());setItems([]);search('');say(note);setBusy(true);
    provider(false);history(false);
    try{
      const data=await post({action:'list',library:target.library,bin:target.bin});
      setDays(data.days);setItems(data.items);
    }catch(e){say(e.message);}
    finally{setBusy(false);}
  }
  const groups=new Map(), chosen=items.filter(i=>selected.has(i.id));
  for(const file of items){
    if(view?.key && file.key!==view.key) continue;
    if(!groups.has(file.key))groups.set(file.key,[]);
    groups.get(file.key).push(file);
  }
  const visible=[...groups.values()].filter(g=>g[0].title.toLowerCase().includes(query.toLowerCase()))
    .sort((a,b)=>a[0].title.localeCompare(b[0].title,undefined,{numeric:true}));
  const whole=chosen.length && groups.get(chosen[0].key)?.length===chosen.length && chosen.every(i=>i.key===chosen[0].key);
  const toggle=rows=>{
    const next=new Set(selected), all=rows.every(r=>next.has(r.id));
    rows.forEach(r=>all?next.delete(r.id):next.add(r.id));pick(next);
  };
  async function apply(){
    setBusy(true);
    try {
      const result=await post({action:pending,confirmed:true,library:view.library,ids:[...selected],days,
        removeProvider:!!whole && removeProvider,clearHistory:!!whole && clearHistory});
      if(pending!=='retention'){
        window.dispatchEvent(new Event('homestead-request-updated'));
        view.after?.();
        await refresh(whole && clearHistory);
      }
      await load({...view,key:null,after:null},result.message);
    } catch(e){say(e.message);ask('');}
    finally{setBusy(false);}
  }
  const permanent=['delete','purge'].includes(pending);
  return createPortal(<dialog ref={dialog} className="torrent-manager media-manager" aria-label="Manage media" onCancel={e=>{if(busy)e.preventDefault()}}>
    <header><h2>{view?.bin?'Recycle bin & hidden files':'Manage media'}</h2>
      <button disabled={busy} onClick={()=>dialog.current.close()}>Close</button></header>
    <div className="tm-body">
      {busy ? <p role="status">Working…</p> : pending ? <section>
        <h3>{labels[pending]}?</h3>
        {pending==='retention'?<p>{days ? 'Permanently delete recycled movies and TV files older than '+days+' days, including existing items.':'Keep recycled files until manually deleted.'}</p>:<>
          <p>{chosen.length} video files · {size(chosen.reduce((n,i)=>n+i.size,0))}</p>
          <ul>{chosen.map(i=><li key={i.id}>{i.name}</li>)}</ul>
          <p>{permanent?'This cannot be undone.':pending==='hide'?'Files remain on disk and stay hidden during scans.':pending==='restore'?'Return files to their original locations. Existing files will be protected.':'Files stay on the same storage until restored or permanently deleted.'}</p>
          {!view.bin && <p>Artwork and subtitles stay in place. Monitored files may download again.</p>}
          {!view.bin && !!whole && <>
            <label><input type="checkbox" checked={removeProvider} onChange={e=>provider(e.target.checked)}/>Remove this entire title from {view.library==='tv'?'Sonarr':'Radarr'} to stop monitoring</label>
            <label><input type="checkbox" checked={clearHistory} onChange={e=>history(e.target.checked)}/>Clear my local request history using the provider match</label>
            <small>These separate changes cannot be undone by restoring the files.</small>
          </>}
        </>}
        <nav><button onClick={()=>{ask('');provider(false);history(false)}}>Cancel</button>
        <button className={permanent?'tm-confirm':''} onClick={apply}>{labels[pending]}</button></nav>
      </section> : <>
        <nav>{['movies','tv'].map(l=><button key={l} aria-pressed={view?.library===l && !view?.key} onClick={()=>load({library:l,bin:view.bin})}>{l==='tv'?'TV shows':'Movies'}</button>)}
          <button onClick={()=>load({library:view.library,bin:!view.bin})}>{view?.bin?'Library':'Recycle bin'}</button></nav>
        {view?.bin && <label>Auto-delete recycled files
          <select value={days} onChange={e=>setDays(Number(e.target.value))}>{[0,7,30,60,90].map(n=><option key={n} value={n}>{n?n+' days':'Never'}</option>)}</select>
          <button onClick={()=>ask('retention')}>Save</button></label>}
        <p role="status">{message}</p>
        <input type="search" aria-label="Search titles" placeholder="Filter titles" value={query} onChange={e=>search(e.target.value)}/>
        <nav className="mm-actions"><button onClick={()=>pick(new Set())}>{selected.size} selected · Clear</button>
          {(view?.bin?['restore','purge']:['hide','trash','delete']).map(a=><button key={a} disabled={!selected.size || (a==='purge' && chosen.some(f=>f.state!=='trash'))}
            onClick={()=>ask(a)}>{labels[a]}</button>)}</nav>
        {!visible.length && <p>No matching files.</p>}
        {visible.map(rows=><Title key={rows[0].key} rows={rows} toggle={toggle} selected={selected} expanded={!!view.key}/>)}
      </>}
    </div>
  </dialog>,document.body);
}

function Title({rows,toggle,selected,expanded}){
  const [open,setOpen]=useState(expanded);
  const seasons=[...new Set(rows.map(f=>f.season))].sort((a,b)=>a-b);
  return <div className="mm-title">
    <label><input type="checkbox" checked={rows.every(r=>selected.has(r.id))} onChange={()=>toggle(rows)}/>
      <button aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'▾':'▸'} {rows[0].title} · {rows.length}</button></label>
    {open && seasons.map(s=>{
      const files=rows.filter(i=>i.season===s);
      return <div key={s}>{s>=0 && <button onClick={()=>toggle(files)}>Toggle season {s}</button>}
        {files.map(f=><label key={f.id}><input type="checkbox" checked={selected.has(f.id)} onChange={()=>toggle([f])}/>
          <span>{f.name} · {size(f.size)} {f.state && '· '+f.state+' '+f.date.slice(0,10)}</span></label>)}</div>;
    })}
  </div>;
}
