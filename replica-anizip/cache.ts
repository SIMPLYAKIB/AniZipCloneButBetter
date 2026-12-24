/**
 * Replaceable 7-day whole-dataset cache for SIMPLYAKIB/Mappings.
 *
 * Design rules:
 * - Fetches ONLY from MAPPINGS_SOURCE_URL (https://raw.githubusercontent.com/SIMPLYAKIB/Mappings/refs/heads/main/data/mappings.json).
 * - Caches the ENTIRE dataset and O(1) ID lookup indexes for 7 days (CACHE_TTL_MS).
 * - Atomically replaces the WHOLE cache when:
 *     1. Cache is empty (cold start)
 *     2. Cache is expired (7 days elapsed)
 *     3. Any requested ID is not found in the current cache (even before 7 days pass)
 * - NEVER caches individual query URLs or per-request / episode lookup responses.
 * - Swap the storage backend anytime by replacing `defaultStore` or calling `setCacheStore()`.
 */

export const MAPPINGS_SOURCE_URL =
  'https://raw.githubusercontent.com/SIMPLYAKIB/Mappings/refs/heads/main/data/mappings.json'

export const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000 // 7 days

export interface SeasonRange {
  season: number
  start: number | null
  end: number | null
}

export interface MappingEntry {
  Id: number | null
  Anilist_Id: number | null
  MyAnimeList_Id: number | null
  AniDb_Id: number | null
  Kitsu_Id: number | null
  Tmdb_Id: number | null
  Tvdb_Id: number | null
  Imdb_Id: string | null
  Simkl_Id: number | null
  AnimePlanet_Id: string | null
  AniSearch_Id: number | null
  LiveChart_Id: number | null
  AnimeNewsNetwork_Id: number | null
  AnimeCountdown_Id: number | null
  Type: string | null
  Tvdb_Season?: SeasonRange[] | null
  Tmdb_Season?: SeasonRange[] | null
  [key: string]: unknown
}

export const ID_FIELDS = [
  'Id',
  'Anilist_Id',
  'MyAnimeList_Id',
  'AniDb_Id',
  'Kitsu_Id',
  'Tmdb_Id',
  'Tvdb_Id',
  'Imdb_Id',
  'Simkl_Id',
  'AnimePlanet_Id',
  'AniSearch_Id',
  'LiveChart_Id',
  'AnimeNewsNetwork_Id',
  'AnimeCountdown_Id'
] as const

export type MappingIdField = (typeof ID_FIELDS)[number]

const STRING_ID_FIELDS = new Set<MappingIdField>(['Imdb_Id', 'AnimePlanet_Id'])

export const QUERY_PARAM_TO_FIELD: Record<string, MappingIdField> = {
  id: 'Id',
  anilist: 'Anilist_Id',
  anilist_id: 'Anilist_Id',
  mal: 'MyAnimeList_Id',
  mal_id: 'MyAnimeList_Id',
  myanimelist: 'MyAnimeList_Id',
  myanimelist_id: 'MyAnimeList_Id',
  anidb: 'AniDb_Id',
  anidb_id: 'AniDb_Id',
  kitsu: 'Kitsu_Id',
  kitsu_id: 'Kitsu_Id',
  tmdb: 'Tmdb_Id',
  tmdb_id: 'Tmdb_Id',
  themoviedb: 'Tmdb_Id',
  themoviedb_id: 'Tmdb_Id',
  tvdb: 'Tvdb_Id',
  tvdb_id: 'Tvdb_Id',
  thetvdb: 'Tvdb_Id',
  thetvdb_id: 'Tvdb_Id',
  imdb: 'Imdb_Id',
  imdb_id: 'Imdb_Id',
  simkl: 'Simkl_Id',
  simkl_id: 'Simkl_Id',
  animeplanet: 'AnimePlanet_Id',
  animeplanet_id: 'AnimePlanet_Id',
  'anime-planet': 'AnimePlanet_Id',
  'anime-planet_id': 'AnimePlanet_Id',
  anisearch: 'AniSearch_Id',
  anisearch_id: 'AniSearch_Id',
  livechart: 'LiveChart_Id',
  livechart_id: 'LiveChart_Id',
  animenewsnetwork: 'AnimeNewsNetwork_Id',
  animenewsnetwork_id: 'AnimeNewsNetwork_Id',
  animecountdown: 'AnimeCountdown_Id',
  animecountdown_id: 'AnimeCountdown_Id'
}

export const SUPPORTED_QUERY_PARAMS = Object.keys(QUERY_PARAM_TO_FIELD)

export type CacheIndexes = Record<MappingIdField, Map<string, MappingEntry>>

export interface MappingsCacheSnapshot {
  entries: MappingEntry[]
  lastUpdated: number | null
  cachedAt: number
  expiresAt: number
  sourceUrl: string
  indexes: CacheIndexes
}

/**
 * Storage adapter interface — replace this to move cache storage
 * (for example, to disk, Redis, KV, or another external store).
 */
export interface CacheStore {
  get(): MappingsCacheSnapshot | null
  set(snapshot: MappingsCacheSnapshot): void
  clear(): void
}

function createMemoryStore(): CacheStore {
  let current: MappingsCacheSnapshot | null = null
  return {
    get: () => current,
    set: (snapshot: MappingsCacheSnapshot) => {
      current = snapshot
    },
    clear: () => {
      current = null
    }
  }
}

export interface MappingsCacheOptions {
  sourceUrl?: string
  ttlMs?: number
  fetchImpl?: typeof fetch
  now?: () => number
  store?: CacheStore
  timeoutMs?: number
}

export interface LookupResult {
  param: string
  field: MappingIdField
  isMulti: boolean
  recached: boolean
  data: MappingEntry | Record<string, MappingEntry | null> | null
}

/**
 * Normalizes a lookup key for instant O(1) index access.
 */
export function normalizeLookupKey(field: MappingIdField, rawValue: unknown): string | null {
  if (rawValue === null || rawValue === undefined) return null
  const trimmed = String(rawValue).trim()
  if (!trimmed) return null

  if (STRING_ID_FIELDS.has(field)) {
    return trimmed.toLowerCase()
  }

  const num = Number(trimmed)
  if (!Number.isInteger(num) || num <= 0) return null
  return String(num)
}

/**
 * Returns a fresh copy of an entry so callers cannot mutate cached data
 * and no query-specific object references are reused as a URL cache.
 */
export function cloneEntry(entry: MappingEntry): MappingEntry {
  const copy: MappingEntry = { ...entry }
  if (Array.isArray(entry.Tvdb_Season)) {
    copy.Tvdb_Season = entry.Tvdb_Season.map(item => ({ ...item }))
  }
  if (Array.isArray(entry.Tmdb_Season)) {
    copy.Tmdb_Season = entry.Tmdb_Season.map(item => ({ ...item }))
  }
  return copy
}

function createEmptyIndexes(): CacheIndexes {
  return {
    Id: new Map(),
    Anilist_Id: new Map(),
    MyAnimeList_Id: new Map(),
    AniDb_Id: new Map(),
    Kitsu_Id: new Map(),
    Tmdb_Id: new Map(),
    Tvdb_Id: new Map(),
    Imdb_Id: new Map(),
    Simkl_Id: new Map(),
    AnimePlanet_Id: new Map(),
    AniSearch_Id: new Map(),
    LiveChart_Id: new Map(),
    AnimeNewsNetwork_Id: new Map(),
    AnimeCountdown_Id: new Map()
  }
}

/**
 * Parses raw JSON from mappings.json and builds fresh O(1) indexes.
 */
export function buildCacheSnapshot(
  rawDataset: unknown,
  {
    sourceUrl = MAPPINGS_SOURCE_URL,
    ttlMs = CACHE_TTL_MS,
    cachedAt = Date.now()
  }: { sourceUrl?: string; ttlMs?: number; cachedAt?: number } = {}
): MappingsCacheSnapshot {
  if (!Array.isArray(rawDataset)) {
    throw new Error('Mappings source returned invalid data (expected a JSON array)')
  }

  const entries: MappingEntry[] = []
  const indexes = createEmptyIndexes()
  let lastUpdated: number | null = null

  for (const item of rawDataset) {
    if (!item || typeof item !== 'object') continue

    if ('lastUpdated' in item && !('Id' in item)) {
      const ts = Number((item as { lastUpdated: unknown }).lastUpdated)
      if (Number.isFinite(ts)) {
        lastUpdated = ts
      }
      continue
    }

    const entry = item as MappingEntry
    entries.push(entry)

    for (const field of ID_FIELDS) {
      const key = normalizeLookupKey(field, entry[field])
      if (key !== null && !indexes[field].has(key)) {
        indexes[field].set(key, entry)
      }
    }
  }

  return {
    entries,
    lastUpdated,
    cachedAt,
    expiresAt: cachedAt + ttlMs,
    sourceUrl,
    indexes
  }
}

export function isSnapshotExpired(snapshot: MappingsCacheSnapshot | null, nowMs: number): boolean {
  if (!snapshot) return true
  return nowMs >= snapshot.expiresAt
}

/**
 * Creates a self-contained cache manager (also makes unit testing & swapping stores simple).
 */
export function createMappingsCache(options: MappingsCacheOptions = {}) {
  const sourceUrl = options.sourceUrl ?? MAPPINGS_SOURCE_URL
  const ttlMs = options.ttlMs ?? CACHE_TTL_MS
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const now = options.now ?? (() => Date.now())
  const timeoutMs = options.timeoutMs ?? 30_000

  let store: CacheStore = options.store ?? createMemoryStore()
  let inFlightRefresh: Promise<MappingsCacheSnapshot> | null = null

  function setStore(nextStore: CacheStore): void {
    store = nextStore
  }

  function getSnapshot(): MappingsCacheSnapshot | null {
    return store.get()
  }

  function clear(): void {
    store.clear()
  }

  /**
   * Fetches the full dataset from MAPPINGS_SOURCE_URL and atomically replaces the entire cache.
   * Concurrent calls share the same single in-flight HTTP request.
   */
  async function replaceWholeCache(): Promise<MappingsCacheSnapshot> {
    if (inFlightRefresh) {
      return inFlightRefresh
    }

    inFlightRefresh = (async () => {
      const res = await fetchImpl(sourceUrl, {
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          'Cache-Control': 'no-cache',
          'User-Agent': 'replica-anizip/1.0'
        },
        signal: AbortSignal.timeout(timeoutMs)
      })

      if (!res.ok) {
        throw new Error(`Failed to fetch mappings dataset (HTTP ${res.status})`)
      }

      const rawDataset = await res.json()
      const snapshot = buildCacheSnapshot(rawDataset, {
        sourceUrl,
        ttlMs,
        cachedAt: now()
      })

      // Atomic whole-cache replacement (drops all old entries and old indexes at once)
      store.set(snapshot)
      return snapshot
    })()

    try {
      return await inFlightRefresh
    } finally {
      inFlightRefresh = null
    }
  }

  /**
   * Ensures a non-expired whole-dataset cache is loaded.
   */
  async function ensureFreshCache(): Promise<{ snapshot: MappingsCacheSnapshot; recached: boolean }> {
    const existing = store.get()
    if (!isSnapshotExpired(existing, now())) {
      return { snapshot: existing!, recached: false }
    }
    const fresh = await replaceWholeCache()
    return { snapshot: fresh, recached: true }
  }

  function readFromSnapshot(
    snapshot: MappingsCacheSnapshot,
    field: MappingIdField,
    ids: string[]
  ): { foundAll: boolean; single: MappingEntry | null; multi: Record<string, MappingEntry | null> } {
    const index = snapshot.indexes[field]

    if (ids.length === 1) {
      const rawId = ids[0]
      const key = normalizeLookupKey(field, rawId)
      const hit = key !== null ? index.get(key) ?? null : null
      return {
        foundAll: hit !== null,
        single: hit ? cloneEntry(hit) : null,
        multi: {}
      }
    }

    let foundAll = true
    const multi: Record<string, MappingEntry | null> = {}
    for (const rawId of ids) {
      const key = normalizeLookupKey(field, rawId)
      const hit = key !== null ? index.get(key) ?? null : null
      if (!hit) foundAll = false
      multi[rawId] = hit ? cloneEntry(hit) : null
    }
    return { foundAll, single: null, multi }
  }

  /**
   * Looks up one or more comma-separated IDs.
   * - Reads directly from the cached dataset indexes (no URL/response cache).
   * - Replaces the whole cache if expired OR if any requested ID is not found.
   */
  async function lookupMappings(paramName: string, rawValue: string): Promise<LookupResult> {
    const normalizedParam = paramName.trim().toLowerCase()
    const field = QUERY_PARAM_TO_FIELD[normalizedParam]
    if (!field) {
      throw new Error(
        `Unsupported query parameter "${paramName}". Use one of: ${SUPPORTED_QUERY_PARAMS.join(', ')}`
      )
    }

    const ids = [...new Set(String(rawValue).split(',').map(part => part.trim()).filter(Boolean))]
    if (ids.length === 0) {
      return { param: normalizedParam, field, isMulti: false, recached: false, data: null }
    }

    let { snapshot, recached } = await ensureFreshCache()
    let read = readFromSnapshot(snapshot, field, ids)

    // If any valid ID is missing and we didn't just refresh this call, replace the whole cache immediately
    const hasValidIdSyntax = ids.some(id => normalizeLookupKey(field, id) !== null)
    if (!read.foundAll && hasValidIdSyntax && !recached) {
      try {
        snapshot = await replaceWholeCache()
        recached = true
        read = readFromSnapshot(snapshot, field, ids)
      } catch (err) {
        // Keep the existing intact cache snapshot on transient upstream outage
        console.error('[cache] Miss-triggered recache failed, keeping existing cache:', err)
      }
    }

    if (ids.length === 1) {
      return {
        param: normalizedParam,
        field,
        isMulti: false,
        recached,
        data: read.single
      }
    }

    return {
      param: normalizedParam,
      field,
      isMulti: true,
      recached,
      data: read.multi
    }
  }

  return {
    sourceUrl,
    ttlMs,
    getSnapshot,
    setStore,
    clear,
    replaceWholeCache,
    ensureFreshCache,
    lookupMappings
  }
}

/**
 * Default global cache instance used by server.ts.
 * To swap storage backend globally, call `setCacheStore(customStore)` here or on startup.
 */
export const mappingsCache = createMappingsCache({
  sourceUrl: process.env.MAPPINGS_URL?.trim() || MAPPINGS_SOURCE_URL,
  ttlMs: CACHE_TTL_MS
})

export function setCacheStore(store: CacheStore): void {
  mappingsCache.setStore(store)
}

export function getMappingsCacheSnapshot(): MappingsCacheSnapshot | null {
  return mappingsCache.getSnapshot()
}

export function clearMappingsCache(): void {
  mappingsCache.clear()
}

export function replaceMappingsCache(): Promise<MappingsCacheSnapshot> {
  return mappingsCache.replaceWholeCache()
}

export function lookupMappings(paramName: string, rawValue: string): Promise<LookupResult> {
  return mappingsCache.lookupMappings(paramName, rawValue)
}
