// Reads book details out of text copied from a Goodreads book page, for the
// manual-add form. Nothing is fetched: the user copies the page (or part of
// it, or the app's share text) and pastes it. Goodreads lays its details out
// as label/value pairs ("ISBN" then "9781662525155 (ISBN10: …)"), which come
// out of a copy either on one line or on two.

import { parseIsbn } from './books-api.js'

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july',
  'august', 'september', 'october', 'november', 'december']
const DATE_RE = new RegExp(`\\b(${MONTHS.join('|')})\\s+(\\d{1,2}),?\\s+(\\d{4})\\b`, 'i')
const YEAR_RE = /\b(1[5-9]\d\d|20\d\d)\b/

// Field labels in the "This edition" block and around it
const LABELS = ['Format', 'Published', 'ISBN', 'ASIN', 'Language', 'Series', 'Setting',
  'Characters', 'Literary awards', 'Original title', 'Genres', 'This edition']
const isLabel = line => LABELS.some(l => line.toLowerCase() === l.toLowerCase())

// A line that starts the edition details under the description
const EDITION_LINE = /^(\d[\d,]*\s+pages\b|first published\b|(kindle|paperback|hardcover|mass market|audio(ble)?|ebook)\b.*|.*\bedition$)/i

// Site chrome a whole-page copy picks up before the title
const CHROME = /^(goodreads|home|my books|browse|community|search books|want to read|currently reading|read|rate this book|your rating:.*|edit my activity|shop this series|buy on .*|get a copy|kindle unlimited.*|\$\d.*|now|vote now|.*choice awards.*|last chance.*)$/i

// "1,009 ratings · 140 reviews" can copy as "1,009 ratings140 reviews"
const RATING_LINE = /^\d\.\d\d$|\b[\d,]+\s+ratings?|\b[\d,]+\s+reviews?\b/i
const MORE_LINE = /^(show (more|less)|\.\.\.more|…more)$/i

/** "November 10, 2026" → "2026-11-10"; a bare year stays a year */
export function toDate(text) {
  const m = String(text).match(DATE_RE)
  if (m) {
    const month = String(MONTHS.indexOf(m[1].toLowerCase()) + 1).padStart(2, '0')
    return `${m[3]}-${month}-${m[2].padStart(2, '0')}`
  }
  return String(text).match(YEAR_RE)?.[1] || ''
}

/** "Munro & Quinn (#2)" / "Munro & Quinn #2" → { name, number } */
function splitSeries(text) {
  const m = String(text).match(/^(.*?)[\s,]*\(?#\s*([\d.]+)\)?\s*$/)
  return m ? { name: m[1].trim(), number: m[2] } : { name: String(text).trim(), number: '' }
}

/** "Loreth Anne White (Goodreads Author)" → "Loreth Anne White" */
export const cleanAuthor = a => a.replace(/\s*\((goodreads author|editor|translator|illustrator|narrator)\)/gi, '').replace(/^by\s+/i, '').trim()

/** "Title (Series Name, #2)" → { title, series, seriesNumber } */
export function splitTitleSeries(raw) {
  const title = String(raw || '').replace(/[“”"]/g, '').trim()
  const m = title.match(/\s*\(([^()]+?),?\s*#\s*([\d.]+)\)\s*$/)
  return m
    ? { title: title.slice(0, m.index).trim(), series: m[1].trim(), seriesNumber: m[2] }
    : { title, series: '', seriesNumber: '' }
}

/**
 * Pull book details out of pasted Goodreads text. Returns only what it
 * found: { title, author, pages, published, isbn, series, seriesNumber,
 * description, genres }.
 */
export function parseGoodreadsText(text) {
  const lines = String(text || '')
    .replace(/\u00a0/g, ' ')  // no-break spaces
    .split(/\r?\n/)
    .map(l => l.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
  const all = lines.join('\n')
  const out = {}

  // Value for a label: the rest of its line, or the next line
  const valueOf = label => {
    const re = new RegExp(`^${label}\\b:?\\s*(.*)$`, 'i')
    const i = lines.findIndex(l => re.test(l))
    if (i < 0) return ''
    const rest = lines[i].match(re)[1]
    return rest || (lines[i + 1] && !isLabel(lines[i + 1]) ? lines[i + 1] : '')
  }

  // ISBN: from its label, else any valid ISBN-13 in the text
  const isbn = parseIsbn(valueOf('ISBN').split(/[\s(]/)[0]) ||
    (all.match(/\b97[89]\d{10}\b/g) || []).map(parseIsbn).find(Boolean)
  if (isbn) out.isbn = isbn

  const pages = all.match(/\b(\d[\d,]*)\s+pages\b/i)
  if (pages) out.pages = Number(pages[1].replace(/,/g, ''))

  // The book's original release ("First published"), else this edition's
  const firstPub = lines.find(l => /^first published\b/i.test(l))
  const published = toDate(firstPub || valueOf('Published'))
  if (published) out.published = published

  const seriesValue = valueOf('Series')
  if (seriesValue) {
    const s = splitSeries(seriesValue)
    if (s.name) { out.series = s.name; if (s.number) out.seriesNumber = s.number }
  }

  // Title and author sit just above the rating ("4.17", "1,009 ratings")
  const ratingAt = lines.findIndex(l => RATING_LINE.test(l))
  const head = (ratingAt >= 0 ? lines.slice(0, ratingAt) : lines.slice(0, 3))
    .filter(l => !CHROME.test(l) && !/^https?:\/\//i.test(l))
  let title = '', author = ''
  const byLine = head.find(l => /\s+by\s+/i.test(l))
  if (ratingAt >= 0 && head.length >= 2 && !/\s+by\s+/i.test(head.at(-2))) {
    title = head.at(-2)
    author = head.at(-1)
  } else if (byLine) {
    // Share text: "Where Bones Sleep: A Novella by Loreth Anne White"
    const m = byLine.replace(/^check out\s+/i, '').match(/^(.*)\s+by\s+(.+?)(?:\s+on goodreads.*)?$/i)
    if (m) { title = m[1]; author = m[2] }
  } else if (head.length) {
    title = head[0]
    if (head[1] && head[1].split(' ').length <= 5 && !/\d/.test(head[1])) author = head[1]
  }
  const split = splitTitleSeries(title)
  title = split.title
  if (split.series && !out.series) { out.series = split.series; out.seriesNumber = split.seriesNumber }
  if (title && !isLabel(title)) out.title = title
  if (author) out.author = cleanAuthor(author)

  // Description: from below the rating to "Show more", the genres or the
  // edition details
  if (ratingAt >= 0) {
    const desc = []
    for (const l of lines.slice(ratingAt + 1)) {
      if (RATING_LINE.test(l)) continue
      if (MORE_LINE.test(l) || isLabel(l) || /^genres\b/i.test(l) || EDITION_LINE.test(l)) break
      desc.push(l)
    }
    if (desc.length) out.description = desc.join('\n\n')
  }

  // Genres: the short lines after "Genres"
  const genresAt = lines.findIndex(l => /^genres$/i.test(l))
  if (genresAt >= 0) {
    const genres = []
    for (const l of lines.slice(genresAt + 1)) {
      if (MORE_LINE.test(l) || isLabel(l) || /^\d[\d,]*\s+pages\b|^first published\b|\bedition$/i.test(l) || l.split(' ').length > 4) break
      genres.push(l)
    }
    if (genres.length) out.genres = genres
  }

  return out
}
