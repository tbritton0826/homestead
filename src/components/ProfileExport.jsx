import React, { useEffect, useRef, useState } from "react";
import { reportProfiles, printReport, profileTables, workbook } from "../utils/profile-report.js";

export default function ProfileExport({ sources, libraries, helpers }) {
  const dialog = useRef(null);
  const frame = useRef(null);
  const [open,setOpen] = useState(false);
  const [plugin,setPlugin] = useState({ status:"loading" });
  const [error,setError] = useState("");
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let active = true;
    const timer = setTimeout(() => controller.abort(), 10000);
    async function load() {
      try {
        const res = await fetch("/api/plugins/dominion/host/cards", { cache:"no-store", signal:controller.signal, headers:{Accept:"application/json"} });
        const data = res.ok ? await res.json() : null;
        if (active) setPlugin(data?.ok && Array.isArray(data.cards)
          ? { status:"ready", cards:data.cards } : { status:"unavailable" });
      } catch { if (active) setPlugin({status:"unavailable"}); }
      finally { clearTimeout(timer); }
    }
    load();
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  },[open]);

  function generate(print) {
    setError("");
    try {
      const tables = profileTables(profiles,plugin.cards,helpers);
      const stamp = new Date().toLocaleDateString("en-CA");
      if (print) {
        const page = frame.current;
        page.onload = () => {
          page.onload = null;
          page.contentWindow.print();
        };
        page.srcdoc = printReport(tables,stamp);
      } else {
        const url = URL.createObjectURL(new Blob([workbook(tables)],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));
        const link = document.createElement("a");
        link.href = url;
        link.download = "profile-report-" + stamp.replaceAll("/","-") + ".xlsx";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url),30000);
      }
    } catch (e) { setError(e.message || "Could not create the report."); }
  }

  const visible = sources.filter(p => libraries.includes(helpers.normalizeLibrary(p.library)) &&
    ["personal","performers","celebrities"].includes(helpers.normalizeLibrary(p.library)));
  const profiles = open ? reportProfiles(visible, helpers.normalizeLibrary) : [];
  if (!visible.length) return null;
  return <div className="profile-export">
    <button type="button" className="secondary-button" onClick={()=>{
      setError(""); setPlugin({status:"loading"}); setOpen(true); dialog.current.showModal();
    }}>Export profiles</button>
    <dialog ref={dialog} aria-labelledby="report-heading" onClose={()=>{setOpen(false);setPlugin({status:"loading"});}}>
      <h2 id="report-heading">Export {profiles.length} profiles</h2>
      <p>Includes birthdays, ages, measurements, clothing sizes, biographies, custom facts and private notes from all visible Adult profile libraries.</p>
      <p role="status">{plugin.status === "loading" ? "Checking Dominion…" : plugin.cards
        ? "Dominion included · tier, campus and occupations"
        : "Dominion unavailable. Its table will be omitted."}</p>
      <p>Only save or print this report somewhere private.</p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" className="secondary-button" onClick={()=>dialog.current.close()}>Cancel</button>
        <button type="button" className="secondary-button" disabled={plugin.status==="loading"} onClick={()=>generate(true)}>Print / PDF</button>
        <button type="button" className="secondary-button export-download" disabled={plugin.status==="loading"} onClick={()=>generate(false)}>Download Excel</button>
      </footer>
      {open && <iframe title="Print report" ref={frame} aria-hidden="true" tabIndex={-1} />}
    </dialog>
  </div>;
}
