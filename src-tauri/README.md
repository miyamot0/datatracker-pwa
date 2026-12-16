# Windows desktop pilot

The Tauri v2 pilot embeds a desktop-specific build of the PWA. It is not yet a
production release or a replacement for the hosted or islanded builds.

## Prerequisites

On the Windows x64 build machine, install the Node version from `.nvmrc`,
Yarn 1 as pinned in `package.json`, Rust with the MSVC toolchain and the
`x86_64-pc-windows-msvc` target, the Visual C++ build tools and Windows SDK,
and the WebView2 runtime. Run `yarn install --frozen-lockfile`; the optional
`@microsoft/winappcli` dependency is required to package MSIX and is currently
in public preview. Install the Rust target with
`rustup target add x86_64-pc-windows-msvc` if necessary.

## Build and package

```powershell
yarn desktop:dev
yarn desktop:build
yarn desktop:msix
```

`desktop:msix` is a manual Windows-only command; normal PWA builds and CI do
not package the desktop app. It checks prerequisites and versions, builds a
fresh release, and creates the unsigned x64
`.tauri-pilot\DataTracker-Desktop-<app-version>.msix` (for example,
`DataTracker-Desktop-0.5.16.msix`) and a corresponding `.msixbundle` for Store
submission. The bundle contains only the freshly built x64 package. Different
app versions are kept side by side; if a command fails, do not submit any
output for that version.
The desktop frontend and hosted build both use `dist`, so do not run them
concurrently. Builds are repeatable workflows, not necessarily byte-identical.

The package version is derived from the stable `package.json` version, mapping
`major.minor.patch` to `(major + 1).minor.patch.0`. For example, `0.5.16`
becomes `1.5.16.0`. This mapping remains in effect after the app reaches 1.0,
preserving package ordering. Prerelease/build suffixes, out-of-range components
and a major above 65534 are rejected. Tauri reads the app version directly
from `package.json`; update the Cargo package version to match when bumping it.
The source Appx manifest is not rewritten: only the staged copy gets the
derived version. The bundle uses the same derived version; verify that it is
suitable relative to previously published versions before submitting.

## Release checks

- Inspect the generated bundle and MSIX, including `AppxManifest.xml`, version,
  x64 architecture, executable, and assets. Confirm the identity and reserved
  display name against Partner Center before submission. The Store identity
  may replace the existing app; test upgrade and data migration carefully.
- Test the release app on Windows with WebView2: navigation and external
  links, offline startup, folder selection and permissions, import/export,
  data persistence, recording/timing, and the diagnostics page. Browser file
  APIs may be unavailable or behave differently in WebView2; the pilot does not
  provide native replacements.
- The production WebView receives Tauri security headers and a CSP in addition
  to the Vite-generated CSP; both policies apply. The desktop build disables
  PWA service-worker registration. On one local release build, WebView2
  exposed the directory picker and reported cross-origin isolation and
  SharedArrayBuffer available; this does not establish that folder access,
  timing fidelity, or other WebView2 versions work correctly. Check the
  fallback and actual target machines before releasing.
- Run the Windows App Certification Kit and Partner Center package validation.
  Submit the `.msixbundle` to Partner Center; confirm acceptance of the
  unsigned bundle. Installation or certification testing outside the Store can
  require a separately trusted signature whose subject matches the manifest
  publisher; the previous pilot certificate may no longer match. Certificate
  management is not part of this workflow. The `runFullTrust` capability is
  required for the packaged desktop app and must be justified in the Store
  submission.

The hosted PWA uses a different Vite CSP and, on Vercel, an additional response
header CSP. CI runs `yarn build-docker` to type-check and build the same hosted
frontend without the `yarn build` prebuild hooks, exercises both policies in
Chromium, then builds the existing island release. The CSP smoke test does not
replace testing the deployed site or the packaged WebView2 app.
