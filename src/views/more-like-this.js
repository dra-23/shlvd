import { esc } from '../escape.js'
import { getAllBooks, addBook, getGenreList } from '../db.js'
import { titleKey } from '../books-api.js'
import { matchGenre } from '../genres.js'
import { moreLikeThis } from '../recommendations.js'
import { showSnackbar } from './shelves.js'

// "More like this" at the bottom of a book's page: later books in its
// series, more by the author, and similar books by others. It loads only
// once scrolled near, since the similar-books step asks Gemini.

export function moreLikeThisHTML() {
  const skeleton = Array.from({ length: 4 }, (_, i) => `
    <div class="fy-card fy-skel" style="--i:${i}" aria-hidden="true">
      <div class="fy-skel-cover skeleton"></div>
      <div class="fy-skel-line skeleton"></div>
      <div class="fy-skel-line fy-skel-line--short skeleton"></div>
    </div>`).join('')
  return `
    <section class="bd-card bd-more-like" id="more-like-this" aria-busy="true">
      <h3 class="bd-card-title"><span class="material-symbols-rounded">auto_awesome</span>More like this</h3>
      <div class="fy-row bd-more-row">${skeleton}</div>
    </section>`
}

/**
 * Fill the section in `sheet` for `book`. `openBook(book, shelf)` opens a
 * suggestion's own page (passed in to avoid an import cycle).
 */
export function mountMoreLikeThis(sheet, book, openBook) {
  const section = sheet.querySelector('#more-like-this')
  if (!section) return
  const row = section.querySelector('.bd-more-row')
  let items = []
  let library = []

  const ownedCopy = b => library.find(x => titleKey(x.title) === titleKey(b.title))

  const cardHTML = (item, i) => {
    const b = item.book
    const owned = ownedCopy(b)
    return `
      <div class="fy-card" style="--i:${i % 6}">
        <button class="fy-cover" data-open="${i}" aria-label="${esc(b.title)}">
          ${b.thumbnail ? `<img src="${esc(b.thumbnail)}" alt="" loading="lazy" />`
            : `<div class="book-cover-placeholder" style="width:100%;height:100%;"><span class="material-symbols-rounded">menu_book</span></div>`}
        </button>
        <span class="fy-title">${esc(b.title)}</span>
        <span class="fy-author">${esc(b.author)}</span>
        <span class="fy-reason">${esc(item.reason)}</span>
        ${owned
          ? `<span class="fy-action done">On a shelf</span>`
          : `<button class="fy-action" data-add="${i}"><span class="material-symbols-rounded">add</span>TBR</button>`}
      </div>`
  }

  const render = () => {
    section.setAttribute('aria-busy', 'false')
    if (!items.length) { section.hidden = true; return }
    row.innerHTML = items.map(cardHTML).join('')
    row.classList.add('fy-enter')
  }

  const load = async () => {
    try {
      library = await getAllBooks().catch(() => [])
      items = await moreLikeThis(book, library)
    } catch (err) {
      console.error('More like this', err)
      items = []
    }
    if (section.isConnected) render()
  }

  // Covers fade in as they arrive, as on For you
  row.addEventListener('load', e => { if (e.target.tagName === 'IMG') e.target.classList.add('loaded') }, true)

  row.addEventListener('click', async e => {
    const open = e.target.closest('[data-open]')
    if (open) {
      const b = items[Number(open.dataset.open)]?.book
      const owned = b && ownedCopy(b)
      if (b) openBook(owned || b, owned?.shelf || null)
      return
    }
    const add = e.target.closest('[data-add]')
    if (add) {
      const b = items[Number(add.dataset.add)]?.book
      if (!b) return
      add.disabled = true
      try {
        const genres = await getGenreList().catch(() => [])
        const entry = {
          googleBooksId: b.googleBooksId, title: b.title, author: b.author, thumbnail: b.thumbnail,
          pageCount: b.pageCount, shelf: 'want', description: b.description, dateReleased: b.publishedDate,
          genre: (b.categories || []).map(c => matchGenre(c, genres)).find(Boolean) || '',
        }
        await addBook(entry)
        library.push({ ...entry, id: b.googleBooksId, shelf: 'want' })
        add.outerHTML = `<span class="fy-action done">On TBR</span>`
        showSnackbar(`Added ${b.title} to TBR`)
      } catch (err) {
        console.error(err)
        add.disabled = false
        showSnackbar('Something went wrong')
      }
    }
  })

  // Load when the section comes near the screen
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(entries => {
      if (entries.some(en => en.isIntersecting)) { io.disconnect(); load() }
    }, { rootMargin: '0px 0px 400px 0px' })
    io.observe(section)
  } else {
    load()
  }
}
