# anime-mappings-api

Standalone, zero-UI HTTP server that exposes **only** `/mappings` in `api.ani.zip`-compatible format with extra IDs.

> **Powered by [SIMPLYAKIB Mappings](https://github.com/SIMPLYAKIB/Mappings):** All IDs and season-to-episode mappings come exclusively from:
> ```text
> https://raw.githubusercontent.com/SIMPLYAKIB/Mappings/refs/heads/main/data/mappings.json
> ```
>
> **Airing schedule TTL source:**
> ```text
> https://raw.githubusercontent.com/SIMPLYAKIB/AnimeSchedules/refs/heads/main/data/sub.json
> ```

## Response Format

- Returns `{ "titles": { ... }, "episodes": { "1": { ... } }, "images": [ ... ], "mappings": { ... } }`.
- `titles` contains cleaned localized show/movie title strings (no `null` or empty entries).
- Every entry inside `episodes` (both TV shows and movies) has the exact same 13 unique PascalCase fields in this order (unavailable fields stay `null`):
  - `TvdbSeason`, `TvdbEpisode`, `TmdbSeason`, `TmdbEpisode`, `AbsoluteEpisode`
  - `Title`, `AirDate`, `Runtime`, `Overview`, `Image`, `Episode`, `AnidbEid`, `Rating`
- `Title` contains localized language strings (only non-empty strings, no `null` entries).
- `images` contains artwork entries (`{ "coverType": "...", "url": "..." }`).
- `mappings` contains all tracker IDs from `SIMPLYAKIB/Mappings` (never the internal row `id`), with `type` placed last.
- For **movies**, only episode `"1"` is returned with the movie's image, description (`Overview`), air date, runtime, rating, and title.
- No `S1`/`S2` keys and no unaired/future episodes are included.
- When a show uses continuous TMDB episode numbering across seasons (such as One Piece Season 2 starting at episode `62`), `TmdbEpisode` keeps the exact TMDB episode number (`62`, `63`, ...) instead of resetting to `1`.
- `AbsoluteEpisode` counts main episodes (`1, 2, 3...`), excluding Season 0 specials — except when the anime itself has `Type: "Special"`, in which case all its episodes are counted sequentially.
- Metadata source & fallback rule:
  - **Movies** always use TMDB (never TVDB).
  - **No `Tvdb_Id`** always uses TMDB.
  - **TVDB returns nothing or is missing episodes/fields** automatically falls back to TMDB (when `Tmdb_Id` and `TMDB_API_KEY` are available), and fills remaining fields from `ani.zip` / Kitsu / AniList.

## How Caching Works (`cache.ts`)

- All cache logic and storage live in `cache.ts` behind replaceable store interfaces (`CacheStore`, `SubScheduleStore`, `EpisodeCacheStore`) so you can easily swap storage later (memory, file, Redis, KV, etc.).
- **Mappings dataset cache (`mappingsCache`)**:
  - Caches the entire SIMPLYAKIB Mappings dataset for **1 day** and auto-detects every tracker ID field in order up to right before `Tvdb_Season` (excluding internal row `Id`; includes newly added IDs like `Annict_Id`, `Trakt_Id`, `Shoboi_Id`, `Notify_Id`, `Hikka_Id`, `Kaize_Id`, `Nautiljon_Id`, `SilverYasha_Id`, `Otakotaku_Id`, and `Letterboxd_Id`).
  - Replaces the entire cache atomically when empty, expired (1 day), or when any requested ID/param is not found.
- **Sub schedule cache (`subScheduleCache`)**:
  - Caches `SIMPLYAKIB/AnimeSchedules` `sub.json` for **30 minutes** indexed by AniList `id` for fast lookups.
- **Episode cache (`episodeCache`)**:
  - Caches formatted responses for **1 day** so repeated lookups avoid TVDB/TMDB calls.
  - Shares the same cached record across all allowlisted tracker IDs of the same anime (e.g. `?anilist=21`, `?mal=21`, and `?anidb=69` all hit the same cache entry).
  - If the anime's AniList ID exists in `sub.json`, ignores past episodes, picks the **first future** episode, and if the remaining time is **less than 24 hours** (for example `7h 30m`), caches for that exact remaining time instead of 24 hours.
  - **Strict allowlist & no URL caching**: raw URLs are never cached, and only these 18 ID fields may be saved as episode cache keys (no extra fields saved):
    `anilist_id`, `myanimelist_id`, `anidb_id`, `kitsu_id`, `simkl_id`, `animeplanet_id`, `anisearch_id`, `livechart_id`, `animenewsnetwork_id`, `animecountdown_id`, `annict_id`, `shoboi_id`, `notify_id`, `hikka_id`, `kaize_id`, `nautiljon_id`, `silveryasha_id`, `otakotaku_id`.
- Every HTTP response still sets `Cache-Control: no-store` so browsers/proxies always respect the server's dynamic TTL.

## Standalone Hosting

Download the `anime-mappings-api/` folder on its own and run:

```bash
cd anime-mappings-api
npm install
npm run build
npm start
```

Optional environment variables (`PORT`, `MAPPINGS_URL`, `SUB_SCHEDULE_URL`, `TVDB_API_KEY`, `TMDB_API_KEY`) are listed in `.env.example`.

## Usage

```text
GET /mappings?anilist=1
GET /mappings?anilist_id=59
GET /mappings?anilist=1,59
GET /mappings?mal=20
GET /mappings?anidb=15274
GET /mappings?tvdb=76885
GET /mappings?tmdb=30991
GET /mappings?kitsu=1
GET /mappings?imdb=tt0213338
GET /mappings?simkl=37089
GET /mappings?animeplanet=cowboy-bebop
GET /mappings?anisearch=1572
GET /mappings?livechart=3418
GET /mappings?animenewsnetwork=13
GET /mappings?animecountdown=37089
GET /mappings?annict=360
GET /mappings?trakt=30857
GET /mappings?shoboi=538
GET /mappings?notify=Tk3ccKimg
GET /mappings?hikka=cowboy-bebop-d572ee
GET /mappings?kaize=265
GET /mappings?nautiljon=...
GET /mappings?silveryasha=2652
GET /mappings?otakotaku=1149
GET /mappings?letterboxd=...
```

`?id=...` is **not** allowed (it is not a tracker ID). All other routes (including `/` and `/api/*`) return `404`.
