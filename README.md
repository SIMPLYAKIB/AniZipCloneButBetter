# anime-mappings-api

A fast, standalone, zero-UI HTTP server created and maintained by **SIMPLYAKIB** that exposes **only** the `/mappings` endpoint with episode-by-episode mappings and metadata.

All anime IDs and season-to-episode mappings come **only** from **[SIMPLYAKIB/Mappings](https://github.com/SIMPLYAKIB/Mappings)**:

```text
https://raw.githubusercontent.com/SIMPLYAKIB/Mappings/refs/heads/main/data/mappings.json
```

Airing schedule cache expiry uses **[SIMPLYAKIB/AnimeSchedules](https://github.com/SIMPLYAKIB/AnimeSchedules)**:

```text
https://raw.githubusercontent.com/SIMPLYAKIB/AnimeSchedules/refs/heads/main/data/sub.json
```

No local `data/` folder is used. Everything is fetched remotely and cached in memory inside `anime-mappings-api/cache.ts`.

---

## Response Format

- Returns **only** the episode map directly (`{ "1": { ... }, "2": { ... } }`) — no wrapper object (`titles`, `episodes`, `episodeCount`, `specialCount`, `images`, `mappings`).
- Every episode (for both TV shows and movies) contains the exact same 13 PascalCase fields in this order (unavailable fields stay `null`):
  - `TvdbSeason`
  - `TvdbEpisode`
  - `TmdbSeason`
  - `TmdbEpisode`
  - `AbsoluteEpisode`
  - `Title`
  - `AirDate`
  - `Runtime`
  - `Overview`
  - `Image`
  - `Episode`
  - `AnidbEid`
  - `Rating`
- `Title` contains localized language names and removes any `null` or empty language keys.
- **Movies** always return only episode `"1"` with the movie's title, air date, runtime, overview, image, and rating.
- No `S1`/`S2` keys and no unaired/future episodes are included.
- Shows with continuous TMDB episode numbering across seasons (for example, One Piece Season 2 starting at episode `62`) keep the real TMDB episode number (`62`, `63`, ...) instead of resetting to `1`.
- `AbsoluteEpisode` counts main episodes (`1, 2, 3, ...`) and skips Season 0 specials — except when the anime itself has `Type: "Special"`, in which case all of its episodes are counted sequentially.

### Example Episode Response

```json
{
  "1": {
    "TvdbSeason": 1,
    "TvdbEpisode": 1,
    "TmdbSeason": 1,
    "TmdbEpisode": 1,
    "AbsoluteEpisode": 1,
    "Title": {
      "en": "Chi Awakens",
      "ja": "ちぃ 目覚める"
    },
    "AirDate": "2002-04-02",
    "Runtime": 30,
    "Overview": "Hideki has moved to the city from the country...",
    "Image": "https://artworks.thetvdb.com/banners/episodes/72070/71885.jpg",
    "Episode": "1",
    "AnidbEid": 34,
    "Rating": "7.50"
  }
}
```

### Metadata Sources & Fallback Order

- **IDs & season mappings**: Only `SIMPLYAKIB/Mappings` (`data/mappings.json`).
- **Movies**: Always use TMDB (never TVDB).
- **Missing `Tvdb_Id`**: Always uses TMDB.
- **TV shows**: Fetch from TVDB first and automatically fall back to TMDB if TVDB returns nothing or is missing fields (when `Tmdb_Id` and `TMDB_API_KEY` are set), filling any remaining missing details from `ani.zip`, Kitsu, TVMaze, and AniList.

---

## How Caching Works (`anime-mappings-api/cache.ts`)

All cache logic lives inside `anime-mappings-api/cache.ts` behind replaceable store interfaces (`CacheStore`, `SubScheduleStore`, `EpisodeCacheStore`) so storage can be swapped later (memory, file, Redis, KV, etc.).

1. **Mappings cache (`mappingsCache`)**
   - Caches the `SIMPLYAKIB/Mappings` dataset for **1 day**.
   - **Auto-detects all ID fields** in exact order up to right before `Tvdb_Season`, so newly added IDs are picked up automatically (including all 24 current IDs: `Id`, `Anilist_Id`, `MyAnimeList_Id`, `AniDb_Id`, `Kitsu_Id`, `Tmdb_Id`, `Tvdb_Id`, `Imdb_Id`, `Simkl_Id`, `AnimePlanet_Id`, `AniSearch_Id`, `LiveChart_Id`, `AnimeNewsNetwork_Id`, `AnimeCountdown_Id`, `Annict_Id`, `Trakt_Id`, `Shoboi_Id`, `Notify_Id`, `Hikka_Id`, `Kaize_Id`, `Nautiljon_Id`, `SilverYasha_Id`, `Otakotaku_Id`, `Letterboxd_Id`).
   - Replaces the entire cache atomically when empty, expired after 1 day, or when a requested ID or parameter is not found.
2. **Sub schedule cache (`subScheduleCache`)**
   - Caches `SIMPLYAKIB/AnimeSchedules` `sub.json` for **30 minutes**, indexed by AniList `id`.
3. **Episode cache (`episodeCache`)**
   - Caches formatted episode maps for **1 day** by default so repeated lookups avoid calling TVDB or TMDB.
   - If the anime's AniList ID is found in `sub.json`, ignores past episodes, picks the **first future** episode, and if the remaining time is **less than 24 hours** (for example `7h 30m`), caches for that exact remaining time instead of 24 hours.
   - **No raw URL caching** — full request URLs are never saved as cache keys.
   - **Strict 18-field allowlist** — only these ID fields may be saved as episode cache keys (no extra fields saved):
     `anilist_id`, `myanimelist_id`, `anidb_id`, `kitsu_id`, `simkl_id`, `animeplanet_id`, `anisearch_id`, `livechart_id`, `animenewsnetwork_id`, `animecountdown_id`, `annict_id`, `shoboi_id`, `notify_id`, `hikka_id`, `kaize_id`, `nautiljon_id`, `silveryasha_id`, `otakotaku_id`.
- Every HTTP response sends `Cache-Control: no-store` so browsers and proxies always follow the server's dynamic expiry.

---

## How to Run

### From Repository Root

```bash
npm install
npm run dev     # runs anime-mappings-api/server.ts on port 3000
npm run build   # compiles TypeScript into anime-mappings-api/dist
npm start       # runs the compiled server
```

### Standalone (`anime-mappings-api/` Folder)

```bash
cd anime-mappings-api
npm install
npm run build
npm start
```

Optional environment variables (`PORT`, `MAPPINGS_URL`, `SUB_SCHEDULE_URL`, `TVDB_API_KEY`, `TMDB_API_KEY`) are listed in `anime-mappings-api/.env.example`.

To run unit tests:

```bash
npx tsx --test anime-mappings-api/cache.test.ts anime-mappings-api/formatter.test.ts
```

---

## API Usage

Only `GET /mappings` is exposed. All other routes (including `/` and `/api/*`) return `404`. Comma-separated multi-ID lookups are also supported (for example `/mappings?anilist=1,59`).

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
GET /mappings?id=1
```

---

## Credits

- **Creator & Maintainer:** **SIMPLYAKIB**
- **Mappings Dataset:** **[SIMPLYAKIB/Mappings](https://github.com/SIMPLYAKIB/Mappings)**
- **Airing Schedule TTL:** **[SIMPLYAKIB/AnimeSchedules](https://github.com/SIMPLYAKIB/AnimeSchedules)**

---

## License & Rules

This project is licensed under the **GNU General Public License v3.0 (GPL-3.0)**. See [LICENSE](LICENSE) for the full text.

If you fork, copy, modify, or use this project:

- **Keep the same license (GPL-3.0)** and preserve the `LICENSE` file.
- **Give credit** to **SIMPLYAKIB** and keep the original copyright notices.
- **Share source code (Copyleft)** for any distributed or modified versions under GPL-3.0.
- **State your changes** clearly compared to the original version.
- **No warranty:** Provided "as is", without any warranty or liability.
