chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;

  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'toggle-help' });
  } catch {
    // The current tab is not a supported Google Search page.
  }
});
