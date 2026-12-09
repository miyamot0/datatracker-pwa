# Windows desktop pilot

This exploratory Tauri v2 shell embeds a desktop-specific Vite build. It uses
a local-origin content security policy and disables PWA service-worker
registration. It is not a production release or a replacement for the existing
PWA. The Windows App Development CLI (WinApp CLI) used for MSIX packaging is
in public preview.

## Build and package

```powershell
yarn desktop:dev
yarn desktop:build
yarn desktop:msix
```
