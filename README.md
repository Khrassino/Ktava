# Ktava

<p align="center">
  <img src="public/icon.svg" alt="Ktava app icon" width="88" />
</p>

<p align="center">
  <strong>A focused PDF reading and annotation workspace.</strong>
  <br />
  Read, write, organize, and keep your study materials close — with local-first storage.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/platform-Web%20%7C%20Windows-64748b" alt="Platforms: Web and Windows" />
  <img src="https://img.shields.io/badge/desktop-Electron-47848f" alt="Desktop: Electron" />
  <img src="https://img.shields.io/badge/status-in%20development-d97706" alt="Status: In development" />
</p>

---

## Overview

Ktava is a minimal PDF reader built for focused study, long-form reading, and handwritten or typed notes. It combines document reading with annotation tools and a library for keeping study materials organized.

Ktava is designed around a **local-first** approach: documents and workspace data are stored on the device rather than requiring a Ktava cloud account.

> Ktava is actively being developed. Features, workflows, and platform support may change as the project evolves...

## What it offers

- **PDF reading** — open and work with PDF documents in a dedicated reading workspace.
- **Annotations** — write and draw on pages, and work with margin notes and other annotation elements.
- **Study and reference workflows** — use the available reading panels to work with document content.
- **Document organization** — keep a local library of PDFs and organize materials.
- **Local persistence** — use IndexedDB and, where supported by the app, the Origin Private File System (OPFS) for on-device data.
- **Backup and restore** — export and restore library data using the app's backup workflow.
- **Desktop app** — run Ktava on Windows through an Electron desktop package.

The exact set of available tools may evolve during development.

## Platforms

| Platform | Availability |
| --- | --- |
| Web app | Built with Vite; run locally using the instructions below. |
| Windows desktop | Packaged with Electron. A Windows installer can be generated locally or through GitHub Actions. |

The desktop app uses its own `app://ktava` origin. Its local library is separate from the browser version's data. To move data between them, use Ktava's backup and restore feature.

## Getting started

### Requirements

- Node.js 22 (the version used by the Windows build workflow)
- npm
- Git

### Install dependencies

```bash
git clone https://github.com/Khrassino/Ktava.git
cd Ktava
npm install
```

### Run the web app

```bash
npm run dev
```

Vite prints the local development URL in the terminal.

### Run the Windows desktop app during development

Open two terminals in the project directory.

**Terminal 1 — start Vite:**

```bash
npm run dev
```

**Terminal 2 — launch Electron:**

```bash
npm run desktop:dev
```

## Build and checks

| Command | Purpose |
| --- | --- |
| `npm run build` | Build the web application. |
| `npm run lint` | Run the TypeScript check (`tsc --noEmit`). |
| `npm test` | Run the current Node.js test suite. |
| `npm run desktop:preview` | Build the web app and open the packaged Electron shell locally. |

## Create a Windows installer

To build the NSIS installer on a Windows development machine:

```bash
npm run dist
```

The installer is generated in the `release/` directory.

Other packaging options:

```bash
npm run dist:portable
npm run dist:all
```

See [DESKTOP.md](DESKTOP.md) for the desktop setup and packaging details.

### Build through GitHub Actions

The repository includes a **Build Ktava for Windows** workflow:

1. Open the repository's **Actions** tab.
2. Select **Build Ktava for Windows**.
3. Choose **Run workflow**.
4. Wait for the run to finish successfully.
5. Open the completed run and download the `Ktava-Windows-Installer` artifact.

The workflow also runs when a `v*` tag is pushed. It uploads the installer as a workflow artifact; it does not publish a GitHub Release or automatically update an already-installed copy of Ktava. Artifacts are retained for 14 days.

## Data and backups

Ktava stores its library and workspace data locally. This means:

- There is no automatic cloud synchronization between devices.
- Browser and desktop installations use separate storage origins.
- Clearing browser or application data can make locally stored information unavailable.
- Reinstalling the desktop application should not be treated as a backup strategy.

**Back up important PDFs, annotations, and settings regularly.** Before testing a new build or changing installations, create an independent backup and verify that you can access it.

## Technology

- React
- TypeScript
- Vite
- Electron
- PDF.js
- IndexedDB and OPFS
- JSZip

## Project structure

```text
.
├── electron/       # Electron desktop entry point
├── public/         # Static assets and PDF.js resources
├── src/
│   ├── components/
│   ├── core/       # Core logic and tests
│   ├── hooks/
│   ├── pdf/        # PDF-related functionality
│   ├── storage/    # Local persistence
│   └── types/
├── .github/
│   └── workflows/ # Windows build workflow
├── DESKTOP.md
└── package.json
```

## Contributing

Ktava is currently evolving quickly. If you want to report a bug or suggest an improvement, please open an issue with:

- A clear description of the behavior.
- Steps to reproduce it.
- What you expected to happen.
- Your operating system and whether you are using the web or desktop version.
- Relevant screenshots or error messages, when available.

Please avoid including private PDFs or personal study notes in public issues.

## License

No license has been specified for this repository yet. Unless a license is added, the project should not be assumed to grant permission to reuse, modify, or redistribute its code.
