# Mappings

A clean, automated anime ID and season mapping JSON dataset created and maintained by **SIMPLYAKIB**.

It combines multiple upstream anime mapping databases in priority order, fills missing fields step-by-step, resolves missing anime types via AniList and MyAnimeList APIs with full local caching, and saves the unified dataset to `data/mappings.json` along with tracking stats and missing IDs in `data/tracks.json`.

## What We Used (`data/mappings.json` & `data/tracks.json`)

The worker fetches and merges these sources in order (each source fills only missing fields and adds any newly discovered entries):

1. **[AniBridge Mappings](https://github.com/anibridge/anibridge-mappings)** (`mappings.json` latest release) — Primary IDs (`AniList`, `MAL`, `AniDB`, `IMDb`, `TMDB`, `TVDB`) and exact TVDB/TMDB season episode ranges (`start` / `end`).
2. **[Fribb Anime Lists](https://github.com/Fribb/anime-lists)** (`anime-list-full.json`) — Fills missing IDs (`Kitsu`, `Simkl`, `Anime-Planet`, `AniSearch`, `LiveChart`, `AnimeNewsNetwork`, `AnimeCountdown`, etc.), `Type`, and season/episode-offset ranges (`Tvdb_Season` / `Tmdb_Season`).
3. **[nattadasu AnimeAPI](https://github.com/nattadasu/animeApi)** (`animeapi.json`) — Fills remaining missing IDs and creates entries for any additional anime not yet present.
4. **[kawaiioverflow ARM](https://github.com/kawaiioverflow/arm)** (`arm.json`) — Fills remaining missing `Anilist_Id` and `MyAnimeList_Id` values (and creates entries for any missing AniList/MAL anime).
5. **Format Lookup Fallback (Cached)**:
   - Checks the existing `data/mappings.json` (or raw GitHub URL fallback) first and **skips** API lookups for any entry that already has a `Type`.
   - **[AniList GraphQL API](https://anilist.co)** — Resolves missing `Type` in batches of 50 IDs (up to 30 requests/minute with smart rate-limit handling).
   - **[MyAnimeList API v2](https://myanimelist.net)** — Resolves any remaining missing `Type` at 5 parallel lookups every 2 seconds within a 1-minute window.
6. **Whole-Entry Update & Tracks Report**:
   - Compares every anime entry across all fields (IDs, `Type`, `Tvdb_Season`, `Tmdb_Season`). If even a single field changed, the whole entry is replaced with the fresh data (keeping its permanent `Id`) and `lastUpdated` is updated.
   - Generates `data/tracks.json` with `Entry`, `Missing_Entry`, and `Missings_Id` (using our permanent `Id` numbers, without `lastUpdated`).

The files are updated automatically via GitHub Actions (`workflow_dispatch`) and are **only rewritten/committed when data actually changes**.

---

## How to Use

You can fetch `data/mappings.json` and `data/tracks.json` directly from the GitHub Raw URLs:

```text
https://raw.githubusercontent.com/SIMPLYAKIB/Mappings/main/data/mappings.json
https://raw.githubusercontent.com/SIMPLYAKIB/Mappings/main/data/tracks.json
```

### Quick JavaScript Example

```js
const res = await fetch('https://raw.githubusercontent.com/SIMPLYAKIB/Mappings/main/data/mappings.json')
const mappings = await res.json()

// The last item in the array is { lastUpdated: <unix_seconds> }
const entries = mappings.filter(item => !('lastUpdated' in item))
const naruto = entries.find(item => item.Anilist_Id === 20)
console.log(naruto)
```

### JSON Format

- `Id` is a sequential number (`1`, `2`, `3`, ...).
- Missing IDs and fields are kept as `null` (never omitted, except season fields on movies).
- `Type` is always normalized to one of:
  `Tv Show`, `Special`, `Tv Short`, `OVA`, `ONA`, `Music`, `Movie`, or `null`.
- `Tvdb_Season` and `Tmdb_Season` map each season number to `{ "start": number | null, "end": number | null }`, or `null` if no season mapping exists.
- For **`"Type": "Movie"`**, `Tvdb_Season` and `Tmdb_Season` are **not included** at all.
- The final item in the array is `{ "lastUpdated": <unix_seconds> }`.

**TV Show Example:**

```json
[
  {
    "Id": 1,
    "Anilist_Id": 20,
    "MyAnimeList_Id": 20,
    "AniDb_Id": 239,
    "Kitsu_Id": 11,
    "Tmdb_Id": 46260,
    "Tvdb_Id": 78857,
    "Imdb_Id": "tt0409591",
    "Simkl_Id": 39508,
    "AnimePlanet_Id": "naruto",
    "AniSearch_Id": 2788,
    "LiveChart_Id": 3592,
    "AnimeNewsNetwork_Id": 1825,
    "AnimeCountdown_Id": 39508,
    "Type": "Tv Show",
    "Tvdb_Season": {
      "1": { "start": 1, "end": 35 },
      "2": { "start": 1, "end": 48 }
    },
    "Tmdb_Season": {
      "1": { "start": 1, "end": 52 },
      "2": { "start": 53, "end": 104 }
    }
  },
  {
    "lastUpdated": 1766320000
  }
]
```

**Movie Example (`Tvdb_Season` and `Tmdb_Season` omitted):**

```json
{
  "Id": 2,
  "Anilist_Id": 164,
  "MyAnimeList_Id": 164,
  "AniDb_Id": 7,
  "Kitsu_Id": 142,
  "Tmdb_Id": 128,
  "Tvdb_Id": null,
  "Imdb_Id": "tt0119698",
  "Simkl_Id": 36228,
  "AnimePlanet_Id": "princess-mononoke",
  "AniSearch_Id": 3320,
  "LiveChart_Id": 3081,
  "AnimeNewsNetwork_Id": 197,
  "AnimeCountdown_Id": 36228,
  "Type": "Movie"
}
```

**Tracking Report Example (`data/tracks.json` — no `lastUpdated`):**

```json
{
  "Entry": {
    "Total": 38979,
    "Anilist_Id": 22746,
    "MyAnimeList_Id": 34621,
    "AniDb_Id": 16500,
    "Kitsu_Id": 22510,
    "Tmdb_Id": 15200,
    "Tvdb_Id": 14800,
    "Imdb_Id": 12000,
    "Simkl_Id": 14771,
    "AnimePlanet_Id": 26959,
    "AniSearch_Id": 21415,
    "LiveChart_Id": 12538,
    "AnimeNewsNetwork_Id": 12843,
    "AnimeCountdown_Id": 14771,
    "Tvdb_Season": 13500,
    "Tmdb_Season": 14000,
    "Type": {
      "Tv Show": 7500,
      "Special": 2500,
      "Tv Short": 1200,
      "OVA": 4200,
      "ONA": 3800,
      "Music": 2100,
      "Movie": 4500,
      "Unknown": 100
    }
  },
  "Missing_Entry": {
    "Anilist_Id": 16233,
    "MyAnimeList_Id": 4358,
    "AniDb_Id": 22479,
    "Kitsu_Id": 16469,
    "Tmdb_Id": 23779,
    "Tvdb_Id": 24179,
    "Imdb_Id": 26979,
    "Simkl_Id": 24208,
    "AnimePlanet_Id": 12020,
    "AniSearch_Id": 17564,
    "LiveChart_Id": 26441,
    "AnimeNewsNetwork_Id": 26136,
    "AnimeCountdown_Id": 24208,
    "Type": 100,
    "Tvdb_Season": 20979,
    "Tmdb_Season": 20479
  },
  "Missings_Id": {
    "Anilist_Id": "22747-22750, 22755, ...",
    "MyAnimeList_Id": "15, 42-45, ...",
    "Type": "102, 504-506, ...",
    "Tvdb_Season": "3, 9-12, ...",
    "Tmdb_Season": "4-7, 12, ..."
  }
}
```

---

## How to Set Up Your Own Copy

### 1. Fork or Copy This Repository
Fork `SIMPLYAKIB/Mappings` to your GitHub account. You **must** keep the `LICENSE` file (GPL-3.0) and give credit to **SIMPLYAKIB** (see [License & Rules](#license--rules) below).

### 2. Add Your Repository Secrets
1. Go to [MyAnimeList API Settings](https://myanimelist.net/apiconfig) and create an app to get a **Client ID**.
2. In your GitHub repository, go to **Settings → Secrets and variables → Actions → New repository secret**.
3. Add:
   - **`MYANIMELIST_TOKEN`** *(Required)* — Your MyAnimeList API v2 Client ID (`X-MAL-CLIENT-ID`) or Bearer token.
   - **`ANILIST_TOKEN`** *(Optional)* — Optional AniList API token if you choose to provide one.

### 3. Set Up External Dispatch (Every 4 Hours)
The `.github/workflows/update-mappings.yaml` workflow uses `workflow_dispatch` so you can trigger it reliably every **4 hours** using an external cron service like **[cron-job.org](https://cron-job.org)** (free).

#### a. Create a GitHub Token
1. Go to **GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Select **Only select repositories** → pick your forked repository.
3. Under **Repository permissions**, set **Actions** to **Read and write** *(leave everything else as No access)*.
4. Generate and copy the token (starts with `github_pat_...`).

#### b. Create the Cron Job on cron-job.org
1. Log in to [cron-job.org](https://cron-job.org) and click **Create cronjob**.
2. **Common** tab:
   - **Title:** `Update Mappings`
   - **URL:**
     ```text
     https://api.github.com/repos/YOUR_USERNAME/YOUR_REPO/actions/workflows/update-mappings.yaml/dispatches
     ```
     *(Replace `YOUR_USERNAME` and `YOUR_REPO` with your own.)*
   - **Execution schedule:** Set to **every 4 hours**.
3. **Advanced** tab:
   - **Request method:** `POST`
   - **Headers:**

     | Key | Value |
     |---|---|
     | `Accept` | `application/vnd.github+json` |
     | `Authorization` | `Bearer YOUR_GITHUB_TOKEN` |
     | `Content-Type` | `application/json` |
     | `X-GitHub-Api-Version` | `2022-11-28` |
     | `User-Agent` | `cron-job-org` |

   - **Request body:**
     ```json
     {"ref":"main"}
     ```
4. Click **TEST RUN** (`204 No Content` means it triggered successfully), then click **CREATE**.

### 4. Local Commands (Optional)

```bash
pnpm install
MYANIMELIST_TOKEN=your_mal_token pnpm run update-mappings
```

To serve `data/mappings.json` locally on port `3000`:

```bash
pnpm start
```

---

## Credits

- **Creator & Maintainer:** **SIMPLYAKIB**
- **Workflow & API Mapping Sources:**
  - **[cplieger/animap](https://github.com/cplieger/animap)** — Ordered TVDB episode and split-part mapping (`Tvdb_Season` & `replica-anizip`)
  - **[Anime-Lists/anime-lists](https://github.com/Anime-Lists/anime-lists)** — XML `<mapping-list>` rules and TMDB season/episode mapping (`Tmdb_Season` & `replica-anizip`)
  - **[Fribb Anime Lists](https://github.com/Fribb/anime-lists)** — Cross-platform IDs (MAL, AniList, AniDB, Kitsu, TVDB, TMDB, IMDb, Simkl, Anime-Planet, AniSearch, LiveChart, AnimeNewsNetwork, AnimeCountdown)
  - **[nattadasu AnimeAPI](https://github.com/nattadasu/animeApi)** — Additional cross-platform ID lookup and backfill
  - **[kawaiioverflow ARM](https://github.com/kawaiioverflow/arm)** — AniList ↔ MyAnimeList ID bridge
  - **[AniBridge Mappings](https://github.com/anibridge/anibridge-mappings)** — Base IDs and lowest-priority fallback mapping
- **Metadata & Reference APIs:**
  - **[AniList](https://anilist.co)** — GraphQL API for titles, format/type, episode counts, cover/banner art, and adult flag
  - **[MyAnimeList](https://myanimelist.net)** — API v2 fallback for missing anime types
  - **[TheTVDB](https://thetvdb.com)** — API v4 for episode titles, air dates, runtimes, overviews, and artwork (`replica-anizip`)
  - **[ani.zip](https://ani.zip)** — Reference JSON format compatibility for the `replica-anizip` `/api/mappings` endpoint

---

## License & Rules

This project is licensed under the **GNU General Public License v3.0 (GPL-3.0)**. See [LICENSE](LICENSE) for the full text.

If you fork, copy, modify, or use this project for your own repository or app, you **must** follow these rules:

- **Keep the same license (GPL-3.0):** You cannot remove the `LICENSE` file or switch the project (or modified versions of it) to a different/closed license.
- **Give credit:** Keep credit to **SIMPLYAKIB** and preserve the original copyright and license notices.
- **Share source code (Copyleft):** If you distribute or publish a modified version, you must make its complete source code publicly available under GPL-3.0.
- **State your changes:** Clearly note what changes you made compared to the original version.
- **No warranty:** This software is provided "as is", without any warranty or liability.
