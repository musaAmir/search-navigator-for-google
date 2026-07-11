/**
 * Google Search Shortcuts
 * Keyboard navigation and search-vertical shortcuts for Google Search.
 */

const SEARCH_TYPE_MAP = {
  a: null,
  i: 'isch',
  v: 'vid',
  n: 'nws',
  s: 'shop',
  b: 'bks'
};

const CONFIG = {
  MAX_RESULTS: 20,
  INIT_RETRY_DELAY: 100,
  INIT_MAX_ATTEMPTS: 20,
  MUTATION_DEBOUNCE: 200,
  SCROLL_PADDING: 100
};

const state = {
  currentSelectedIndex: -1,
  searchResults: [],
  selectedElement: null,
  initialized: false,
  mutationTimeout: null
};

function isGoogleSearchPage() {
  const hostname = window.location.hostname.replace(/^www\./, '');
  return hostname === 'google.com' && window.location.pathname === '/search';
}

function isTypingTarget(target) {
  if (!(target instanceof Element)) return false;

  return Boolean(
    target.closest(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"]), ' +
      '[role="textbox"], [role="searchbox"], [role="combobox"]'
    )
  );
}

function hasModifier(event) {
  return event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
}

function shouldExcludeUrl(rawUrl) {
  try {
    const url = new URL(rawUrl, window.location.href);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;

    const hostname = url.hostname.replace(/^www\./, '');
    const isGoogleHost = hostname === 'google.com' || hostname.endsWith('.google.com');
    if (!isGoogleHost) return false;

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

  for (const heading of root.querySelectorAll('h3')) {
    const link = heading.closest('a[href]');
    if (!link || !link.href || !isVisible(link) || shouldExcludeUrl(link.href)) continue;

    const normalizedUrl = new URL(link.href, window.location.href).href;
    if (seenUrls.has(normalizedUrl)) continue;

    results.push(link);
    seenUrls.add(normalizedUrl);
    if (results.length >= CONFIG.MAX_RESULTS) break;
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

  const rect = element.getBoundingClientRect();
  if (rect.top < CONFIG.SCROLL_PADDING ||
      rect.bottom > window.innerHeight - CONFIG.SCROLL_PADDING) {
    element.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
  }
}

function refreshResults({ preserveSelection = true } = {}) {
  const selectedUrl = preserveSelection ? state.selectedElement?.href : null;
  const results = getSearchResults();

  state.searchResults = results;
  state.initialized = results.length > 0;

  if (!state.initialized) {
    clearHighlight();
    state.currentSelectedIndex = -1;
    return false;
  }

  if (selectedUrl) {
    const newIndex = results.findIndex((result) => result.href === selectedUrl);
    if (newIndex >= 0) {
      state.currentSelectedIndex = newIndex;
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
    if (refreshResults({ preserveSelection: false }) || attempts >= CONFIG.INIT_MAX_ATTEMPTS) return;
    window.setTimeout(attempt, CONFIG.INIT_RETRY_DELAY);
  };

  attempt();
}

function navigateResults(direction) {
  if (!state.initialized && !refreshResults({ preserveSelection: false })) return;

  if (direction === 'down') {
    state.currentSelectedIndex = Math.min(
      state.currentSelectedIndex + 1,
      state.searchResults.length - 1
    );
  } else if (state.currentSelectedIndex === -1) {
    state.currentSelectedIndex = state.searchResults.length - 1;
  } else {
    state.currentSelectedIndex = Math.max(state.currentSelectedIndex - 1, 0);
  }

  highlightResult(state.currentSelectedIndex);
}

function visitSelectedResult() {
  if (!state.selectedElement?.isConnected) return;
  state.selectedElement.click();
}

function buildSearchUrl(updates, removals = []) {
  const url = new URL(window.location.href);
  for (const key of removals) url.searchParams.delete(key);
  for (const [key, value] of Object.entries(updates)) url.searchParams.set(key, value);
  return url.toString();
}

function switchSearchType(key) {
  const currentUrl = new URL(window.location.href);
  const query = currentUrl.searchParams.get('q');

  if (key === 'm') {
    if (query) window.location.assign(`https://www.google.com/maps/search/${encodeURIComponent(query)}`);
    return;
  }

  if (key === 'p') {
    window.location.assign(buildSearchUrl({ udm: '28' }, ['tbm']));
    return;
  }

  if (key === 'f') {
    window.location.assign(buildSearchUrl({ tbm: 'fin' }, ['udm']));
    return;
  }

  if (key === 'o') {
    const candidates = document.querySelectorAll(
      '[role="navigation"] a, [role="tablist"] a, a[role="tab"], a[href*="udm=50"]'
    );
    const aiModeTab = [...candidates].find((element) => {
      const label = `${element.textContent || ''} ${element.getAttribute('aria-label') || ''}`;
      return /ai mode/i.test(label) || element.href?.includes('udm=50');
    });
    if (aiModeTab) {
      aiModeTab.click();
    } else {
      window.location.assign(buildSearchUrl({ udm: '50' }, ['tbm']));
    }
    return;
  }

  if (!(key in SEARCH_TYPE_MAP)) return;
  const searchType = SEARCH_TYPE_MAP[key];
  if (searchType === null) {
    window.location.assign(buildSearchUrl({}, ['tbm', 'udm']));
  } else {
    window.location.assign(buildSearchUrl({ tbm: searchType }, ['udm']));
  }
}

function getHelpPanel() {
  let panel = document.getElementById('gss-help');
  if (panel) return panel;

  panel = document.createElement('aside');
  panel.id = 'gss-help';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Google Search Shortcuts help');
  panel.innerHTML = `
    <header>
      <span>Google Search Shortcuts</span>
      <button type="button" aria-label="Close help">&times;</button>
    </header>
    <dl>
      <dt><kbd>↑</kbd> <kbd>↓</kbd></dt><dd>Select a result</dd>
      <dt><kbd>Enter</kbd></dt><dd>Open selected result</dd>
      <dt><kbd>A</kbd></dt><dd>All</dd>
      <dt><kbd>I</kbd></dt><dd>Images</dd>
      <dt><kbd>V</kbd></dt><dd>Videos</dd>
      <dt><kbd>N</kbd></dt><dd>News</dd>
      <dt><kbd>M</kbd></dt><dd>Maps</dd>
      <dt><kbd>S</kbd></dt><dd>Shopping</dd>
      <dt><kbd>B</kbd></dt><dd>Books</dd>
      <dt><kbd>F</kbd></dt><dd>Finance</dd>
      <dt><kbd>P</kbd></dt><dd>Products</dd>
      <dt><kbd>O</kbd></dt><dd>AI Mode</dd>
    </dl>
  `;
  panel.querySelector('button').addEventListener('click', () => { panel.hidden = true; });
  document.body.appendChild(panel);
  return panel;
}

function toggleHelp() {
  const panel = getHelpPanel();
  panel.hidden = !panel.hidden;
  if (!panel.hidden) panel.querySelector('button').focus();
}

function handleKeyDown(event) {
  if (!isGoogleSearchPage() || event.defaultPrevented || event.isComposing) return;

  if (event.key === 'Escape') {
    const panel = document.getElementById('gss-help');
    if (panel && !panel.hidden) {
      panel.hidden = true;
      event.preventDefault();
    }
    return;
  }

  if (isTypingTarget(event.target) || hasModifier(event)) return;

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    navigateResults(event.key === 'ArrowDown' ? 'down' : 'up');
    return;
  }

  if (event.key === 'Enter' && state.selectedElement) {
    event.preventDefault();
    visitSelectedResult();
    return;
  }

  const key = event.key.toLowerCase();
  if (key in SEARCH_TYPE_MAP || ['m', 'f', 'p', 'o'].includes(key)) {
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

    clearTimeout(state.mutationTimeout);
    state.mutationTimeout = window.setTimeout(() => refreshResults(), CONFIG.MUTATION_DEBOUNCE);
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

  let lastUrl = window.location.href;
  window.setInterval(() => {
    if (window.location.href === lastUrl) return;
    lastUrl = window.location.href;
    clearHighlight();
    state.currentSelectedIndex = -1;
    state.initialized = false;
    initializeWithRetries();
  }, 500);
}

initialize();
