"use strict";

// Only clear stale local history. Active transfers belong to the torrent manager.
function guard({ access, readRequests, reader, reconcile, save }) {
  const busy = new Set();
  return action => async (req, res, next) => {
    const remove = action === "remove";
    if (!remove && req.body?.retry !== true) return next();
    const type = remove ? req.body?.mediaType : action;
    const library = type === "movie" ? "movies" : type === "tv" ? "tv" : null;
    const id = String(req.body?.tmdbId);
    const user = access.accessContext(req).user;
    const fail = (code, message) => res.status(code).json({ ok: false, message });
    if (!library || !/^[1-9]\d{0,9}$/.test(id)) return fail(400, "Invalid title.");
    if (!user?.id || user.readOnly || !access.canAccessLibrary(req, library)) return fail(403, "Library access denied.");
    const matches = row => (String(row?.tmdbId) === id || (!row?.tmdbId && row?.id === "tmdb-" + id)) &&
      (String(row?.requestedByUserId || "") === String(user.id) || (!row?.requestedByUserId && user.role === "owner"));
    const original = readRequests()[library]?.find(matches);
    if (!original) return fail(404, "No saved request for this account.");
    const key = type + "/" + id;
    if (busy.has(key)) return fail(409, "This request is being updated.");
    busy.add(key);
    try {
      const data = await reader.json(key, 0);
      const info = data.mediaInfo || {};
      if (String(data.id) !== id || info.requests?.length || data.requests?.length ||
          info.downloadStatus?.length || info.downloadStatus4k?.length ||
          (await reconcile(req, { library, tmdbId: id, title: data.title || data.name }, info)).status !== "discovery")
        return fail(409, "This title is active or already available. Refresh its status.");
      const history = readRequests();
      if (JSON.stringify(history[library]?.find(matches)) !== JSON.stringify(original))
        return fail(409, "Request history changed. Refresh and try again.");
      if (remove) {
        history[library] = history[library].filter(row => !matches(row));
        save(history);
        return res.json({ ok: true });
      }
      req.historyRetry = true;
      req.body.fromSearch = true;
      res.once("close", () => busy.delete(key));
      return next();
    } catch {
      return fail(502, "Could not verify or update request history. Please retry.");
    } finally {
      if (!req.historyRetry) busy.delete(key);
    }
  };
}
module.exports = { guard };
