# Storia Import Setup

This document explains how to configure and troubleshoot `Import from Storia`.

## Runtime setup (no restart needed)

In app `Settings` -> `General` -> `Storia Connection`:

- Set **Storia base URL** to your target Storia host (for example `http://localhost:3000`).
- Click **Save**.
- `Import from Storia` will use this runtime value immediately.

If this field is left empty, the app uses built-in default `http://localhost:3000`.

## Global connection status bar

Use the global header `Storia Connection` status button:

- Shows current state: `Connected`, `Disconnected`, `Checking...`, or `Error`.
- Shows active server URL and token configured state.
- Supports `Refresh`.

## API expectations

Current implementation reads:

- `GET /api/episodes` -> array of episode summaries
- `GET /api/episodes/:id` -> full episode payload

The imported episode is converted to a new project via `adaptEpisodeToProject(...)`.

## Import behavior

- Always creates a **new** project.
- Project name format: `{episodeName} (Imported {timestamp})`.
- Existing projects are never overwritten.
- Existing `Import Episode JSON` remains available as fallback.

## Troubleshooting

- `401/403` (auth failed)
  - Go to `Settings -> General -> Storia Connection` and set/save a valid token.
  - Then click `Refresh` in the status panel or import modal.
- Timeout/network errors
  - Verify Settings -> General -> Storia Connection base URL.
  - If Storia base URL is empty, verify your Storia service is running at `http://localhost:3000`.
- Empty episode list
  - Confirm Storia has episodes and the current identity can access them.
- Invalid response format
  - Ensure Storia endpoints return JSON in expected shape.

## Quick verification

Use [`EPISODE_IMPORT_SMOKE_TEST.md`](./EPISODE_IMPORT_SMOKE_TEST.md):

1. Run Path A (Storia API import)
2. Verify scene/shot metadata in Video Editor
3. Verify `To Gen -> Gen Space` generation loop
4. Verify generated assets link back to shot metadata
