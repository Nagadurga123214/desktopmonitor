/* Syncs Time Doctor JWT session strictly from the local Time Doctor portal origin.
 * Never runs on external websites.
 */
(function syncPortalToken() {
  let lastSent = null;

  function pushToken() {
    try {
      const token = window.localStorage.getItem('access_token') || null;
      const apiBaseUrl = window.localStorage.getItem('td_api_base_url') || null;
      const sig = `${token || ''}::${apiBaseUrl || ''}`;
      if (sig === lastSent) return;
      const payload = { type: 'TD_SYNC_TOKEN', token };
      if (apiBaseUrl) {
        payload.apiBaseUrl = apiBaseUrl;
      }
      chrome.runtime.sendMessage(payload, (resp) => {
        if (chrome.runtime.lastError || !resp?.ok) return;
        lastSent = sig;
      });
    } catch {
      // Ignore if extension context invalidated
    }
  }

  pushToken();
  window.addEventListener('storage', pushToken);
  setInterval(pushToken, 5000);
})();
