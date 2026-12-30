import { strToU8, zipSync } from "fflate";

const text = value => Array.isArray(value) ? value.map(text).filter(Boolean).join(", ")
  : value == null || typeof value === "object" ? "" : String(value).trim();
const key = value => text(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const unit = (value, suffix) => /^\d+(\.\d+)?$/.test(text(value)) && suffix ? value + " " + suffix : value;

export function reportProfiles(sources, normalizeLibrary) {
  const records = new Map();
  for (const p of sources) {
    const library = normalizeLibrary(p.library);
    const name = p.name || p.displayName || p.metadata?.name || p.title || p.folderName || p.id || "Unnamed";
    const id = JSON.stringify([library, p.id || p.slug || p.folderName || name]);
    const prior = records.get(id);
    records.set(id, { ...prior, ...p, library, name:String(name), metadata:{...prior?.metadata,...p.metadata} });
  }
  return [...records.values()];
}

export function profileTables(profiles, cards, helpers) {
  const { birthday, age, details, draft, fields } = helpers;
  const names = new Map();
  for (const p of profiles) names.set(key(p.name), (names.get(key(p.name)) || 0) + 1);
  const byId = new Map(), byName = new Map();
  for (const card of cards || []) {
    if (!card) continue;
    for (const [index, id] of [[byId, text(card.profileId)], [byName, key(card.profileName)]]) {
      if (id) index.set(id, index.has(id) ? null : card);
    }
  }
  const tables = [];
  const table = (title, ...columns) => {
    const rows = [["Name", "Library", ...columns]];
    tables.push({ title, rows });
    return rows;
  };
  const bio = table("Profiles", "Birthday", "Age", "Aliases", "Birthplace", "Nationality", "Ethnicity", "Occupation");
  const body = table("Measurements", "Height", "Weight", "Body type", "Measurements", "Bust", "Waist", "Hips", "Hair", "Eyes");
  const sizes = table("Clothing", "Bra", "Band", "Cup", "Panty", "Sizing system", "Dress", "Clothing", "Shoes");
  const facts = table("Biography", "Biography", "Interests and favorites", "Custom facts", "Notes");
  const plugin = cards && table("Dominion", "Tier", "Campus", "Occupations");
  for (const p of [...profiles].sort((a,b) => a.name.localeCompare(b.name))) {
    const m = { ...p, ...p.metadata };
    const b = details(m), d = draft(p), c = m.clothingSizes || {};
    const identity = [p.name, { personal:"Personal", performers:"Performers", celebrities:"Celebrities" }[p.library]];
    const add = (rows, ...values) => rows.push([...identity, ...values.map(v => typeof v === "number" ? v : text(v))]);
    add(bio, birthday(p), age(p), m.aliases || m.alsoKnownAs, m.birthPlace || m.placeOfBirth || m.birthplace,
      m.nationality, m.ethnicity, m.occupations || m.occupation);
    add(body, unit(b.height,m.heightUnit), unit(b.weight,m.weightUnit), m.bodyType || m.bodyTypes || m.body?.bodyType,
      text(b.measurementsRaw) || [m.measurements?.bust,m.measurements?.waist,m.measurements?.hips].filter(Boolean).join("-"),
      b.bust || m.measurements?.bust, b.waist || m.measurements?.waist, b.hips || m.measurements?.hips, b.hairColor, b.eyeColor);
    const panty = b.pantySize || c.panty;
    add(sizes, b.braSize || c.bra || [b.braBand,b.cupSize].join(""), b.braBand, b.cupSize,
      panty && (m.pantySizeInferred || m.body?.pantySizeInferred) ? panty + " (estimated)" : panty,
      m.pantySizeSystem || m.body?.pantySizeSystem, b.dressSize || c.dress, b.clothingSize || c.clothing, b.shoeSize || c.shoes);
    const pairs = entries => entries.filter(([,v]) => text(v)).map(([k,v]) => [text(k),text(v)].filter(Boolean).join(" — ")).join("\n");
    add(facts, d.biography || m.biography || m.bio, pairs([...fields.map(([k,label]) => [label,d[k]]),["Interests",m.interests]]),
      pairs(d.customFacts.filter(Boolean).map(f => [f.label,f.value])), d.notes);
    if (plugin) {
      const id = [p.id,p.slug,p.folderName].map(text).find(value => byId.has(value));
      const candidate = id ? byId.get(id) : names.get(key(p.name)) === 1 && byName.get(key(p.name));
      const card = candidate?.profileDecorationsVisible !== false ? candidate : null;
      add(plugin, card?.tier, card?.campusAssignment, card?.occupations?.length ? card.occupations : card?.occupation);
    }
  }
  return tables;
}

const escape = value => String(value).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g,"")
  .replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");

export function printReport(tables, stamp) {
  return '<!doctype html><html><head><meta charset="utf-8"><title>Profile report</title><style>' +
    '@page{size:landscape;margin:12mm}body{font:10pt system-ui;color:#12243a}section+section{break-before:page}' +
    'table{border-collapse:collapse;width:100%;font-size:9pt}thead{display:table-header-group}tr{break-inside:avoid}' +
    'th,td{padding:5px;text-align:left;border:1px solid #adb9c7;white-space:pre-wrap;overflow-wrap:anywhere;vertical-align:top}' +
    'th{background:#e3edf7}td:first-child{font-weight:bold}tr:nth-child(even){background:#f4f7fb}</style></head><body>' +
    tables.map(({title,rows}) => '<section><h2>'+title+' · '+(rows.length-1)+' profiles · '+escape(stamp)+'</h2><table><thead><tr>'+
      rows[0].map(v=>'<th>'+escape(v)+'</th>').join("")+'</tr></thead><tbody>'+
      rows.slice(1).map(row=>'<tr>'+row.map(v=>'<td>'+escape(v)+'</td>').join("")+'</tr>').join("")+
      '</tbody></table></section>').join("")+'</body></html>';
}

export function workbook(tables) {
  const files = {};
  const write = (path, xml) => { files[path] = strToU8('<?xml version="1.0" encoding="UTF-8"?>'+xml); };
  const ns = "http://schemas.openxmlformats.org/";
  const rel = ns+"officeDocument/2006/relationships";
  const main = ns+"spreadsheetml/2006/main";
  const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
  const relationships = entries => '<Relationships xmlns="'+ns+'package/2006/relationships">'+entries.map(([type,target],i)=>
    '<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/'+type+'" Target="'+target+'"/>').join("")+'</Relationships>';
  const sheets = tables.map((_,i)=>'worksheets/sheet'+(i+1)+'.xml');
  write("_rels/.rels",relationships([["officeDocument","xl/workbook.xml"]]));
  write("xl/_rels/workbook.xml.rels",relationships(sheets.map(path=>["worksheet",path])));
  write("[Content_Types].xml",'<Types xmlns="'+ns+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="'+mime+'sheet.main+xml"/>'+
    sheets.map(path=>'<Override PartName="/xl/'+path+'" ContentType="'+mime+'worksheet+xml"/>').join("")+'</Types>');
  write("xl/workbook.xml",'<workbook xmlns="'+main+'" xmlns:r="'+rel+'"><sheets>'+
    tables.map(({title},i)=>'<sheet name="'+escape(title)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join("")+'</sheets></workbook>');
  tables.forEach(({rows},i)=>{
    const col = n=>String.fromCharCode(65+n);
    const cols = rows[0].map((label,j)=>'<col min="'+(j+1)+'" max="'+(j+1)+'" width="'+
      (j===0?30:/Biography|Notes|facts|favorites/.test(label)?54:22)+'" customWidth="1"/>').join("");
    // Inline strings preserve leading zeroes and keep user text out of formulas.
    const data = rows.map((row,r)=>'<row r="'+(r+1)+'">'+row.map((v,c)=>{
      const ref = col(c)+(r+1);
      if (typeof v === "number" && Number.isFinite(v)) return '<c r="'+ref+'"><v>'+v+'</v></c>';
      if (String(v).length > 32767) throw Error("A profile field exceeds Excel’s cell limit. Use Print to keep the full text.");
      return '<c r="'+ref+'" t="inlineStr"><is><t xml:space="preserve">'+escape(String(v).replace(/_x[\da-f]{4}_/gi,s=>"_x005F_"+s.slice(1)))+'</t></is></c>';
    }).join("")+'</row>').join("");
    write("xl/"+sheets[i],'<worksheet xmlns="'+main+'"><sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" state="frozen"/></sheetView></sheetViews><cols>'+cols+'</cols><sheetData>'+data+'</sheetData><autoFilter ref="A1:'+col(rows[0].length-1)+rows.length+'"/><pageSetup orientation="landscape"/></worksheet>');
  });
  return zipSync(files,{level:3});
}
