# Ktava Desktop (Windows)

The desktop version wraps the existing Vite application in Electron. It uses a
dedicated secure `app://ktava` origin so browser storage (IndexedDB and OPFS)
remains separated from the browser version while persisting between launches.

## Requirements

- Windows 10/11, 64-bit
- Node.js and npm

## Install dependencies

```bash
npm install
```

## Run the desktop shell during development

Start the Vite server in one terminal:

```bash
npm run dev
```

Then start Electron in a second terminal:

```bash
npm run desktop:dev
```

## Build the Windows installer

```bash
npm run dist
```

The NSIS installer is written to `release/`. It allows the user to choose the
installation directory and creates Start Menu and desktop shortcuts.

To build a portable executable instead:

```bash
npm run dist:portable
```

To generate both formats in one run:

```bash
npm run dist:all
```

## Data and compatibility notes

- The desktop app has its own local data origin. It does not automatically share
  the browser version's library or settings; use Ktava's backup/restore feature
  to move data between them.
- Keep regular backups of PDFs, annotations and settings.
- The PWA service worker is intentionally disabled in Electron. The packaged
  desktop application loads its local production files.
- PDF import, drag-and-drop, persistent storage and file-handle behavior should
  be tested on the target Windows machine before distributing a release.
