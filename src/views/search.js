import { esc } from '../escape.js'
import { searchBooks, cachedSearch, parseQuery, fingerprint, fold } from '../books-api.js'
import { watchAllBooks } from '../db.js'
import { openBookDetail, openManualAdd } from './book-detail.js'
import { avatarButtonHTML, wireTopBar } from './topbar.js'
import { mountForYou } from './for-you.js'
import { SHELF_BADGE } from './shelves.js'

const SOURCE_NAMES = { google: 'Google Books', apple: 'Apple Books', openlibrary: 'Open Library' }

export function renderSearch(container) {
  container.innerHTML = `
    <div style="display:flex;flex-direction:column;height:100%;">

      <div class="shelves-top">
        <button class="shelves-logo-btn" data-goto-home aria-label="Home"><img src="/icons/logo2-512.png" class="shelves-logo" alt="" /></button>

        <div class="search-bar shelves-search-bar" style="flex:1;">
          <span class="material-symbols-rounded">search</span>
          <input
            class="search-input"
            id="search-input"
            type="text"
            placeholder="Title, author, ISBN…"
            autocomplete="off"
            autocorrect="off"
            spellcheck="false"
            enterkeyhint="search"
          />
          <button class="icon-btn" id="clear-btn" style="display:none">
            <span class="material-symbols-rounded">close</span>
          </button>
        </div>
        ${avatarButtonHTML()}
      </div>

      <div style="flex:1; position:relative; overflow:hidden;">
        <div id="search-results" style="height:100%; overflow-y:auto; padding-top: 8px;"></div>
        <div class="recent-searches" id="recent-searches" hidden></div>
      </div>

      <div class="manual-add-footer">
        <button class="manual-add-btn" id="manual-add-btn">
          <span class="material-symbols-rounded">edit_note</span>
          Can't find it? Add manually
        </button>
      </div>

    </div>
  `

  wireTopBar(container)
  const input    = container.querySelector('#search-input')
  const clearBtn = container.querySelector('#clear-btn')
  const results  = container.querySelector('#search-results')
  const recentEl = container.querySelector('#recent-searches')

  // What's on screen. `catalog` is null (nothing asked yet), 'loading',
  // 'error', 'ratelimit', or { books, failed } from searchBooks.
  let query = ''
  let catalog = null
  let library = null          // every saved book, kept live
  let searchSeq = 0           // ignore answers to searches that were replaced
  let debounceTimer = null
  let forYou = null

  const showForYou = () => {
    forYou?.()
    results.innerHTML = '<div id="for-you"></div>'
    forYou = mountForYou(results.querySelector('#for-you'))
  }
  const hideForYou = () => { forYou?.(); forYou = null }

  const render = () => {
    if (!query) return
    // One letter would match most of the library
    const mine = query.length >= 2 ? matchLibrary(library || [], query) : []
    const mineIds = new Set(mine.map(b => b.id))
    results.innerHTML = librarySectionHTML(mine) + catalogSectionHTML(catalog, library, mineIds, query, mine.length)

    results.querySelectorAll('.search-result[data-lib-id]').forEach(row => {
      row.addEventListener('click', () => {
        const book = library?.find(b => b.id === row.dataset.libId)
        addRecentSearch(query)
        if (book) openBookDetail(book, book.shelf, null)
      })
    })
    results.querySelectorAll('.search-result[data-cat-index]').forEach(row => {
      row.addEventListener('click', () => {
        const book = catalog.books[Number(row.dataset.catIndex)]
        const saved = savedCopy(book, library)
        addRecentSearch(query)
        // Saved books open as saved (with notes, rating…); the library
        // listener redraws the badges after an add, so no re-search is needed
        if (saved) openBookDetail(saved, saved.shelf, null)
        else openBookDetail(book, null, null)
      })
    })
  }

  const runSearch = async (q) => {
    const seq = ++searchSeq
    try {
      const res = await searchBooks(q)
      if (seq !== searchSeq) return
      catalog = res
    } catch (err) {
      if (seq !== searchSeq) return
      console.error('Books API error:', err)
      catalog = err.status === 429 ? 'ratelimit' : 'error'
    }
    render()
  }

  const unsubLibrary = watchAllBooks(books => { library = books; render() })

  // Show results for `q`; `now` skips the typing pause (Enter, a recent search)
  const setQuery = (q, now = false) => {
    clearBtn.style.display = q ? 'flex' : 'none'
    clearTimeout(debounceTimer)
    searchSeq++   // drop any search still in flight

    query = q
    updateRecents()
    if (!q) {
      catalog = null
      if (!forYou) showForYou()
      return
    }
    hideForYou()

    // Your own books show as you type; the catalogs wait for 3 characters
    // and a pause, to stay well inside the Books API rate limit
    // A search made in the last day shows at once, without a request
    const remembered = q.length >= 3 && cachedSearch(q)
    catalog = q.length < 3 ? null : remembered || 'loading'
    render()
    if (q.length >= 3 && !remembered) {
      if (now) runSearch(q)
      else debounceTimer = setTimeout(() => runSearch(q), 900)
    }
  }

  input.addEventListener('input', () => setQuery(input.value.trim()))

  // Search key / Enter: search now, remember it, and put the keyboard away
  input.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const q = input.value.trim()
    if (!q) return
    addRecentSearch(q)
    setQuery(q, true)
    input.blur()
  })

  clearBtn.addEventListener('click', () => {
    input.value = ''
    setQuery('')
    input.focus()
  })

  // ── Recent searches: shown while the empty search bar has focus ──────────
  const updateRecents = () => {
    const list = getRecentSearches()
    const show = document.activeElement === input && !input.value.trim() && list.length > 0
    recentEl.hidden = !show
    if (show) recentEl.innerHTML = recentSearchesHTML(list)
  }
  input.addEventListener('focus', updateRecents)
  input.addEventListener('blur', updateRecents)

  // Keep the keyboard up while tapping in the list (blur would close it first)
  recentEl.addEventListener('mousedown', e => e.preventDefault())
  recentEl.addEventListener('click', e => {
    const remove = e.target.closest('[data-remove-recent]')
    if (remove) { removeRecentSearch(remove.dataset.removeRecent); return updateRecents() }
    if (e.target.closest('#clear-recents')) { clearRecentSearches(); return updateRecents() }
    const row = e.target.closest('[data-recent]')
    if (!row) return
    const q = row.dataset.recent
    addRecentSearch(q)   // most recent first
    input.value = q
    input.blur()
    setQuery(q, true)
  })

  showForYou()

  // Manual add — the library listener shows the new book straight away
  container.querySelector('#manual-add-btn').addEventListener('click', () => openManualAdd(() => {}))

  // Stop the listeners when leaving the tab
  return () => { hideForYou(); unsubLibrary(); clearTimeout(debounceTimer); searchSeq++ }
}

// ── Recent searches (kept on this device) ─────────────────────────────────────

const RECENTS_KEY = 'shlvd-recent-searches'
const MAX_RECENTS = 10

function getRecentSearches() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENTS_KEY) || '[]')
    return Array.isArray(list) ? list.filter(q => typeof q === 'string' && q) : []
  } catch { return [] }
}

function saveRecentSearches(list) {
  try { localStorage.setItem(RECENTS_KEY, JSON.stringify(list.slice(0, MAX_RECENTS))) } catch {}
}

/** Put `q` at the top, dropping any earlier copy (ignoring case) */
function addRecentSearch(q) {
  q = String(q || '').trim()
  if (!q) return
  saveRecentSearches([q, ...getRecentSearches().filter(r => r.toLowerCase() !== q.toLowerCase())])
}

const removeRecentSearch = q => saveRecentSearches(getRecentSearches().filter(r => r !== q))
const clearRecentSearches = () => saveRecentSearches([])

function recentSearchesHTML(list) {
  return `
    <div class="recent-head">
      <span>Recent searches</span>
      <button class="recent-clear-all" id="clear-recents">Clear all</button>
    </div>
    ${list.map(q => `
      <div class="recent-row" data-recent="${esc(q)}" role="button" tabindex="-1">
        <span class="material-symbols-rounded recent-icon">history</span>
        <span class="recent-text">${esc(q)}</span>
        <button class="icon-btn recent-remove" data-remove-recent="${esc(q)}" aria-label="Remove ${esc(q)}">
          <span class="material-symbols-rounded">close</span>
        </button>
      </div>`).join('')}
  `
}

// ── Your library ─────────────────────────────────────────────────────────────

const words = s => fold(s).split(' ').filter(Boolean)

/**
 * Saved books matching the query. Every word must appear in the title,
 * author or series; "title by author" checks each part against its field.
 * Best matches first: title starts with the query, then title contains it.
 */
export function matchLibrary(books, q) {
  const parsed = parseQuery(q)
  if (parsed.isbn) return []   // saved books don't store an ISBN
  const has = (field, part) => words(part).every(w => fold(field).includes(w))

  const hits = books.filter(b => parsed.title
    ? has(b.title, parsed.title) && has(b.author, parsed.author)
    : has(`${b.title} ${b.author} ${b.series}`, parsed.text))

  const fq = fold(parsed.title || parsed.text)
  const rank = b => fold(b.title).startsWith(fq) ? 0 : fold(b.title).includes(fq) ? 1 : 2
  return hits.sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title)).slice(0, 20)
}

/** The saved copy of a catalog result: same ID, or same title and author */
function savedCopy(book, library) {
  if (!library) return null
  const fp = fingerprint(book)
  return library.find(b => b.id === book.googleBooksId) || library.find(b => fingerprint(b) === fp) || null
}

function librarySectionHTML(mine) {
  if (!mine.length) return ''
  return `
    <div class="search-section-label">In your library</div>
    ${mine.map(b => resultRowHTML({ ...b, existingShelf: b.shelf }, `data-lib-id="${esc(b.id)}"`)).join('')}
  `
}

// ── Book catalogs ────────────────────────────────────────────────────────────

function catalogSectionHTML(catalog, library, mineIds, query, mineCount) {
  if (!catalog) return mineCount ? '' : typeMoreHTML()
  const label = mineCount ? '<div class="search-section-label">More books</div>' : ''
  if (catalog === 'loading')   return label + loadingHTML(mineCount ? 3 : 5)
  if (catalog === 'error')     return label + errorHTML()
  if (catalog === 'ratelimit') return label + rateLimitHTML()

  // Skip books already listed above under "In your library"
  const rows = catalog.books
    .map((b, i) => ({ b, i, saved: savedCopy(b, library) }))
    .filter(r => !(r.saved && mineIds.has(r.saved.id)))

  // Google skipped for its daily limit gets its own explanation
  const down = catalog.failed.filter(f => !(f === 'google' && catalog.limited))
  const note = (icon, text) => `<div class="search-partial-note"><span class="material-symbols-rounded">${icon}</span>${text}</div>`
  const missing =
    (catalog.limited ? note('hourglass_empty', 'Google Books has reached its lookup limit for now, so these results come from the other catalogs.') : '') +
    (down.length ? note('info', `${down.map(f => SOURCE_NAMES[f]).join(' and ')} didn't respond, so some books may be missing. Try again in a moment.`) : '')

  if (!rows.length) {
    return mineCount
      ? `${missing}<div class="search-partial-note">No other matches in Google Books, Apple Books or Open Library.</div>`
      : missing + noResultsHTML(query)
  }
  return label + rows.map(({ b, i, saved }) =>
    resultRowHTML({ ...b, existingShelf: saved?.shelf || null }, `data-cat-index="${i}"`)).join('') + missing
}

function resultRowHTML(book, attrs = '') {
  const coverHTML = book.thumbnail
    ? `<img src="${esc(book.thumbnail)}" alt="${esc(book.title)}" loading="lazy" />`
    : ''

  const badge = book.existingShelf
    ? `<span class="search-result-badge">${SHELF_BADGE[book.existingShelf]}</span>`
    : `<span class="material-symbols-rounded" style="color:var(--md-on-surface-variant);font-size:20px">add</span>`

  return `
    <div class="search-result" ${attrs}>
      <div class="search-result-cover">${coverHTML}</div>
      <div class="search-result-info">
        <div class="search-result-title">${esc(book.title)}</div>
        <div class="search-result-author">${esc(book.author)}</div>
        <div style="display:flex;align-items:center;gap:6px;margin-top:4px;">
          ${book.publishedDate ? `<span class="body-small" style="color:var(--md-on-surface-variant)">${book.publishedDate.substring(0,4)}</span>` : ''}
          ${book.source === 'openlibrary' || book.source === 'apple' ? `<span class="source-badge">${SOURCE_NAMES[book.source]}</span>` : ''}
        </div>
      </div>
      ${badge}
    </div>
  `
}

function typeMoreHTML() {
  return `
    <div class="empty-state" style="padding-top:48px;">
      <span class="material-symbols-rounded">search</span>
      <div class="empty-state-title">Keep typing…</div>
      <div class="empty-state-body">Book catalogs are searched from 3 characters.</div>
    </div>
  `
}

function loadingHTML(count = 5) {
  return Array.from({ length: count }, () => `
    <div class="search-result">
      <div class="search-result-cover skeleton"></div>
      <div style="flex:1;display:flex;flex-direction:column;gap:8px;">
        <div class="skeleton" style="height:14px;border-radius:6px;width:80%"></div>
        <div class="skeleton" style="height:12px;border-radius:6px;width:50%"></div>
      </div>
    </div>
  `).join('')
}

function noResultsHTML(query) {
  return `
    <div class="empty-state">
      <span class="material-symbols-rounded">sentiment_dissatisfied</span>
      <div class="empty-state-title">No results for "${esc(query)}"</div>
      <div class="empty-state-body">Try <b>title by author</b> (e.g. "Circe by Madeline Miller") or the ISBN from the back cover. Still missing? Add it manually below.</div>
    </div>
  `
}

function errorHTML() {
  return `
    <div class="empty-state">
      <span class="material-symbols-rounded">wifi_off</span>
      <div class="empty-state-title">Couldn't reach Books API</div>
      <div class="empty-state-body">Check your connection and try again.</div>
    </div>
  `
}

function rateLimitHTML() {
  return `
    <div class="empty-state">
      <span class="material-symbols-rounded">hourglass_empty</span>
      <div class="empty-state-title">Search is taking a break</div>
      <div class="empty-state-body">Google Books has reached its lookup limit and the other catalogs didn't respond. Try again in a little while.</div>
    </div>
  `
}

export function destroySearch() {}
