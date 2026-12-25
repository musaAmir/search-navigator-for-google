/**
 * Search Navigator for Google
 * Keyboard navigation and search-vertical shortcuts for Google Search.
 */

// Google redirects these older tbm values to whatever each tab uses today.
const SEARCH_TYPE_MAP = {
  a: {},
  i: { tbm: 'isch' },
  v: { tbm: 'vid' },
  n: { tbm: 'nws' },
  b: { tbm: 'bks' },
  w: { udm: 'web' }
};
const OTHER_SHORTCUTS = ['m', 'f', 's', 'p', 'o'];
const RESULTS_PER_PAGE = 10;

const CONFIG = {
  INIT_RETRY_DELAY: 100,
  INIT_MAX_ATTEMPTS: 20,
  MUTATION_DEBOUNCE: 200,
  MUTATION_MAX_WAIT: 500,
  SCROLL_PADDING: 100
};

const state = {
  currentSelectedIndex: -1,
  searchResults: [],
  selectedElement: null,
  initialized: false,
  pageUrl: getPageUrl(),
  initTimeout: null,
  mutationTimeout: null,
  mutationDeadline: null
};

// Google changes only the hash for side panels (#sv=...); the results stay the same.
function getPageUrl() {
  return window.location.href.split('#')[0];
}

function isGoogleSearchPage() {
  const hostname = window.location.hostname.replace(/^www\./, '');
  return hostname === 'google.com' && window.location.pathname === '/search';
}

// Like closest(), but continues from a shadow root to the element that hosts it.
function closestAcrossShadow(element, selector) {
  for (let current = element; current instanceof Element; current = current.getRootNode().host) {
    const match = current.closest(selector);
    if (match) return match;
  }
  return null;
}

// The element an event really came from. event.target stops at the shadow host.
function getEventTarget(event) {
  return event.composedPath()[0] ?? event.target;
}

function getFocusedElement() {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element;
}

// Anything that handles keys by itself: text fields, players, open menus and modal dialogs.
function isTypingTarget(target) {
  return Boolean(
    closestAcrossShadow(
      target,
      'input, textarea, select, video, audio, [contenteditable]:not([contenteditable="false"]), ' +
      '[role="textbox"], [role="searchbox"], [role="combobox"], ' +
      '[role="menu"], [role="listbox"], [role="slider"], [role="dialog"][aria-modal="true"]'
    )
  );
}

function hasModifier(event) {
  return event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
}

// Google may rewrite a result link to google.com/url?url=<destination> when it is pressed.
function getDestinationUrl(rawUrl) {
  const url = new URL(rawUrl, window.location.href);
  if (url.hostname.replace(/^www\./, '') !== 'google.com' || url.pathname !== '/url') return url;

  const destination = url.searchParams.get('url') || url.searchParams.get('q');
  return destination ? new URL(destination, url) : url;
}

function isSameLink(a, b) {
  try {
    return getDestinationUrl(a.href).href === getDestinationUrl(b.href).href;
  } catch {
    return false;
  }
}

function shouldExcludeUrl(rawUrl) {
  try {
    const url = getDestinationUrl(rawUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;

    const hostname = url.hostname.replace(/^www\./, '');
    if (hostname !== 'google.com') return false;

    return url.pathname === '/url' ||
      url.pathname === '/search' ||
      url.pathname.startsWith('/search/');
  } catch {
    return true;
  }
}

function isVisible(element) {
  const rect = element.getBoundingClientRect();
  const style = window.getComputedStyle(element);
  return rect.width > 50 &&
    rect.height > 15 &&
    style.display !== 'none' &&
    style.visibility !== 'hidden';
}

function getSearchResults() {
  const root = document.querySelector('#search') || document.querySelector('main') || document;
  const results = [];
  const seenUrls = new Set();

  // The News tab marks its result titles with role="heading" and has no h3s.
  const isNews = new URL(window.location.href).searchParams.get('tbm') === 'nws';
  for (const heading of root.querySelectorAll(isNews ? 'h3, a[href] [role="heading"]' : 'h3')) {
    const link = heading.closest('a[href]');
    if (!link || !link.href || !isVisible(link) || shouldExcludeUrl(link.href)) continue;

    const normalizedUrl = getDestinationUrl(link.href).href;
    if (seenUrls.has(normalizedUrl)) continue;

    results.push(link);
    seenUrls.add(normalizedUrl);
  }

  return results;
}

function ensureStyles() {
  if (document.getElementById('gss-styles')) return;

  const style = document.createElement('style');
  style.id = 'gss-styles';
  style.textContent = `
    .gss-selected-result {
      outline: 3px solid #4285f4 !important;
      outline-offset: 2px !important;
      border-radius: 4px !important;
      box-shadow: 0 2px 8px rgba(66, 133, 244, .3) !important;
    }
    #gss-help {
      position: fixed;
      z-index: 2147483647;
      top: 72px;
      right: 24px;
      width: min(340px, calc(100vw - 48px));
      max-height: calc(100vh - 96px);
      overflow-y: auto;
      box-sizing: border-box;
      padding: 18px;
      border: 1px solid #dadce0;
      border-radius: 12px;
      color: #202124;
      background: #fff;
      box-shadow: 0 8px 28px rgba(60, 64, 67, .3);
      font: 14px/1.45 Arial, sans-serif;
    }
    #gss-help[hidden] { display: none !important; }
    #gss-help header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
      font-size: 17px;
      font-weight: 600;
    }
    #gss-help button {
      border: 0;
      border-radius: 50%;
      padding: 3px 8px;
      color: #5f6368;
      background: transparent;
      cursor: pointer;
      font-size: 20px;
    }
    #gss-help dl {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 7px 14px;
      margin: 0;
    }
    #gss-help dt { font-weight: 600; }
    #gss-help dd { margin: 0; color: #5f6368; }
    #gss-help kbd {
      display: inline-block;
      min-width: 18px;
      padding: 1px 5px;
      border: 1px solid #dadce0;
      border-radius: 4px;
      text-align: center;
      background: #f8f9fa;
      font: inherit;
    }
  `;
  (document.head || document.documentElement).appendChild(style);
}

function clearHighlight() {
  state.selectedElement?.classList.remove('gss-selected-result');
  state.selectedElement = null;
}

function highlightResult(index) {
  clearHighlight();
  const element = state.searchResults[index];
  if (!element?.isConnected) return;

  state.selectedElement = element;
  element.classList.add('gss-selected-result');
}

// Focus makes screen readers announce the result, and lets the browser handle
// Cmd/Ctrl+Enter (new tab) and Shift+Enter (new window) on its own.
function revealSelectedResult() {
  const element = state.selectedElement;
  if (!element) return;

  element.focus({ preventScroll: true });
  const rect = element.getBoundingClientRect();
  if (rect.top < CONFIG.SCROLL_PADDING ||
      rect.bottom > window.innerHeight - CONFIG.SCROLL_PADDING) {
    element.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
  }
}

function refreshResults() {
  const selected = state.selectedElement;
  const results = getSearchResults();

  state.searchResults = results;
  state.initialized = results.length > 0;

  if (!state.initialized) {
    clearHighlight();
    state.currentSelectedIndex = -1;
    return false;
  }

  if (selected) {
    const newIndex = results.findIndex((result) => result === selected || isSameLink(result, selected));
    if (newIndex >= 0) {
      state.currentSelectedIndex = newIndex;
      // Google keeps changing the page. Only mark the result here: scrolling or moving
      // focus would pull the user back while they read or type elsewhere.
      highlightResult(newIndex);
      return true;
    }
  }

  clearHighlight();
  state.currentSelectedIndex = -1;
  return true;
}

function initializeWithRetries() {
  let attempts = 0;

  const attempt = () => {
    attempts += 1;
    if (refreshResults() || attempts >= CONFIG.INIT_MAX_ATTEMPTS) return;
    state.initTimeout = window.setTimeout(attempt, CONFIG.INIT_RETRY_DELAY);
  };

  clearTimeout(state.initTimeout);
  attempt();
}

// Starts over when Google has switched to another search without reloading the page.
function handleUrlChange() {
  const pageUrl = getPageUrl();
  if (pageUrl === state.pageUrl) return false;

  state.pageUrl = pageUrl;
  // The old result must not keep focus, or Enter would still open it.
  if (state.selectedElement && document.activeElement === state.selectedElement) state.selectedElement.blur();
  clearHighlight();
  state.currentSelectedIndex = -1;
  state.initialized = false;
  initializeWithRetries();
  return true;
}

// Returns false when there is nothing to move to, so the arrow key can scroll as usual.
function navigateResults(direction) {
  // Google may have replaced the results since the last refresh.
  const isStale = !state.initialized || state.searchResults.some((result) => !result.isConnected);
  if (isStale && !refreshResults()) return false;

  const last = state.searchResults.length - 1;
  const current = state.currentSelectedIndex;
  let next;
  if (direction === 'down') {
    next = current + 1;
  } else {
    next = current === -1 ? last : current - 1;
  }
  if (next < 0 || next > last) return false;

  state.currentSelectedIndex = next;
  highlightResult(next);
  revealSelectedResult();
  return true;
}

function visitSelectedResult() {
  // If Google has just replaced the element, this finds the new one for the same link.
  if (!state.selectedElement?.isConnected) refreshResults();
  state.selectedElement?.click();
}

// Enter and the side arrows belong to whatever has focus, such as a link the user reached
// with Tab or a row of images. Only use them when that is nothing, or our own selection.
function isFocusFree() {
  const focused = document.activeElement;
  return !focused || focused === document.body || focused === state.selectedElement;
}

function getPageOffset(url) {
  return Number(new URL(url, window.location.href).searchParams.get('start')) || 0;
}

// Returns false when Google shows no link to that page of results.
function goToPage(step) {
  const target = getPageOffset(window.location.href) + step * RESULTS_PER_PAGE;
  if (target < 0) return false;

  const link = [...document.querySelectorAll('a[href*="/search?"]')].find((element) => {
    const url = new URL(element.href, window.location.href);
    return url.searchParams.get('q') === new URL(window.location.href).searchParams.get('q') &&
      /[?&]start=\d/.test(url.search) &&
      getPageOffset(url) === target;
  });
  if (!link) return false;

  navigateTo(link.href);
  return true;
}

function navigateTo(url) {
  window.location.assign(url);
}

// Same search in another tab. 'start' has to go too: it is the page number, and carrying
// it over opened page 3 of Images for someone on page 3 of All.
function buildSearchUrl(params) {
  const url = new URL(window.location.href);
  url.hash = '';
  for (const key of ['tbm', 'udm', 'start']) url.searchParams.delete(key);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

function findSearchTab(matches) {
  const links = document.querySelectorAll('[role="navigation"] a[href], [role="tablist"] a[href]');
  return [...links].find((element) => {
    const url = new URL(element.href, window.location.href);
    return matches(url.searchParams, element);
  });
}

function switchSearchType(key) {
  const query = new URL(window.location.href).searchParams.get('q');

  if (key === 'm') {
    if (query) navigateTo(`https://www.google.com/maps/search/${encodeURIComponent(query)}`);
    return;
  }

  if (key === 'f') {
    // Google Finance has no search address any more: tbm=fin drops the search and lands here.
    navigateTo('https://www.google.com/finance');
    return;
  }

  if (key === 's' || key === 'p') {
    // Google doesn't offer Shopping everywhere, and tbm=shop now falls back to All.
    const tab = findSearchTab((params) => params.get('udm') === '28' || params.get('tbm') === 'shop');
    navigateTo(tab ? tab.href : buildSearchUrl({ udm: '28' }));
    return;
  }

  if (key === 'o') {
    const tab = findSearchTab((params, element) =>
      params.get('udm') === '50' ||
      /ai mode/i.test(`${element.textContent || ''} ${element.getAttribute('aria-label') || ''}`)
    );
    if (tab) {
      tab.click();
    } else {
      navigateTo(buildSearchUrl({ udm: '50' }));
    }
    return;
  }

  navigateTo(buildSearchUrl(SEARCH_TYPE_MAP[key]));
}

function getHelpPanel() {
  let panel = document.getElementById('gss-help');
  if (panel) return panel;

  panel = document.createElement('aside');
  panel.id = 'gss-help';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Search Navigator help');
  panel.innerHTML = `
    <header>
      <span>Search Navigator</span>
      <button type="button" aria-label="Close help">&times;</button>
    </header>
    <dl>
      <dt><kbd>↑</kbd> <kbd>↓</kbd></dt><dd>Select a result</dd>
      <dt><kbd>Enter</kbd></dt><dd>Open selected result (with Cmd/Ctrl: new tab)</dd>
      <dt><kbd>←</kbd> <kbd>→</kbd></dt><dd>Previous or next page</dd>
      <dt><kbd>A</kbd></dt><dd>All</dd>
      <dt><kbd>I</kbd></dt><dd>Images</dd>
      <dt><kbd>V</kbd></dt><dd>Videos</dd>
      <dt><kbd>N</kbd></dt><dd>News</dd>
      <dt><kbd>W</kbd></dt><dd>Web links only</dd>
      <dt><kbd>M</kbd></dt><dd>Maps</dd>
      <dt><kbd>S</kbd></dt><dd>Shopping</dd>
      <dt><kbd>B</kbd></dt><dd>Books</dd>
      <dt><kbd>F</kbd></dt><dd>Finance (start page)</dd>
      <dt><kbd>O</kbd></dt><dd>AI Mode</dd>
    </dl>
  `;
  panel.querySelector('button').addEventListener('click', closeHelp);
  document.body.appendChild(panel);
  return panel;
}

let focusBeforeHelp = null;

function toggleHelp() {
  const panel = getHelpPanel();
  if (!panel.hidden) {
    closeHelp();
    return;
  }
  focusBeforeHelp = getFocusedElement();
  panel.hidden = false;
  panel.querySelector('button').focus();
}

function closeHelp() {
  const panel = document.getElementById('gss-help');
  // Leave focus alone if the user has already moved on, for example to the search box.
  const hadFocus = panel.contains(document.activeElement);
  panel.hidden = true;
  if (hadFocus) focusBeforeHelp?.focus?.({ preventScroll: true });
  focusBeforeHelp = null;
}

function handleKeyDown(event) {
  if (!isGoogleSearchPage() || event.defaultPrevented || event.isComposing) return;

  if (event.key === 'Escape') {
    const panel = document.getElementById('gss-help');
    if (panel && !panel.hidden) {
      closeHelp();
      event.preventDefault();
    }
    return;
  }

  if (isTypingTarget(getEventTarget(event)) || hasModifier(event)) return;

  // Enter pressed on the old selection must not open it in the new search.
  const wasOnSelection = state.selectedElement && document.activeElement === state.selectedElement;
  if (handleUrlChange() && event.key === 'Enter' && wasOnSelection) {
    event.preventDefault();
    return;
  }

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (navigateResults(event.key === 'ArrowDown' ? 'down' : 'up')) event.preventDefault();
    return;
  }

  // The rest leave the page, so a held key must not fire more than once.
  if (event.repeat) return;

  if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
    if (isFocusFree() && goToPage(event.key === 'ArrowRight' ? 1 : -1)) event.preventDefault();
    return;
  }

  if (event.key === 'Enter' && state.selectedElement && isFocusFree()) {
    event.preventDefault();
    visitSelectedResult();
    return;
  }

  const key = event.key.toLowerCase();
  if (key in SEARCH_TYPE_MAP || OTHER_SHORTCUTS.includes(key)) {
    event.preventDefault();
    switchSearchType(key);
  }
}

function setupMutationObserver() {
  const observer = new MutationObserver((mutations) => {
    const hasRelevantChanges = mutations.some((mutation) =>
      [...mutation.addedNodes, ...mutation.removedNodes].some((node) =>
        node instanceof Element && node.id !== 'gss-help' && node.id !== 'gss-styles'
      )
    );
    if (!hasRelevantChanges) return;

    // Wait for a pause in the changes, but not forever: some pages never stop changing.
    state.mutationDeadline ??= Date.now() + CONFIG.MUTATION_MAX_WAIT;
    const delay = Math.min(CONFIG.MUTATION_DEBOUNCE, Math.max(0, state.mutationDeadline - Date.now()));
    clearTimeout(state.mutationTimeout);
    state.mutationTimeout = window.setTimeout(() => {
      state.mutationDeadline = null;
      refreshResults();
    }, delay);
  });

  observer.observe(document.body, { childList: true, subtree: true });
}

function initialize() {
  if (!isGoogleSearchPage()) return;

  ensureStyles();
  document.addEventListener('keydown', handleKeyDown);
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'toggle-help') toggleHelp();
  });

  initializeWithRetries();
  setupMutationObserver();

  window.setInterval(handleUrlChange, 500);
}

initialize();
