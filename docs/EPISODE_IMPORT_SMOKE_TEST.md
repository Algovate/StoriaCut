# Episode Import Smoke Test

This validates both import entrypoints:

## Path A - Storia API import (new)

1. Open app `Settings` -> `General` -> `Storia Connection`.
2. Set Storia base URL (example: `http://localhost:3000`) and click `Save`.
3. Paste Storia API token and click `Save Token`.
4. In global header `Storia Connection` panel, verify status is shown.
5. Open app Home.
6. Click `Import from Storia`.
7. In the modal, confirm:
   - active base URL is shown
   - connection status is shown
   - episode list loads from Storia API
8. Select an episode and click `Import as New Project`.
9. Confirm a new project opens with:
   - project name includes `Imported <timestamp>`
   - `storyPack.scenes` and `storyPack.shots` present
   - timeline clips created from shots and include `storyMeta`

## Token state bar validation

1. Open global header `Storia Connection` panel and confirm `Token: Configured`.
2. Return to `Settings` and save an empty token.
3. Open `Import from Storia` and confirm connection fails with auth guidance.
4. Re-save a valid token and click `Refresh`.
5. Confirm status returns to `Connected` and episode list loads.

## Path A default URL behavior

1. Clear Storia base URL in `Settings` -> `General` -> `Storia Connection` and click `Save`.
2. Ensure Storia service is running at `http://localhost:3000`.
3. Reopen `Import from Storia` and confirm the episode list still loads with default URL.

## Path B - JSON file import (fallback)

1. Open app Home.
2. Click `Import Episode JSON`.
3. Select `docs/episode-import-sample.json`.
4. Confirm a new project opens with:
   - `storyPack.scenes` and `storyPack.shots` present
   - timeline clips created from shots

## Shared flow validation

1. Open `Video Editor` and verify:
   - scene/shot filter dropdowns appear
   - clips show scene/shot metadata badges
2. Click `To Gen` for a selected shot.
3. In `Gen Space`, click `Use action`, then run generation.
4. Confirm generated asset is added and linked back to the shot:
   - shot `generatedAssetIds` includes new asset id
   - image generation can set `startFrameAssetId`
5. Drag generated asset into timeline and export timeline as usual.

Expected result:
- Import -> generate -> timeline -> export works without breaking existing editing flow.
