import {useState,useRef,useEffect,useMemo} from 'react';
import {createPortal} from 'react-dom';
import useDialogFocus from '../hooks/useDialogFocus.js';
import {cleanHome, homeLook, homePresets, homeStyle, homeMedia} from '../utils/home-studio.js';
import './HomeStudio.css';

function stored(key) {
  try { return cleanHome(JSON.parse(localStorage.getItem(key))); } catch { return {}; }
}

export function useHomeStudio({account, deviceKey, ready, onSave, libraries, library, onAdvanced}) {
  const [device,setDevice] = useState(() => stored(deviceKey));
  const [legacy] = useState(() => library ? {} : stored('homesteadDashboardWidgetPreferences'));
  const [edit,setEdit] = useState(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const shared = cleanHome(account);
  const local = edit?.local ?? true;
  const close = () => { if (!busy) { setEdit(null); setError(''); } };
  useDialogFocus({selector:'.home-appearance-overlay',open:!!edit,onClose:close,canClose:!busy});
  function open(local = true) {
    setEdit({local, draft:local ? device : shared});
    setError('');
  }
  const draft = edit?.draft;
  const value = {...(local ? legacy : {}),...(local ? shared : {}),...(draft ?? device)};
  const needsFiles = !!(edit || value.backdrop || value.music);
  const files = useMemo(()=>needsFiles ? homeMedia(libraries) : [],[libraries,needsFiles]);
  const look = value.look || homeLook('Default');
  const themed = look.theme !== 'Default';
  function change(key,next) {
    const update = {...draft,[key]:next};
    if (next === undefined) delete update[key];
    setEdit({local,draft:update});
  }
  async function save() {
    setBusy(true);
    try {
      if (local) {
        localStorage.setItem(deviceKey,JSON.stringify(draft));
        setDevice(draft);
      } else await onSave(draft);
      setEdit(null);
      setError('');
    } catch (e) { setError(e.message || 'Unable to save Home preferences.'); }
    finally { setBusy(false); }
  }
  function inherit(key) {
    return Object.hasOwn(draft,key) && <button type="button" className="hs-link" onClick={()=>change(key,undefined)}>Inherit</button>;
  }
  function range(key,label,min,max,current,apply) {
    return <div className="hs-range"><div>{label} <output>{current}{key==='opacity'?'%':' px'}</output>{!apply && inherit(key)}</div>
      <input aria-label={label} type="range" min={min} max={max} value={current} onChange={e=>(apply || (n=>change(key,n)))(Number(e.target.value))}/></div>;
  }
  const custom = patch => change('look',{...look,theme:'Custom',...patch});
  function panel(widgets, pins = []) {
    if (!edit) return null;
    const dirty = JSON.stringify(draft)!==JSON.stringify(local ? device : shared);
    return createPortal(<div className="home-appearance-overlay" role="dialog" aria-modal="true" aria-label="Appearance Studio" onClick={close}>
      <section className="hs-editor" onClick={event=>event.stopPropagation()}>
        <header><div><small>{library ? {movies:'MOVIES',tv:'TV SHOWS',books:'BOOKS'}[library] : 'HOME DASHBOARD'}</small><h2>Appearance Studio</h2></div><button type="button" onClick={close} disabled={busy} aria-label="Cancel preview">×</button></header>
        <div className="hs-scroll"><fieldset disabled={busy}>
          <div className="hs-scope">{['This device','My account'].map((name,i)=><button type="button" key={name} aria-pressed={local===(i===0)} disabled={i===1&&!ready}
            onClick={()=>{if(local!==(i===0) && (!dirty || window.confirm('Discard unsaved preview changes?'))) open(i===0);}}>{name}</button>)}</div>
          <p>{!ready ? 'Account sync unavailable. You can still customize this device.' : local ? 'Device settings take priority over your account.' : 'Previewing your account without device overrides.'}</p>
          <div className="hs-label">Theme {inherit('look')}</div>
          <div className="hs-presets">{[...Object.keys(homePresets),'Custom'].map(name=>
            <button key={name} type="button" aria-pressed={name===look.theme} onClick={()=>name==='Custom'?custom({}):change('look',homeLook(name))}>
              <i data-name={name} style={{backgroundColor:name==='Custom'?look.base:homePresets[name][0],color:name==='Custom'?look.accent:homePresets[name][3]}}/> {name}</button>)}</div>
          {look.theme==='Custom' && <><div className="hs-colors">{[['base','Background'],['panel','Panels'],['ink','Text'],['accent','Accent']].map(([key,label])=>
            <label key={key}><input type="color" value={look[key]} onChange={e=>custom({[key]:e.target.value})}/>{label}</label>)}</div>
            {range('opacity','Panel opacity',0,100,look.opacity,opacity=>custom({opacity}))}</>}
          <div className="hs-label">Background media</div>
          {['backdrop','music'].map(key=><MediaChoice key={key} music={key==='music'} files={files}
            selected={value[key]} onSelect={file=>change(key,file)} inherit={inherit(key)}/>)}
          <div className="hs-label">Layout</div>
          {library && <>
            <div className="hs-label">View {inherit('layout')}</div>
            <div className="hs-scope">{['grid','list','carousel'].map(id=>
              <button type="button" key={id} aria-pressed={(value.layout||'grid')===id} onClick={()=>change('layout',id)}>{id[0].toUpperCase()+id.slice(1)}</button>)}</div>
            {range('titleSize','Title size',12,24,value.titleSize||15)}
            {[['showTitle','Titles'],['showYear','Release years'],['showOverview','Descriptions']].map(([id,label])=>
              <div className="hs-line" key={id}><label><input type="checkbox" checked={value[id]??(id==='showTitle'||(id==='showYear'&&['movies','tv'].includes(library)))} onChange={e=>change(id,e.target.checked)}/>{label}</label>{inherit(id)}</div>)}
            {library!=='books' && <p>Use Banner on a title’s detail page to choose its photo, theme music or trailer.</p>}
            {onAdvanced && <button type="button" className="hs-link" onClick={()=>{
              if (dirty && !window.confirm('Discard this preview and open advanced settings?')) return;
              close();
              onAdvanced();
            }}>Advanced library settings</button>}
          </>}
          {range('tileSize','Poster width',96,220,value.tileSize||128)}
          {range('spacing','Spacing',6,32,value.spacing||16)}
          {!library && local && pins.length > 0 && <fieldset className="hs-pin-settings">
            <legend>Pinned libraries on this device</legend>
            <label>Display <select value={value.pinLayout || 'default'} onChange={e=>change('pinLayout',e.target.value==='default'?undefined:e.target.value)}>
              <option value="default">Original dashboard</option>
              <option value="standard">Standard · icon, name and count</option>
              <option value="compact">Compact · icons only</option>
            </select></label>
            {value.pinLayout && pins.map(pin=><label key={pin.id}>
              <input type="checkbox" checked={!value.homePins || value.homePins.includes(pin.id)} onChange={e=>{
                const current=value.homePins ?? pins.map(p=>p.id);
                change('homePins', e.target.checked ? [...current,pin.id] : current.filter(id=>id!==pin.id));
              }}/>{pin.label}</label>)}
          </fieldset>}
          {!library && [{id:'grid',label:'Grid instead of scrolling rows'},{id:'recentFirst',label:'Recently Added before Continue'},...widgets].map(({id,label},i)=>
            <div key={id}>{i===2&&<div className="hs-label">Sections</div>}<div className="hs-line"><label><input type="checkbox" checked={i<2?!!value[id]:value[id]!==false} onChange={e=>change(id,e.target.checked)}/>{label}</label>{inherit(id)}</div></div>)}
          <button className="hs-link" type="button" onClick={()=>setEdit({local,draft:{}})}>{local?'Reset device to account':'Reset account to defaults'}</button>
        </fieldset></div>
        {error && <p role="alert">{error}</p>}
        <footer><button type="button" disabled={busy} onClick={close}>Cancel</button><button type="button" disabled={busy} onClick={save}>{busy?'Saving…':'Save changes'}</button></footer>
      </section></div>,document.body);
  }
  const media = <HomeMediaLayer background={files.find(f=>f.key===value.backdrop && f.kind!=='music')}
    audio={files.find(f=>f.key===value.music && f.kind==='music')} editing={!!edit}/>;
  return {open,panel,value,device,media,props:{'data-media':value.backdrop?'selected':undefined,style:homeStyle(value),'data-theme':themed?look.theme:undefined,'data-layout':value.grid?'grid':value.tileSize||value.spacing?'row':undefined}};
}

function MediaChoice({music, files, selected, onSelect, inherit}) {
  const [search,setSearch] = useState('');
  const [open,setOpen] = useState(false);
  const choices = files.filter(f=>(f.kind==='music')===music);
  const title = music ? 'Music' : 'Photo or video';
  const current = choices.find(f=>f.key===selected);
  return <div className="hs-media-choice">
    <div className="hs-line">{title}{inherit}</div>
    <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>
      {current?.label || (selected?'Unavailable · choose another':'Choose '+title.toLowerCase())}</button>
    {open && <div>
      <input aria-label={'Search '+title} type="search" placeholder="Search library files" value={search} onChange={e=>setSearch(e.target.value)}/>
      <div className="hs-results">
        <button type="button" onClick={()=>{onSelect('');setOpen(false)}}>None</button>
        {choices.filter(f=>f.label.toLowerCase().includes(search.toLowerCase())).slice(0,60).map(f=>
          <button type="button" key={f.key} onClick={()=>{onSelect(f.key);setOpen(false)}}>{f.label}</button>)}
      </div>
    </div>}
  </div>;
}

function HomeMediaLayer({background,audio,editing}) {
  const video=useRef(null), music=useRef(null);
  const [paused,setPaused]=useState(false);
  const [failure,setFailure]=useState('');
  useEffect(()=>{
    setFailure('');
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    const stop=()=>{video.current?.pause(); music.current?.pause()};
    const update=()=>{
      if (document.hidden || paused || reduced.matches) video.current?.pause();
      else video.current?.play().catch(()=>{});
      if (document.hidden || editing) music.current?.pause();
    };
    const otherPlayer=e=>{if(e.target!==video.current && e.target!==music.current) stop()};
    update();
    document.addEventListener('visibilitychange',update);
    document.addEventListener('play',otherPlayer,true);
    reduced.addEventListener('change',update);
    return ()=>{document.removeEventListener('visibilitychange',update);document.removeEventListener('play',otherPlayer,true);reduced.removeEventListener('change',update)};
  },[background?.url,audio?.url,editing,paused]);
  const fail=()=>setFailure('Background media unavailable on this device.');
  return <>
    {background?.kind==='image' && <img className="hs-wall" alt="" src={background.url} onError={fail}/>}
    {background?.kind==='video' && <video className="hs-wall" aria-hidden="true" ref={video} muted loop playsInline src={background.url} onError={fail}/>}
    {(audio || background?.kind==='video' || failure) && <div className="hs-controls">
      {background?.kind==='video' && <button className="secondary-button" type="button" onClick={()=>setPaused(!paused)}>{paused?'Resume':'Pause'} background</button>}
      {audio && <audio aria-label="Background music" ref={music} controls loop preload="none" src={audio.url} onError={fail}/>}
      {failure && <small role="status">{failure}</small>}
    </div>}
  </>;
}

export function Paintbrush() {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 12.5 18.7 3a1.8 1.8 0 0 1 2.5 2.5L12 15.6M9 12.5c-5.5-1-3.2 5.6-7 7.5 5.7 1.6 10.4-.2 10-4.4Z"/>
  </svg>;
}

// Only a mounted library grid handles the ribbon action. Detail and collection
// pages keep their own editors and their own settings scopes.
export function useLibraryStudio(options,library,libraries) {
  const studio=useHomeStudio({...options,library,libraries});
  const grid=useRef(null);
  const open=useRef(studio.open);
  open.current=studio.open;
  useEffect(()=>{
    const handle=event=>{
      if(event.detail!==library || !grid.current) return;
      event.preventDefault();
      open.current();
    };
    window.addEventListener('homestead-library-studio',handle);
    return ()=>window.removeEventListener('homestead-library-studio',handle);
  },[library]);
  const design=studio.value;
  return {...studio,gridProps:{...studio.props,ref:grid,'data-view':design.layout,
    'data-width':design.tileSize,'data-spacing':design.spacing,'data-font':design.titleSize,
    style:{...studio.props.style,'--ms-font':design.titleSize && design.titleSize+'px'}}};
}
