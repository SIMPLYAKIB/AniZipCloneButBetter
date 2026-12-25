/**
 * Pure episode mapping & ani.zip-compatible output formatter.
 *
 * Uses SIMPLYAKIB/Mappings entries from cache.ts as the single source of truth
 * for IDs, Tvdb_Season, and Tmdb_Season ranges.
 */

import type { MappingEntry, SeasonRange } from './cache.js'

export interface EpisodeSkeleton {
  episodeNumber: number
  episodeKey: string
  TvdbSeason: number | null
  TvdbEpisode: number | null
  TmdbSeason: number | null
  TmdbEpisode: number | null
  AbsoluteEpisode: number | null
}

export interface FormattedEpisode {
  TvdbSeason: number | null
  TvdbEpisode: number | null
  TmdbSeason: number | null
  TmdbEpisode: number | null
  AbsoluteEpisode: number | null
  Title: Record<string, string>
  AirDate: string | null
  Runtime: number | null
  Overview: string | null
  Image: string | null
  Episode: string
  AnidbEid: number | null
  Rating: string | null
}

export interface EpisodeMetadataPatch {
  title?: Record<string, string>
  airDate?: string | null
  runtime?: number | null
  overview?: string | null
  image?: string | null
  anidbEid?: number | null
  length?: number | null
  airdate?: string | null
  rating?: string | null
  summary?: string | null
}

export interface AnimeImage {
  coverType: string
  url: string
}

export interface AniListScheduleInfo {
  status: string | null
  episodes?: number | null
  nextAiringEpisode: number | null
  duration: number | null
  startDate: string | null
  averageScore: number | null
  description: string | null
  bannerImage?: string | null
  posterImage?: string | null
  titles?: {
    en?: string | null
    ja?: string | null
  }
}

export interface LiveMetadata {
  titles: Record<string, string>
  images: AnimeImage[]
  episodesByKey: Map<string, EpisodeMetadataPatch>
  episodesByTvdbCoord: Map<string, EpisodeMetadataPatch>
  episodesByTmdbCoord: Map<string, EpisodeMetadataPatch>
  tmdbSeasonStarts?: Map<number, number>
  details?: {
    airDate?: string | null
    runtime?: number | null
    overview?: string | null
    rating?: string | null
  }
  anilist?: AniListScheduleInfo
}

export interface MetadataSourcePlan {
  isMovie: boolean
  isSpecialAnime: boolean
  useTvdb: boolean
  useTmdb: boolean
  primaryProvider: 'tmdb' | 'tvdb' | 'none'
}

export interface AniZipFormattedOutput {
  titles: Record<string, string>
  episodes: Record<string, FormattedEpisode> | null
  images: AnimeImage[]
  mappings: Record<string, unknown>
}

interface ExpandedSlot {
  season: number
  episode: number
}

const KNOWN_NON_ID_KEYS = new Set(['Id', 'Tvdb_Season', 'Tmdb_Season', 'Type'])

const STANDARD_ID_KEY_MAP = new Map<string, string>([
  ['AnimePlanet_Id', 'animeplanet_id'],
  ['Kitsu_Id', 'kitsu_id'],
  ['MyAnimeList_Id', 'mal_id'],
  ['Anilist_Id', 'anilist_id'],
  ['AniSearch_Id', 'anisearch_id'],
  ['AniDb_Id', 'anidb_id'],
  ['LiveChart_Id', 'livechart_id'],
  ['Tvdb_Id', 'thetvdb_id'],
  ['Imdb_Id', 'imdb_id'],
  ['Tmdb_Id', 'themoviedb_id'],
  ['Simkl_Id', 'simkl_id'],
  ['AnimeNewsNetwork_Id', 'animenewsnetwork_id'],
  ['AnimeCountdown_Id', 'animecountdown_id'],
  ['Annict_Id', 'annict_id'],
  ['Trakt_Id', 'trakt_id'],
  ['Shoboi_Id', 'shoboi_id'],
  ['Notify_Id', 'notify_id'],
  ['Hikka_Id', 'hikka_id'],
  ['Kaize_Id', 'kaize_id'],
  ['Nautiljon_Id', 'nautiljon_id'],
  ['SilverYasha_Id', 'silveryasha_id'],
  ['Otakotaku_Id', 'otakotaku_id'],
  ['Letterboxd_Id', 'letterboxd_id']
])

function toSnakeLower(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[-\s_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase()
}

export function normalizeTypeForOutput(rawType: string | null | undefined): string | null {
  if (!rawType) return null
  const clean = rawType.trim().toLowerCase()
  if (clean === 'tv show' || clean === 'tv') return 'TV'
  if (clean === 'tv short' || clean === 'tv_short') return 'TV_SHORT'
  if (clean === 'movie') return 'MOVIE'
  if (clean === 'special') return 'SPECIAL'
  if (clean === 'ova') return 'OVA'
  if (clean === 'ona') return 'ONA'
  if (clean === 'music') return 'MUSIC'
  return rawType.trim().toUpperCase().replace(/\s+/g, '_')
}

/**
 * Decides whether to use TVDB or TMDB:
 * - For movies: ALWAYS use TMDB (never TVDB).
 * - For non-movies: use TVDB if Tvdb_Id exists; otherwise fall back to TMDB.
 */
export function getMetadataSourcePlan(entry: MappingEntry): MetadataSourcePlan {
  const typeNorm = normalizeTypeForOutput(entry.Type)
  const isMovie = typeNorm === 'MOVIE'
  const isSpecialAnime = typeNorm === 'SPECIAL'

  const hasTvdbId = typeof entry.Tvdb_Id === 'number' && entry.Tvdb_Id > 0
  const hasTmdbId = typeof entry.Tmdb_Id === 'number' && entry.Tmdb_Id > 0

  if (isMovie) {
    return {
      isMovie: true,
      isSpecialAnime: false,
      useTvdb: false,
      useTmdb: hasTmdbId,
      primaryProvider: hasTmdbId ? 'tmdb' : 'none'
    }
  }

  if (hasTvdbId) {
    return {
      isMovie: false,
      isSpecialAnime,
      useTvdb: true,
      useTmdb: false,
      primaryProvider: 'tvdb'
    }
  }

  return {
    isMovie: false,
    isSpecialAnime,
    useTvdb: false,
    useTmdb: hasTmdbId,
    primaryProvider: hasTmdbId ? 'tmdb' : 'none'
  }
}

export interface SeasonBounds {
  min: number
  max: number
}

/**
 * Computes the first (min) and last (max) episode number seen per season
 * from a live coordinate map keyed by "<season>:<episode>".
 */
export function computeSeasonBounds(
  coordMap: Map<string, EpisodeMetadataPatch> | undefined
): Map<number, SeasonBounds> {
  const bounds = new Map<number, SeasonBounds>()
  if (!coordMap || coordMap.size === 0) return bounds

  for (const key of coordMap.keys()) {
    const parts = key.split(':')
    if (parts.length !== 2) continue
    const season = Number(parts[0])
    const ep = Number(parts[1])
    if (!Number.isInteger(season) || season < 0 || !Number.isInteger(ep) || ep <= 0) continue

    const existing = bounds.get(season)
    if (!existing) {
      bounds.set(season, { min: ep, max: ep })
    } else {
      if (ep < existing.min) existing.min = ep
      if (ep > existing.max) existing.max = ep
    }
  }
  return bounds
}

/**
 * Returns true when an entry has multiple positive TMDB seasons and a later season
 * resets to `start: 1`, meaning TMDB may actually use continuous numbering (e.g. One Piece S2 -> 62).
 */
export function needsTmdbSeasonOffsetCheck(entry: MappingEntry): boolean {
  if (typeof entry.Tmdb_Id !== 'number' || entry.Tmdb_Id <= 0) return false
  if (!Array.isArray(entry.Tmdb_Season) || entry.Tmdb_Season.length < 2) return false
  const seenSeasons = new Set<number>()
  let hasResetAfterFirst = false
  for (const block of entry.Tmdb_Season) {
    if (!block || typeof block !== 'object') continue
    const s = Number(block.season)
    if (!Number.isInteger(s) || s <= 0) continue
    if (seenSeasons.size > 0 && !seenSeasons.has(s) && block.start === 1) {
      hasResetAfterFirst = true
    }
    seenSeasons.add(s)
  }
  return seenSeasons.size >= 2 && hasResetAfterFirst
}

/**
 * Expands ordered `{ season, start, end }` blocks into a flat sequential list.
 * - Whole season null/empty -> [] (no mapping).
 * - `start: null` -> very first episode of that season (`bounds.min`, defaulting to 1).
 * - `end: null` -> very last episode of that season (`bounds.max`, or `fallbackEndMax` if given).
 * - Both `start: null` and `end: null` -> full season from first to last episode.
 * - When `seasonStartOverrides` (or live `bounds.min > 1`) shows a season actually starts above 1
 *   while the block has `start: 1`, shifts the block so exact continuous episode numbers are kept.
 */
export function expandSeasonRanges(
  ranges: SeasonRange[] | null | undefined,
  seasonBounds?: Map<number, SeasonBounds>,
  fallbackEndMax?: number | null,
  seasonStartOverrides?: Map<number, number>
): ExpandedSlot[] {
  if (!Array.isArray(ranges) || ranges.length === 0) return []

  const slots: ExpandedSlot[] = []
  for (const block of ranges) {
    if (!block || typeof block !== 'object') continue
    const season = Number(block.season)
    if (!Number.isInteger(season) || season < 0) continue

    const bounds = seasonBounds?.get(season)
    const startRaw = block.start
    const endRaw = block.end

    const startMissing = startRaw === null || startRaw === undefined
    const endMissing = endRaw === null || endRaw === undefined

    let shift = 0
    let start: number
    if (startMissing) {
      start = bounds ? bounds.min : 1
    } else {
      start = Number(startRaw)
      if (!Number.isInteger(start) || start < 0) continue
      if (season > 0 && start === 1) {
        const overrideStart = seasonStartOverrides?.get(season)
        const actualStart =
          typeof overrideStart === 'number' && Number.isInteger(overrideStart) && overrideStart > 1
            ? overrideStart
            : bounds && bounds.min > 1
              ? bounds.min
              : null
        if (actualStart !== null) {
          shift = actualStart - start
          start = actualStart
        }
      }
    }

    let end: number
    if (endMissing) {
      if (bounds) {
        end = bounds.max
      } else if (
        typeof fallbackEndMax === 'number' &&
        Number.isInteger(fallbackEndMax) &&
        fallbackEndMax >= start
      ) {
        end = fallbackEndMax
      } else if (!startMissing) {
        end = start
      } else {
        // Both start & end are null and no bounds are available anywhere for this season
        continue
      }
    } else {
      end = Number(endRaw) + shift
      if (!Number.isInteger(end) || end < start) continue
    }

    // Clamp `start: null` if explicit end is smaller than bounds.min
    if (startMissing && end < start) {
      start = Math.min(1, end)
    }

    if (end < start) continue
    // Guard against corrupted huge ranges
    if (end - start > 5000) continue

    for (let ep = start; ep <= end; ep++) {
      slots.push({ season, episode: ep })
    }
  }
  return slots
}

function hasOpenEndedBlock(ranges: SeasonRange[] | null | undefined): boolean {
  if (!Array.isArray(ranges)) return false
  return ranges.some(b => b && (b.end === null || b.end === undefined))
}

/**
 * Builds sequential episode skeletons (1, 2, 3...) from Tvdb_Season and Tmdb_Season.
 * Returns null when no season mapping exists (so caller emits only show/movie details).
 *
 * AbsoluteEpisode rules:
 * - Unsigned positive integer (1, 2, 3...).
 * - For normal anime: excludes Season 0 / special placements (gives them null).
 * - For Special anime (Type === "Special"): counts all its episodes (1, 2, 3...).
 */
export function buildEpisodeSkeletons(
  entry: MappingEntry,
  metadata?: LiveMetadata
): EpisodeSkeleton[] | null {
  const tvdbBounds = computeSeasonBounds(metadata?.episodesByTvdbCoord)
  const tmdbBounds = computeSeasonBounds(metadata?.episodesByTmdbCoord)
  const anilistEpCount =
    typeof metadata?.anilist?.episodes === 'number' && metadata.anilist.episodes > 0
      ? metadata.anilist.episodes
      : null

  let tvdbSlots = expandSeasonRanges(entry.Tvdb_Season, tvdbBounds, null)
  let tmdbSlots = expandSeasonRanges(
    entry.Tmdb_Season,
    tmdbBounds,
    null,
    metadata?.tmdbSeasonStarts
  )

  // If one side has an open-ended `end: null` and lacked its own live season bounds,
  // expand it up to the other side's resolved count (or AniList episode count)
  if (hasOpenEndedBlock(entry.Tvdb_Season) && tvdbBounds.size === 0) {
    const fallbackMax =
      Array.isArray(entry.Tvdb_Season) && entry.Tvdb_Season.length === 1
        ? tmdbSlots.length > 0
          ? tmdbSlots.length
          : anilistEpCount
        : null
    if (fallbackMax) {
      tvdbSlots = expandSeasonRanges(entry.Tvdb_Season, tvdbBounds, fallbackMax)
    }
  }

  if (hasOpenEndedBlock(entry.Tmdb_Season) && tmdbBounds.size === 0) {
    const fallbackMax =
      Array.isArray(entry.Tmdb_Season) && entry.Tmdb_Season.length === 1
        ? tvdbSlots.length > 0
          ? tvdbSlots.length
          : anilistEpCount
        : null
    if (fallbackMax) {
      tmdbSlots = expandSeasonRanges(
        entry.Tmdb_Season,
        tmdbBounds,
        fallbackMax,
        metadata?.tmdbSeasonStarts
      )
    }
  }

  const totalCount = Math.max(tvdbSlots.length, tmdbSlots.length)
  if (totalCount === 0) {
    return null
  }

  const isSpecialAnime = normalizeTypeForOutput(entry.Type) === 'SPECIAL'
  const skeletons: EpisodeSkeleton[] = []
  let absoluteCounter = 0

  for (let i = 0; i < totalCount; i++) {
    const tvdb = tvdbSlots[i] ?? null
    const tmdb = tmdbSlots[i] ?? null
    const epNum = i + 1

    const primarySeason = tvdb ? tvdb.season : tmdb ? tmdb.season : null
    const isSeasonZeroSpecial = primarySeason === 0

    let absoluteEpisode: number | null = null
    if (isSpecialAnime) {
      absoluteCounter++
      absoluteEpisode = absoluteCounter
    } else if (primarySeason !== null && !isSeasonZeroSpecial) {
      absoluteCounter++
      absoluteEpisode = absoluteCounter
    }

    skeletons.push({
      episodeNumber: epNum,
      episodeKey: String(epNum),
      TvdbSeason: tvdb ? tvdb.season : null,
      TvdbEpisode: tvdb ? tvdb.episode : null,
      TmdbSeason: tmdb ? tmdb.season : null,
      TmdbEpisode: tmdb ? tmdb.episode : null,
      AbsoluteEpisode: absoluteEpisode
    })
  }

  return skeletons
}

function parseAirDateMs(value: string | null | undefined): number | null {
  if (!value || typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null

  const isoLike = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? `${trimmed}T00:00:00Z` : trimmed
  const ms = Date.parse(isoLike)
  return Number.isFinite(ms) ? ms : null
}

/**
 * Checks if an episode has already aired.
 * Future dates, AniList nextAiringEpisode+, and NOT_YET_RELEASED shows are excluded.
 */
export function hasEpisodeAired(
  episodeNumber: number,
  airDate: string | null,
  airdate: string | null,
  anilistInfo: AniListScheduleInfo | undefined,
  nowMs: number
): boolean {
  if (anilistInfo?.status === 'NOT_YET_RELEASED') {
    return false
  }

  if (
    typeof anilistInfo?.nextAiringEpisode === 'number' &&
    anilistInfo.nextAiringEpisode > 0 &&
    episodeNumber >= anilistInfo.nextAiringEpisode
  ) {
    return false
  }

  const airDateMs = parseAirDateMs(airDate)
  if (airDateMs !== null && airDateMs > nowMs) {
    return false
  }

  const anidbAirdateMs = parseAirDateMs(airdate)
  if (airDateMs === null && anidbAirdateMs !== null && anidbAirdateMs > nowMs) {
    return false
  }

  return true
}

/**
 * Builds the `mappings` object containing all tracker IDs (never the internal row `Id`),
 * any future extra ID fields added to SIMPLYAKIB/Mappings automatically, and `type` last.
 */
export function buildMappingsObject(entry: MappingEntry): Record<string, unknown> {
  const tmdbVal =
    entry.Tmdb_Id !== null && entry.Tmdb_Id !== undefined ? String(entry.Tmdb_Id) : null

  const mappings: Record<string, unknown> = {
    animeplanet_id: entry.AnimePlanet_Id ?? null,
    kitsu_id: entry.Kitsu_Id ?? null,
    mal_id: entry.MyAnimeList_Id ?? null,
    anilist_id: entry.Anilist_Id ?? null,
    anisearch_id: entry.AniSearch_Id ?? null,
    anidb_id: entry.AniDb_Id ?? null,
    livechart_id: entry.LiveChart_Id ?? null,
    thetvdb_id: entry.Tvdb_Id ?? null,
    imdb_id: entry.Imdb_Id ?? null,
    themoviedb_id: tmdbVal,
    simkl_id: entry.Simkl_Id ?? null,
    animenewsnetwork_id: entry.AnimeNewsNetwork_Id ?? null,
    animecountdown_id: entry.AnimeCountdown_Id ?? null,
    annict_id: entry.Annict_Id ?? null,
    trakt_id: entry.Trakt_Id ?? null,
    shoboi_id: entry.Shoboi_Id ?? null,
    notify_id: entry.Notify_Id ?? null,
    hikka_id: entry.Hikka_Id ?? null,
    kaize_id: entry.Kaize_Id ?? null,
    nautiljon_id: entry.Nautiljon_Id ?? null,
    silveryasha_id: entry.SilverYasha_Id ?? null,
    otakotaku_id: entry.Otakotaku_Id ?? null,
    letterboxd_id: entry.Letterboxd_Id ?? null
  }

  // Automatically include any new/extra ID fields added to SIMPLYAKIB/Mappings in the future
  for (const [key, value] of Object.entries(entry)) {
    if (KNOWN_NON_ID_KEYS.has(key) || STANDARD_ID_KEY_MAP.has(key)) continue
    const outKey = toSnakeLower(key)
    if (outKey === 'id' || outKey === 'type') continue
    if (!(outKey in mappings)) {
      mappings[outKey] = value ?? null
    }
  }

  // Place `type` at the very end
  mappings.type = entry.Type ?? null

  return mappings
}

export function createEmptyMetadata(): LiveMetadata {
  return {
    titles: {},
    images: [],
    episodesByKey: new Map(),
    episodesByTvdbCoord: new Map(),
    episodesByTmdbCoord: new Map()
  }
}

function pickMovieImage(images: AnimeImage[]): string | null {
  if (!Array.isArray(images) || images.length === 0) return null
  const preferredOrder = ['Fanart', 'Banner', 'Poster']
  for (const type of preferredOrder) {
    const match = images.find(img => img?.coverType === type && img?.url)
    if (match) return match.url
  }
  return images.find(img => img?.url)?.url ?? null
}

function buildFallbackSkeletons(metadata: LiveMetadata): EpisodeSkeleton[] {
  const numericKeys = Array.from(metadata.episodesByKey.keys())
    .filter(k => /^\d+$/.test(k) && Number(k) > 0)
    .map(Number)
    .sort((a, b) => a - b)

  if (numericKeys.length > 0) {
    return numericKeys.map(epNum => ({
      episodeNumber: epNum,
      episodeKey: String(epNum),
      TvdbSeason: null,
      TvdbEpisode: null,
      TmdbSeason: null,
      TmdbEpisode: null,
      AbsoluteEpisode: epNum
    }))
  }

  const anilistTotal = metadata.anilist?.episodes
  if (typeof anilistTotal === 'number' && Number.isInteger(anilistTotal) && anilistTotal > 0) {
    const capped = Math.min(anilistTotal, 5000)
    return Array.from({ length: capped }, (_, idx) => {
      const epNum = idx + 1
      return {
        episodeNumber: epNum,
        episodeKey: String(epNum),
        TvdbSeason: null,
        TvdbEpisode: null,
        TmdbSeason: null,
        TmdbEpisode: null,
        AbsoluteEpisode: epNum
      }
    })
  }

  return []
}

function cleanTitles(...sources: Array<Record<string, unknown> | undefined>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue
    for (const [lang, value] of Object.entries(src)) {
      if (typeof value !== 'string') continue
      const trimmed = value.trim()
      if (trimmed.length > 0) {
        out[lang] = trimmed
      }
    }
  }
  return out
}

function mergeEpisodeField<T>(...values: Array<T | null | undefined>): T | null {
  for (const value of values) {
    if (value !== null && value !== undefined) return value
  }
  return null
}

/**
 * Formats a SIMPLYAKIB/Mappings entry + live metadata into:
 * `{ titles, episodes, images, mappings }`
 *
 * - `titles`: cleaned localized show/movie titles (no null/empty values).
 * - `episodes`: sequential episode map with 13 PascalCase fields (movies emit ONLY "1").
 * - `images`: array of `{ coverType, url }` artwork entries.
 * - `mappings`: all tracker IDs (never row `Id`), with `type` placed last.
 * - Unavailable coordinates stay `null` instead of being omitted.
 * - Field fallback priority: TVDB -> TMDB -> byKey (ani.zip / Kitsu).
 * - NO S1/S2 keys and NO unaired episodes.
 */
function buildAniListFallbackOutput(
  entry: MappingEntry,
  metadata: LiveMetadata
): AniZipFormattedOutput {
  const anilist = metadata.anilist

  const titles: Record<string, string> = {}
  const enTitle = anilist?.titles?.en ?? metadata.titles.en
  const jaTitle = anilist?.titles?.ja ?? metadata.titles.ja
  if (typeof enTitle === 'string' && enTitle.trim().length > 0) titles.en = enTitle.trim()
  if (typeof jaTitle === 'string' && jaTitle.trim().length > 0) titles.ja = jaTitle.trim()

  const bannerUrl =
    anilist?.bannerImage ??
    metadata.images.find(img => img?.coverType === 'Banner' && img?.url)?.url ??
    null
  const posterUrl =
    anilist?.posterImage ??
    metadata.images.find(img => img?.coverType === 'Poster' && img?.url)?.url ??
    null

  const images: AnimeImage[] = []
  if (bannerUrl) images.push({ coverType: 'Banner', url: bannerUrl })
  if (posterUrl) images.push({ coverType: 'Poster', url: posterUrl })

  let episodeCount = 0
  if (anilist) {
    if (anilist.status === 'NOT_YET_RELEASED') {
      episodeCount = 0
    } else if (
      anilist.status === 'RELEASING' &&
      typeof anilist.nextAiringEpisode === 'number' &&
      anilist.nextAiringEpisode > 0
    ) {
      episodeCount = Math.max(0, anilist.nextAiringEpisode - 1)
    } else if (typeof anilist.episodes === 'number' && anilist.episodes > 0) {
      episodeCount = Math.min(anilist.episodes, 5000)
    }
  }

  let episodes: Record<string, FormattedEpisode> | null = null
  if (episodeCount > 0) {
    episodes = {}
    for (let epNum = 1; epNum <= episodeCount; epNum++) {
      const key = String(epNum)
      episodes[key] = {
        TvdbSeason: null,
        TvdbEpisode: null,
        TmdbSeason: null,
        TmdbEpisode: null,
        AbsoluteEpisode: epNum,
        Title: { en: `Episode ${epNum}` },
        AirDate: null,
        Runtime: null,
        Overview: null,
        Image: bannerUrl,
        Episode: key,
        AnidbEid: null,
        Rating: null
      }
    }
  }

  return {
    titles,
    episodes,
    images,
    mappings: buildMappingsObject(entry)
  }
}

export function formatAniZipEntry(
  entry: MappingEntry,
  metadata: LiveMetadata = createEmptyMetadata(),
  nowMs: number = Date.now()
): AniZipFormattedOutput {
  const isMovie = normalizeTypeForOutput(entry.Type) === 'MOVIE'
  const hasTvdbId = typeof entry.Tvdb_Id === 'number' && entry.Tvdb_Id > 0
  const hasTmdbId = typeof entry.Tmdb_Id === 'number' && entry.Tmdb_Id > 0

  if (!isMovie && !hasTvdbId && !hasTmdbId && metadata.anilist) {
    return buildAniListFallbackOutput(entry, metadata)
  }

  const mappedSkeletons = buildEpisodeSkeletons(entry, metadata)

  let skeletons: EpisodeSkeleton[]
  if (isMovie) {
    const first = mappedSkeletons?.[0]
    skeletons = [
      {
        episodeNumber: 1,
        episodeKey: '1',
        TvdbSeason: first ? first.TvdbSeason : null,
        TvdbEpisode: first ? first.TvdbEpisode : null,
        TmdbSeason: first ? first.TmdbSeason : null,
        TmdbEpisode: first ? first.TmdbEpisode : null,
        AbsoluteEpisode: 1
      }
    ]
  } else {
    skeletons = mappedSkeletons ?? buildFallbackSkeletons(metadata)
  }

  const episodes: Record<string, FormattedEpisode> = {}

  for (const slot of skeletons) {
    const tvdbCoord =
      slot.TvdbSeason !== null && slot.TvdbEpisode !== null
        ? `${slot.TvdbSeason}:${slot.TvdbEpisode}`
        : null
    const tmdbCoord =
      slot.TmdbSeason !== null && slot.TmdbEpisode !== null
        ? `${slot.TmdbSeason}:${slot.TmdbEpisode}`
        : null

    const tvdbMeta = tvdbCoord ? metadata.episodesByTvdbCoord.get(tvdbCoord) : undefined
    const tmdbMeta = tmdbCoord ? metadata.episodesByTmdbCoord.get(tmdbCoord) : undefined
    const keyMeta = metadata.episodesByKey.get(slot.episodeKey)

    const airDateCheck = mergeEpisodeField(
      tvdbMeta?.airDate,
      tmdbMeta?.airDate,
      keyMeta?.airDate,
      isMovie ? metadata.details?.airDate ?? metadata.anilist?.startDate : null
    )
    const anidbAirdateCheck = mergeEpisodeField(
      tvdbMeta?.airdate,
      tmdbMeta?.airdate,
      keyMeta?.airdate
    )

    if (!hasEpisodeAired(slot.episodeNumber, airDateCheck, anidbAirdateCheck, metadata.anilist, nowMs)) {
      continue
    }

    const epTitle = isMovie
      ? cleanTitles(metadata.titles, keyMeta?.title, tmdbMeta?.title, tvdbMeta?.title)
      : cleanTitles(keyMeta?.title, tmdbMeta?.title, tvdbMeta?.title)

    const fallbackRating = isMovie
      ? metadata.details?.rating ??
        (typeof metadata.anilist?.averageScore === 'number'
          ? (metadata.anilist.averageScore / 10).toFixed(2)
          : null)
      : null

    const formatted: FormattedEpisode = {
      TvdbSeason: slot.TvdbSeason,
      TvdbEpisode: slot.TvdbEpisode,
      TmdbSeason: slot.TmdbSeason,
      TmdbEpisode: slot.TmdbEpisode,
      AbsoluteEpisode: slot.AbsoluteEpisode,
      Title: epTitle,
      AirDate: mergeEpisodeField(airDateCheck, anidbAirdateCheck),
      Runtime: mergeEpisodeField(
        tvdbMeta?.runtime,
        tvdbMeta?.length,
        tmdbMeta?.runtime,
        tmdbMeta?.length,
        keyMeta?.runtime,
        keyMeta?.length,
        isMovie ? metadata.details?.runtime : null,
        metadata.anilist?.duration
      ),
      Overview: mergeEpisodeField(
        tvdbMeta?.overview,
        tvdbMeta?.summary,
        tmdbMeta?.overview,
        tmdbMeta?.summary,
        keyMeta?.overview,
        keyMeta?.summary,
        isMovie ? metadata.details?.overview ?? metadata.anilist?.description : null
      ),
      Image: mergeEpisodeField(
        tvdbMeta?.image,
        tmdbMeta?.image,
        keyMeta?.image,
        isMovie ? pickMovieImage(metadata.images) : null
      ),
      Episode: slot.episodeKey,
      AnidbEid: mergeEpisodeField(tvdbMeta?.anidbEid, tmdbMeta?.anidbEid, keyMeta?.anidbEid),
      Rating: mergeEpisodeField(
        tvdbMeta?.rating,
        tmdbMeta?.rating,
        keyMeta?.rating,
        fallbackRating
      )
    }

    episodes[slot.episodeKey] = formatted
  }

  const images = Array.isArray(metadata.images)
    ? metadata.images.filter(
        img =>
          img &&
          typeof img.coverType === 'string' &&
          img.coverType.trim().length > 0 &&
          typeof img.url === 'string' &&
          img.url.trim().length > 0
      )
    : []

  return {
    titles: cleanTitles(metadata.titles),
    episodes: Object.keys(episodes).length > 0 ? episodes : null,
    images,
    mappings: buildMappingsObject(entry)
  }
}
