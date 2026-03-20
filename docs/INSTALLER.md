# LTX Desktop - Installer Build Guide

This guide explains how to build a distributable installer for **LTX Desktop**.

- For running from source and debugging: see [`README.md`](../README.md) and [`CONTRIBUTING.md`](CONTRIBUTING.md).
- For end-user requirements and first-run behavior: see [`README.md`](../README.md).

## What Gets Bundled

The installer includes:
- **Electron app** (React frontend + Electron shell)
- **Embedded Python** (version from [`backend/.python-version`](../backend/.python-version)) with all dependencies pre-installed:
  - PyTorch (CUDA on Windows, MPS on macOS)
  - FastAPI, Diffusers, Transformers
  - LTX-2 inference packages
  - All other required libraries
- **Backend Python code**

**NOT bundled** (downloaded at runtime):
- Model weights (downloaded on first run; can be large) from Hugging Face

The embedded Python is **fully isolated** from the target system's Python — it lives inside `{install_dir}/resources/python/` and never modifies system settings.

## Prerequisites

Before building, ensure you have:

1. **Node.js 18+** - https://nodejs.org/
2. **uv** - https://docs.astral.sh/uv/ (Python package manager)
3. **git** - needed for git-based Python packages
4. **Internet connection** (for downloading Python and packages)
5. **~15GB free space** (for Python environment + build artifacts)

### Platform-Specific

- **Windows**: PowerShell 5.1+ (comes with Windows 10/11)
- **macOS**: Xcode Command Line Tools (`xcode-select --install`)

## Quick Build

### macOS
```bash
pnpm build:mac
```

### macOS (Internal test package)
```bash
pnpm build:mac:test
```

### Windows
```powershell
pnpm build:win
```

This will:
1. Download a standalone Python distribution (version from [`backend/.python-version`](../backend/.python-version))
2. Install all Python dependencies (~10GB on Windows with CUDA, ~2-3GB on macOS with MPS)
3. Build the frontend
4. Package everything with electron-builder
5. Create a DMG (macOS) or NSIS installer (Windows) in the `release/` folder

## Build Options

### macOS

```bash
# Full release build (hardened runtime + notarization)
pnpm build:mac

# Internal test build (ad-hoc friendly, no hardened runtime/notarization)
pnpm build:mac:test

# Skip Python setup (if already prepared)
pnpm build:mac:skip-python

# Fast rebuild (unpacked, skip Python + pnpm install)
pnpm build:fast:mac

# Just prepare Python environment
pnpm prepare:python:mac
```

### Windows

```powershell
# Full build
pnpm build:win

# Skip Python setup (if already prepared)
pnpm build:win:skip-python

# Just prepare Python environment
pnpm prepare:python:win

# Fast rebuild (unpacked, skip Python + pnpm install)
pnpm build:fast:win

# Clean build
powershell -File scripts/local-build.ps1 -Clean
```

### Build Script Options

The `local-build.sh` script accepts:
- `--platform mac|win` — Target platform (auto-detected if omitted)
- `--skip-python` — Use existing `python-embed/` directory
- `--clean` — Remove build artifacts before starting
- `--unpack` — Build unpacked app only (faster, no installer/DMG)
- `--channel release|test` — Build channel for packaging behavior (default: `release`)

## macOS Build Channels

### `release` channel
- `hardenedRuntime: true`
- `notarize: true`
- Intended for formal/public distribution (requires proper signing/notarization credentials)

### `test` channel
- `hardenedRuntime: false`
- `notarize: false`
- Intended for internal testing with ad-hoc signing
- **Do not use for public distribution**
- Gatekeeper prompts may still appear on target machines

## Build Output

### macOS
```
release/
  └── LTX Desktop-<version>-arm64.dmg
```

### Windows
```
release/
  └── LTX Desktop-<version>-Setup.exe
```

## Application Icon

Place icon files in `resources/` before building:
- `icon.ico` — Windows (multi-size ICO: 256x256, 128x128, 64x64, 48x48, 32x32, 16x16)
- `icon.png` — macOS (1024x1024 recommended)

## Troubleshooting

### "Python not found" during build
Ensure you have internet access. The script downloads Python automatically.

### Build fails with CUDA errors
The build doesn't require a GPU. CUDA packages are pre-built binaries.

### macOS: "App is damaged" or Gatekeeper warning
On unsigned builds, macOS Gatekeeper may block the app. Right-click the app and select "Open", or run:
```bash
xattr -dr com.apple.quarantine /Applications/LTX\ Desktop.app
```

### macOS: app crashes immediately on launch for ad-hoc builds
Use the `test` build channel (`pnpm build:mac:test`). It disables hardened runtime/notarization to avoid dyld launch failures when no Developer ID signing identity is available.

### Installer is too large
Expected sizes:
- **Windows**: ~10GB (PyTorch CUDA ~2.5GB + ML libraries ~5GB + Python ~200MB + Electron ~100MB)
- **macOS**: ~2-3GB (PyTorch MPS is much smaller than CUDA variant)

### Runtime / first-run issues
End-user topics like system requirements, first-run setup, and model download behavior are documented in [`README.md`](../README.md).

## Advanced: Manual Build Steps

### macOS
```bash
# 1. Prepare Python environment
bash scripts/prepare-python.sh

# 2. Install dependencies
pnpm install

# 3. Build frontend
pnpm build:frontend

# 4. Build DMG (release channel)
LTX_BUILD_CHANNEL=release npx electron-builder --config electron-builder.config.cjs --mac

# Build DMG (test channel)
LTX_BUILD_CHANNEL=test npx electron-builder --config electron-builder.config.cjs --mac

# Or build unpacked app (faster, for testing)
LTX_BUILD_CHANNEL=test npx electron-builder --config electron-builder.config.cjs --mac --dir
```

### Windows
```powershell
# 1. Prepare Python environment
./scripts/prepare-python.ps1

# 2. Install dependencies
pnpm install

# 3. Build frontend
pnpm build:frontend

# 4. Build installer
npx electron-builder --win
```
