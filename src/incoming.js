// Book details handed to the app from outside, to pre-fill Add Book:
//   • Android's Share menu (the manifest's share_target): /share?title=&text=&url=
//   • the "Add to Shlvd" bookmark on a Goodreads page: /#add=<JSON>
// The fragment (#) keeps the bookmark's data out of the request to the
// server, so a long description can't make the URL too long.

import { parseGoodreadsText, splitTitleSeries, cleanAuthor, toDate } from './goodreads-paste.js'
import { parseIsbn } from './books-api.js'

const MAX = { title: 300, author: 300, series: 200, description: 6000 }
const clip = (s, n) => String(s ?? '').trim().slice(0, n)

/** &amp;, &#39;, &quot;… → characters (JSON-LD text is often entity-encoded) */
const decodeEntities = s => String(s ?? '')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&')

/** Keep only what the form uses, trimmed to sensible lengths */
function tidy(book) {
  const out = {}
  if (book.title) out.title = clip(book.title, MAX.title)
  if (book.author) out.author = clip(book.author, MAX.author)
  if (book.published) out.published = clip(book.published, 10)
  if (Number(book.pages) > 0) out.pages = Math.min(Math.round(Number(book.pages)), 20000)
  if (book.series) out.series = clip(book.series, MAX.series)
  if (book.seriesNumber) out.seriesNumber = clip(book.seriesNumber, 8)
  if (book.description) out.description = clip(book.description, MAX.description)
  if (book.isbn) out.isbn = book.isbn
  if (Array.isArray(book.genres)) out.genres = book.genres.slice(0, 15).map(g => clip(g, 60)).filter(Boolean)
  if (/^https:\/\/\S+$/i.test(book.cover || '')) out.cover = book.cover
  return out
}

/** From the Share menu: Goodreads' share text, e.g. "Title by Author … https://…" */
export function bookFromShare({ title = '', text = '', url = '' } = {}) {
  // The Goodreads app sends the title, plus "Check out this book on
  // Goodreads: <title> <link>" as the text. No author.
  const body = text
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^\s*check out this book on goodreads:?\s*/i, '')
    .trim()
  const repeat = title && body.toLowerCase() === title.trim().toLowerCase()
  const shared = [title, repeat ? '' : body].filter(Boolean).join('\n').trim()
  return { text: shared, book: tidy(parseGoodreadsText(shared)) }
}

/**
 * From the bookmark: the page's structured data (schema.org Book, which
 * Goodreads embeds) wins for the fields it has; the page text fills in the
 * rest (release date, series, description, genres).
 */
export function bookFromBookmark(data = {}) {
  const book = parseGoodreadsText(String(data.text || '').slice(0, 40000))
  const ld = data.ld && typeof data.ld === 'object' ? data.ld : {}

  if (ld.name) {
    const s = splitTitleSeries(decodeEntities(ld.name))
    book.title = s.title
    if (s.series && !book.series) { book.series = s.series; book.seriesNumber = s.seriesNumber }
  }
  const authors = [].concat(ld.author || [])
    .map(a => typeof a === 'string' ? a : a?.name)
    .filter(Boolean)
    .map(a => cleanAuthor(decodeEntities(a)))
  if (authors.length) book.author = [...new Set(authors)].join(', ')
  if (Number(ld.numberOfPages) > 0) book.pages = Number(ld.numberOfPages)
  const isbn = parseIsbn(String(ld.isbn || ''))
  if (isbn) book.isbn = isbn
  if (!book.published && ld.datePublished) book.published = toDate(ld.datePublished) || String(ld.datePublished).slice(0, 10)
  if (!book.description && ld.description) {
    book.description = decodeEntities(String(ld.description).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
  }
  const image = typeof ld.image === 'string' ? ld.image : ld.image?.url
  if (image) book.cover = String(image).replace(/^http:\/\//i, 'https://')

  return { book: tidy(book) }
}

/**
 * Details passed in by the Share menu or the bookmark, or null. Takes them
 * out of the address bar so a reload doesn't open Add Book again.
 */
export function takeIncomingBook(loc = location) {
  let found = null
  try {
    if (loc.pathname === '/share') {
      const p = new URLSearchParams(loc.search)
      found = bookFromShare({ title: p.get('title') || '', text: p.get('text') || '', url: p.get('url') || '' })
    } else if (loc.hash.startsWith('#add=')) {
      found = bookFromBookmark(JSON.parse(decodeURIComponent(loc.hash.slice(5))))
    }
  } catch (err) {
    console.warn('Couldn’t read the incoming book', err)
  }
  if (found || loc.pathname === '/share' || loc.hash.startsWith('#add=')) {
    history.replaceState(history.state, '', '/')
  }
  return found
}

/**
 * The "Add to Shlvd" bookmark: run on a book page, it collects the page's
 * schema.org Book data and visible text, then opens this app's Add Book with
 * them. It reads only the page the user is looking at and sends it straight
 * to the app; nothing goes anywhere else.
 */
export function bookmarkletCode(origin = location.origin) {
  const app = JSON.stringify(`${origin}/#add=`)
  const body = `(()=>{try{let ld=null;` +
    `for(const s of document.querySelectorAll('script[type="application/ld+json"]')){` +
      `try{const j=JSON.parse(s.textContent);const l=[].concat(j['@graph']||j);` +
      `const b=l.find(x=>x&&[].concat(x['@type']).some(t=>/Book/.test(t)));if(b){ld=b;break}}catch(e){}}` +
    `const text=document.body.innerText.slice(0,40000);` +
    `const u=${app}+encodeURIComponent(JSON.stringify({v:1,ld,text}));` +
    `if(!window.open(u,'_blank'))location.href=u` +
    `}catch(e){alert('Add to Shlvd: '+e.message)}})()`
  return `javascript:${body}`
}
