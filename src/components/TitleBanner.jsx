import React, { useEffect, useState } from "react";
import { bannerKey, bannerSource } from "../utils/title-banner";

export default function TitleBanner(props) {
  const storage = bannerKey(props.user, props.kind, props.item);
  return <Banner key={storage || props.item.id} {...props} storage={storage} />;
}

function Banner({ storage, item, busy, art, defaultTrailer, kind }) {
  const [mode, setMode] = useState(() => {
    try { return storage && localStorage.getItem(storage) || "default"; }
    catch { return "default"; }
  });
  const [failed, setFailed] = useState(false);
  const [temporary, setTemporary] = useState(false);
  const [hidden, setHidden] = useState(document.hidden);
  useEffect(() => {
    const update = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  const source = mode === "default" ? defaultTrailer :
    mode === "photo" ? "" : bannerSource(item, mode);
  const play = source && !busy && !hidden && !failed;
  function choose(event) {
    const next = event.target.value;
    setMode(next);
    setFailed(false);
    try {
      if (storage) {
        if (next === "default") localStorage.removeItem(storage);
        else localStorage.setItem(storage, next);
      }
      setTemporary(!storage);
    } catch { setTemporary(true); }
  }
  return <>
    {play && mode !== "theme" ?
      <video key={source} className="tv-show-hero-bg" src={source} poster={art}
        autoPlay muted={mode !== "default" || kind === "tv"} loop playsInline onError={() => setFailed(true)} /> :
      <img className="tv-show-hero-bg" src={art || "/placeholder-banner.jpg"} alt="" />}
    <div style={{position:"absolute",zIndex:21,top:20,right:16,display:"grid",justifyItems:"end",gap:6,maxWidth:"46%"}}>
      <select className="secondary-button" aria-label="Banner for this title on this device"
        style={{maxWidth:"100%",background:"#151c29",color:"white"}} value={mode} onChange={choose}>
        <option value="default">Banner · Default</option>
        <option value="photo">Static photo</option>
        <option value="theme">Theme music</option>
        <option value="trailer">Trailer</option>
      </select>
      {play && mode === "theme" && <audio aria-label="Theme music" controls loop preload="none"
        style={{width:"min(300px, 44vw)"}} src={source} onError={() => setFailed(true)} />}
      {["theme","trailer"].includes(mode) && (!source || failed) &&
        <small role="status" style={{background:"#151c29",color:"white",padding:6}}>Media unavailable · showing photo</small>}
      {temporary && <small>Session only</small>}
    </div>
  </>;
}
