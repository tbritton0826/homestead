export function localDay(date) {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,"0"), String(date.getDate()).padStart(2,"0")].join("-");
}
export function advance(date, view, direction) {
  const next = new Date(date);
  if (view === "month" || view === "year") {
    next.setDate(1);
    next.setMonth(next.getMonth() + direction * (view === "month" ? 1 : 12));
    next.setDate(Math.min(date.getDate(), new Date(next.getFullYear(), next.getMonth()+1, 0).getDate()));
  } else next.setDate(next.getDate() + direction * (view === "agenda" ? 14 : view === "week" ? 7 : 1));
  return next;
}
const palette = ["#51b8fd","#c299ff","#45cfaa","#ffa365","#ff819a","#91a3ff","#c7cf61"];
export function marker(name) {
  let hash = 0;
  for (const byte of new TextEncoder().encode(name)) hash = (hash * 31 + byte) >>> 0;
  return palette[hash % palette.length];
}
export function scheduleRows(events) {
  const parse = value => new Date(value?.length === 10 ? value + "T00:00:00" : value);
  return events.map(event => {
    const start = parse(event.start);
    const end = event.end ? parse(event.end) : event.allDay ? advance(start, "day", 1) : start;
    return {event, start, end};
  }).filter(row => Number.isFinite(+row.start)).sort((a,b) => a.start - b.start);
}
export function agendaDays(rows, date) {
  const first = new Date(localDay(date) + "T00:00:00");
  return Array.from({length:14}, (_,i) => {
    const day = advance(first, "day", i), next = advance(day, "day", 1);
    return {day, items: rows.filter(r => r.start < next && (r.start >= day || r.end > day))};
  }).filter(group => group.items.length);
}
