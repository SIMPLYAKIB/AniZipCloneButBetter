/**
 * Live, UN-CACHED metadata fetcher for anime-mappings-api.
 *
 * Rules:
 * - Fires all source, season, and page URLs concurrently in parallel so initial cold requests are fast.
 * - NEVER caches any per-URL or per-episode API response (every fetch uses `cache: 'no-store'`).
 * - IDs and season ranges ALWAYS come from cache.ts (SIMPLYAKIB/Mappings).
 * - Source priority:
 *     - Movies: ALWAYS TMDB (if TMDB_API_KEY set) + AniList + Kitsu (never TVDB).
 *     - Non-movies WITH Tvdb_Id: TVDB v4 (if TVDB_API_KEY set) + TVMaze (by Tvdb_Id) + AniList + Kitsu + ani.zip metadata enrichment.
 *     - Non-movies WITHOUT Tvdb_Id (using Tmdb_Id): TMDB (if TMDB_API_KEY set) + AniList + Kitsu + ani.zip metadata enrichment.
 */

import type { MappingEntry } from './cache.js'
import {
  createEmptyMetadata,
  getMetadataSourcePlan,
  needsTmdbSeasonOffsetCheck,
  type AniListScheduleInfo,
  type AnimeImage,
  type EpisodeMetadataPatch,
  type LiveMetadata
} from './formatter.js'

const REQUEST_TIMEOUT_MS = 6_000

let cachedTvdbToken: { token: string; expiresAt: number } | null = null

const JAPANESE_CHAR_RE = /[\u3040-\u30ff\u4e00-\u9faf]/

function stripHtml(text: string | null | undefined): string | null {
  if (!text || typeof text !== 'string') return null
  const clean = text.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
  return clean || null
}

function mergePatch(
  target: EpisodeMetadataPatch | undefined,
  incoming: EpisodeMetadataPatch
): EpisodeMetadataPatch {
  if (!target) {
    return {
      ...incoming,
      title: incoming.title ? { ...incoming.title } : undefined
    }
  }
  return {
    title:
      incoming.title || target.title
        ? { ...(incoming.title || {}), ...(target.title || {}) }
        : undefined,
    airDate: target.airDate ?? incoming.airDate ?? null,
    runtime: target.runtime ?? incoming.runtime ?? null,
    overview: target.overview ?? incoming.overview ?? null,
    image: target.image ?? incoming.image ?? null,
    anidbEid: target.anidbEid ?? incoming.anidbEid ?? null,
    length: target.length ?? incoming.length ?? null,
    airdate: target.airdate ?? incoming.airdate ?? null,
    rating: target.rating ?? incoming.rating ?? null,
    summary: target.summary ?? incoming.summary ?? null
  }
}

function mergeCoord(
  map: Map<string, EpisodeMetadataPatch>,
  key: string,
  patch: EpisodeMetadataPatch
): void {
  map.set(key, mergePatch(map.get(key), patch))
}

async function fetchJsonNoCache(url: string, init: RequestInit = {}): Promise<any | null> {
  try {
    const res = await fetch(url, {
      ...init,
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'Accept-Language': 'en-US,en;q=0.9',
        'Cache-Control': 'no-cache',
        ...(init.headers || {})
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}

function formatAniListDate(date: { year?: number | null; month?: number | null; day?: number | null } | null): string | null {
  if (!date?.year) return null
  const y = String(date.year).padStart(4, '0')
  const m = String(date.month || 1).padStart(2, '0')
  const d = String(date.day || 1).padStart(2, '0')
  return `${y}-${m}-${d}`
}

async function fetchAniListMetadata(anilistId: number): Promise<{
  titles: Record<string, string>
  images: AnimeImage[]
  info: AniListScheduleInfo
} | null> {
  const query = `query($id:Int){Media(id:$id,type:ANIME){status episodes duration averageScore description(asHtml:false) startDate{year month day} title{english romaji native} coverImage{extraLarge large} bannerImage nextAiringEpisode{episode}}}`

  const json = await fetchJsonNoCache('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { id: anilistId } })
  })

  const media = json?.data?.Media
  if (!media) return null

  const titles: Record<string, string> = {}
  if (media.title?.romaji) titles['x-jat'] = media.title.romaji
  if (media.title?.native) titles.ja = media.title.native
  if (media.title?.english) titles.en = media.title.english

  const bannerImage = typeof media.bannerImage === 'string' && media.bannerImage.trim()
    ? media.bannerImage.trim()
    : null
  const posterImage =
    typeof (media.coverImage?.extraLarge || media.coverImage?.large) === 'string' &&
    String(media.coverImage?.extraLarge || media.coverImage?.large).trim()
      ? String(media.coverImage.extraLarge || media.coverImage.large).trim()
      : null

  const images: AnimeImage[] = []
  if (bannerImage) images.push({ coverType: 'Banner', url: bannerImage })
  if (posterImage) images.push({ coverType: 'Poster', url: posterImage })

  return {
    titles,
    images,
    info: {
      status: media.status ?? null,
      episodes: typeof media.episodes === 'number' ? media.episodes : null,
      nextAiringEpisode: media.nextAiringEpisode?.episode ?? null,
      duration: typeof media.duration === 'number' ? media.duration : null,
      startDate: formatAniListDate(media.startDate),
      averageScore: typeof media.averageScore === 'number' ? media.averageScore : null,
      description: stripHtml(media.description),
      bannerImage,
      posterImage,
      titles: {
        en: typeof media.title?.english === 'string' && media.title.english.trim() ? media.title.english.trim() : null,
        ja: typeof media.title?.native === 'string' && media.title.native.trim() ? media.title.native.trim() : null
      }
    }
  }
}

async function fetchAniZipMetadata(entry: MappingEntry): Promise<{
  titles: Record<string, string>
  images: AnimeImage[]
  byKey: Map<string, EpisodeMetadataPatch>
  byTvdbCoord: Map<string, EpisodeMetadataPatch>
} | null> {
  const query =
    entry.Anilist_Id
      ? `anilist_id=${entry.Anilist_Id}`
      : entry.MyAnimeList_Id
        ? `mal_id=${entry.MyAnimeList_Id}`
        : entry.AniDb_Id
          ? `anidb_id=${entry.AniDb_Id}`
          : null

  if (!query) return null

  const json = await fetchJsonNoCache(`https://api.ani.zip/mappings?${query}`)
  if (!json || typeof json !== 'object') return null

  const titles: Record<string, string> =
    json.titles && typeof json.titles === 'object' ? { ...json.titles } : {}

  const images: AnimeImage[] = Array.isArray(json.images)
    ? json.images.filter((img: any) => img?.coverType && img?.url).map((img: any) => ({
        coverType: String(img.coverType),
        url: String(img.url)
      }))
    : []

  const byKey = new Map<string, EpisodeMetadataPatch>()
  const byTvdbCoord = new Map<string, EpisodeMetadataPatch>()

  if (json.episodes && typeof json.episodes === 'object') {
    for (const [epKey, rawEp] of Object.entries<any>(json.episodes)) {
      // Strictly skip S1, S2, etc. special keys
      if (!/^\d+$/.test(epKey)) continue
      if (!rawEp || typeof rawEp !== 'object') continue

      const patch: EpisodeMetadataPatch = {
        title: rawEp.title && typeof rawEp.title === 'object' ? { ...rawEp.title } : undefined,
        airDate: rawEp.airDate ?? null,
        runtime: typeof rawEp.runtime === 'number' ? rawEp.runtime : null,
        overview: rawEp.overview ?? null,
        image: rawEp.image ?? null,
        anidbEid: typeof rawEp.anidbEid === 'number' ? rawEp.anidbEid : null,
        length: typeof rawEp.length === 'number' ? rawEp.length : null,
        airdate: rawEp.airdate ?? null,
        rating: rawEp.rating !== undefined && rawEp.rating !== null ? String(rawEp.rating) : null,
        summary: rawEp.summary ?? null
      }

      mergeCoord(byKey, epKey, patch)
      if (Number.isInteger(rawEp.seasonNumber) && Number.isInteger(rawEp.episodeNumber)) {
        mergeCoord(byTvdbCoord, `${rawEp.seasonNumber}:${rawEp.episodeNumber}`, patch)
      }
    }
  }

  return { titles, images, byKey, byTvdbCoord }
}

async function fetchTvMazeEpisodesByTvdb(tvdbId: number): Promise<Map<string, EpisodeMetadataPatch>> {
  const byCoord = new Map<string, EpisodeMetadataPatch>()
  let showId: string | null = null

  try {
    // Use manual redirect to grab the TVMaze show ID straight from the Location header without downloading the full show JSON
    const lookupRes = await fetch(`https://api.tvmaze.com/lookup/shows?thetvdb=${tvdbId}`, {
      cache: 'no-store',
      redirect: 'manual',
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })
    const location = lookupRes.headers.get('location')
    const locMatch = location?.match(/\/shows\/(\d+)/)
    if (locMatch?.[1]) {
      showId = locMatch[1]
    } else if (lookupRes.ok) {
      const show = await lookupRes.json()
      if (show?.id) showId = String(show.id)
    }
  } catch {
    return byCoord
  }

  if (!showId) return byCoord

  const eps = await fetchJsonNoCache(`https://api.tvmaze.com/shows/${showId}/episodes?specials=1`)
  if (!Array.isArray(eps)) return byCoord

  for (const ep of eps) {
    if (!ep || typeof ep !== 'object') continue
    const season = Number(ep.season)
    const number = Number(ep.number)
    if (!Number.isInteger(season) || !Number.isInteger(number)) continue

    const isSpecial = ep.type === 'significant_special' || ep.type === 'insignificant_special'
    const coord = `${isSpecial ? 0 : season}:${number}`
    const ratingVal =
      typeof ep.rating?.average === 'number' ? ep.rating.average.toFixed(2) : null

    mergeCoord(byCoord, coord, {
      title: ep.name ? { en: String(ep.name) } : undefined,
      airDate: ep.airdate ?? null,
      airdate: ep.airdate ?? null,
      runtime: typeof ep.runtime === 'number' ? ep.runtime : null,
      length: typeof ep.runtime === 'number' ? ep.runtime : null,
      overview: stripHtml(ep.summary),
      summary: stripHtml(ep.summary),
      image: ep.image?.original || ep.image?.medium || null,
      rating: ratingVal
    })
  }

  return byCoord
}

async function fetchKitsuEpisodes(kitsuId: number, maxPages = 2): Promise<Map<string, EpisodeMetadataPatch>> {
  const byKey = new Map<string, EpisodeMetadataPatch>()
  const pageIndexes = Array.from({ length: maxPages }, (_, i) => i)

  // Fire all Kitsu page URLs concurrently at once
  const pages = await Promise.all(
    pageIndexes.map(page =>
      fetchJsonNoCache(
        `https://kitsu.io/api/edge/anime/${kitsuId}/episodes?page[limit]=20&page[offset]=${page * 20}&sort=number`,
        { headers: { Accept: 'application/vnd.api+json' } }
      )
    )
  )

  for (const json of pages) {
    const items = json?.data
    if (!Array.isArray(items) || items.length === 0) continue

    for (const item of items) {
      const attr = item?.attributes
      const epNum = Number(attr?.number)
      if (!Number.isInteger(epNum) || epNum <= 0) continue

      const title: Record<string, string> = {}
      if (attr.titles?.ja_jp) title.ja = attr.titles.ja_jp
      if (attr.titles?.en_us || attr.canonicalTitle) {
        title.en = attr.titles?.en_us || attr.canonicalTitle
      }
      if (attr.titles?.en_jp) title['x-jat'] = attr.titles.en_jp

      mergeCoord(byKey, String(epNum), {
        title: Object.keys(title).length > 0 ? title : undefined,
        airDate: attr.airdate ?? null,
        airdate: attr.airdate ?? null,
        runtime: typeof attr.length === 'number' ? attr.length : null,
        length: typeof attr.length === 'number' ? attr.length : null,
        overview: attr.synopsis ?? attr.description ?? null,
        summary: attr.description ?? attr.synopsis ?? null,
        image: attr.thumbnail?.original ?? null
      })
    }
  }
  return byKey
}

async function getTvdbAuthToken(): Promise<string | null> {
  const apiKey = process.env.TVDB_API_KEY?.trim()
  if (!apiKey) return null

  if (cachedTvdbToken && Date.now() < cachedTvdbToken.expiresAt) {
    return cachedTvdbToken.token
  }

  const json = await fetchJsonNoCache('https://api4.thetvdb.com/v4/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apikey: apiKey })
  })

  const token = json?.data?.token
  if (!token) return null

  // TVDB auth tokens are bearer credentials (not episode data)
  cachedTvdbToken = { token, expiresAt: Date.now() + 20 * 24 * 60 * 60 * 1000 }
  return token
}

async function fetchTvdbEpisodesOptional(
  tvdbId: number,
  estimatedEpisodeCount = 100
): Promise<Map<string, EpisodeMetadataPatch>> {
  const byCoord = new Map<string, EpisodeMetadataPatch>()
  const token = await getTvdbAuthToken()
  if (!token) return byCoord

  const applyTvdbEpisodes = (episodes: any[]) => {
    for (const ep of episodes) {
      if (!Number.isInteger(ep?.seasonNumber) || !Number.isInteger(ep?.number)) continue

      const rawName = typeof ep.name === 'string' ? ep.name.trim() : ''
      const nameIsJa = rawName.length > 0 && JAPANESE_CHAR_RE.test(rawName)
      const rawOverview = typeof ep.overview === 'string' ? ep.overview.trim() : ''
      const overviewIsJa = rawOverview.length > 0 && JAPANESE_CHAR_RE.test(rawOverview)

      const title: Record<string, string> = {}
      if (rawName) {
        if (nameIsJa) title.ja = rawName
        else title.en = rawName
      }

      mergeCoord(byCoord, `${ep.seasonNumber}:${ep.number}`, {
        title: Object.keys(title).length > 0 ? title : undefined,
        airDate: ep.aired ?? null,
        runtime: typeof ep.runtime === 'number' ? ep.runtime : null,
        overview: rawOverview && !overviewIsJa ? rawOverview : null,
        image: ep.image
          ? String(ep.image).startsWith('http')
            ? String(ep.image)
            : `https://artworks.thetvdb.com${ep.image}`
          : null
      })
    }
  }

  const fetchBatch = async (langPath: 'default/eng' | 'default', pageNums: number[]) =>
    Promise.all(
      pageNums.map(page =>
        fetchJsonNoCache(
          `https://api4.thetvdb.com/v4/series/${tvdbId}/episodes/${langPath}?page=${page}`,
          { headers: { Authorization: `Bearer ${token}` } }
        )
      )
    )

  // TVDB v4 returns up to 500 episodes per page; fire all estimated pages concurrently at once
  const initialPageCount = Math.min(10, Math.max(1, Math.ceil((estimatedEpisodeCount + 50) / 500)))
  const initialPageNums = Array.from({ length: initialPageCount }, (_, i) => i)

  let activePath: 'default/eng' | 'default' = 'default/eng'
  let results = await fetchBatch('default/eng', initialPageNums)

  if (!Array.isArray(results[0]?.data?.episodes) || results[0].data.episodes.length === 0) {
    activePath = 'default'
    results = await fetchBatch('default', initialPageNums)
  }

  let fetchedEpCount = 0
  let lastValidResult: any = null
  for (const json of results) {
    const eps = json?.data?.episodes
    if (!Array.isArray(eps) || eps.length === 0) continue
    applyTvdbEpisodes(eps)
    fetchedEpCount += eps.length
    lastValidResult = json
  }

  // If the last page still had `links.next`, fire any remaining pages concurrently in one burst
  const lastEps = lastValidResult?.data?.episodes
  if (lastValidResult?.links?.next && Array.isArray(lastEps) && lastEps.length > 0) {
    const totalItems = Number(lastValidResult?.links?.total_items)
    const pageSize = Math.max(50, results[0]?.data?.episodes?.length || 500)
    const remainingPages =
      Number.isInteger(totalItems) && totalItems > fetchedEpCount
        ? Math.min(10, Math.ceil((totalItems - fetchedEpCount) / pageSize))
        : 3
    const extraNums = Array.from({ length: remainingPages }, (_, i) => initialPageCount + i)
    const extraResults = await fetchBatch(activePath, extraNums)
    for (const json of extraResults) {
      const eps = json?.data?.episodes
      if (!Array.isArray(eps) || eps.length === 0) continue
      applyTvdbEpisodes(eps)
    }
  }

  return byCoord
}

async function fetchTmdbOptional(
  tmdbId: number,
  isMovie: boolean,
  preferredSeasons?: number[]
): Promise<{
  titles: Record<string, string>
  images: AnimeImage[]
  details?: LiveMetadata['details']
  byCoord: Map<string, EpisodeMetadataPatch>
} | null> {
  const apiKey = process.env.TMDB_API_KEY?.trim()
  if (!apiKey) return null

  const path = isMovie ? `movie/${tmdbId}` : `tv/${tmdbId}`
  const knownSeasons = !isMovie && preferredSeasons ? preferredSeasons.slice(0, 40) : []

  // Fire show/movie details AND every known season URL simultaneously at once
  const [json, ...knownSeasonJsons] = await Promise.all([
    fetchJsonNoCache(
      `https://api.themoviedb.org/3/${path}?api_key=${encodeURIComponent(apiKey)}&language=en-US`
    ),
    ...knownSeasons.map(seasonNum =>
      fetchJsonNoCache(
        `https://api.themoviedb.org/3/tv/${tmdbId}/season/${seasonNum}?api_key=${encodeURIComponent(apiKey)}&language=en-US`
      )
    )
  ])

  if (!json || typeof json !== 'object') return null

  const titles: Record<string, string> = {}
  const enTitle = isMovie ? json.title : json.name
  const origTitle = isMovie ? json.original_title : json.original_name
  if (enTitle) titles.en = String(enTitle)
  if (origTitle && json.original_language === 'ja') titles.ja = String(origTitle)

  const images: AnimeImage[] = []
  if (json.backdrop_path) {
    images.push({ coverType: 'Fanart', url: `https://image.tmdb.org/t/p/original${json.backdrop_path}` })
  }
  if (json.poster_path) {
    images.push({ coverType: 'Poster', url: `https://image.tmdb.org/t/p/original${json.poster_path}` })
  }

  const byCoord = new Map<string, EpisodeMetadataPatch>()
  const addSeasonEpisodes = (seasonNum: number, sJson: any) => {
    if (!Array.isArray(sJson?.episodes)) return
    for (const ep of sJson.episodes) {
      const epNum = Number(ep?.episode_number)
      if (!Number.isInteger(epNum)) continue
      mergeCoord(byCoord, `${seasonNum}:${epNum}`, {
        title: ep.name ? { en: String(ep.name) } : undefined,
        airDate: ep.air_date ?? null,
        runtime: typeof ep.runtime === 'number' ? ep.runtime : null,
        overview: ep.overview ?? null,
        image: ep.still_path ? `https://image.tmdb.org/t/p/original${ep.still_path}` : null,
        rating:
          typeof ep.vote_average === 'number' && ep.vote_average > 0
            ? ep.vote_average.toFixed(2)
            : null
      })
    }
  }

  for (let i = 0; i < knownSeasons.length; i++) {
    addSeasonEpisodes(knownSeasons[i], knownSeasonJsons[i])
  }

  // Only fetch extra seasons if Tmdb_Season was empty
  if (!isMovie && knownSeasons.length === 0 && Array.isArray(json.seasons)) {
    const seasonNumbers: number[] = json.seasons
      .map((s: any) => Number(s?.season_number))
      .filter((n: number) => Number.isInteger(n) && n >= 0)
      .slice(0, 40)

    const seasonJsons = await Promise.all(
      seasonNumbers.map(seasonNum =>
        fetchJsonNoCache(
          `https://api.themoviedb.org/3/tv/${tmdbId}/season/${seasonNum}?api_key=${encodeURIComponent(apiKey)}&language=en-US`
        )
      )
    )
    for (let i = 0; i < seasonNumbers.length; i++) {
      addSeasonEpisodes(seasonNumbers[i], seasonJsons[i])
    }
  }

  return {
    titles,
    images,
    details: {
      airDate: (isMovie ? json.release_date : json.first_air_date) ?? null,
      runtime: typeof json.runtime === 'number' ? json.runtime : null,
      overview: json.overview ?? null,
      rating:
        typeof json.vote_average === 'number' && json.vote_average > 0
          ? json.vote_average.toFixed(2)
          : null
    },
    byCoord
  }
}

const ANIME_LISTS_XML_URL =
  'https://raw.githubusercontent.com/Anime-Lists/anime-lists/master/anime-list-master.xml'
const ANIBRIDGE_MAPPINGS_URL =
  'https://github.com/anibridge/anibridge-mappings/releases/latest/download/mappings.json'

function parseFirstRangeStart(raw: unknown): number | null {
  if (typeof raw !== 'string') return null
  const firstToken = raw.split(',')[0]?.split('|')[0]?.trim()
  if (!firstToken) return null
  const startStr = firstToken.includes('-') ? firstToken.split('-')[0] : firstToken
  const start = Number(startStr)
  return Number.isInteger(start) && start > 0 ? start : null
}

/**
 * When TMDB_API_KEY is available, reads the real starting episode number
 * for every season in `entry.Tmdb_Season` simultaneously at once (live, uncached).
 */
async function fetchTmdbSeasonStartsFromApi(entry: MappingEntry): Promise<Map<number, number> | null> {
  const apiKey = process.env.TMDB_API_KEY?.trim()
  if (!apiKey || !entry.Tmdb_Id || !Array.isArray(entry.Tmdb_Season)) return null

  const seasons = Array.from(
    new Set(
      entry.Tmdb_Season.map(b => Number(b?.season)).filter(n => Number.isInteger(n) && n > 0)
    )
  ).slice(0, 40)
  if (seasons.length === 0) return null

  const starts = new Map<number, number>()
  await Promise.all(
    seasons.map(async seasonNum => {
      const sJson = await fetchJsonNoCache(
        `https://api.themoviedb.org/3/tv/${entry.Tmdb_Id}/season/${seasonNum}?api_key=${encodeURIComponent(apiKey)}&language=en-US`
      )
      if (!Array.isArray(sJson?.episodes) || sJson.episodes.length === 0) return
      let minEp = Infinity
      for (const ep of sJson.episodes) {
        const epNum = Number(ep?.episode_number)
        if (Number.isInteger(epNum) && epNum > 0 && epNum < minEp) {
          minEp = epNum
        }
      }
      if (Number.isFinite(minEp)) {
        starts.set(seasonNum, minEp)
      }
    })
  )
  return starts.size > 0 ? starts : null
}

/**
 * Fast (~130ms, uncached) continuous TMDB season start check using Anime-Lists XML when AniDb_Id is present.
 * Returns null if XML could not be read or does not contain the entry (triggering anibridge fallback).
 */
async function fetchTmdbSeasonStartsFromAnimeListsXml(
  entry: MappingEntry
): Promise<Map<number, number> | null> {
  if (!entry.AniDb_Id) return null
  try {
    const res = await fetch(ANIME_LISTS_XML_URL, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })
    if (!res.ok) return null
    const xml = await res.text()
    const marker = `anidbid="${entry.AniDb_Id}"`
    const idx = xml.indexOf(marker)
    if (idx === -1) return null

    const tagStart = xml.lastIndexOf('<anime', idx)
    const endIdx = xml.indexOf('</anime>', idx)
    if (tagStart === -1 || endIdx === -1) return null

    const block = xml.slice(tagStart, endIdx)
    const headerEnd = block.indexOf('>')
    const header = headerEnd !== -1 ? block.slice(0, headerEnd) : block
    const tmdbSeasonAttr = header.match(/tmdbseason="([^"]*)"/)?.[1] ?? ''
    if (tmdbSeasonAttr !== 'a') {
      return new Map()
    }

    const starts = new Map<number, number>()
    for (const m of block.matchAll(/<mapping\b([^>]*)>/g)) {
      const attrs = m[1]
      const ts = attrs.match(/\btmdbseason="(\d+)"/)?.[1]
      const st = attrs.match(/\bstart="(\d+)"/)?.[1]
      if (!ts || !st) continue
      const sNum = Number(ts)
      const startNum = Number(st)
      if (Number.isInteger(sNum) && sNum > 0 && Number.isInteger(startNum) && startNum > 0) {
        const prev = starts.get(sNum)
        if (prev === undefined || startNum < prev) {
          starts.set(sNum, startNum)
        }
      }
    }
    return starts
  } catch {
    return null
  }
}

/**
 * Fallback (when TMDB_API_KEY and Anime-Lists XML cannot resolve it) to detect continuous TMDB
 * episode numbering such as One Piece S2 starting at 62 instead of 1. Always fetched live (no cache).
 */
async function fetchTmdbSeasonStartsFromAnibridge(
  entry: MappingEntry
): Promise<Map<number, number> | null> {
  if (!entry.Tmdb_Id) return null
  const json = await fetchJsonNoCache(ANIBRIDGE_MAPPINGS_URL)
  if (!json || typeof json !== 'object') return null

  const candidateKeys: string[] = []
  if (entry.Anilist_Id) candidateKeys.push(`anilist:${entry.Anilist_Id}`)
  if (entry.MyAnimeList_Id) candidateKeys.push(`mal:${entry.MyAnimeList_Id}`)
  if (entry.AniDb_Id) candidateKeys.push(`anidb:${entry.AniDb_Id}:R`)

  let record: Record<string, Record<string, string>> | null = null
  for (const key of candidateKeys) {
    if (json[key] && typeof json[key] === 'object') {
      record = json[key]
      break
    }
  }
  if (!record) return null

  const prefix = `tmdb_show:${entry.Tmdb_Id}:s`
  const starts = new Map<number, number>()
  for (const [targetKey, rangeMap] of Object.entries(record)) {
    if (!targetKey.startsWith(prefix) || !rangeMap || typeof rangeMap !== 'object') continue
    const season = Number(targetKey.slice(prefix.length))
    if (!Number.isInteger(season) || season <= 0) continue

    let minTargetStart = Infinity
    for (const targetRange of Object.values(rangeMap)) {
      const startNum = parseFirstRangeStart(targetRange)
      if (startNum !== null && startNum < minTargetStart) {
        minTargetStart = startNum
      }
    }
    if (Number.isFinite(minTargetStart)) {
      starts.set(season, minTargetStart)
    }
  }
  return starts.size > 0 ? starts : null
}

async function resolveTmdbSeasonStartsLive(entry: MappingEntry): Promise<Map<number, number> | undefined> {
  const apiStarts = await fetchTmdbSeasonStartsFromApi(entry)
  if (apiStarts && apiStarts.size > 0) return apiStarts

  const xmlStarts = await fetchTmdbSeasonStartsFromAnimeListsXml(entry)
  if (xmlStarts !== null) {
    return xmlStarts.size > 0 ? xmlStarts : undefined
  }

  return (await fetchTmdbSeasonStartsFromAnibridge(entry)) ?? undefined
}

function estimateExpectedEpisodes(entry: MappingEntry): number {
  const countRanges = (ranges: MappingEntry['Tvdb_Season']) => {
    if (!Array.isArray(ranges)) return 0
    let sum = 0
    for (const b of ranges) {
      if (!b || typeof b !== 'object') continue
      if (typeof b.end === 'number' && typeof b.start === 'number' && b.end >= b.start) {
        sum += b.end - b.start + 1
      } else {
        sum += 24
      }
    }
    return sum
  }
  return Math.max(countRanges(entry.Tvdb_Season), countRanges(entry.Tmdb_Season))
}

/**
 * Fetches live uncached metadata for a single SIMPLYAKIB/Mappings entry.
 * Fires all sources, seasons, and pages concurrently at once.
 */
export async function fetchLiveMetadata(entry: MappingEntry): Promise<LiveMetadata> {
  const plan = getMetadataSourcePlan(entry)
  const meta = createEmptyMetadata()
  const hasSeasonData =
    (Array.isArray(entry.Tvdb_Season) && entry.Tvdb_Season.length > 0) ||
    (Array.isArray(entry.Tmdb_Season) && entry.Tmdb_Season.length > 0)
  const preferredTmdbSeasons = Array.isArray(entry.Tmdb_Season)
    ? Array.from(
        new Set(entry.Tmdb_Season.map(b => Number(b?.season)).filter(n => Number.isInteger(n) && n >= 0))
      )
    : undefined
  const checkTmdbOffsets = !plan.isMovie && needsTmdbSeasonOffsetCheck(entry)
  const estimatedEps = hasSeasonData ? estimateExpectedEpisodes(entry) : 0

  // Fire ALL episode & metadata URLs simultaneously at T=0
  const tvmazePromise =
    plan.useTvdb && hasSeasonData && entry.Tvdb_Id
      ? fetchTvMazeEpisodesByTvdb(entry.Tvdb_Id)
      : Promise.resolve(null)

  const hasTvdbKey = Boolean(process.env.TVDB_API_KEY?.trim())
  const hasTmdbKey = Boolean(process.env.TMDB_API_KEY?.trim())
  const canUseTmdb = Boolean(entry.Tmdb_Id && hasTmdbKey)
  // Always fetch TMDB immediately if movie, no Tvdb_Id, or TVDB_API_KEY is missing (so TVDB will return nothing).
  const fetchTmdbUpfront = canUseTmdb && (plan.useTmdb || !hasTvdbKey)

  const needSeparateOffsetFetch = checkTmdbOffsets && !fetchTmdbUpfront

  const isAniListOnlyFallback =
    !plan.isMovie && !plan.useTvdb && !plan.useTmdb && Boolean(entry.Anilist_Id)

  if (isAniListOnlyFallback) {
    const anilistRes = await fetchAniListMetadata(entry.Anilist_Id!)
    if (anilistRes) {
      meta.titles = anilistRes.titles
      meta.images = anilistRes.images
      meta.anilist = anilistRes.info
    }
    return meta
  }

  let [anilistRes, anizipRes, tvdbRes, tmdbRes, kitsuRes, tmdbStartsRes] = await Promise.all([
    entry.Anilist_Id ? fetchAniListMetadata(entry.Anilist_Id) : Promise.resolve(null),
    fetchAniZipMetadata(entry),
    plan.useTvdb && hasSeasonData && entry.Tvdb_Id
      ? fetchTvdbEpisodesOptional(entry.Tvdb_Id, estimatedEps)
      : Promise.resolve(null),
    fetchTmdbUpfront
      ? fetchTmdbOptional(entry.Tmdb_Id!, plan.isMovie, preferredTmdbSeasons)
      : Promise.resolve(null),
    entry.Kitsu_Id ? fetchKitsuEpisodes(entry.Kitsu_Id, plan.isMovie ? 1 : 2) : Promise.resolve(null),
    needSeparateOffsetFetch ? resolveTmdbSeasonStartsLive(entry) : Promise.resolve(undefined)
  ])

  // If TVDB was attempted but returned nothing or missed episodes, fall back to TMDB.
  const tvdbReturnedNothing =
    !tvdbRes || tvdbRes.size === 0 || (estimatedEps > 0 && tvdbRes.size < estimatedEps)
  if (!tmdbRes && canUseTmdb && plan.useTvdb && tvdbReturnedNothing) {
    tmdbRes = await fetchTmdbOptional(entry.Tmdb_Id!, plan.isMovie, preferredTmdbSeasons)
  }

  // If primary sources already cover the mapped episodes, only allow slow TVMaze a short 250ms grace window;
  // if primary sources missed episodes, wait for TVMaze in full.
  const primaryEpisodeCount = Math.max(
    anizipRes?.byKey.size ?? 0,
    tvdbRes?.size ?? 0,
    tmdbRes?.byCoord.size ?? 0
  )
  const hasGoodPrimaryCoverage =
    !hasSeasonData || (primaryEpisodeCount > 0 && primaryEpisodeCount >= estimatedEps)

  const tvmazeRes = hasGoodPrimaryCoverage
    ? await Promise.race([
        tvmazePromise,
        new Promise<null>(resolve => setTimeout(() => resolve(null), 250))
      ])
    : await tvmazePromise

  if (tmdbStartsRes && tmdbStartsRes.size > 0) {
    meta.tmdbSeasonStarts = tmdbStartsRes
  }

  // Merge titles: rich multilingual set (ani.zip) + TMDB + AniList fill
  meta.titles = {
    ...(anilistRes?.titles || {}),
    ...(tmdbRes?.titles || {}),
    ...(anizipRes?.titles || {})
  }

  // Prefer TVDB artworks (via ani.zip) for shows, TMDB artworks for movies / no-TVDB shows, then AniList
  if (plan.isMovie || !plan.useTvdb) {
    meta.images =
      tmdbRes?.images?.length
        ? tmdbRes.images
        : anizipRes?.images?.length
          ? anizipRes.images
          : anilistRes?.images || []
  } else {
    meta.images =
      anizipRes?.images?.length
        ? anizipRes.images
        : tmdbRes?.images?.length
          ? tmdbRes.images
          : anilistRes?.images || []
  }

  if (anilistRes?.info) {
    meta.anilist = anilistRes.info
  }

  meta.details = {
    overview: tmdbRes?.details?.overview ?? anilistRes?.info.description ?? null,
    airDate: tmdbRes?.details?.airDate ?? anilistRes?.info.startDate ?? null,
    runtime: tmdbRes?.details?.runtime ?? anilistRes?.info.duration ?? null,
    rating:
      tmdbRes?.details?.rating ??
      (typeof anilistRes?.info.averageScore === 'number'
        ? (anilistRes.info.averageScore / 10).toFixed(2)
        : null)
  }

  if (plan.isMovie) {
    // Movies always emit ONLY episode "1"; ignore any TV-show extra episodes from ani.zip or Kitsu.
    if (tmdbRes?.details) {
      mergeCoord(meta.episodesByKey, '1', {
        title: Object.keys(tmdbRes.titles).length > 0 ? tmdbRes.titles : undefined,
        airDate: tmdbRes.details.airDate ?? null,
        runtime: tmdbRes.details.runtime ?? null,
        overview: tmdbRes.details.overview ?? null,
        rating: tmdbRes.details.rating ?? null
      })
    }
    const anizipEp1 = anizipRes?.byKey.get('1')
    if (anizipEp1) {
      mergeCoord(meta.episodesByKey, '1', anizipEp1)
    }
    const kitsuEp1 = kitsuRes?.get('1')
    if (kitsuEp1) {
      mergeCoord(meta.episodesByKey, '1', kitsuEp1)
    }
    return meta
  }

  // Merge episode metadata into coordinate maps (never overwriting higher-priority values)
  if (tvdbRes) {
    for (const [k, v] of tvdbRes) mergeCoord(meta.episodesByTvdbCoord, k, v)
  }
  if (anizipRes) {
    for (const [k, v] of anizipRes.byTvdbCoord) mergeCoord(meta.episodesByTvdbCoord, k, v)
    for (const [k, v] of anizipRes.byKey) mergeCoord(meta.episodesByKey, k, v)
  }
  if (tvmazeRes) {
    for (const [k, v] of tvmazeRes) mergeCoord(meta.episodesByTvdbCoord, k, v)
  }
  if (tmdbRes) {
    for (const [k, v] of tmdbRes.byCoord) mergeCoord(meta.episodesByTmdbCoord, k, v)
  }
  if (kitsuRes) {
    for (const [k, v] of kitsuRes) mergeCoord(meta.episodesByKey, k, v)
  }

  return meta
}
