import { API_BASE_URL } from '../services/apiClient.js';

export const BRANDING_UPDATED_EVENT = 'td-branding-updated';

const DEFAULT_BRANDING = {
  organization_name: 'TechnoMold Workspace',
  company_tagline: 'Enterprise Workforce Telemetry & Productivity',
  accent_color: '#14532D',
  has_custom_logo: false,
  logo_url: null,
  resolved_logo_url: null,
};

export function notifyBrandingUpdated(detail = null) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(BRANDING_UPDATED_EVENT, { detail }));
  }
}

export async function fetchPublicBranding() {
  try {
    const res = await fetch(`${API_BASE_URL}/auth/branding`, { cache: 'no-store' });
    if (!res.ok) return DEFAULT_BRANDING;
    const data = await res.json();
    const resolvedUrl = data?.logo_url ? `${API_BASE_URL}${data.logo_url}` : null;
    return {
      ...DEFAULT_BRANDING,
      ...data,
      resolved_logo_url: resolvedUrl,
    };
  } catch {
    return DEFAULT_BRANDING;
  }
}

/**
 * Pure bounding-box analyzer for RGBA pixel arrays.
 * Detects transparent or uniform outer margin padding and dark background boxes
 * non-destructively without modifying the original asset.
 */
export function computeLogoMetrics(rgba, width, height, padPx = 4) {
  if (!rgba || width <= 0 || height <= 0) {
    return null;
  }

  const insetX = width > 200 ? Math.min(16, Math.floor(width * 0.02)) : 0;
  const insetY = height > 100 ? Math.min(16, Math.floor(height * 0.04)) : 0;
  const idxAt = (x, y) => (y * width + x) * 4;

  const outerCorners = [
    idxAt(0, 0),
    idxAt(width - 1, 0),
    idxAt(0, height - 1),
    idxAt(width - 1, height - 1),
  ];
  const sampleCorners = [
    idxAt(insetX, insetY),
    idxAt(width - 1 - insetX, insetY),
    idxAt(insetX, height - 1 - insetY),
    idxAt(width - 1 - insetX, height - 1 - insetY),
  ];

  const transparentBg = outerCorners.every((i) => rgba[i + 3] < 20) && sampleCorners.every((i) => rgba[i + 3] < 20);

  const bgR = rgba[sampleCorners[0]];
  const bgG = rgba[sampleCorners[0] + 1];
  const bgB = rgba[sampleCorners[0] + 2];
  const uniformOpaqueBg =
    !transparentBg &&
    sampleCorners.every(
      (i) =>
        rgba[i + 3] >= 64 &&
        Math.abs(rgba[i] - bgR) <= 28 &&
        Math.abs(rgba[i + 1] - bgG) <= 28 &&
        Math.abs(rgba[i + 2] - bgB) <= 28
    );

  const isDarkBackground = uniformOpaqueBg && bgR + bgG + bgB < 210;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = insetY; y < height - insetY; y++) {
    const rowOff = y * width * 4;
    for (let x = insetX; x < width - insetX; x++) {
      const i = rowOff + x * 4;
      const a = rgba[i + 3];
      let isForeground = false;
      if (transparentBg) {
        isForeground = a > 18;
      } else if (uniformOpaqueBg) {
        if (a > 24) {
          const dr = Math.abs(rgba[i] - bgR);
          const dg = Math.abs(rgba[i + 1] - bgG);
          const db = Math.abs(rgba[i + 2] - bgB);
          isForeground = dr > 25 || dg > 25 || db > 25;
        }
      } else {
        isForeground = a > 18;
      }

      if (isForeground) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return {
      cropX: 0,
      cropY: 0,
      cropW: width,
      cropH: height,
      compactW: width,
      compactH: height,
      isDarkBackground,
      hasUniformBg: uniformOpaqueBg,
      bgR,
      bgG,
      bgB,
    };
  }

  const cropX = Math.max(0, minX - padPx);
  const cropY = Math.max(0, minY - padPx);
  const cropW = Math.min(width - cropX, maxX - minX + 1 + padPx * 2);
  const cropH = Math.min(height - cropY, maxY - minY + 1 + padPx * 2);

  // If the trimmed logo is a wide horizontal lockup (ratio > 1.75), find the left icon boundary
  // so collapsed sidebar mode can display the clean emblem mark without squishing text.
  let compactW = cropW;
  const compactH = cropH;
  if (cropW / Math.max(1, cropH) > 1.75) {
    const searchLimitX = Math.min(cropX + cropW, cropX + Math.round(cropH * 1.45));
    let lastColWithInk = cropX;
    let gapRun = 0;
    let gapEnd = -1;

    for (let x = cropX; x < searchLimitX; x++) {
      let colHasInk = false;
      for (let y = cropY; y < cropY + cropH; y++) {
        const i = (y * width + x) * 4;
        const a = rgba[i + 3];
        if (transparentBg ? a > 18 : uniformOpaqueBg ? a > 24 && (Math.abs(rgba[i] - bgR) > 25 || Math.abs(rgba[i + 1] - bgG) > 25 || Math.abs(rgba[i + 2] - bgB) > 25) : a > 18) {
          colHasInk = true;
          break;
        }
      }
      if (colHasInk) {
        if (gapRun >= 6 && lastColWithInk > cropX + Math.round(cropH * 0.45)) {
          gapEnd = lastColWithInk + 2;
          break;
        }
        lastColWithInk = x;
        gapRun = 0;
      } else {
        gapRun += 1;
      }
    }

    if (gapEnd > cropX) {
      compactW = Math.min(cropW, gapEnd - cropX);
    } else {
      compactW = Math.min(cropW, Math.round(cropH * 1.15));
    }
  }

  return {
    cropX,
    cropY,
    cropW,
    cropH,
    compactW,
    compactH,
    isDarkBackground,
    hasUniformBg: uniformOpaqueBg,
    bgR,
    bgG,
    bgB,
  };
}

/**
 * Pure RGBA pixel transform that converts an opaque dark-background horizontal logo
 * into a transparent-background light-surface variant without altering brand colors or proportions.
 */
export function convertDarkLogoToLight(rgba, width, height, metrics) {
  if (!rgba || !metrics || !metrics.isDarkBackground) {
    return rgba;
  }

  const out = new Uint8ClampedArray(rgba.length);
  const bgR = typeof metrics.bgR === 'number' ? metrics.bgR : rgba[0];
  const bgG = typeof metrics.bgG === 'number' ? metrics.bgG : rgba[1];
  const bgB = typeof metrics.bgB === 'number' ? metrics.bgB : rgba[2];
  const splitX = metrics.compactW < metrics.cropW ? metrics.cropX + metrics.compactW : -1;
  const xStart = Math.max(0, metrics.cropX);
  const yStart = Math.max(0, metrics.cropY);
  const xEnd = Math.min(width, metrics.cropX + metrics.cropW);
  const yEnd = Math.min(height, metrics.cropY + metrics.cropH);

  const clampByte = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

  for (let y = yStart; y < yEnd; y++) {
    for (let x = xStart; x < xEnd; x++) {
      const i = (y * width + x) * 4;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      const a = rgba[i + 3];
      if (a < 18) continue;

      const dr = r - bgR;
      const dg = g - bgG;
      const db = b - bgB;
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);
      if (dist < 24) {
        continue;
      }

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const chroma = maxC - minC;
      const inEmblem = splitX > 0 && x <= splitX;

      if (inEmblem) {
        // Preserve emblem card fill + colored emblem mark while stripping outer dark border cleanly
        if (r - g > 45 && r - b > 25) {
          const fgR = 200;
          const alpha = Math.min(1, Math.max(0, (r - bgR) / (fgR - bgR)));
          if (alpha < 0.05) continue;
          out[i] = fgR;
          out[i + 1] = 22;
          out[i + 2] = 52;
          out[i + 3] = clampByte(alpha * 255);
        } else {
          const fgDist = Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db));
          const alpha = Math.min(1, Math.max(0, (fgDist - 16) / 180));
          if (alpha < 0.05) continue;
          out[i] = clampByte(bgR + dr / alpha);
          out[i + 1] = clampByte(bgG + dg / alpha);
          out[i + 2] = clampByte(bgB + db / alpha);
          out[i + 3] = clampByte(alpha * 255);
        }
      } else if (r - g > 35 && r - b > 20) {
        // Preserve TechnoMold red wordmark characters cleanly
        const fgR = 200;
        const alpha = Math.min(1, Math.max(0, (r - bgR) / (fgR - bgR)));
        if (alpha < 0.05) continue;
        out[i] = fgR;
        out[i + 1] = 18;
        out[i + 2] = 48;
        out[i + 3] = clampByte(alpha * 255);
      } else if (chroma < 45 && (r + g + b) / 3 > 165) {
        // Map bright white wordmark text onto crisp deep navy (#0F213D)
        const alpha = Math.min(1, Math.max(0, ((r + g + b) / 3 - 28) / 210));
        if (alpha < 0.05) continue;
        out[i] = 15;
        out[i + 1] = 33;
        out[i + 2] = 61;
        out[i + 3] = clampByte(alpha * 255);
      } else if (b - r > 18 && b < 210) {
        // Keep cool slate subtitle legible on light cream surfaces (#4A5C78)
        const alpha = Math.min(1, Math.max(0, (b - bgB - 12) / 128));
        if (alpha < 0.05) continue;
        out[i] = 74;
        out[i + 1] = 92;
        out[i + 2] = 120;
        out[i + 3] = clampByte(alpha * 255);
      } else {
        // Generic foreground unblend for any custom uploaded logo
        const fgDist = Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db));
        const alpha = Math.min(1, Math.max(0, (fgDist - 16) / 180));
        if (alpha < 0.05) continue;
        const luma = (r + g + b) / 3;
        if (chroma < 28 && luma > 180) {
          out[i] = 15;
          out[i + 1] = 33;
          out[i + 2] = 61;
        } else {
          out[i] = clampByte(bgR + dr / alpha);
          out[i + 1] = clampByte(bgG + dg / alpha);
          out[i + 2] = clampByte(bgB + db / alpha);
        }
        out[i + 3] = clampByte(alpha * 255);
      }
    }
  }

  return out;
}

/**
 * Non-destructively analyzes an image URL in the browser and returns
 * tight-cropped full and compact preview Data URLs + dark background flag.
 * When lightSurface=true and an opaque dark background is detected, converts it cleanly to transparent.
 */
export function prepareLogoVariants(imageUrl, options = {}) {
  const { lightSurface = false } = options || {};
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof Image === 'undefined' || !imageUrl) {
      resolve({ fullUrl: imageUrl, compactUrl: imageUrl, isDarkBackground: false });
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve({ fullUrl: imageUrl, compactUrl: imageUrl, isDarkBackground: false });
          return;
        }

        const srcCanvas = document.createElement('canvas');
        srcCanvas.width = w;
        srcCanvas.height = h;
        const srcCtx = srcCanvas.getContext('2d');
        if (!srcCtx) {
          resolve({ fullUrl: imageUrl, compactUrl: imageUrl, isDarkBackground: false });
          return;
        }
        srcCtx.drawImage(img, 0, 0);
        const imgData = srcCtx.getImageData(0, 0, w, h);
        const metrics = computeLogoMetrics(imgData.data, w, h, 4);
        if (!metrics) {
          resolve({ fullUrl: imageUrl, compactUrl: imageUrl, isDarkBackground: false });
          return;
        }

        let effectiveIsDarkBg = metrics.isDarkBackground;
        if (lightSurface && metrics.isDarkBackground) {
          const lightPixels = convertDarkLogoToLight(imgData.data, w, h, metrics);
          const lightImageData = srcCtx.createImageData(w, h);
          lightImageData.data.set(lightPixels);
          srcCtx.putImageData(lightImageData, 0, 0);
          effectiveIsDarkBg = false;
        }

        const fullCanvas = document.createElement('canvas');
        fullCanvas.width = metrics.cropW;
        fullCanvas.height = metrics.cropH;
        const fullCtx = fullCanvas.getContext('2d');
        fullCtx.drawImage(
          srcCanvas,
          metrics.cropX,
          metrics.cropY,
          metrics.cropW,
          metrics.cropH,
          0,
          0,
          metrics.cropW,
          metrics.cropH
        );
        const fullUrl = fullCanvas.toDataURL('image/png');

        let compactUrl = fullUrl;
        if (metrics.compactW < metrics.cropW) {
          const compactCanvas = document.createElement('canvas');
          compactCanvas.width = metrics.compactW;
          compactCanvas.height = metrics.compactH;
          const compactCtx = compactCanvas.getContext('2d');
          compactCtx.drawImage(
            srcCanvas,
            metrics.cropX,
            metrics.cropY,
            metrics.compactW,
            metrics.compactH,
            0,
            0,
            metrics.compactW,
            metrics.compactH
          );
          compactUrl = compactCanvas.toDataURL('image/png');
        }

        resolve({
          fullUrl,
          compactUrl,
          isDarkBackground: effectiveIsDarkBg,
        });
      } catch {
        resolve({
          fullUrl: lightSurface ? null : imageUrl,
          compactUrl: lightSurface ? null : imageUrl,
          isDarkBackground: false,
        });
      }
    };
    img.onerror = () => {
      resolve({
        fullUrl: lightSurface ? null : imageUrl,
        compactUrl: lightSurface ? null : imageUrl,
        isDarkBackground: false,
      });
    };
    img.src = imageUrl;
  });
}
