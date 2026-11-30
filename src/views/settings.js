import { esc } from '../escape.js'
import { auth, signOutUser } from '../firebase.js'
import { backHandlerStack, popOwnHistoryEntry } from '../main.js'
import { openManageGenres } from './manage-genres.js'
import { getThemePref, setThemePref } from '../theme.js'
import { openSheet } from './sheet.js'
import { showSnackbar } from './shelves.js'
import { bookmarkletCode } from '../incoming.js'

// Settings page, opened from the cog on Profile: account, appearance,
// genre management and sign out. Slides in over the Profile view.

const THEMES = [['system', 'brightness_auto', 'System'], ['light', 'light_mode', 'Light'], ['dark', 'dark_mode', 'Dark']]

export function openSettingsPage() {
  const host = document.querySelector('#view-container .view')
  if (!host) return
  const user = auth.currentUser

  const page = document.createElement('div')
  page.className = 'settings-page'
  page.style.transform = 'translateX(100%)'
  page.innerHTML = `
    <div class="profile-bar">
      <button class="icon-btn settings-back" aria-label="Back">
        <span class="material-symbols-rounded">arrow_back</span>
      </button>
      <span class="botm-page-title">Settings</span>
    </div>
    <div class="settings-scroll">
      <div class="settings-account">
        <div class="pf-avatar pf-avatar--lg">
          ${user?.photoURL
            ? `<img src="${esc(user.photoURL)}" alt="" referrerpolicy="no-referrer" />`
            : '<span class="material-symbols-rounded">person</span>'}
        </div>
        <div class="settings-account-text">
          <div class="settings-account-name">${esc(user?.displayName || 'Reader')}</div>
          <div class="settings-account-email">${esc(user?.email || '')}</div>
        </div>
      </div>

      <div class="settings-label">Appearance</div>
      <div class="settings-group">
        <div class="settings-segmented" id="theme-chips" role="radiogroup" aria-label="Theme">
          ${THEMES.map(([id, icon, label]) => `
            <button class="settings-seg ${getThemePref() === id ? 'selected' : ''}" data-theme-pref="${id}"
              role="radio" aria-checked="${getThemePref() === id}">
              <span class="material-symbols-rounded">${icon}</span>${label}
            </button>`).join('')}
        </div>
      </div>

      <div class="settings-label">Library</div>
      <div class="settings-group">
        <button class="settings-row" id="settings-genres">
          <span class="material-symbols-rounded">sell</span>
          <span class="settings-row-text">Manage genres<small>Rename, merge and tidy genres</small></span>
          <span class="material-symbols-rounded settings-chevron">chevron_right</span>
        </button>
      </div>

      <div class="settings-label">Adding books</div>
      <div class="settings-group">
        <button class="settings-row" id="settings-bookmark">
          <span class="material-symbols-rounded">bookmark_add</span>
          <span class="settings-row-text">Add from Goodreads<small>Set up the "Add to Shlvd" bookmark</small></span>
          <span class="material-symbols-rounded settings-chevron">chevron_right</span>
        </button>
      </div>

      <div class="settings-label">Account</div>
      <div class="settings-group">
        <button class="settings-row settings-row--danger" id="settings-sign-out">
          <span class="material-symbols-rounded">logout</span>
          <span class="settings-row-text">Sign out</span>
        </button>
      </div>

      <div class="settings-version">${esc(versionText())}</div>
    </div>
  `
  host.appendChild(page)
  requestAnimationFrame(() => {
    page.style.transition = 'transform 300ms cubic-bezier(0,0,0,1)'
    page.style.transform = 'translateX(0)'
  })

  page.querySelector('.settings-back').addEventListener('click', () => closePage('manual'))
  page.querySelector('#settings-genres').addEventListener('click', () => openManageGenres())
  page.querySelector('#settings-bookmark').addEventListener('click', () => openBookmarkHelp())
  page.querySelector('#settings-sign-out').addEventListener('click', () => signOutUser())
  page.querySelector('#theme-chips').addEventListener('click', e => {
    const seg = e.target.closest('[data-theme-pref]')
    if (!seg) return
    page.querySelectorAll('[data-theme-pref]').forEach(s => {
      s.classList.toggle('selected', s === seg)
      s.setAttribute('aria-checked', s === seg)
    })
    setThemePref(seg.dataset.themePref)
  })

  history.pushState({ settings: true }, '')
  function closePage(source) {
    const idx = backHandlerStack.indexOf(closePage)
    if (idx !== -1) backHandlerStack.splice(idx, 1)
    if (source !== 'popstate') popOwnHistoryEntry()
    page.style.transition = 'transform 250ms cubic-bezier(0.3,0,1,1)'
    page.style.transform = 'translateX(100%)'
    setTimeout(() => page.remove(), 260)
  }
  backHandlerStack.push(closePage)
}

/** "Version 9b11540 · Nov 30, 2026" — the code this build was made from */
function versionText() {
  const info = typeof __APP_BUILD__ === 'object' ? __APP_BUILD__ : null
  if (!info) return 'Version: development'
  const date = new Date(info.commitDate || info.builtAt)
  const day = isNaN(date) ? '' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  return `Version ${info.commit}${day ? ` · ${day}` : ''}`
}

/** How to set up the "Add to Shlvd" bookmark, and the Share menu */
function openBookmarkHelp() {
  const code = bookmarkletCode()
  const { sheet } = openSheet(`
    <div class="sheet-body bookmark-help">
      <div class="sheet-title" style="font-size:1.1rem;">Add from Goodreads</div>

      <div class="bookmark-help-section">
        <div class="bookmark-help-heading"><span class="material-symbols-rounded">share</span>From the Goodreads app</div>
        <p>On a book, tap <b>Share</b> and choose <b>shlvd</b>. Add Book opens with the title and author filled in. Shlvd needs to be installed on your home screen to appear in the Share menu.</p>
      </div>

      <div class="bookmark-help-section">
        <div class="bookmark-help-heading"><span class="material-symbols-rounded">bookmark_add</span>From goodreads.com in Chrome</div>
        <p>The "Add to Shlvd" bookmark fills in everything, including the cover. Set it up once:</p>
        <ol>
          <li>Tap <b>Copy bookmark code</b> below.</li>
          <li>In Chrome, open any page and bookmark it (<b>⋮</b> → <b>☆</b>).</li>
          <li>Edit that bookmark: name it <b>Add to Shlvd</b> and replace its URL with the copied code.</li>
        </ol>
        <p>Then on any Goodreads book page, tap the address bar, type <b>Add to Shlvd</b> and tap the bookmark in the suggestions.</p>
        <button class="btn btn-filled" id="copy-bookmark" style="width:100%;height:48px">
          <span class="material-symbols-rounded">content_copy</span>
          Copy bookmark code
        </button>
        <p class="bookmark-help-note">On a computer you can drag this link to the bookmarks bar instead: <a class="bookmark-drag" id="bookmark-drag">Add to Shlvd</a></p>
      </div>
    </div>
  `)
  // Set as a property, not in the HTML, so the code isn't escaped or run
  const drag = sheet.querySelector('#bookmark-drag')
  drag.setAttribute('href', code)
  drag.addEventListener('click', e => { e.preventDefault(); showSnackbar('Drag it to your bookmarks bar, or use Copy bookmark code') })

  sheet.querySelector('#copy-bookmark').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code)
      showSnackbar('Bookmark code copied')
    } catch {
      // Clipboard blocked: select the code so it can be copied by hand
      const box = document.createElement('textarea')
      box.className = 'notes-textarea'
      box.value = code
      box.readOnly = true
      sheet.querySelector('#copy-bookmark').after(box)
      box.select()
      showSnackbar('Copy the selected code')
    }
  })
}
