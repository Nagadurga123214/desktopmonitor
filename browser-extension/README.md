# Time Doctor Browser Extension (Chrome & Microsoft Edge MV3)

Tracks **domain name + browser name + visit start/duration** only while the authenticated employee has an active `working` attendance shift.

## Privacy Guarantees
- Requests only `tabs`, `idle`, `alarms`, `storage`.
- Never requests wildcard host permissions (`<all_urls>`, `http://*/*`, `https://*/*`).
- Never injects content scripts into external websites (`content-sync.js` runs strictly on configured Time Doctor portal origins).
- Extracts hostname only (`www.` stripped), discarding URL paths, query strings, hashes, form values, and keystrokes.

## Development Mode (Local Unpacked)
1. Open `chrome://extensions` (Chrome) or `edge://extensions` (Microsoft Edge).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `TIME_DOCTOR/browser-extension`.
4. Sign in via the local portal (`http://localhost:5173`) or inside the extension popup (`http://127.0.0.1:8001`).

## Production Packaging (Required Deployment Configuration)
The repository ships with development `localhost`/`127.0.0.1` origins in `manifest.json`. Before distributing to employees in production, package the extension with your explicit **production HTTPS API and Portal origins**:

```bash
node package-extension.mjs --env=production --api-url=https://api.your-domain.com --portal-url=https://portal.your-domain.com --out=dist/production
```

- Refuses wildcards (`*`, `<all_urls>`), non-HTTPS origins, and `localhost`/`127.0.0.1` in `--env=production` mode.
- Generates scoped `manifest.json` (`host_permissions` and `content_scripts.matches` restricted strictly to your explicit origins) and `config.js` into `dist/production`.
- Load or zip `TIME_DOCTOR/browser-extension/dist/production` for deployment.
