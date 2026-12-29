import { useEffect, useMemo, useState, cloneElement } from "react";
import { advance, agendaDays, localDay, marker, scheduleRows } from "../utils/family-agenda.js";
import "./FamilyPlanner.css";

const full = {weekday:"long", month:"long", day:"numeric"};
const short = {month:"short",day:"numeric"};
const time = date => date.toLocaleTimeString(undefined, {hour:"numeric",minute:"2-digit"});
const label = date => date.toLocaleDateString(undefined,short);
function range({event,start,end}) {
  if (event.allDay) return "All day";
  const until = localDay(start) === localDay(end) ? "" : label(end) + " ";
  return time(start) + (end > start ? " – " + until + time(end) : "");
}

export default function FamilyPlanner({children, view, changeView, people, person, choosePerson, kinds, visibility, toggleKind, filters, add, tools, upload, open}) {
  const [date,setDate] = useState(() => new Date());
  const [now,setNow] = useState(() => new Date());
  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(interval);
  },[]);
  const rows = useMemo(() => scheduleRows(children.props.events), [children.props.events]);
  const groups = useMemo(() => agendaDays(rows,date),[rows,date]);
  const next = rows.filter(r => !r.event.allDay && (r.end > now || r.start > now)).slice(0,3);
  const title = view === "agenda" ? label(date) + " – " + label(advance(date,"day",13)) :
    date.toLocaleDateString(undefined, view === "year" ? {year:"numeric"} : view === "month" ? {month:"long",year:"numeric"} : full);
  function card(row, compact=false) {
    const {event,start,end} = row;
    const active = !event.allDay && start <= now && now < end;
    const minutes = Math.ceil((start-now)/60000);
    const countdown = minutes < 60 ? minutes + " min" : minutes < 1440 ? Math.floor(minutes/60)+"h "+minutes%60+"m" : label(start);
    const facts = [event.location, event.assignedDriver && "Driver · " + event.assignedDriver, event.sourceName].filter(Boolean);
    return <button type="button" key={event.id} className={"fp-card"+(active?" is-live":"")}
      style={{"--ink":event.personName ? marker(event.personName) : event.backgroundColor || marker(event.kind)}} onClick={()=>open(event.id)}>
      <span className="fp-time">{compact && !active ? (minutes < 1440 ? "In " : "") + countdown : active ? "Now" : range(row)}</span>
      <span><strong>{event.title}</strong>
        {(compact || active) && <small>{label(start)} · {range(row)}</small>}
        {!compact && facts.length>0 && <small>{facts.join(" · ")}</small>}</span>
      {!compact && <span className="fp-kind">{event.kind || "Event"}</span>}
    </button>;
  }
  return <div className="fp">
    <div className="fp-row">
      <div><small>Family calendar · {date.getFullYear()}</small><h2>{title}</h2></div>
      <div className="fp-actions"><button onClick={tools}>Sources</button><button onClick={upload}>Import schedule</button><button className="primary-button" onClick={()=>add({date:localDay(date)})}>＋ Add event</button></div>
    </div>
    {next.length>0 && <section aria-label="Up next" className="fp-next">{next.map(row=>card(row,true))}</section>}
    <div className="fp-row">
      <div className="fp-actions"><button aria-label="Previous period" onClick={()=>setDate(advance(date,view,-1))}>‹</button>
        <button onClick={()=>setDate(new Date())}>Today</button>
        <button aria-label="Next period" onClick={()=>setDate(advance(date,view,1))}>›</button>
        <input type="date" aria-label="Go to date" value={localDay(date)} onChange={e=>e.target.value && setDate(new Date(e.target.value+"T12:00:00"))}/></div>
      <div className="fp-actions">{["agenda","day","week","month","year"].map(v=><button key={v} aria-pressed={view===v} onClick={()=>changeView(v)}>{v}</button>)}</div>
    </div>
    <div className="fp-scroll"><button onClick={filters}>Filters</button>
      <button aria-pressed={person==="all"} onClick={()=>choosePerson("all")}>Everyone</button>
      {people.map(name=><button key={name} aria-pressed={person===name} onClick={()=>choosePerson(person===name?"all":name)}><i style={{background:marker(name)}}/>{name}</button>)}
    </div>
    <div className="fp-scroll">{kinds.map(kind=><button key={kind} className="fp-category" aria-pressed={visibility[kind]!==false} onClick={()=>toggleKind(kind,visibility[kind]===false)}><i style={{background:marker(kind)}}/>{kind}</button>)}</div>
    {view !== "agenda" ? cloneElement(children,{key:view+localDay(date),headerToolbar:false,initialDate:localDay(date)}) :
      groups.length ? groups.map(({day,items})=><section className="fp-day" key={localDay(day)}>
        <h3>{localDay(day)===localDay(now)?"Today · ":""}{day.toLocaleDateString(undefined,full)} <small>{items.length}</small></h3>
        {items.map(row=>card(row))}
      </section>) : <p className="calendar-empty-state">No matching events in these two weeks.</p>}
  </div>;
}
