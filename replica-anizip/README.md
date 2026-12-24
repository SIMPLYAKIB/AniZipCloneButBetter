# replica-anizip

Standalone, zero-UI HTTP server that exposes **only** `/mappings` in `api.ani.zip`-compatible format with extra IDs.

> **Powered by [SIMPLYAKIB Mappings](https://github.com/SIMPLYAKIB/Mappings):** All IDs and season-to-episode mappings come exclusively from:
> ```text
> https://raw.githubusercontent.com/SIMPLYAKIB/Mappings/refs/heads/main/data/mappings.json
> ```

## Response Format

- `titles` — Localized titles for the anime/movie.
- `episodes` — Included **only** when season ranges (`Tvdb_Season` / `Tmdb_Season`) exist in SIMPLYAKIB Mappings. Contains only aired numeric episodes (`"1"`, `"2"`, `"3"`, ... — no `S1`/`S2` keys and no unaired/future episodes). Each episode has 13 unique PascalCase fields in this order:
  - `TvdbSeason`, `TvdbEpisode`, `TmdbSeason`, `TmdbEpisode`, `AbsoluteEpisode`
  - `Title`, `AirDate`, `Runtime`, `Overview`, `Image`, `Episode`, `AnidbEid`, `Rating`
  - When a show uses continuous TMDB episode numbering across seasons (such as One Piece Season 2 starting at episode `62`), `TmdbEpisode` keeps the exact TMDB episode number (`62`, `63`, ...) instead of resetting to `1`.
  - `AbsoluteEpisode` counts main episodes (`1, 2, 3...`), excluding Season 0 specials — except when the anime itself has `Type: "Special"`, in which case all its episodes are counted sequentially.
- When no season mapping exists (for example, movies), `episodes` is omitted and only details (`titles`, `overview`, `airDate`, `runtime`, `rating`, `images`, `mappings`) are returned.
- `images` — Artwork list (Banner, Poster, Fanart, Clearlogo).
- `mappings` — All `api.ani.zip` ID keys plus every extra/future `*_Id` field added to SIMPLYAKIB Mappings.
- Metadata source rule:
  - **Movies** always use TMDB (never TVDB).
  - **Non-movies** use TVDB when `Tvdb_Id` exists; otherwise TMDB.
  - Per-request/episode metadata is always fetched live (never cached).

## How Caching Works (`cache.ts`)

- All cache logic and storage live in `cache.ts` behind a clean `CacheStore` interface so you can easily swap storage later (memory, file, Redis, KV, etc.).
- Only the **entire SIMPLYAKIB Mappings dataset** is cached for **7 days** and indexed in memory (`Map` indexes) for instant lookups.
- The **entire cache is replaced atomically** when:
  1. The cache is empty (startup / first request).
  2. 7 days have passed.
  3. Any requested ID is not found in the current cache (even before 7 days pass).
- Individual request URLs and episode responses (such as `/mappings?anilist=1`) are **never** cached, and every HTTP response sets `Cache-Control: no-store`.

## Standalone Hosting

Download the `replica-anizip/` folder on its own and run:

```bash
cd replica-anizip
npm install
npm run build
npm start
```

Optional environment variables (`PORT`, `MAPPINGS_URL`, `TVDB_API_KEY`, `TMDB_API_KEY`) are listed in `.env.example`.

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
GET /mappings?id=1
```

All other routes (including `/` and `/api/*`) return `404`.
