/**
 * Google Search Shortcuts Extension
 * Provides keyboard shortcuts for navigating Google search results and switching search types
 */

// ============================================================================
// CONFIGURATION
// ============================================================================

/** Maps keyboard shortcuts to Google search type parameters */
const SEARCH_TYPE_MAP = {
  'a': null,      // All (removes the search type parameter)
  'i': 'isch',    // Images
  'v': 'vid',     // Videos
  'n': 'nws',     // News
  'm': 'maps',    // Maps (special handling)
  's': 'shop',    // Shopping
  'b': 'bks',     // Books
  'f': 'finance', // Finance (special handling)
  'p': 'products', // Products (special handling)
  'o': 'ai'       // AI Mode (special handling)
};

const CONFIG = {
  MAX_RESULTS: 20,
  MIN_RESULT_HEIGHT: 15,
  MIN_RESULT_WIDTH: 50,
  INIT_RETRY_DELAY: 50,
  INIT_MAX_ATTEMPTS: 15,
  MUTATION_DEBOUNCE: 150,
  SCROLL_PADDING: 100
};

// ============================================================================
// STATE MANAGEMENT
// ============================================================================

/** Current state of the extension */
const state = {
  currentSelectedIndex: 0,
  searchResults: [],
  selectedElement: null,
  isInitialized: false,
  initializationTimeout: null,
  resultsCache: null,
  cacheTimestamp: 0,
  CACHE_DURATION: 100 // Cache results for 100ms to avoid redundant queries
};

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

/**
 * Extracts domain from URL
 * @param {string} url - The URL to extract domain from
 * @returns {string} Domain name without 'www.' prefix
 */
function getDomain(url) {
  try {
    const hostname = new URL(url).hostname;
    return hostname.replace(/^www\./, '');
  } catch (error) {
    console.warn('Failed to extract domain from URL:', url, error);
    return '';
  }
}

/**
 * Checks if the current page is a Google search results page
 * @returns {boolean} True if on Google search page
 */
function isGoogleSearchPage() {
  return window.location.hostname === 'www.google.com' && 
         window.location.pathname === '/search';
}

/**
 * Checks if user is typing in an input field
 * @param {HTMLElement} target - The event target element
 * @returns {boolean} True if target is an input field
 */
function isInputField(target) {
  if (!target) return false;
  
  const tagName = target.tagName;
  const isEditable = tagName === 'INPUT' || 
                     tagName === 'TEXTAREA' || 
                     target.isContentEditable;
  
  return isEditable;
}

/**
 * Checks if a link is a submenu/sitelink (not a main result)
 * @param {HTMLElement} link - The link element to check
 * @param {HTMLElement} container - The container element
 * @returns {boolean} True if link is a submenu
 */
function isSubmenuLink(link, container) {
  if (!link || !container) return false;

  // Check if this link is inside a sitelinks section
  const sitelinksContainer = link.closest('[role="list"]');
  if (sitelinksContainer) {
    const parentResult = sitelinksContainer.closest('[data-ved]');
    if (parentResult?.querySelector('h3')) {
      return true;
    }
  }
  
  // Check if this is a small link without an h3 title nearby
  const hasMainTitle = link.querySelector('h3') || 
                       link.closest('[data-ved]')?.querySelector('h3');
  if (!hasMainTitle) {
    const isInMainContainer = link.closest('[data-ved]')?.querySelector('h3');
    if (!isInMainContainer) {
      return true;
    }
  }
  
  // Check size - filter out very tiny links
  const rect = link.getBoundingClientRect();
  if (rect.height < CONFIG.MIN_RESULT_HEIGHT || 
      rect.width < CONFIG.MIN_RESULT_WIDTH) {
    return true;
  }
  
  // Check if this is clearly a submenu by comparing with main title
  const mainTitle = container?.querySelector('h3');
  if (mainTitle && link !== mainTitle.closest('a')) {
    const mainTitleRect = mainTitle.closest('a')?.getBoundingClientRect();
    if (mainTitleRect && rect.height < mainTitleRect.height * 0.6) {
      return true;
    }
  }
  
  return false;
}

/**
 * Checks if a URL should be excluded (Google internal links)
 * @param {string} url - The URL to check
 * @param {string} domain - The domain from the URL
 * @returns {boolean} True if URL should be excluded
 */
function shouldExcludeUrl(url, domain) {
  if (!url.startsWith('http')) return true;
  if (!domain) return true;
  
  // Exclude Google search/URL redirect links but allow other google.com subdomains
  return domain.includes('google.com/search') || 
         domain.includes('google.com/url');
}

// ============================================================================
// SEARCH RESULTS COLLECTION
// ============================================================================

/**
 * Gets all main search result links, filtering out submenus
 * Uses caching to improve performance
 * @returns {Array<HTMLElement>} Array of search result link elements
 */
function getSearchResults() {
  const now = Date.now();
  
  // Return cached results if still valid
  if (state.resultsCache && 
      (now - state.cacheTimestamp) < state.CACHE_DURATION) {
    return state.resultsCache;
  }

  const results = [];
  const seenUrls = new Set();
  
  try {
    // Primary strategy: Target main search result containers
    const searchContainers = document.querySelectorAll('[data-ved]');
    
    for (const container of searchContainers) {
      // Look for the main title link (h3 parent link)
      const titleLink = container.querySelector('h3')?.closest('a');
      
      if (titleLink?.href && !seenUrls.has(titleLink.href)) {
        const domain = getDomain(titleLink.href);
        
        if (!shouldExcludeUrl(titleLink.href, domain) && 
            !isSubmenuLink(titleLink, container)) {
          results.push(titleLink);
          seenUrls.add(titleLink.href);
        }
      }
      
      // Also look for other prominent links in the same container
      const otherLinks = container.querySelectorAll('a[href^="http"]');
      for (const link of otherLinks) {
        if (seenUrls.has(link.href) || link === titleLink) continue;
        
        const domain = getDomain(link.href);
        if (!shouldExcludeUrl(link.href, domain)) {
          const rect = link.getBoundingClientRect();
          const isProminent = rect.height > 25 && rect.width > 150;
          const hasGoodText = link.textContent?.trim().length > 10;
          
          if (isProminent && hasGoodText && !isSubmenuLink(link, container)) {
            results.push(link);
            seenUrls.add(link.href);
          }
        }
      }
    }
    
    // Fallback strategy: Broader search if we don't have many results
    if (results.length < 8) {
      const allLinks = document.querySelectorAll('a[href^="http"]');
      
      for (const link of allLinks) {
        if (seenUrls.has(link.href)) continue;
        
        const domain = getDomain(link.href);
        const hasTitle = link.querySelector('h3') || 
                        link.closest('[data-ved]')?.querySelector('h3');
        const isVisible = link.offsetHeight > CONFIG.MIN_RESULT_HEIGHT && 
                        link.offsetWidth > 80;
        const parentContainer = link.closest('[data-ved]');
        
        if (hasTitle && isVisible && parentContainer && 
            !shouldExcludeUrl(link.href, domain)) {
          if (!isSubmenuLink(link, parentContainer)) {
            results.push(link);
            seenUrls.add(link.href);
            
            if (results.length >= CONFIG.MAX_RESULTS) break;
          }
        }
      }
    }
  } catch (error) {
    console.error('Error collecting search results:', error);
  }
  
  // Cache the results
  const limitedResults = results.slice(0, CONFIG.MAX_RESULTS);
  state.resultsCache = limitedResults;
  state.cacheTimestamp = now;
  
  return limitedResults;
}

// ============================================================================
// RESULT HIGHLIGHTING & NAVIGATION
// ============================================================================

/**
 * Removes highlighting from the currently selected element
 */
function clearHighlight() {
  if (state.selectedElement) {
    state.selectedElement.style.outline = '';
    state.selectedElement.style.backgroundColor = '';
    state.selectedElement.style.boxShadow = '';
    state.selectedElement.style.borderRadius = '';
    state.selectedElement = null;
  }
}

/**
 * Highlights the selected search result
 * @param {number} index - Index of the result to highlight
 */
function highlightResult(index) {
  clearHighlight();

  if (index >= 0 && index < state.searchResults.length) {
    try {
      state.selectedElement = state.searchResults[index];
      
      // Add visual highlight
      state.selectedElement.style.outline = '3px solid #4285f4';
      state.selectedElement.style.boxShadow = '0 2px 8px rgba(66, 133, 244, 0.3)';
      state.selectedElement.style.borderRadius = '4px';
      
      // Smart auto-scroll: only scroll if element is not fully visible
      const rect = state.selectedElement.getBoundingClientRect();
      const windowHeight = window.innerHeight;
      const isFullyVisible = rect.top >= 0 && rect.bottom <= windowHeight;
      const isPartiallyVisible = rect.top < windowHeight && rect.bottom > 0;
      
      // Scroll if not fully visible or too close to edges
      if (!isFullyVisible || 
          (!isPartiallyVisible || 
           rect.top < CONFIG.SCROLL_PADDING || 
           rect.bottom > windowHeight - CONFIG.SCROLL_PADDING)) {
        state.selectedElement.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
          inline: 'nearest'
        });
      }
    } catch (error) {
      console.error('Error highlighting result:', error);
    }
  }
}

/**
 * Resets navigation state when switching search types
 */
function resetNavigationState() {
  state.currentSelectedIndex = 0;
  state.searchResults = [];
  state.isInitialized = false;
  clearHighlight();
  state.resultsCache = null;
  state.cacheTimestamp = 0;
}

/**
 * Navigates through search results
 * @param {string} direction - 'up' or 'down'
 */
function navigateResults(direction) {
  if (!state.isInitialized && !tryInitializeNavigation()) {
    return;
  }

  if (direction === 'down') {
    state.currentSelectedIndex = Math.min(
      state.currentSelectedIndex + 1, 
      state.searchResults.length - 1
    );
  } else if (direction === 'up') {
    state.currentSelectedIndex = Math.max(state.currentSelectedIndex - 1, 0);
  }

  highlightResult(state.currentSelectedIndex);
}

/**
 * Visits the currently selected search result
 */
function visitSelectedResult() {
  if (!state.isInitialized && !tryInitializeNavigation()) {
    return;
  }
  
  try {
    if (state.selectedElement?.href) {
      window.location.href = state.selectedElement.href;
    } else if (state.searchResults.length > 0 && state.searchResults[0]?.href) {
      // Fallback: go to the first result
      window.location.href = state.searchResults[0].href;
    }
  } catch (error) {
    console.error('Error visiting selected result:', error);
  }
}

// ============================================================================
// INITIALIZATION
// ============================================================================

/**
 * Attempts to initialize search result navigation
 * @returns {boolean} True if initialization was successful
 */
function tryInitializeNavigation() {
  if (state.isInitialized) return true;
  
  if (!isGoogleSearchPage()) {
    return false;
  }
  
  // Check if search results are present
  const hasResults = document.querySelector('[data-ved]') || 
                    document.querySelector('h3');
  
  if (hasResults) {
    try {
      state.searchResults = getSearchResults();
      state.currentSelectedIndex = 0;
      
      if (state.searchResults.length > 0) {
        highlightResult(state.currentSelectedIndex);
        state.isInitialized = true;
        return true;
      }
    } catch (error) {
      console.error('Error initializing navigation:', error);
    }
  }
  
  return false;
}

/**
 * Fast initialization with retry logic
 */
function fastInitialize() {
  if (tryInitializeNavigation()) {
    return;
  }
  
  let attempts = 0;
  
  const tryAgain = () => {
    attempts++;
    if (tryInitializeNavigation() || attempts >= CONFIG.INIT_MAX_ATTEMPTS) {
      return;
    }
    setTimeout(tryAgain, CONFIG.INIT_RETRY_DELAY);
  };
  
  setTimeout(tryAgain, CONFIG.INIT_RETRY_DELAY);
}

/**
 * Reinitializes navigation (e.g., after page content changes)
 */
function reinitializeNavigation() {
  if (!isGoogleSearchPage()) return;
  
  resetNavigationState();
  fastInitialize();
}

// ============================================================================
// SEARCH TYPE SWITCHING
// ============================================================================

/**
 * Handles switching to a different search type
 * @param {string} key - The keyboard shortcut key pressed
 */
function switchSearchType(key) {
  if (!(key in SEARCH_TYPE_MAP)) return;
  
  try {
    const url = new URL(window.location.href);
    const params = url.searchParams;
    const searchType = SEARCH_TYPE_MAP[key];
    const query = params.get('q');

    // Reset navigation state when changing search types
    resetNavigationState();

    // Special handling for Maps
    if (key === 'm') {
      if (query) {
        window.location.href = `https://www.google.com/maps/search/${encodeURIComponent(query)}`;
      }
      return;
    }

    // Special handling for Finance
    if (key === 'f') {
      if (query) {
        const financeUrl = new URL('https://www.google.com/search');
        financeUrl.searchParams.set('q', query);
        financeUrl.searchParams.set('tbm', 'fin');
        financeUrl.searchParams.set('source', 'lnms');
        
        // Preserve language and country settings
        const hl = params.get('hl');
        const gl = params.get('gl');
        if (hl) financeUrl.searchParams.set('hl', hl);
        if (gl) financeUrl.searchParams.set('gl', gl);
        
        window.location.href = financeUrl.toString();
      }
      return;
    }

    // Special handling for Products
    if (key === 'p') {
      if (query) {
        const productUrl = new URL(window.location.href);
        productUrl.searchParams.set('udm', '28');
        window.location.href = productUrl.toString();
      }
      return;
    }

    // Special handling for AI Mode - click the AI Mode tab
    if (key === 'o') {
      console.log('[AI Mode] Searching for AI Mode tab...');
      let aiModeTab = null;
      
      // Strategy 1: Look in the top navigation/tab area specifically
      // Google typically puts these tabs in a container near the top
      const possibleContainers = [
        ...document.querySelectorAll('[role="navigation"]'),
        ...document.querySelectorAll('[role="tablist"]'),
        ...document.querySelectorAll('div[class*="tab"]'),
        ...document.querySelectorAll('div[jsname]') // Google often uses jsname attributes
      ];
      
      console.log(`[AI Mode] Found ${possibleContainers.length} potential containers`);
      
      // Look through containers first (more targeted)
      for (const container of possibleContainers) {
        const links = container.querySelectorAll('a, [role="tab"], [role="link"]');
        
        for (const link of links) {
          const text = link.textContent?.trim() || '';
          const ariaLabel = link.getAttribute('aria-label') || '';
          
          console.log(`[AI Mode] Checking element: text="${text}", aria-label="${ariaLabel}"`);
          
          // Check if this is the AI Mode tab
          if (text === 'AI Mode' || 
              ariaLabel === 'AI Mode' ||
              text.toLowerCase() === 'ai mode' ||
              ariaLabel.toLowerCase() === 'ai mode') {
            aiModeTab = link;
            console.log('[AI Mode] Found AI Mode tab via container search!');
            break;
          }
        }
        
        if (aiModeTab) break;
      }
      
      // Strategy 2: Fallback - search all links on the page
      if (!aiModeTab) {
        console.log('[AI Mode] Container search failed, trying global search...');
        const allLinks = document.querySelectorAll('a[href], [role="tab"], [role="link"]');
        
        for (const link of allLinks) {
          const text = link.textContent?.trim() || '';
          const ariaLabel = link.getAttribute('aria-label') || '';
          
          // More lenient matching
          if (text === 'AI Mode' || 
              ariaLabel === 'AI Mode' ||
              text.toLowerCase() === 'ai mode' ||
              ariaLabel.toLowerCase() === 'ai mode') {
            // Make sure it's visible and in the top part of the page
            const rect = link.getBoundingClientRect();
            if (rect.top < 300 && link.offsetParent !== null) {
              aiModeTab = link;
              console.log('[AI Mode] Found AI Mode tab via global search!');
              break;
            }
          }
        }
      }
      
      // If found, click it
      if (aiModeTab) {
        console.log('[AI Mode] Clicking AI Mode tab...');
        try {
          aiModeTab.click();
          console.log('[AI Mode] Successfully clicked!');
        } catch (error) {
          console.error('[AI Mode] Error clicking AI Mode tab:', error);
          // Fallback: try dispatching a click event
          const clickEvent = new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            view: window
          });
          aiModeTab.dispatchEvent(clickEvent);
        }
      } else {
        console.warn('[AI Mode] AI Mode tab not found on the page');
      }
      return;
    }

    // Standard search type switching
    if (searchType && searchType !== 'finance' && searchType !== 'products' && searchType !== 'ai') {
      params.set('tbm', searchType);
    } else if (searchType === null) {
      // 'a' key: switch to "All" by removing search type parameters
      params.delete('tbm');
      params.delete('udm');
      window.location.href = url.toString();
      return;
    }

    window.location.href = url.toString();
  } catch (error) {
    console.error('Error switching search type:', error);
  }
}

// ============================================================================
// EVENT HANDLERS
// ============================================================================

/**
 * Main keyboard event handler
 * @param {KeyboardEvent} event - The keyboard event
 */
function handleKeyDown(event) {
  if (!isGoogleSearchPage()) return;
  
  const target = event.target;
  const isInInput = isInputField(target);
  const key = event.key.toLowerCase();

  // Arrow key navigation (only when not typing)
  if (!isInInput && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    event.preventDefault();
    navigateResults(event.key === 'ArrowDown' ? 'down' : 'up');
    return;
  }

  // Enter key to visit selected result (only when not typing)
  if (event.key === 'Enter' && !isInInput) {
    event.preventDefault();
    visitSelectedResult();
    return;
  }

  // Don't process search type shortcuts if typing in an input field
  if (isInInput) {
    return;
  }

  // Handle search type shortcuts
  if (key in SEARCH_TYPE_MAP) {
    event.preventDefault();
    switchSearchType(key);
  }
}

// ============================================================================
// INITIALIZATION & SETUP
// ============================================================================

/**
 * Sets up mutation observer for dynamic content
 */
function setupMutationObserver() {
  if (!isGoogleSearchPage()) return;
  
  let timeoutId;
  
  const observer = new MutationObserver(() => {
    if (isGoogleSearchPage() && !state.isInitialized) {
      clearTimeout(timeoutId);
      timeoutId = setTimeout(() => {
        fastInitialize();
      }, CONFIG.MUTATION_DEBOUNCE);
    }
  });
  
  try {
    observer.observe(document.body, {
      childList: true,
      subtree: true
    });
  } catch (error) {
    console.error('Error setting up mutation observer:', error);
  }
}

/**
 * Main initialization function
 */
function initialize() {
  // Set up keyboard event listener
  document.addEventListener('keydown', handleKeyDown);
  
  // Initialize immediately if DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      fastInitialize();
      setupMutationObserver();
    });
  } else {
    fastInitialize();
    setupMutationObserver();
  }
  
  // Also try when page is fully loaded
  window.addEventListener('load', () => {
    if (!state.isInitialized) {
      fastInitialize();
    }
  });
  
  // Reinitialize on navigation (for SPAs)
  let lastUrl = window.location.href;
  setInterval(() => {
    const currentUrl = window.location.href;
    if (currentUrl !== lastUrl) {
      lastUrl = currentUrl;
      reinitializeNavigation();
    }
  }, 500);
}

// Start the extension
initialize();
