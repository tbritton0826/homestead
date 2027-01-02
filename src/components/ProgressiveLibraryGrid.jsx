import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

export const LIBRARY_GRID_BATCH = 120;
// In-memory only. Retain positions for recent detail round trips, never media objects.
const positions = new Map();
export default function ProgressiveLibraryGrid({ items, renderItem, className, libraryId, getLetter }) {
  const sourceKey = useMemo(() => libraryId + JSON.stringify(items.map((item) => item.localId ?? item.id ?? item.key ?? item.videoFile?.path ?? item.path ?? item.sourcePath ?? item.artist ?? item.title ?? item.name)), [items, libraryId]);
  const saved = positions.get(libraryId);
  const [windowState, setWindowState] = useState({ sourceKey, limit: saved?.sourceKey === sourceKey ? saved.limit : LIBRARY_GRID_BATCH });
  // A filter/sort/source change uses its own first batch immediately, without one stale render.
  const limit = windowState.sourceKey === sourceKey ? windowState.limit : LIBRARY_GRID_BATCH;
  const grid = useRef(null), sentinel = useRef(null), jumpLetter = useRef(null), jumpTarget = useRef(null);
  const previous = useRef(null);
  const remember = () => {
    const main = grid.current.closest('.main');
    positions.delete(libraryId);
    if (positions.size >= 6) positions.delete(positions.keys().next().value);
    positions.set(libraryId, { sourceKey, limit, top: main?.scrollTop || 0, y: window.scrollY || 0, left: grid.current.scrollLeft });
  };
  useLayoutEffect(() => {
    positions.delete(libraryId);
    if (saved?.sourceKey !== sourceKey || !grid.current) return;
    const node = grid.current;
    const restore = () => {
      const main = node.closest('.main');
      if (main) main.scrollTop = saved.top;
      node.scrollLeft = saved.left;
      window.scrollTo?.(0, saved.y);
    };
    restore();
    const frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [libraryId, sourceKey]);
  const more = limit < items.length;
  useEffect(() => {
    setWindowState((current) => current.sourceKey === sourceKey ? current : { sourceKey, limit: LIBRARY_GRID_BATCH });
  }, [sourceKey]);
  useEffect(() => {
    const reveal = (event) => {
      if (event.detail?.libraryId !== libraryId) return;
      const index = items.findIndex((item) => getLetter(item) === event.detail.letter);
      if (index < 0) return;
      if (index < limit) { jumpLetter.current = null; jumpTarget.current = null; return; }
      jumpLetter.current = event.detail.letter;
      jumpTarget.current = { sourceKey, limit: Math.min(items.length, index + LIBRARY_GRID_BATCH) };
      setWindowState({ sourceKey, limit: Math.max(limit, Math.min(jumpTarget.current.limit, limit + LIBRARY_GRID_BATCH)) });
    };
    window.addEventListener("homestead-alpha-reveal", reveal);
    return () => window.removeEventListener("homestead-alpha-reveal", reveal);
  }, [items, sourceKey, libraryId, getLetter, limit]);
  useLayoutEffect(() => {
    if (!jumpLetter.current) return;
    if (jumpTarget.current?.sourceKey !== sourceKey) { jumpLetter.current = null; jumpTarget.current = null; return; }
    // Distant alphabet jumps reveal bounded batches between frames instead of one large mount.
    if (limit < jumpTarget.current.limit) {
      const pendingJump = jumpTarget.current;
      const frame = requestAnimationFrame(() => {
        if (jumpTarget.current === pendingJump) setWindowState({ sourceKey, limit: Math.min(pendingJump.limit, limit + LIBRARY_GRID_BATCH) });
      });
      return () => cancelAnimationFrame(frame);
    }
    const target = Array.from(grid.current?.querySelectorAll('[data-alpha-letter]') || []).find((node) => node.dataset.alphaLetter === jumpLetter.current);
    jumpLetter.current = null;
    jumpTarget.current = null;
    if (!target) return;
    if (target.scrollIntoView && target.closest('.movie-studio[data-view=carousel]')) return target.scrollIntoView({inline:'start',block:'nearest',behavior:'smooth'});
    const scroller = target.closest('.main');
    if (scroller) scroller.scrollTo({ top: Math.max(0, target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 96), behavior: 'smooth' });
    else target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [items, sourceKey, limit]);
  useEffect(() => {
    if (!more || !sentinel.current || !grid.current) return;
    const node = grid.current;
    const main = node.closest('.main');
    const horizontal = node.scrollWidth > node.clientWidth + 2 && node.matches?.('.movie-studio[data-view=carousel] *');
    const root = horizontal ? node : main && main.scrollHeight > main.clientHeight ? main : null;
    const target = horizontal ? node.lastElementChild : sentinel.current;
    if (!target) return;
    let active = true;
    const advance = () => {
      if (!active || jumpLetter.current) return;
      active = false;
      setWindowState(current => current.sourceKey === sourceKey && current.limit === limit
        ? { sourceKey, limit: Math.min(items.length, limit + LIBRARY_GRID_BATCH) } : current);
    };
    if (typeof IntersectionObserver === 'undefined') {
      const check = () => {
        const box = target.getBoundingClientRect();
        const view = root?.getBoundingClientRect();
        if (horizontal ? box.left <= view.right + 600 : box.top <= (view?.bottom ?? window.innerHeight) + 600) advance();
      };
      const host = root || window;
      host.addEventListener('scroll', check, { passive:true });
      window.addEventListener('resize', check);
      check();
      return () => { active = false; host.removeEventListener('scroll', check); window.removeEventListener('resize', check); };
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) advance();
    }, { root, rootMargin: '600px' });
    observer.observe(target);
    return () => { active = false; observer.disconnect(); };
  }, [sourceKey, limit, more, items.length, className]);
  const renderedItems = useMemo(() => {
    const last = previous.current;
    const cards = last?.items === items && last.renderItem === renderItem ? last.cards.slice(0, limit) : [];
    for (let i = cards.length; i < Math.min(limit, items.length); i++) cards.push(renderItem(items[i], i, items));
    return cards;
  }, [items, renderItem, limit]);
  useLayoutEffect(() => { previous.current = { items, renderItem, cards: renderedItems }; }, [items, renderItem, renderedItems]);
  return <>
    <div ref={grid} className={className} onClickCapture={remember}>{renderedItems}</div>
    {more && <div ref={sentinel} className="small-muted" role="status" style={{textAlign:'center',padding:8}}>
      <progress aria-label="Library items displayed" value={limit} max={items.length} style={{height:4,width:80}}/> {limit} of {items.length}
    </div>}
  </>;
}
