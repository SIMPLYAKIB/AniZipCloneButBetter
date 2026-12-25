/**
 * Replaceable cache module for anime-mappings-api.
 *
 * Includes three replaceable caches (all behind store adapters):
 * 1. Mappings dataset cache (`mappingsCache`):
 *    - Fetches from SIMPLYAKIB/Mappings for 1 day (`CACHE_TTL_MS`).
 *    - Auto-detects all ID fields in exact ranking order up to right before `Tvdb_Season`.
 *    - Replaces the WHOLE cache atomically when empty, expired (1 day), or on an ID miss.
 * 2. Sub airing schedule cache (`subScheduleCache`):
 *    - Fetches from SIMPLYAKIB/AnimeSchedules `sub.json` for 30 minutes (`SUB_CACHE_TTL_MS`).
 *    - Indexes schedules by AniList `id` so episode TTL lookup is O(1).
 * 3. Episode response cache (`episodeCache`):
 *    - Caches formatted episode maps keyed ONLY by the 18 allowlisted ID fields
 *      (never raw URLs, and never extra ID fields like `tvdb_id`, `tmdb_id`, `imdb_id`,
 *      `trakt_id`, `letterboxd_id`, or `id`).
 *    - Default TTL is 1 day (`CACHE_TTL_MS`).
 *    - If the entry's AniList ID exists in `sub.json` and has a future episode airing
 *      within the next 24 hours, caches for the exact remaining time until that first
 *      future episode (past episodes are ignored).
 *    - Stores compressed gzip Buffers only (default limit: 512 MB via CACHE_MAX_MB,
 *      default level: 6 via CACHE_GZIP_LEVEL) with expired-entry pruning and LRU eviction.
 */

import { gunzipSync, gzipSync } from 'node:zlib'

export const MAPPINGS_SOURCE_URL =
  'https://raw.githubusercontent.com/SIMPLYAKIB/Mappings/refs/heads/main/data/mappings.json'

export const SUB_SCHEDULE_URL =
  'https://raw.githubusercontent.com/SIMPLYAKIB/AnimeSchedules/refs/heads/main/data/sub.json'

export const CACHE_TTL_MS = 1 * 24 * 60 * 60 * 1000 // 1 day
export const SUB_CACHE_TTL_MS = 30 * 60 * 1000 // 30 minutes
export const DEFAULT_CACHE_MAX_MB = 512
export const DEFAULT_GZIP_LEVEL = 6

export function resolveCacheMaxBytes(rawMb?: string | number | null): number {
  const parsed =
    rawMb === null || rawMb === undefined || String(rawMb).trim() === ''
      ? DEFAULT_CACHE_MAX_MB
      : Number(rawMb)
  const mb = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_CACHE_MAX_MB
  return Math.floor(mb * 1024 * 1024)
}

export function resolveGzipLevel(rawLevel?: string | number | null): number {
  const parsed =
    rawLevel === null || rawLevel === undefined || String(rawLevel).trim() === ''
      ? DEFAULT_GZIP_LEVEL
      : Number(rawLevel)
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 9) {
    return DEFAULT_GZIP_LEVEL
  }
  return parsed
}

export const CACHE_MAX_BYTES = resolveCacheMaxBytes(process.env.CACHE_MAX_MB)
export const CACHE_GZIP_LEVEL = resolveGzipLevel(process.env.CACHE_GZIP_LEVEL)
export const RESPONSE_GZIP_LEVEL = resolveGzipLevel(process.env.RESPONSE_GZIP_LEVEL)

export function gzipBuffer(input: Buffer | string, level = DEFAULT_GZIP_LEVEL): Buffer {
  return gzipSync(input, { level: resolveGzipLevel(level) })
}

export function gzipBufferBest(input: Buffer | string): Buffer {
  return gzipBuffer(input, CACHE_GZIP_LEVEL)
}

export function gunzipToBuffer(gzipped: Buffer): Buffer {
  return gunzipSync(gzipped)
}

export interface SeasonRange {
  season: number
  start: number | null
  end: number | null
}

export interface MappingEntry {
  Id?: number | null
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
  Annict_Id?: number | null
  Trakt_Id?: number | null
  Shoboi_Id?: number | null
  Notify_Id?: string | null
  Hikka_Id?: string | null
  Kaize_Id?: number | null
  Nautiljon_Id?: number | string | null
  SilverYasha_Id?: number | null
  Otakotaku_Id?: number | null
  Letterboxd_Id?: string | number | null
  Type: string | null
  Tvdb_Season?: SeasonRange[] | null
  Tmdb_Season?: SeasonRange[] | null
  [key: string]: unknown
}

/**
 * Fallback ID list (in repository order before `Tvdb_Season`) used only before
 * live auto-detection sees a dataset object.
 */
export const DEFAULT_ID_FIELDS = [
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
  'AnimeCountdown_Id',
  'Annict_Id',
  'Trakt_Id',
  'Shoboi_Id',
  'Notify_Id',
  'Hikka_Id',
  'Kaize_Id',
  'Nautiljon_Id',
  'SilverYasha_Id',
  'Otakotaku_Id',
  'Letterboxd_Id'
] as const

export type MappingIdField = string

const NON_ID_FIELDS = new Set(['id', 'type', 'tvdb_season', 'tmdb_season', 'lastupdated'])

/**
 * Strict allowlist of the ONLY 18 ID fields allowed to be saved in the episode cache.
 * No extra fields (such as `id`, `tmdb_id`, `tvdb_id`, `imdb_id`, `trakt_id`, `letterboxd_id`)
 * and no raw URLs are ever stored as episode cache keys.
 */
export const ALLOWED_EPISODE_CACHE_FIELDS = [
  'anilist_id',
  'myanimelist_id',
  'anidb_id',
  'kitsu_id',
  'simkl_id',
  'animeplanet_id',
  'anisearch_id',
  'livechart_id',
  'animenewsnetwork_id',
  'animecountdown_id',
  'annict_id',
  'shoboi_id',
  'notify_id',
  'hikka_id',
  'kaize_id',
  'nautiljon_id',
  'silveryasha_id',
  'otakotaku_id'
] as const

export type EpisodeCacheField = (typeof ALLOWED_EPISODE_CACHE_FIELDS)[number]

const ALLOWED_EPISODE_CACHE_FIELD_SET = new Set<string>(ALLOWED_EPISODE_CACHE_FIELDS)

const EPISODE_CACHE_FIELD_TO_ENTRY_KEY: Record<EpisodeCacheField, string> = {
  anilist_id: 'Anilist_Id',
  myanimelist_id: 'MyAnimeList_Id',
  anidb_id: 'AniDb_Id',
  kitsu_id: 'Kitsu_Id',
  simkl_id: 'Simkl_Id',
  animeplanet_id: 'AnimePlanet_Id',
  anisearch_id: 'AniSearch_Id',
  livechart_id: 'LiveChart_Id',
  animenewsnetwork_id: 'AnimeNewsNetwork_Id',
  animecountdown_id: 'AnimeCountdown_Id',
  annict_id: 'Annict_Id',
  shoboi_id: 'Shoboi_Id',
  notify_id: 'Notify_Id',
  hikka_id: 'Hikka_Id',
  kaize_id: 'Kaize_Id',
  nautiljon_id: 'Nautiljon_Id',
  silveryasha_id: 'SilverYasha_Id',
  otakotaku_id: 'Otakotaku_Id'
}

const KNOWN_QUERY_ALIASES: Record<string, string[]> = {
  MyAnimeList_Id: ['mal', 'mal_id'],
  Tmdb_Id: ['themoviedb', 'themoviedb_id'],
  Tvdb_Id: ['thetvdb', 'thetvdb_id'],
  AnimePlanet_Id: ['anime-planet', 'anime-planet_id'],
  SilverYasha_Id: ['silver_yasha', 'silver_yasha_id']
}

/**
 * Auto-detects all ID fields in exact repository ranking order up to right before `Tvdb_Season`.
 * Any new ID added before `Tvdb_Season` (e.g., `Ann_Id`, `Iact_Id`) is picked up automatically.
 */
export function detectIdFields(entries: MappingEntry[]): MappingIdField[] {
  const detected: string[] = []
  const seen = new Set<string>()

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue
    const keys = Object.keys(entry)
    for (const key of keys) {
      const lower = key.toLowerCase()
      if (lower === 'tvdb_season') break
      if (NON_ID_FIELDS.has(lower)) continue
      if (!seen.has(key)) {
        seen.add(key)
        detected.push(key)
      }
    }
    if (detected.length > 0 && keys.some(k => k.toLowerCase() === 'tvdb_season')) {
      break
    }
  }

  return detected.length > 0 ? detected : [...DEFAULT_ID_FIELDS]
}

/**
 * Builds query parameter -> dataset field mapping dynamically from detected ID fields.
 * Keeps classic short aliases and prevents generating `id_id` for the `Id` field.
 */
export function buildQueryParamMap(idFields: readonly MappingIdField[]): Record<string, MappingIdField> {
  const map: Record<string, MappingIdField> = {}

  const add = (param: string, field: MappingIdField) => {
    const clean = param.trim().toLowerCase()
    if (!clean) return
    if (!(clean in map)) {
      map[clean] = field
    }
  }

  for (const field of idFields) {
    const lower = field.toLowerCase()
    const withoutIdSuffix = lower.endsWith('_id') ? lower.slice(0, -3) : lower
    const compact = withoutIdSuffix.replace(/_/g, '')

    add(compact, field)
    if (compact !== 'id') {
      add(`${compact}_id`, field)
    }
    add(lower, field)
    add(withoutIdSuffix, field)

    const aliases = KNOWN_QUERY_ALIASES[field]
    if (aliases) {
      for (const alias of aliases) {
        add(alias, field)
      }
    }
  }

  return map
}

export const ID_FIELDS: readonly MappingIdField[] = DEFAULT_ID_FIELDS
export const QUERY_PARAM_TO_FIELD: Record<string, MappingIdField> = buildQueryParamMap(DEFAULT_ID_FIELDS)
export const SUPPORTED_QUERY_PARAMS: string[] = Object.keys(QUERY_PARAM_TO_FIELD)

export type CacheIndexes = Record<MappingIdField, Map<string, MappingEntry>>

export interface MappingsCacheSnapshot {
  entries: MappingEntry[]
  idFields: MappingIdField[]
  queryParamToField: Record<string, MappingIdField>
  supportedQueryParams: string[]
  lastUpdated: number | null
  cachedAt: number
  expiresAt: number
  sourceUrl: string
  indexes: CacheIndexes
}

/**
 * Storage adapter interface — replace this to move mappings cache storage
 * (for example, to disk, Redis, KV, or another external store).
 */
export interface CacheStore {
  get(): MappingsCacheSnapshot | null
  set(snapshot: MappingsCacheSnapshot): void
  clear(): void
}

function createMemoryStore<T>(): { get(): T | null; set(value: T): void; clear(): void } {
  let current: T | null = null
  return {
    get: () => current,
    set: (value: T) => {
      current = value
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
 * Normalizes any numeric or string ID for consistent O(1) index access.
 * - Pure integer strings (e.g. `"021"`) become canonical positive integers (`"21"`).
 * - Non-numeric string IDs (e.g. `"TT0213338"`, `"Tk3ccKimg"`, `"cowboy-bebop-d572ee"`)
 *   are trimmed and lowercased.
 */
export function normalizeLookupKey(_field: MappingIdField, rawValue: unknown): string | null {
  if (rawValue === null || rawValue === undefined) return null
  const trimmed = String(rawValue).trim()
  if (!trimmed) return null

  if (/^-?\d+$/.test(trimmed)) {
    const num = Number(trimmed)
    if (!Number.isSafeInteger(num) || num <= 0) return null
    return String(num)
  }

  return trimmed.toLowerCase()
}

/**
 * Returns a fresh copy of an entry so callers cannot mutate cached mappings.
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

function createEmptyIndexes(idFields: readonly MappingIdField[]): CacheIndexes {
  const indexes: CacheIndexes = {}
  for (const field of idFields) {
    indexes[field] = new Map()
  }
  return indexes
}

/**
 * Parses raw JSON from mappings.json, auto-detects ID fields up to `Tvdb_Season`,
 * and builds fresh O(1) indexes.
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

    entries.push(item as MappingEntry)
  }

  const idFields = detectIdFields(entries)
  const queryParamToField = buildQueryParamMap(idFields)
  const supportedQueryParams = Object.keys(queryParamToField)
  const indexes = createEmptyIndexes(idFields)

  for (const entry of entries) {
    for (const field of idFields) {
      const key = normalizeLookupKey(field, entry[field])
      if (key !== null && !indexes[field].has(key)) {
        indexes[field].set(key, entry)
      }
    }
  }

  return {
    entries,
    idFields,
    queryParamToField,
    supportedQueryParams,
    lastUpdated,
    cachedAt,
    expiresAt: cachedAt + ttlMs,
    sourceUrl,
    indexes
  }
}

export function isSnapshotExpired(
  snapshot: { expiresAt: number } | null,
  nowMs: number
): boolean {
  if (!snapshot) return true
  return nowMs >= snapshot.expiresAt
}

/**
 * Creates a self-contained mappings cache manager.
 */
export function createMappingsCache(options: MappingsCacheOptions = {}) {
  const sourceUrl = options.sourceUrl ?? MAPPINGS_SOURCE_URL
  const ttlMs = options.ttlMs ?? CACHE_TTL_MS
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const now = options.now ?? (() => Date.now())
  const timeoutMs = options.timeoutMs ?? 30_000

  let store: CacheStore = options.store ?? createMemoryStore<MappingsCacheSnapshot>()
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
          'User-Agent': 'anime-mappings-api/1.0'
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

      store.set(snapshot)
      return snapshot
    })()

    try {
      return await inFlightRefresh
    } finally {
      inFlightRefresh = null
    }
  }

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
    if (!index) {
      return { foundAll: false, single: null, multi: Object.fromEntries(ids.map(id => [id, null])) }
    }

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

  async function lookupMappings(paramName: string, rawValue: string): Promise<LookupResult> {
    const normalizedParam = paramName.trim().toLowerCase()
    if (NON_ID_FIELDS.has(normalizedParam)) {
      const { snapshot } = await ensureFreshCache()
      throw new Error(
        `Unsupported query parameter "${paramName}". Use one of: ${snapshot.supportedQueryParams.join(', ')}`
      )
    }

    let { snapshot, recached } = await ensureFreshCache()
    let field = snapshot.queryParamToField[normalizedParam]

    if (!field && !recached) {
      try {
        snapshot = await replaceWholeCache()
        recached = true
        field = snapshot.queryParamToField[normalizedParam]
      } catch (err) {
        console.error('[cache] Unknown-param recache failed, keeping existing cache:', err)
      }
    }

    if (!field) {
      throw new Error(
        `Unsupported query parameter "${paramName}". Use one of: ${snapshot.supportedQueryParams.join(', ')}`
      )
    }

    const ids = [...new Set(String(rawValue).split(',').map(part => part.trim()).filter(Boolean))]
    if (ids.length === 0) {
      return { param: normalizedParam, field, isMulti: false, recached, data: null }
    }

    let read = readFromSnapshot(snapshot, field, ids)

    const hasValidIdSyntax = ids.some(id => normalizeLookupKey(field, id) !== null)
    if (!read.foundAll && hasValidIdSyntax && !recached) {
      try {
        snapshot = await replaceWholeCache()
        recached = true
        const nextField = snapshot.queryParamToField[normalizedParam] ?? field
        field = nextField
        read = readFromSnapshot(snapshot, field, ids)
      } catch (err) {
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

/* ========================================================================== *
 *  SUB.JSON AIRING SCHEDULE CACHE (30 minutes TTL)
 * ========================================================================== */

export interface SubScheduleEntry {
  episode: number | null
  airingAt: number // Unix timestamp in seconds
}

export interface SubScheduleSnapshot {
  byAnilistId: Map<string, SubScheduleEntry[]>
  cachedAt: number
  expiresAt: number
  sourceUrl: string
}

export interface SubScheduleStore {
  get(): SubScheduleSnapshot | null
  set(snapshot: SubScheduleSnapshot): void
  clear(): void
}

export interface SubScheduleCacheOptions {
  sourceUrl?: string
  ttlMs?: number
  fetchImpl?: typeof fetch
  now?: () => number
  store?: SubScheduleStore
  timeoutMs?: number
}

/**
 * Parses raw JSON from AnimeSchedules `sub.json` and indexes by AniList `id`.
 */
export function buildSubScheduleSnapshot(
  rawData: unknown,
  {
    sourceUrl = SUB_SCHEDULE_URL,
    ttlMs = SUB_CACHE_TTL_MS,
    cachedAt = Date.now()
  }: { sourceUrl?: string; ttlMs?: number; cachedAt?: number } = {}
): SubScheduleSnapshot {
  if (!Array.isArray(rawData)) {
    throw new Error('Sub schedule source returned invalid data (expected a JSON array)')
  }

  const byAnilistId = new Map<string, SubScheduleEntry[]>()

  for (const item of rawData) {
    if (!item || typeof item !== 'object') continue
    const record = item as { id?: unknown; schedule?: { sub?: unknown } }
    const anilistKey = normalizeLookupKey('Anilist_Id', record.id)
    if (!anilistKey) continue

    const rawSub = record.schedule?.sub
    if (!Array.isArray(rawSub)) continue

    const entries: SubScheduleEntry[] = []
    for (const ep of rawSub) {
      if (!ep || typeof ep !== 'object') continue
      const epObj = ep as { episode?: unknown; airingAt?: unknown }
      const airingAt = Number(epObj.airingAt)
      if (!Number.isFinite(airingAt) || airingAt <= 0) continue
      const epNum = Number(epObj.episode)
      entries.push({
        episode: Number.isFinite(epNum) ? epNum : null,
        airingAt
      })
    }

    if (entries.length === 0) continue
    entries.sort((a, b) => a.airingAt - b.airingAt)
    byAnilistId.set(anilistKey, entries)
  }

  return {
    byAnilistId,
    cachedAt,
    expiresAt: cachedAt + ttlMs,
    sourceUrl
  }
}

/**
 * Returns the Unix timestamp in milliseconds of the FIRST future episode
 * (ignores all episodes whose airing time is already in the past).
 */
export function findNextFutureAiringMs(
  entries: readonly SubScheduleEntry[] | undefined,
  nowMs: number
): number | null {
  if (!entries || entries.length === 0) return null

  let earliest: number | null = null
  for (const entry of entries) {
    const airingAtMs = entry.airingAt * 1000
    if (!Number.isFinite(airingAtMs) || airingAtMs <= nowMs) continue
    if (earliest === null || airingAtMs < earliest) {
      earliest = airingAtMs
    }
  }
  return earliest
}

/**
 * Computes episode cache TTL details:
 * - Default: 1 day (`defaultTtlMs`).
 * - If AniList ID exists in `sub.json` and the first future episode airs in `< 24h`,
 *   returns the exact remaining milliseconds until that episode airs.
 */
export function computeEpisodeCacheTtlDetails(
  anilistId: number | string | null | undefined,
  subSnapshot: SubScheduleSnapshot | null,
  nowMs = Date.now(),
  defaultTtlMs = CACHE_TTL_MS
): { ttlMs: number; nextAiringAt: number | null } {
  const key = normalizeLookupKey('Anilist_Id', anilistId)
  if (!key || !subSnapshot) {
    return { ttlMs: defaultTtlMs, nextAiringAt: null }
  }

  const nextAiringMs = findNextFutureAiringMs(subSnapshot.byAnilistId.get(key), nowMs)
  if (nextAiringMs === null) {
    return { ttlMs: defaultTtlMs, nextAiringAt: null }
  }

  const remainingMs = nextAiringMs - nowMs
  if (remainingMs > 0 && remainingMs < defaultTtlMs) {
    return { ttlMs: remainingMs, nextAiringAt: nextAiringMs }
  }

  return { ttlMs: defaultTtlMs, nextAiringAt: nextAiringMs }
}

export function computeEpisodeCacheTtlMs(
  anilistId: number | string | null | undefined,
  subSnapshot: SubScheduleSnapshot | null,
  nowMs = Date.now(),
  defaultTtlMs = CACHE_TTL_MS
): number {
  return computeEpisodeCacheTtlDetails(anilistId, subSnapshot, nowMs, defaultTtlMs).ttlMs
}

export function createSubScheduleCache(options: SubScheduleCacheOptions = {}) {
  const sourceUrl = options.sourceUrl ?? SUB_SCHEDULE_URL
  const ttlMs = options.ttlMs ?? SUB_CACHE_TTL_MS
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const now = options.now ?? (() => Date.now())
  const timeoutMs = options.timeoutMs ?? 15_000

  let store: SubScheduleStore = options.store ?? createMemoryStore<SubScheduleSnapshot>()
  let inFlightRefresh: Promise<SubScheduleSnapshot> | null = null

  function setStore(nextStore: SubScheduleStore): void {
    store = nextStore
  }

  function getSnapshot(): SubScheduleSnapshot | null {
    return store.get()
  }

  function clear(): void {
    store.clear()
  }

  async function refresh(): Promise<SubScheduleSnapshot> {
    if (inFlightRefresh) return inFlightRefresh

    inFlightRefresh = (async () => {
      const res = await fetchImpl(sourceUrl, {
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          'Cache-Control': 'no-cache',
          'User-Agent': 'anime-mappings-api/1.0'
        },
        signal: AbortSignal.timeout(timeoutMs)
      })

      if (!res.ok) {
        throw new Error(`Failed to fetch sub schedule dataset (HTTP ${res.status})`)
      }

      const rawData = await res.json()
      const snapshot = buildSubScheduleSnapshot(rawData, {
        sourceUrl,
        ttlMs,
        cachedAt: now()
      })
      store.set(snapshot)
      return snapshot
    })()

    try {
      return await inFlightRefresh
    } finally {
      inFlightRefresh = null
    }
  }

  async function ensureFreshCache(): Promise<{ snapshot: SubScheduleSnapshot; recached: boolean }> {
    const existing = store.get()
    if (!isSnapshotExpired(existing, now())) {
      return { snapshot: existing!, recached: false }
    }
    try {
      const fresh = await refresh()
      return { snapshot: fresh, recached: true }
    } catch (err) {
      if (existing) {
        return { snapshot: existing, recached: false }
      }
      throw err
    }
  }

  return {
    sourceUrl,
    ttlMs,
    getSnapshot,
    setStore,
    clear,
    refresh,
    ensureFreshCache
  }
}

/* ========================================================================== *
 *  EPISODE RESPONSE CACHE (level-9 gzip, 512 MB default limit, 18 ID keys)
 * ========================================================================== */

export interface CachedEpisodeRecord {
  gzipBuffer: Buffer
  byteLength: number
  keys: string[]
  cachedAt: number
  expiresAt: number
  ttlMs: number
  nextAiringAt: number | null
}

export interface EpisodeCacheStore {
  get(key: string): CachedEpisodeRecord | undefined
  set(key: string, record: CachedEpisodeRecord): void
  delete(key: string): void
  keys(): string[]
  clear(): void
}

function createMemoryEpisodeStore(): EpisodeCacheStore {
  const map = new Map<string, CachedEpisodeRecord>()
  return {
    get: key => map.get(key),
    set: (key, record) => {
      map.set(key, record)
    },
    delete: key => {
      map.delete(key)
    },
    keys: () => [...map.keys()],
    clear: () => {
      map.clear()
    }
  }
}

export interface EpisodeCacheOptions {
  defaultTtlMs?: number
  maxBytes?: number
  gzipLevel?: number
  now?: () => number
  store?: EpisodeCacheStore
}

export interface EpisodeCacheStats {
  usedBytes: number
  maxBytes: number
  maxMb: number
  entryCount: number
  keyCount: number
}

function isUrlLike(value: string): boolean {
  const lower = value.toLowerCase()
  return (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.includes('://') ||
    lower.includes('/mappings?')
  )
}

/**
 * Validates and builds a canonical episode cache key strictly from the 18 allowlisted ID fields.
 * Rejects raw URLs and any non-allowlisted field name.
 */
export function buildEpisodeCacheKey(fieldName: string, rawValue: unknown): string | null {
  const field = fieldName.trim().toLowerCase()
  if (!ALLOWED_EPISODE_CACHE_FIELD_SET.has(field)) return null
  if (isUrlLike(field)) return null
  if (rawValue === null || rawValue === undefined) return null

  const trimmed = String(rawValue).trim()
  if (!trimmed || isUrlLike(trimmed)) return null

  const normalized = normalizeLookupKey(field, trimmed)
  if (!normalized) return null
  return `${field}:${normalized}`
}

/**
 * Extracts ONLY allowlisted non-null ID keys from a MappingEntry (maximum 18 field types).
 */
export function extractAllowedEpisodeCacheKeys(entry: MappingEntry): string[] {
  const keys: string[] = []
  for (const field of ALLOWED_EPISODE_CACHE_FIELDS) {
    const entryProp = EPISODE_CACHE_FIELD_TO_ENTRY_KEY[field]
    const key = buildEpisodeCacheKey(field, entry[entryProp])
    if (key) keys.push(key)
  }
  return keys
}

function compressValueToGzip(value: unknown, level: number): Buffer {
  const raw = Buffer.from(JSON.stringify(value), 'utf8')
  return gzipBuffer(raw, level)
}

function decompressGzipToValue<T>(gzipBuffer: Buffer): T {
  const raw = gunzipToBuffer(gzipBuffer)
  return JSON.parse(raw.toString('utf8')) as T
}

export function createEpisodeCache<T = unknown>(options: EpisodeCacheOptions = {}) {
  const defaultTtlMs = options.defaultTtlMs ?? CACHE_TTL_MS
  const gzipLevel = resolveGzipLevel(options.gzipLevel ?? CACHE_GZIP_LEVEL)
  const maxBytes =
    typeof options.maxBytes === 'number' && Number.isFinite(options.maxBytes) && options.maxBytes > 0
      ? Math.floor(options.maxBytes)
      : CACHE_MAX_BYTES
  const now = options.now ?? (() => Date.now())
  let store: EpisodeCacheStore = options.store ?? createMemoryEpisodeStore()

  // Ordered Set of unique stored records (oldest / LRU at the front, newest at the back)
  const records = new Set<CachedEpisodeRecord>()
  let usedBytes = 0

  function removeRecord(record: CachedEpisodeRecord): void {
    if (!records.delete(record)) return
    usedBytes = Math.max(0, usedBytes - record.byteLength)
    for (const key of record.keys) {
      if (store.get(key) === record) {
        store.delete(key)
      }
    }
  }

  function touchRecord(record: CachedEpisodeRecord): void {
    if (!records.has(record)) return
    records.delete(record)
    records.add(record)
  }

  function pruneExpired(currentNow: number): void {
    for (const record of [...records]) {
      if (currentNow >= record.expiresAt) {
        removeRecord(record)
      }
    }
  }

  function ensureCapacity(incomingBytes: number, currentNow: number): boolean {
    if (incomingBytes > maxBytes) return false
    if (usedBytes + incomingBytes > maxBytes) {
      pruneExpired(currentNow)
    }
    while (usedBytes + incomingBytes > maxBytes && records.size > 0) {
      const oldest = records.values().next().value as CachedEpisodeRecord | undefined
      if (!oldest) break
      removeRecord(oldest)
    }
    return usedBytes + incomingBytes <= maxBytes
  }

  function storeRecord(
    keys: string[],
    gzipBuffer: Buffer,
    ttlMs: number,
    nextAiringAt: number | null
  ): string[] {
    const currentNow = now()
    if (keys.length === 0 || !Number.isFinite(ttlMs) || ttlMs <= 0) return []

    // Detach any old records referenced by these keys before counting space
    const oldRecords = new Set<CachedEpisodeRecord>()
    for (const key of keys) {
      const existing = store.get(key)
      if (existing) oldRecords.add(existing)
    }
    for (const old of oldRecords) {
      removeRecord(old)
    }

    const byteLength = gzipBuffer.byteLength
    if (!ensureCapacity(byteLength, currentNow)) {
      return []
    }

    const record: CachedEpisodeRecord = {
      gzipBuffer,
      byteLength,
      keys: [...keys],
      cachedAt: currentNow,
      expiresAt: currentNow + ttlMs,
      ttlMs,
      nextAiringAt
    }

    records.add(record)
    usedBytes += byteLength
    for (const key of keys) {
      store.set(key, record)
    }
    return keys
  }

  function setStore(nextStore: EpisodeCacheStore): void {
    store = nextStore
    records.clear()
    usedBytes = 0
  }

  function clear(): void {
    store.clear()
    records.clear()
    usedBytes = 0
  }

  function listKeys(): string[] {
    return store.keys()
  }

  function getStats(): EpisodeCacheStats {
    return {
      usedBytes,
      maxBytes,
      maxMb: Number((maxBytes / (1024 * 1024)).toFixed(2)),
      entryCount: records.size,
      keyCount: store.keys().length
    }
  }

  function getCachedRecord(fieldName: string, rawValue: unknown): CachedEpisodeRecord | null {
    const key = buildEpisodeCacheKey(fieldName, rawValue)
    if (!key) return null

    const record = store.get(key)
    if (!record) return null

    if (now() >= record.expiresAt) {
      removeRecord(record)
      return null
    }
    touchRecord(record)
    return record
  }

  function getCachedEpisodes(fieldName: string, rawValue: unknown): T | null {
    const record = getCachedRecord(fieldName, rawValue)
    return record ? decompressGzipToValue<T>(record.gzipBuffer) : null
  }

  function setCachedEpisodes(
    fieldName: string,
    rawValue: unknown,
    episodes: T,
    ttlMs = defaultTtlMs,
    nextAiringAt: number | null = null
  ): boolean {
    const key = buildEpisodeCacheKey(fieldName, rawValue)
    if (!key) return false
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) return false

    const compressed = compressValueToGzip(episodes, gzipLevel)
    return storeRecord([key], compressed, ttlMs, nextAiringAt).length > 0
  }

  function getCachedRecordForEntry(entry: MappingEntry): CachedEpisodeRecord | null {
    const keys = extractAllowedEpisodeCacheKeys(entry)
    const currentNow = now()

    for (const key of keys) {
      const record = store.get(key)
      if (!record) continue
      if (currentNow >= record.expiresAt) {
        removeRecord(record)
        continue
      }
      touchRecord(record)
      return record
    }

    return null
  }

  function getCachedEpisodesForEntry(entry: MappingEntry): T | null {
    const record = getCachedRecordForEntry(entry)
    return record ? decompressGzipToValue<T>(record.gzipBuffer) : null
  }

  function setCachedRecordForEntry(
    entry: MappingEntry,
    episodes: T,
    ttlMs = defaultTtlMs,
    nextAiringAt: number | null = null
  ): { gzipBuffer: Buffer; storedKeys: string[] } {
    const compressed = compressValueToGzip(episodes, gzipLevel)
    const keys = extractAllowedEpisodeCacheKeys(entry)
    const storedKeys = storeRecord(keys, compressed, ttlMs, nextAiringAt)
    return { gzipBuffer: compressed, storedKeys }
  }

  function setCachedEpisodesForEntry(
    entry: MappingEntry,
    episodes: T,
    ttlMs = defaultTtlMs,
    nextAiringAt: number | null = null
  ): string[] {
    return setCachedRecordForEntry(entry, episodes, ttlMs, nextAiringAt).storedKeys
  }

  return {
    defaultTtlMs,
    maxBytes,
    gzipLevel,
    setStore,
    clear,
    listKeys,
    getStats,
    getCachedRecord,
    getCachedEpisodes,
    setCachedEpisodes,
    getCachedRecordForEntry,
    getCachedEpisodesForEntry,
    setCachedRecordForEntry,
    setCachedEpisodesForEntry
  }
}

/* ========================================================================== *
 *  DEFAULT GLOBAL INSTANCES
 * ========================================================================== */

export const mappingsCache = createMappingsCache({
  sourceUrl: process.env.MAPPINGS_URL?.trim() || MAPPINGS_SOURCE_URL,
  ttlMs: CACHE_TTL_MS
})

export const subScheduleCache = createSubScheduleCache({
  sourceUrl: process.env.SUB_SCHEDULE_URL?.trim() || SUB_SCHEDULE_URL,
  ttlMs: SUB_CACHE_TTL_MS
})

export const episodeCache = createEpisodeCache({
  defaultTtlMs: CACHE_TTL_MS,
  maxBytes: CACHE_MAX_BYTES,
  gzipLevel: CACHE_GZIP_LEVEL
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
