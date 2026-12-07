const EXT_CFG = (typeof globalThis !== 'undefined' && globalThis.TD_EXTENSION_CONFIG) || {};
let currentApiBase =
  (EXT_CFG.environment === 'production'
    ? EXT_CFG.productionApiBaseUrl || EXT_CFG.defaultApiBaseUrl
    : EXT_CFG.devApiBaseUrl || EXT_CFG.defaultApiBaseUrl) || '';

function setStatusMessage(text, isSuccess = false) {
  const el = document.getElementById('syncMsg');
  if (!el) return;
  el.textContent = text || '';
  el.className = isSuccess ? 'ok' : 'err';
}

function refreshUI(overrideMessage = null, isSuccess = false) {
  chrome.runtime.sendMessage({ type: 'TD_GET_STATE' }, (state) => {
    if (chrome.runtime.lastError || !state || state.error) {
      setStatusMessage(
        chrome.runtime.lastError?.message || state?.error || 'Unable to contact tracker service worker.'
      );
      return;
    }

    if (state.apiBaseUrl) {
      currentApiBase = state.apiBaseUrl;
    }

    const apiInput = document.getElementById('apiUrl');
    if (apiInput && !apiInput.value && currentApiBase) {
      apiInput.value = currentApiBase;
    }

    const signedIn = Boolean(state.accessToken);
    document.getElementById('authState').textContent = signedIn ? 'Signed In' : 'Signed Out';
    document.getElementById('browserName').textContent = state.browserName || '-';
    document.getElementById('activeDomain').textContent = state.activeDomain || (state.isIdle ? 'Idle' : 'None');
    document.getElementById('queueCount').textContent = String((state.usageQueue || []).length);
    document.getElementById('lastSync').textContent = state.lastSyncAt
      ? new Date(state.lastSyncAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })
      : 'Never';

    if (state.lastSyncError) {
      setStatusMessage(state.lastSyncError, false);
    } else if (overrideMessage) {
      setStatusMessage(overrideMessage, isSuccess);
    } else {
      setStatusMessage('', false);
    }

    document.getElementById('loginBox').style.display = signedIn ? 'none' : 'block';
    document.getElementById('actionsBox').style.display = signedIn ? 'block' : 'none';
  });
}

document.getElementById('loginBtn').addEventListener('click', async () => {
  const apiInputVal = (document.getElementById('apiUrl')?.value || '').trim().replace(/\/+$/, '');
  const targetApiBase = apiInputVal || currentApiBase;
  const identifier = document.getElementById('identifier').value.trim();
  const password = document.getElementById('password').value;
  const errEl = document.getElementById('loginErr');
  errEl.textContent = '';

  if (!targetApiBase) {
    errEl.textContent = 'API Server URL is required (not configured for this build).';
    return;
  }
  try {
    const parsedUrl = new URL(targetApiBase);
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      errEl.textContent = 'API Server URL must use http:// or https://.';
      return;
    }
    currentApiBase = parsedUrl.origin;
  } catch {
    errEl.textContent = 'Enter a valid API Server URL.';
    return;
  }

  if (!identifier || !password) {
    errEl.textContent = 'Enter email/code and password.';
    return;
  }

  try {
    const res = await fetch(`${currentApiBase}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      errEl.textContent = data?.detail || `HTTP ${res.status}`;
      return;
    }
    chrome.runtime.sendMessage(
      { type: 'TD_SYNC_TOKEN', token: data.access_token, apiBaseUrl: currentApiBase },
      () => {
        document.getElementById('password').value = '';
        refreshUI('Signed in to Time Doctor.', true);
      }
    );
  } catch (err) {
    errEl.textContent = err?.message || 'Unable to reach FastAPI server.';
  }
});

document.getElementById('flushBtn').addEventListener('click', () => {
  const btn = document.getElementById('flushBtn');
  btn.disabled = true;
  btn.textContent = 'Syncing...';
  setStatusMessage('', false);

  chrome.runtime.sendMessage({ type: 'TD_FLUSH_NOW' }, (res) => {
    btn.disabled = false;
    btn.textContent = 'Sync Now';

    if (chrome.runtime.lastError) {
      setStatusMessage(chrome.runtime.lastError.message || 'Sync failed.');
      refreshUI();
      return;
    }

    if (res?.error) {
      refreshUI(res.error, false);
      return;
    }

    const synced = Number(res?.flushed || 0);
    const msg =
      synced > 0
        ? `Synced ${synced} visit(s) (${res.accepted || 0} saved, ${res.deduplicated || 0} deduplicated).`
        : 'Queue is up to date.';
    refreshUI(msg, true);
  });
});

document.getElementById('logoutBtn').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'TD_SYNC_TOKEN', token: null }, () => {
    refreshUI();
  });
});

refreshUI();
