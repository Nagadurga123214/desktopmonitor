import { useEffect, useRef } from 'react';
import { apiRequest } from '../services/apiClient';
import { createScreenshotCaptureController } from '../lib/screenshotPolicy';

export function useScreenshotUploader(user, intervalMinutes = 5, captureAllowed = false) {
  const controllerRef = useRef(null);

  const ensureController = () => {
    if (!controllerRef.current && typeof window !== 'undefined') {
      controllerRef.current = createScreenshotCaptureController({
        screenshotAPI: window.screenshotAPI || null,
        uploadScreenshot: (body) =>
          apiRequest('/screenshots', {
            method: 'POST',
            body: JSON.stringify(body),
          }),
      });
    }
    return controllerRef.current;
  };

  useEffect(() => {
    const controller = ensureController();
    if (!controller) return undefined;

    controller.setPolicy({
      enabled: Boolean(user && captureAllowed),
      intervalMinutes,
    });
  }, [user, intervalMinutes, captureAllowed]);

  useEffect(() => {
    const controller = ensureController();
    if (!controller) return undefined;

    const handleOnline = () => {
      controller.flush();
    };
    window.addEventListener('online', handleOnline);

    return () => {
      window.removeEventListener('online', handleOnline);
      controller.dispose();
      controllerRef.current = null;
    };
  }, []);
}
