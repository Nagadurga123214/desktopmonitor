const MAX_PENDING_QUEUE = 10;

export function isScreenshotCapturePermitted(monitorSettings) {
  return Boolean(
    monitorSettings &&
      typeof monitorSettings === 'object' &&
      monitorSettings.screenshots_enabled === true
  );
}

export function createScreenshotCaptureController({
  screenshotAPI = null,
  uploadScreenshot,
  onPolicyStop = null,
}) {
  let enabled = false;
  let intervalMinutes = 5;
  let queue = [];
  let flushing = false;
  let capturedUnsubscribe = null;

  const stopAndClearQueue = () => {
    queue = [];
    if (screenshotAPI && typeof screenshotAPI.stop === 'function') {
      screenshotAPI.stop();
    }
    if (typeof onPolicyStop === 'function') {
      onPolicyStop();
    }
  };

  const flush = async () => {
    if (!enabled) {
      stopAndClearQueue();
      return;
    }
    if (flushing || queue.length === 0) return;

    flushing = true;
    try {
      while (enabled && queue.length > 0) {
        const item = queue[0];
        await uploadScreenshot({
          image_base64: item.data,
          captured_at: item.capturedAt,
        });
        if (!enabled) {
          queue = [];
          break;
        }
        queue.shift();
      }
    } catch (err) {
      if (err?.status === 401 || err?.status === 403) {
        stopAndClearQueue();
        console.warn('Screenshot capture stopped:', err?.message || 'policy or session restriction');
        return;
      }
      console.error('Screenshot upload failed (queued for retry):', err);
    } finally {
      flushing = false;
    }
  };

  const handleCaptured = async ({ data, capturedAt } = {}) => {
    if (!enabled) {
      stopAndClearQueue();
      return { queued: false, reason: 'disabled_by_policy' };
    }
    if (!data) {
      return { queued: false, reason: 'empty_capture' };
    }

    queue.push({ data, capturedAt });
    if (queue.length > MAX_PENDING_QUEUE) {
      queue.shift();
    }
    await flush();
    return { queued: true };
  };

  const setPolicy = ({ enabled: nextEnabled, intervalMinutes: nextInterval = 5 } = {}) => {
    const allowed = Boolean(nextEnabled);
    const parsedInterval = Number(nextInterval);
    if (Number.isFinite(parsedInterval) && parsedInterval >= 1) {
      intervalMinutes = parsedInterval;
    }

    enabled = allowed;
    if (!enabled) {
      if (capturedUnsubscribe) {
        capturedUnsubscribe();
        capturedUnsubscribe = null;
      }
      stopAndClearQueue();
      return;
    }

    if (!screenshotAPI) return;

    if (typeof screenshotAPI.setIntervalMinutes === 'function') {
      screenshotAPI.setIntervalMinutes(intervalMinutes);
    }
    if (!capturedUnsubscribe && typeof screenshotAPI.onCaptured === 'function') {
      capturedUnsubscribe = screenshotAPI.onCaptured((payload) => handleCaptured(payload));
    }
    if (typeof screenshotAPI.start === 'function') {
      screenshotAPI.start();
    }
  };

  const dispose = () => {
    enabled = false;
    if (capturedUnsubscribe) {
      capturedUnsubscribe();
      capturedUnsubscribe = null;
    }
    stopAndClearQueue();
  };

  return {
    setPolicy,
    handleCaptured,
    flush,
    dispose,
    getState: () => ({
      enabled,
      intervalMinutes,
      queueLength: queue.length,
    }),
  };
}
