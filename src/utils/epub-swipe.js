// epub.js forwards touches from each chapter iframe to its rendition.
export function bindEpubSwipe(rendition, onError) {
  let start = null;
  const interactive = target => target?.closest?.('a,button,input,textarea,select,audio,video,[contenteditable=true]');
  const cancel = () => { start = null; };
  const begin = event => {
    const point = event.touches?.[0];
    start = event.touches?.length === 1 && !interactive(event.target)
      ? {x:point.clientX, y:point.clientY, id:point.identifier} : null;
  };
  const move = event => { if (event.touches?.length !== 1) cancel(); };
  const end = event => {
    const from = start;
    cancel();
    if (!from || event.touches?.length || event.changedTouches?.length !== 1 || interactive(event.target)) return;
    const selection = event.target?.ownerDocument?.getSelection?.();
    if (selection && !selection.isCollapsed) return;
    const point = event.changedTouches[0];
    const dx = point.clientX - from.x;
    if (point.identifier !== from.id || Math.abs(dx) < 50 || Math.abs(point.clientY-from.y) > Math.abs(dx)*0.6) return;
    const next = rendition.settings?.direction === 'rtl' ? dx > 0 : dx < 0;
    Promise.resolve(next ? rendition.next() : rendition.prev()).catch(onError);
  };
  const handlers = {touchstart:begin, touchmove:move, touchcancel:cancel, touchend:end};
  for (const [type, handler] of Object.entries(handlers)) rendition.on(type, handler);
  return () => {
    cancel();
    for (const [type, handler] of Object.entries(handlers)) rendition.off(type, handler);
  };
}
