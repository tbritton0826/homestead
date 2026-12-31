import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './TorrentManager.css';

function size(bytes) {
  if (!Number.isFinite(bytes)) return 'Size unknown';
  return bytes > 1073741824 ? (bytes/1073741824).toFixed(2)+' GB' : Math.round(bytes/1048576)+' MB';
}

export default function TorrentManager({ snapshot }) {
  const dialog=useRef(null);
  const [library,setLibrary]=useState('movies');
  const [busy,setBusy]=useState(false);
  const [jobs,setJobs]=useState([]);
  const [selected,setSelected]=useState(null);
  const [choices,setChoices]=useState([]);
  const [message,setMessage]=useState('');
  const [pending,setPending]=useState(null);
  useEffect(() => {
    if (!snapshot?.canManageTorrents || busy || selected || pending) return;
    let stopped=false, fetching=false;
    const timer=setInterval(async()=>{
      if (!dialog.current?.open || document.hidden || fetching) return;
      fetching=true;
      try {
        const response=await fetch('/api/requests/torrents',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({library,action:'queue'})});
        const data=await response.json();
        if (!stopped && data.ok) setJobs(data.jobs);
      } catch { /* keep last good result */ }
      finally { fetching=false; }
    },2500);
    return ()=>{stopped=true;clearInterval(timer)};
  },[snapshot?.canManageTorrents,busy,selected,pending,library]);
  if (!snapshot?.canManageTorrents) return null;

  async function run(action,job,choice,source=library) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    setPending(null);
    setChoices([]);
    setSelected(null);
    if(action==='queue') { setLibrary(source); setJobs([]); }
    try {
      const response=await fetch('/api/requests/torrents',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action,library:source,id:job?.id,choice:choice?.id,confirmed:!!pending})});
      const data=await response.json();
      if (!response.ok || !data.ok) throw Error(data.message || 'Unable to confirm. Refresh the queue.');
      if(action==='queue') setJobs(data.jobs);
      else if(action==='search') { setSelected(job); setChoices(data.releases); }
      else {
        setJobs(current=>current.filter(row=>row.id!==job.id));
        setMessage(data.message);
        window.dispatchEvent(new Event('homestead-request-updated'));
      }
    } catch(error) {
      setMessage(error.message);
      if (action!=='search') setJobs([]);
    } finally { setBusy(false); }
  }
  return <>
    <button className="secondary-button" type="button" onClick={()=>{dialog.current.showModal();run('queue')}}>Manage torrents</button>
    {typeof document !== "undefined" && createPortal(<dialog className="torrent-manager" ref={dialog} aria-label="Manage torrents"
      onCancel={e=>{if(busy)e.preventDefault()}}>
      <header><h2>Manage torrents</h2><button type="button" disabled={busy} onClick={()=>dialog.current.close()}>Close</button></header>
      <div className="tm-body">
        <nav>{[['movies','Movies'],['tv','TV shows']].map(([id,name])=>
          <button type="button" key={id} aria-pressed={id===library} disabled={busy} onClick={()=>run('queue',null,null,id)}>{name}</button>)}
          <button type="button" disabled={busy} onClick={()=>run('queue')}>Refresh</button></nav>
        <p role="status">{busy?'Waiting for '+(library==='tv'?'Sonarr':'Radarr')+'…':message}</p>
        {pending ? <section>
          <h3>{pending.choice?'Switch torrent?':'Cancel download?'}</h3>
          <strong>{pending.job.release}</strong>
          <p>{pending.choice?'Start this replacement before stopping the previous transfer.':'Stop this transfer and turn off automatic monitoring for '+(library==='tv'?pending.job.count+' linked episode(s).':'this movie.')}</p>
          {pending.choice && <strong>{pending.choice.title}</strong>}
          <p>The client may delete partial files. Imported media and Seerr request history stay in place.</p>
          <button type="button" onClick={()=>setPending(null)}>Keep current</button>
          <button type="button" className="tm-confirm" onClick={()=>run(pending.choice?'switch':'cancel',pending.job,pending.choice)}>{pending.choice?'Switch torrent':'Cancel download'}</button>
        </section> : !busy && selected ? <>
          <button type="button" onClick={()=>setSelected(null)}>← Back to transfers</button>
          <h3>{selected.title}</h3>
          <p>Eligible torrents by reported seed count. Availability can change.</p>
          {!choices.length && <p>No eligible replacements. Your download is unchanged.</p>}
          {choices.map(choice=><article key={choice.id}><strong>{choice.title}</strong>
            <p>{choice.seeders??'Unknown'} seeds · {size(choice.size)} · {choice.indexer}</p>
            <button type="button" onClick={()=>setPending({job:selected,choice})}>Select torrent</button></article>)}
        </> : !busy && <>
          {!jobs.length && !message && <p>No active torrents in this queue.</p>}
          {jobs.map(job=><article key={job.id}>
            <strong>{job.title}</strong><p>{job.release}</p>
            <p>{job.status} {job.progress!=null && job.progress+'%'} {library==='tv' && ' · '+job.count+' episode(s)'}</p>
            {job.searchable && <button type="button" onClick={()=>run('search',job)}>Choose another torrent</button>}
            <button type="button" onClick={()=>setPending({job})}>Cancel download</button>
          </article>)}
        </>}
      </div>
    </dialog>,document.body)}
  </>;
}
