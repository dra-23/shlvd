// Small expiring caches kept in localStorage, so repeat lookups don't spend
// the Google Books daily quota. Each cache is one JSON entry holding at most
// `max` items, oldest dropped first. Any storage error (private browsing,
// storage full) just means no caching.

export function makeCache(name, { ttl, max }) {
  const KEY = `shlvd-cache:${name}`
  // Prefixed so keys like "1984" aren't reordered as array indexes —
  // the object's key order is the age order
  const k = key => `q:${key}`

  const load = () => {
    try {
      const all = JSON.parse(localStorage.getItem(KEY) || '{}')
      return all && typeof all === 'object' ? all : {}
    } catch { return {} }
  }

  const save = all => {
    try { localStorage.setItem(KEY, JSON.stringify(all)) }
    catch { try { localStorage.removeItem(KEY) } catch {} }   // too big: start over
  }

  return {
    /** The stored value, or undefined if missing or expired */
    get(key) {
      const hit = load()[k(key)]
      return hit && Date.now() - hit.at < ttl ? hit.value : undefined
    },
    set(key, value) {
      const now = Date.now()
      const all = load()
      delete all[k(key)]                       // re-added below as the newest
      const fresh = Object.keys(all).filter(x => now - all[x].at < ttl)
      const keep = fresh.slice(Math.max(0, fresh.length - (max - 1)))
      const next = {}
      keep.forEach(x => { next[x] = all[x] })
      next[k(key)] = { at: now, value }
      save(next)
    },
  }
}
