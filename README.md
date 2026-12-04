# RYMEC Campus Navigator — Shared Location Sync Build

This build keeps the existing Campus Navigator UI and exact-location tools, and uses free GitHub repository storage for shared cross-device location, route, and indoor map storage.

## Vercel setup

1. Create a GitHub repository (or a dedicated branch such as `campus-data`) to store campus data.
2. Create a GitHub Personal Access Token with **Contents: Read and write** permission for that repository.
3. Add these Vercel Environment Variables:
   - `GITHUB_TOKEN` — your GitHub Personal Access Token
   - `GITHUB_STORAGE_REPO` — `owner/repo` (for example, `Sagar-1972/rymec-campus-data`)
   - `GITHUB_STORAGE_BRANCH` — branch name (optional, defaults to `main`; use a separate repo or non-production branch so admin edits don't trigger Vercel rebuilds)
4. Keep the existing `ADMIN_PASSWORD` environment variable.
5. Redeploy after adding the environment variables so the deployment receives the storage configuration.

## How it works

- Admin login is handled by `/api/admin-login`.
- A short-lived admin token is issued after successful login.
- `/api/campus-locations` reads and writes `campus/locations.json` in the configured GitHub storage repository.
- `/api/campus-routes` reads and writes `campus/routes.json` in the configured GitHub storage repository.
- `/api/indoor-maps` reads and writes `campus/indoor-maps/index.json` and uploaded map images in the configured GitHub storage repository.
- Browser `localStorage` remains only as a fallback/cache; it is not the shared database.

## Exact location tools

- Pick Location on satellite map
- Click the map to set coordinates
- Drag the marker to fine-tune coordinates
- Use My GPS when browser location permission is granted
- Manual latitude/longitude editing remains available

## Important

Do not store the admin password in source code. Keep `ADMIN_PASSWORD` in Vercel Environment Variables.


## Indoor floor guides
The app now includes indoor floor-plan references derived from the supplied RYMEC building PDFs. Location details whose `building` matches a supported guide show an **Indoor Guide** button, and the navigation-ready/arrival panel also provides the floor guide. This stage is a visual floor-plan guide; it does not claim live indoor GPS positioning.

## Unified navigation + AI indoor assistant upgrade

This build combines the requested five improvements in one version:
- accuracy-aware destination arrival detection
- smoother live navigation/progress and off-route handling
- clearer navigation step distances
- AI indoor assistant using admin-uploaded floor-map images
- indoor map display alongside AI answers

### Optional AI configuration
Set `GEMINI_API_KEY` in Vercel to enable visual AI analysis of uploaded indoor maps. Optionally set `OPENAI_MODEL` (default: `gpt-4.1-mini`).

Without an API key, the assistant falls back to the campus directory data already available in the app; it does not pretend to have analyzed the image.
