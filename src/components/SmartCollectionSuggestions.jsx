import { useEffect, useMemo, useRef, useState } from 'react';

import { createPortal } from 'react-dom';

export function useCollectionSuggestions(groups, saved, loading, unavailable) {
  const [dismissed, setDismissed] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/account/preferences', { signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw Error(data.message || 'Unable to load suggestion preferences.');
      setDismissed(data.preferences?.dismissedCollectionSuggestions || []);
    }).catch(error => { if (error.name !== 'AbortError') setError(error.message); });
    return () => controller.abort();
  }, []);
  const suggestions = useMemo(() => {
    if (dismissed === null) return [];
    return groups.filter(group => group.isSuggestion && !dismissed.includes(group.id) && !saved.some(collection => {
      if (collection.generatedCollectionId === group.id || collection.name.toLowerCase() === group.name.toLowerCase()) return true;
      return group.items.length > 0 && group.items.every(item => collection.items.some(member => member.library === item.library && String(member.sourceId) === String(item.sourceId)));
    }));
  }, [groups, saved, dismissed]);
  const dismiss = async group => {
    setBusy(group.id); setError('');
    try {
      const response = await fetch('/api/account/preferences', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ preferences: { dismissedCollectionSuggestions: [...new Set([...dismissed, group.id])] } }) });
      const data = await response.json();
      if (!response.ok) throw Error(data.message || 'Unable to dismiss suggestion.');
      setDismissed(data.preferences.dismissedCollectionSuggestions);
    } catch (error) { setError(error.message); } finally { setBusy(''); }
  };

  const pending = loading || dismissed === null;
  const label = unavailable || (error && dismissed === null) ? 'Unavailable' : pending ? '…' : suggestions.length;
  return { label, pending, unavailable, error, busy, suggestions, dismiss };
}

export default function SmartCollectionSuggestions({ model, destinations, onEdit }) {
  const { label, pending, unavailable, error, busy, suggestions, dismiss } = model;
  const dialog = useRef(null);
  const [choosing, setChoosing] = useState(null);
  const edit = draft => {
    dialog.current.close();
    onEdit(draft);
  };
  return <>
    <button type="button" className="suggestions-trigger" aria-haspopup="dialog"
      onClick={() => dialog.current.showModal()}>Suggestions <span>{label}</span></button>
    {createPortal(<dialog ref={dialog} className="suggestions-dialog" aria-label="Smart collection suggestions"
      onClose={() => setChoosing(null)} onClick={event => {
        if (event.target === dialog.current) dialog.current.close();
      }}>
      <section className="smart-collection-suggestions">
        <header>
          <button type="button" className="secondary-button" onClick={() => dialog.current.close()}>Close</button>
          <h3>Collection suggestions</h3>
          <p className="small-muted">Review matching titles before saving. Removing a suggestion keeps your media.</p>
        </header>
        {error && <p role="alert">{error}</p>}
        {unavailable ? <p role="alert">Unable to load collections.</p> : pending ?
          (!error && <p role="status">Checking your library…</p>) :
          !suggestions.length ? <p role="status">No suggestions to review.</p> :
          <div className="smart-collection-grid">{suggestions.map(group =>
            <article key={group.id}>
              <h4>{group.name}</h4>
              <p>{group.description}</p>
              <details><summary>{group.count} matching titles</summary>
                <ul>{group.items.map(item => <li key={item.library + ':' + item.sourceId}>{item.title} <small>{item.library === 'tv' ? 'TV' : item.library === 'books' ? 'Book' : 'Movie'}</small></li>)}</ul>
              </details>
              <div>
                <button type="button" className="primary-button" disabled={!!busy}
                  onClick={() => edit({ ...group, id: undefined, source: 'custom', generatedCollectionId: group.id })}>Create new collection</button>
                <button type="button" className="secondary-button" disabled={!!busy || !destinations.length}
                  aria-expanded={choosing === group.id} onClick={() => setChoosing(choosing === group.id ? null : group.id)}>Add to existing collection</button>
                {choosing === group.id && <select aria-label="Choose destination collection" value="" disabled={!!busy}
                  onChange={event => {
                    const target = destinations.find(item => String(item.id) === event.target.value);
                    if (target) edit({ ...target, suggestedItems: group.items });
                  }}>
                  <option value="" disabled>Choose a collection…</option>
                  {destinations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>}
                <button type="button" className="secondary-button" disabled={!!busy}
                  onClick={() => dismiss(group)}>{busy === group.id ? 'Removing…' : 'Remove suggestion'}</button>
              </div>
            </article>)}</div>}
      </section>
    </dialog>, document.body)}
  </>;
}

// Let the poster grid paint first unless a collection is already open.
export function useSuggestionIndex(immediate) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (window.requestIdleCallback) {
      const task = window.requestIdleCallback(() => setReady(true), { timeout: 800 });
      return () => window.cancelIdleCallback(task);
    }
    const task = setTimeout(() => setReady(true), 100);
    return () => clearTimeout(task);
  }, []);
  return immediate || ready;
}
