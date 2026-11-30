import { BOOKS_API_KEY } from './config.js'
import { makeCache } from './api-cache.js'

const GOOGLE_BASE = 'https://www.googleapis.com/books/v1/volumes'
const OL_SEARCH   = 'https://openlibrary.org/search.json'
const APPLE_BASE  = 'https://itunes.apple.com'

// ── Normalizers ──────────────────────────────────────────────────────────────

function normalizeGoogleBook(item) {
  const info = item.volumeInfo || {}
  const thumb =
    info.imageLinks?.thumbnail ||
    info.imageLinks?.smallThumbnail ||
    ''
  return {
    googleBooksId: item.id,
    source: 'google',
    title: info.title || 'Untitled',
    author: (info.authors || []).join(', ') || 'Unknown author',
    thumbnail: thumb.replace('http://', 'https://'),
    pageCount: info.pageCount || 0,
    description: info.description || '',
    publishedDate: info.publishedDate || '',
    categories: info.categories || [],
    language: info.language || '',
  }
}

function normalizeOLBook(doc) {
  const coverId = doc.cover_i
  return {
    googleBooksId: `ol_${(doc.key || '').replace('/works/', '')}`,
    source: 'openlibrary',
    title: doc.title || 'Untitled',
    author: (doc.author_name || []).join(', ') || 'Unknown author',
    thumbnail: coverId
      ? `https://covers.openlibrary.org/b/id/${coverId}-M.jpg`
      : '',
    pageCount: doc.number_of_pages_median || 0,
    description: '',
    publishedDate: doc.first_publish_year?.toString() || '',
    categories: (doc.subject || []).slice(0, 3),
  }
}

function normalizeAppleBook(item) {
  return {
    googleBooksId: `ab_${item.trackId}`,
    source: 'apple',
    title: item.trackName || 'Untitled',
    author: item.artistName || 'Unknown author',
    // Apple serves any size from the same URL; 600px is sharp on phones
    thumbnail: (item.artworkUrl100 || item.artworkUrl60 || '').replace(/\/\d+x\d+bb\./, '/600x600bb.'),
    pageCount: 0,
    description: item.description || '',   // HTML; the detail sheet sanitizes it
    publishedDate: (item.releaseDate || '').substring(0, 10),
    categories: (item.genres || []).filter(g => g !== 'Books'),
  }
}

// ── Deduplication fingerprint ─────────────────────────────────────────────────

/** Title + author key for spotting the same book across sources */
export function fingerprint(book) {
  const t = (book.title || '').toLowerCase().replace(/[^a-z0-9]/g, '').substring(0, 20)
  const a = (book.author || '').toLowerCase().replace(/[^a-z0-9]/g, '').substring(0, 12)
  return `${t}|${a}`
}

// ── Reading the query ────────────────────────────────────────────────────────

/** "978-0-14-312755-0" → "9780143127550"; null unless it's a valid ISBN-10/13 */
export function parseIsbn(query) {
  const s = String(query).replace(/[\s-]/g, '').toUpperCase()
  if (/^\d{13}$/.test(s)) {
    const sum = [...s].reduce((t, d, i) => t + Number(d) * (i % 2 ? 3 : 1), 0)
    return sum % 10 === 0 ? s : null
  }
  if (/^\d{9}[\dX]$/.test(s)) {
    const sum = [...s].reduce((t, d, i) => t + (d === 'X' ? 10 : Number(d)) * (10 - i), 0)
    return sum % 11 === 0 ? s : null
  }
  return null
}

/**
 * What kind of search the user typed:
 *   { isbn }                  "9780143127550"
 *   { title, author, text }   "Where Bones Sleep by Loreth White"
 *   { text }                  anything else
 * A "by" can also be part of a title ("Stand by Me"), so `text` always keeps
 * the query exactly as typed for the searches that don't trust the split.
 */
export function parseQuery(query) {
  const q = String(query).trim()
  const isbn = parseIsbn(q)
  if (isbn) return { isbn }
  const by = q.match(/^(.+?)\s+by\s+(.+)$/i)
  if (by) return { title: by[1].trim(), author: by[2].trim(), text: q }
  return { text: q }
}

// ── Individual API fetchers ───────────────────────────────────────────────────

// ── Google Books quota guard ─────────────────────────────────────────────────
// The API key has a daily request limit. When Google says it's been reached,
// stop asking for a while (other catalogs carry on) instead of failing on
// every search. Remembered across reloads.

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const PAUSE_KEY = 'shlvd-google-paused-until'
let pausedUntil = 0

/** True while Google Books is being skipped after hitting its limit */
export function googlePaused() {
  try { pausedUntil = Math.max(pausedUntil, Number(localStorage.getItem(PAUSE_KEY)) || 0) } catch {}
  return Date.now() < pausedUntil
}

function pauseGoogle(ms) {
  pausedUntil = Date.now() + ms
  try { localStorage.setItem(PAUSE_KEY, String(pausedUntil)) } catch {}
}

/** Lift the pause (used by tests) */
export function resetGooglePause() {
  pausedUntil = 0
  try { localStorage.removeItem(PAUSE_KEY) } catch {}
}

const limitError = () => Object.assign(new Error('Google Books limit reached'), { status: 429, limited: true })

/** Volumes search URL with the app's API key */
export function googleSearchUrl(q, maxResults = 20) {
  const key = BOOKS_API_KEY ? `&key=${BOOKS_API_KEY}` : ''
  return `${GOOGLE_BASE}?q=${encodeURIComponent(q)}&maxResults=${maxResults}&printType=books${key}`
}

/**
 * Fetch from Google Books and return the parsed JSON. A quota error pauses
 * Google: for an hour when the daily limit is hit, otherwise (a burst of
 * requests) for two minutes. While paused this throws without a request.
 */
export async function googleFetch(url) {
  if (googlePaused()) throw limitError()
  const res = await fetch(url)
  if (res.ok) return res.json()
  let message = ''
  try { message = (await res.json())?.error?.message || '' } catch {}
  if (res.status === 429 || (res.status === 403 && /quota|limit/i.test(message))) {
    pauseGoogle(/per day|daily/i.test(message) ? HOUR : 2 * MINUTE)
    throw limitError()
  }
  const err = new Error('Books API error')
  err.status = res.status
  throw err
}

async function fetchGoogle(q, maxResults = 20) {
  const data = await googleFetch(googleSearchUrl(q, maxResults))
  return (data.items || []).map(normalizeGoogleBook)
}

/** Google Books only (no Open Library merge) */
export const searchGoogle = query => fetchGoogle(query)

const OL_FIELDS = 'key,title,author_name,cover_i,number_of_pages_median,first_publish_year,subject'

async function fetchOpenLibrary(params) {
  const qs = new URLSearchParams({ ...params, limit: '15', fields: OL_FIELDS })
  const res = await fetch(`${OL_SEARCH}?${qs}`)
  if (!res.ok) throw new Error('Open Library error')
  const data = await res.json()
  return (data.docs || []).map(normalizeOLBook)
}

/**
 * Apple's iTunes Search API (Apple Books ebooks). Free, no key. If the
 * browser blocks the request (CORS), the API's JSONP mode is used instead,
 * and remembered for the rest of the visit.
 */
let appleUseJsonp = false

function appleJsonp(url) {
  return new Promise((resolve, reject) => {
    const cb = `__shlvdApple${Date.now()}${Math.floor(Math.random() * 1e6)}`
    const script = document.createElement('script')
    const done = () => { delete window[cb]; script.remove(); clearTimeout(timer) }
    const timer = setTimeout(() => { done(); reject(new Error('Apple Books timed out')) }, 8000)
    window[cb] = data => { done(); resolve(data) }
    script.onerror = () => { done(); reject(new Error('Apple Books error')) }
    script.src = `${url}&callback=${cb}`
    document.head.appendChild(script)
  })
}

async function fetchApple(path, params) {
  const url = `${APPLE_BASE}/${path}?${new URLSearchParams(params)}`
  let data
  if (!appleUseJsonp) {
    try {
      const res = await fetch(url)
      if (!res.ok) {
        const err = new Error('Apple Books error')
        err.status = res.status
        throw err
      }
      data = await res.json()
    } catch (err) {
      // A TypeError means the request never got an answer the page may
      // read (blocked or offline); an HTTP error is a real answer
      if (!(err instanceof TypeError) || typeof document === 'undefined') throw err
      appleUseJsonp = true
    }
  }
  if (!data) data = await appleJsonp(url)
  return (data.results || []).filter(r => r.trackId && r.trackName).map(normalizeAppleBook)
}

function appleFor(parsed) {
  if (parsed.isbn) return fetchApple('lookup', { isbn: parsed.isbn })
  const term = parsed.title ? `${parsed.title} ${parsed.author}` : parsed.text
  return fetchApple('search', { term, media: 'ebook', entity: 'ebook', limit: '20' })
}

/**
 * An author's ebooks on Apple Books, including announced ones up for
 * pre-order (their release date is in the future). Only listings whose
 * author name contains the author's surname.
 */
export async function searchAppleByAuthor(author) {
  const surname = String(author).trim().split(/\s+/).at(-1)?.toLowerCase() || ''
  const list = await fetchApple('search', { term: author, media: 'ebook', entity: 'ebook', limit: '50' })
  return list.filter(b => b.author.toLowerCase().includes(surname))
}

/**
 * The Open Library listing for a title and author, with a cover, or null.
 * Used to check that a suggested book is real; Open Library has no quota.
 */
export async function findOnOpenLibrary(title, author) {
  const list = await fetchOpenLibrary({ title, author })
  const surname = String(author).trim().split(/\s+/).at(-1)?.toLowerCase() || ''
  return list.find(b => b.thumbnail && titleKey(b.title) === titleKey(title) &&
    b.author.toLowerCase().includes(surname)) || null
}

/**
 * Google Books, using its field filters when the query says what it is.
 * For "title by author" this is the targeted search only; searchBooks
 * retries with the query as typed if no catalog finds anything (the split
 * may be wrong, and Google's field matching is strict).
 */
async function googleFor(parsed) {
  if (parsed.isbn) return fetchGoogle(`isbn:${parsed.isbn}`, 10)
  if (parsed.title) return fetchGoogle(`intitle:${parsed.title} inauthor:${parsed.author}`)
  return fetchGoogle(parsed.text)
}

/** Open Library has no quota, so a "title by author" search runs both ways */
async function openLibraryFor(parsed) {
  if (parsed.isbn) return fetchOpenLibrary({ q: `isbn:${parsed.isbn}` })
  if (parsed.title) {
    const [targeted, plain] = await Promise.allSettled([
      fetchOpenLibrary({ title: parsed.title, author: parsed.author }),
      fetchOpenLibrary({ q: parsed.text }),
    ])
    if (targeted.status === 'rejected' && plain.status === 'rejected') throw plain.reason
    return mergeResults(
      targeted.status === 'fulfilled' ? targeted.value : [],
      plain.status === 'fulfilled' ? plain.value : [])
  }
  return fetchOpenLibrary({ q: parsed.text })
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Combine result lists, earlier lists first. A later list adds only books
 * the earlier ones lack (same title and author), so Google Books' listing
 * wins over Apple's, and Apple's over Open Library's.
 */
export function mergeResults(...lists) {
  const seen = new Set()
  return lists.flat().filter(b => {
    const fp = fingerprint(b)
    if (seen.has(fp)) return false
    seen.add(fp)
    return true
  })
}

/** Lowercase, accents removed, punctuation as spaces: "Brontë's" → "bronte s" */
export const fold = s => String(s || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

const words = s => fold(s).split(' ').filter(Boolean)

// Small words that shouldn't decide a match on their own
const FILLER = new Set(['the', 'a', 'an', 'of', 'and', 'in', 'on', 'to', 'by'])

/**
 * Share of the query's words found in `field` (0–1). The last word may be
 * half-typed, so it also counts when a word in the field starts with it.
 */
function coverage(field, queryWords) {
  const want = queryWords.filter(w => !FILLER.has(w))
  const ws = want.length ? want : queryWords
  if (!ws.length) return 0
  const have = words(field)
  const hit = (w, i) => have.includes(w) || (i === ws.length - 1 && have.some(h => h.startsWith(w)))
  return ws.filter(hit).length / ws.length
}

/** How well a result matches the search; higher is better */
function matchScore(book, parsed) {
  if (parsed.isbn) return 0   // an ISBN lookup is already exact
  let score = 0
  if (parsed.title) {
    score += 60 * coverage(book.title, words(parsed.title))
    score += 40 * coverage(book.author, words(parsed.author))
    if (titleKey(book.title) === titleKey(parsed.title)) score += 40
  } else {
    const q = words(parsed.text)
    score += 50 * coverage(`${book.title} ${book.author}`, q)
    score += 30 * coverage(book.title, q)
    if (titleKey(book.title) === titleKey(parsed.text)) score += 40
    else if (fold(book.title).startsWith(fold(parsed.text))) score += 15
  }
  // Prefer complete listings
  if (book.thumbnail) score += 6
  if (book.author && book.author !== 'Unknown author') score += 4
  if (book.language && book.language !== 'en') score -= 8
  return score
}

/** One listing per book: same title (ignoring subtitles) and first author */
const editionKey = b => `${titleKey(b.title)}|${fold(String(b.author).split(',')[0])}`

/**
 * Best matches first, without study guides, summaries and box sets
 * (unless that's what was searched for), and one listing per book
 * instead of every edition. Ties keep the catalogs' own order.
 */
export function rankResults(books, query) {
  const parsed = parseQuery(query)
  const wantsJunk = isJunkTitle(query) || isJunkAuthor(query)
  const clean = wantsJunk ? books : books.filter(b => !isJunkTitle(b.title) && !isJunkAuthor(b.author))
  const pool = clean.length ? clean : books   // never hide everything

  const seen = new Set()
  return pool
    .map((b, i) => ({ b, i, score: matchScore(b, parsed) }))
    .sort((x, y) => y.score - x.score || x.i - y.i)
    .map(r => r.b)
    .filter(b => {
      if (!titleKey(b.title)) return true   // nothing to compare on
      const k = editionKey(b)
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
}

const SOURCES = [
  ['google', googleFor],
  ['apple', appleFor],
  ['openlibrary', openLibraryFor],
]

// Searches are remembered for a day, so repeating one (e.g. from recent
// searches) costs no requests
const searchCache = makeCache('search', { ttl: DAY, max: 12 })
const searchKey = query => fold(query)

/** A remembered result for this search, or null */
export function cachedSearch(query) {
  const books = searchCache.get(searchKey(query))
  return books ? { books, failed: [], limited: false } : null
}

/**
 * Search Google Books, Apple Books and Open Library in parallel.
 * Returns { books, failed, limited } — `failed` names any source that
 * didn't answer, so the UI can say results may be incomplete, and `limited`
 * says Google was skipped for its lookup limit. Throws only if all fail
 * (with Google's error, so the limit message still shows).
 */
export const searchBooks = async (query) => {
  if (!query.trim()) return { books: [], failed: [], limited: false }
  const hit = cachedSearch(query)
  if (hit) return hit
  const parsed = parseQuery(query)

  const results = await Promise.allSettled(SOURCES.map(([, search]) => search(parsed)))
  const value = r => r.status === 'fulfilled' ? r.value : []

  // "title by author" found nothing anywhere: maybe the "by" belongs to the
  // title ("Stand by Me"), so give Google the query as typed. Only then —
  // it costs a second request.
  if (parsed.title && results[0].status === 'fulfilled' && results.every(r => !value(r).length)) {
    results[0] = await Promise.allSettled([fetchGoogle(parsed.text)]).then(([r]) => r)
  }

  if (results.every(r => r.status === 'rejected')) throw results[0].reason

  const failed = []
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') return
    console.warn(`${SOURCES[i][0]} search failed:`, r.reason)
    failed.push(SOURCES[i][0])
  })
  const limited = !!results[0].reason?.limited

  const books = rankResults(mergeResults(...results.map(value)), query)
  // Only complete answers are remembered, so a gap gets filled next time
  if (!failed.length) searchCache.set(searchKey(query), books)
  return { books, failed, limited }
}

/**
 * The catalogs' listing for a book known only by its title (and maybe its
 * author), e.g. shared from Goodreads, whose share text has no author.
 * Same title (ignoring subtitles) and, if known, the same author surname;
 * among those, one with a cover is preferred. Uses searchBooks, so a repeat
 * costs nothing. null if none.
 */
export async function findListing(title, author = '') {
  if (!titleKey(title)) return null
  const q = author ? `${title} by ${author}` : title
  let books = []
  try { ({ books } = await searchBooks(q)) } catch { return null }
  const surnameOf = a => words(String(a).split(',')[0]).at(-1) || ''
  const matches = books.filter(b => titleKey(b.title) === titleKey(title) && b.author !== 'Unknown author')
  if (!matches.length) return null
  // With no author given, go with the best-ranked match's author
  const surname = surnameOf(author) || surnameOf(matches[0].author)
  const same = matches.filter(b => words(b.author).includes(surname))
  return same.find(b => b.thumbnail) || same[0] || null
}

/**
 * Fetch a single book by Google Books volume ID.
 */
export const getBookById = async (volumeId) => {
  const key = BOOKS_API_KEY ? `?key=${BOOKS_API_KEY}` : ''
  return normalizeGoogleBook(await googleFetch(`${GOOGLE_BASE}/${volumeId}${key}`))
}

/**
 * Listings that aren't a normal edition of a book: summaries and study
 * guides, box sets and collections, graphic-novel adaptations, samplers,
 * and placeholder listings publishers create before a book has a title.
 */
export const isJunkTitle = title =>
  /\b(summary|study guide|analysis|workbook|box\s?set|boxed\s+set|collection|books?\s+\d+\s*[-–]\s*\d+|\d+\s+books?\b|bundle|sampler|excerpt|graphic novel|untitled|unti|tbd|tba|sparknotes|cliffs?\s?notes|quicklet|conversation starters|reading group guide|discussion (guide|questions)|key takeaways|trivia)\b|\bintl\/|\/e$/i.test(String(title))

/** Publishers of summaries and study guides that Google lists as the author */
const isJunkAuthor = author =>
  /\b(supersummary|bookrags|instaread|worth books|bright summaries|dailybooks|sparknotes|cliffsnotes|quickread|readtrepreneur|book ?club|summary|study guides?)\b/i.test(String(author))

/**
 * Books by an author from Google Books, newest first. Google lists the same
 * book many times (editions, audiobooks, box sets) and mixes in summaries and
 * study guides, so results are filtered and de-duplicated by title.
 */
// An author's list barely changes, so it's remembered for a week
const authorCache = makeCache('author', { ttl: 7 * DAY, max: 10 })

export const searchByAuthor = async (author) => {
  const cacheKey = fold(author)
  const hit = authorCache.get(cacheKey)
  if (hit) return hit

  const fetchItems = async (q) => (await googleFetch(googleSearchUrl(q, 40))).items || []

  const wanted = author.toLowerCase()
  const seen = new Set()
  const tidy = items => items
    .map(normalizeGoogleBook)
    .filter(b => b.author.toLowerCase().includes(wanted))
    .filter(b => !b.language || b.language === 'en') // skip translated editions
    .filter(b => !isJunkTitle(b.title))
    .filter(b => {
      const k = titleKey(b.title)
      if (!k || seen.has(k)) return false
      seen.add(k)
      return true
    })

  // Google's author search is inconsistent (quoted names and orderBy=newest
  // return almost nothing; "inauthor:Riley Sager" returns nothing at all), so
  // fall back to a plain name search — tidy() keeps only this author's books
  let books = tidy(await fetchItems(`inauthor:${author}`))
  if (books.length < 5) books = books.concat(tidy(await fetchItems(author)))
  books.sort((x, y) => (y.publishedDate || '').localeCompare(x.publishedDate || ''))
  if (books.length) authorCache.set(cacheKey, books)
  return books
}

/** Title without subtitle/series suffix, for matching editions of the same book */
export const titleKey = title => String(title)
  .toLowerCase()
  // "The Fourth Monkey Free Sample" → "The Fourth Monkey" (only after a title, so "Sample Size" survives)
  .replace(/(\S)\s+(free\s+)?(sample|preview|excerpt)\b.*$/, '$1')
  .replace(/\s*[:(\[].*$/, '')
  .replace(/^(the|a|an)\s+/, '')
  .replace(/[^a-z0-9]/g, '')
