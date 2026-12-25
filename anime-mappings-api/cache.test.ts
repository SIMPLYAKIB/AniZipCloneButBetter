import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ALLOWED_EPISODE_CACHE_FIELDS,
  CACHE_TTL_MS,
  SUB_CACHE_TTL_MS,
  buildEpisodeCacheKey,
  buildQueryParamMap,
  buildSubScheduleSnapshot,
  computeEpisodeCacheTtlDetails,
  createEpisodeCache,
  createMappingsCache,
  createSubScheduleCache,
  detectIdFields,
  extractAllowedEpisodeCacheKeys,
  findNextFutureAiringMs,
  type CacheStore,
  type MappingEntry,
  type MappingsCacheSnapshot
} from './cache.js'

const ENTRY_1: MappingEntry = {
  Id: 1,
  Anilist_Id: 1,
  MyAnimeList_Id: 1,
  AniDb_Id: 23,
  Kitsu_Id: 1,
  Tmdb_Id: 30991,
  Tvdb_Id: 76885,
  Imdb_Id: 'tt0213338',
  Simkl_Id: 37089,
  AnimePlanet_Id: 'cowboy-bebop',
  AniSearch_Id: 1572,
  LiveChart_Id: 3418,
  AnimeNewsNetwork_Id: 13,
  AnimeCountdown_Id: 37089,
  Annict_Id: 360,
  Trakt_Id: 30857,
  Shoboi_Id: 538,
  Notify_Id: 'Tk3ccKimg',
  Hikka_Id: 'cowboy-bebop-d572ee',
  Kaize_Id: 265,
  Nautiljon_Id: null,
  SilverYasha_Id: 2652,
  Otakotaku_Id: 1149,
  Letterboxd_Id: null,
  Type: 'Tv Show',
  Tvdb_Season: [{ season: 1, start: 1, end: 26 }],
  Tmdb_Season: [{ season: 1, start: 1, end: 26 }]
}

const ENTRY_59: MappingEntry = {
  Id: 41,
  Anilist_Id: 59,
  MyAnimeList_Id: 59,
  AniDb_Id: 12,
  Kitsu_Id: 40,
  Tmdb_Id: 37527,
  Tvdb_Id: 72070,
  Imdb_Id: 'tt0326672',
  Simkl_Id: 39931,
  AnimePlanet_Id: 'chobits',
  AniSearch_Id: 1526,
  LiveChart_Id: 3672,
  AnimeNewsNetwork_Id: 357,
  AnimeCountdown_Id: 39931,
  Annict_Id: 901,
  Trakt_Id: 40001,
  Shoboi_Id: 111,
  Notify_Id: 'Notify59',
  Hikka_Id: 'chobits',
  Kaize_Id: 99,
  Nautiljon_Id: 'chobits-naut',
  SilverYasha_Id: 555,
  Otakotaku_Id: 666,
  Letterboxd_Id: 'chobits-lb',
  Type: 'Tv Show',
  Tvdb_Season: [
    { season: 1, start: 1, end: 8 },
    { season: 0, start: 1, end: 1 }
  ],
  Tmdb_Season: [{ season: 1, start: 1, end: 26 }]
}

const ENTRY_NEW: MappingEntry = {
  Id: 99,
  Anilist_Id: 99999,
  MyAnimeList_Id: 88888,
  AniDb_Id: 77777,
  Kitsu_Id: null,
  Tmdb_Id: null,
  Tvdb_Id: null,
  Imdb_Id: null,
  Simkl_Id: null,
  AnimePlanet_Id: 'brand-new-anime',
  AniSearch_Id: null,
  LiveChart_Id: null,
  AnimeNewsNetwork_Id: null,
  AnimeCountdown_Id: null,
  Type: 'ONA',
  Tvdb_Season: [{ season: 1, start: 1, end: 12 }],
  Tmdb_Season: null
}

function makeMockFetch(datasets: unknown[]) {
  let calls = 0
  const fetchImpl: typeof fetch = async () => {
    const idx = Math.min(calls, datasets.length - 1)
    calls++
    return new Response(JSON.stringify(datasets[idx]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    })
  }
  return { fetchImpl, getCalls: () => calls }
}

test('loads once, serves repeated lookups from cache, and supports short + *_id + new IDs + case-insensitive params', async () => {
  const mock = makeMockFetch([[ENTRY_1, ENTRY_59, { lastUpdated: 1000 }]])
  const cache = createMappingsCache({ fetchImpl: mock.fetchImpl, now: () => 1_000_000 })

  const r1 = await cache.lookupMappings('anilist', '1')
  assert.equal(r1.recached, true)
  assert.equal((r1.data as MappingEntry).Anilist_Id, 1)
  assert.equal(mock.getCalls(), 1)

  const r2 = await cache.lookupMappings('anilist_id', '59')
  assert.equal(r2.recached, false)
  assert.equal((r2.data as MappingEntry).AnimePlanet_Id, 'chobits')
  assert.equal(mock.getCalls(), 1)

  const r3 = await cache.lookupMappings('imdb', 'TT0213338')
  assert.equal(r3.recached, false)
  assert.equal((r3.data as MappingEntry).Anilist_Id, 1)

  // ?id is explicitly NOT allowed (it is not a tracker ID)
  await assert.rejects(() => cache.lookupMappings('id', '41'), /Unsupported query parameter/)
  assert.equal('id' in (cache.getSnapshot()?.queryParamToField ?? {}), false)
  assert.equal(cache.getSnapshot()?.supportedQueryParams.includes('id'), false)

  // Newly added numeric & string IDs from SIMPLYAKIB/Mappings
  const rAnnict = await cache.lookupMappings('annict', '360')
  assert.equal((rAnnict.data as MappingEntry).Anilist_Id, 1)

  const rNotify = await cache.lookupMappings('notify_id', 'Tk3ccKimg')
  assert.equal((rNotify.data as MappingEntry).Anilist_Id, 1)

  const rHikka = await cache.lookupMappings('hikka', 'cowboy-bebop-d572ee')
  assert.equal((rHikka.data as MappingEntry).Anilist_Id, 1)

  const rSilver = await cache.lookupMappings('silver_yasha', '2652')
  assert.equal((rSilver.data as MappingEntry).Anilist_Id, 1)

  const rTrakt = await cache.lookupMappings('trakt', '30857')
  assert.equal((rTrakt.data as MappingEntry).Anilist_Id, 1)

  const rLetterboxd = await cache.lookupMappings('letterboxd', 'chobits-lb')
  assert.equal((rLetterboxd.data as MappingEntry).Anilist_Id, 59)

  const multi = await cache.lookupMappings('anilist', '1,59')
  assert.equal(multi.isMulti, true)
  assert.equal(multi.recached, false)
  const map = multi.data as Record<string, MappingEntry | null>
  assert.equal(map['1']?.Anilist_Id, 1)
  assert.equal(map['59']?.Anilist_Id, 59)
  assert.equal(mock.getCalls(), 1)
})

test('auto-detects all ID fields before Tvdb_Season in order (including future IDs) and never creates id_id', () => {
  const customEntry = {
    ...ENTRY_1,
    Ann_Id: 123,
    Iact_Id: 'abc-99'
  }
  const fields = detectIdFields([
    {
      Id: 1,
      Anilist_Id: 1,
      Ann_Id: 123,
      Iact_Id: 'abc-99',
      Type: 'TV',
      Tvdb_Season: [{ season: 1, start: 1, end: 12 }]
    } as MappingEntry,
    customEntry
  ])

  assert.deepEqual(fields, ['Anilist_Id', 'Ann_Id', 'Iact_Id'])
  const paramMap = buildQueryParamMap(fields)
  assert.equal(paramMap.ann, 'Ann_Id')
  assert.equal(paramMap.ann_id, 'Ann_Id')
  assert.equal(paramMap.iact, 'Iact_Id')
  assert.equal(paramMap.iact_id, 'Iact_Id')
  assert.equal('id' in paramMap, false)
  assert.equal('id_id' in paramMap, false)
  assert.equal('type' in paramMap, false)
  assert.equal('tvdb_season' in paramMap, false)
})

test('does not mutate cached mapping entries when caller edits returned objects', async () => {
  const mock = makeMockFetch([[ENTRY_1, { lastUpdated: 1000 }]])
  const cache = createMappingsCache({ fetchImpl: mock.fetchImpl, now: () => 1_000_000 })

  const first = await cache.lookupMappings('anilist', '1')
  const firstEntry = first.data as MappingEntry
  firstEntry.Type = 'MUTATED'
  firstEntry.Tvdb_Season![0].end = 999

  const second = await cache.lookupMappings('anilist', '1')
  const secondEntry = second.data as MappingEntry
  assert.notEqual(firstEntry, secondEntry)
  assert.equal(secondEntry.Type, 'Tv Show')
  assert.equal(secondEntry.Tvdb_Season![0].end, 26)
})

test('replaces the whole mappings cache after 1 day expires', async () => {
  assert.equal(CACHE_TTL_MS, 24 * 60 * 60 * 1000)

  let clock = 1_000_000
  const mock = makeMockFetch([
    [ENTRY_1, { lastUpdated: 1000 }],
    [ENTRY_59, ENTRY_NEW, { lastUpdated: 2000 }]
  ])
  const cache = createMappingsCache({ fetchImpl: mock.fetchImpl, now: () => clock })

  const initial = await cache.lookupMappings('anilist', '1')
  assert.equal((initial.data as MappingEntry).Anilist_Id, 1)
  assert.equal(mock.getCalls(), 1)

  // Still inside 1 day: no refresh
  clock += CACHE_TTL_MS - 1
  const beforeExpiry = await cache.lookupMappings('anilist', '1')
  assert.equal(beforeExpiry.recached, false)
  assert.equal(mock.getCalls(), 1)

  // At 1 day: full cache replacement
  clock += 1
  const afterExpiry = await cache.lookupMappings('anilist', '59')
  assert.equal(afterExpiry.recached, true)
  assert.equal((afterExpiry.data as MappingEntry).Anilist_Id, 59)
  assert.equal(mock.getCalls(), 2)
  assert.equal(cache.getSnapshot()?.entries.length, 2)
  assert.equal(cache.getSnapshot()?.lastUpdated, 2000)
  assert.equal(cache.getSnapshot()?.indexes.Anilist_Id.has('1'), false)
})

test('replaces the whole mappings cache immediately when requested ID is not found before 1 day', async () => {
  const clock = 1_000_000
  const mock = makeMockFetch([
    [ENTRY_1, { lastUpdated: 1000 }],
    [ENTRY_NEW, { lastUpdated: 2000 }]
  ])
  const cache = createMappingsCache({ fetchImpl: mock.fetchImpl, now: () => clock })

  await cache.lookupMappings('anilist', '1')
  assert.equal(mock.getCalls(), 1)

  const miss = await cache.lookupMappings('anilist', '99999')
  assert.equal(miss.recached, true)
  assert.equal((miss.data as MappingEntry).Anilist_Id, 99999)
  assert.equal(mock.getCalls(), 2)

  assert.equal(cache.getSnapshot()?.entries.length, 1)
  assert.equal(cache.getSnapshot()?.indexes.Anilist_Id.has('1'), false)
})

test('supports replacing the cache store backend via CacheStore adapter', async () => {
  let saved: MappingsCacheSnapshot | null = null
  let setCount = 0
  const customStore: CacheStore = {
    get: () => saved,
    set: snap => {
      setCount++
      saved = snap
    },
    clear: () => {
      saved = null
    }
  }

  const mock = makeMockFetch([[ENTRY_1, { lastUpdated: 1000 }]])
  const cache = createMappingsCache({ fetchImpl: mock.fetchImpl, store: customStore })

  await cache.lookupMappings('anilist', '1')
  assert.equal(setCount, 1)
  assert.equal(saved?.entries.length, 1)

  cache.clear()
  assert.equal(saved, null)
})

test('subScheduleCache caches for 30 minutes and ignores malformed entries', async () => {
  assert.equal(SUB_CACHE_TTL_MS, 30 * 60 * 1000)

  let clock = 1_700_000_000_000
  const dataset = [
    {
      id: 215,
      schedule: {
        sub: [
          { episode: 1, airingAt: 1_699_999_000 }, // past
          { episode: 2, airingAt: 1_700_027_000 } // future: 7h 30m later
        ]
      }
    },
    { id: 999, schedule: { sub: null } }
  ]

  const mock = makeMockFetch([dataset])
  const subCache = createSubScheduleCache({ fetchImpl: mock.fetchImpl, now: () => clock })

  const r1 = await subCache.ensureFreshCache()
  assert.equal(r1.recached, true)
  assert.equal(r1.snapshot.byAnilistId.size, 1)
  assert.equal(mock.getCalls(), 1)

  // Inside 30 minutes: cache hit
  clock += SUB_CACHE_TTL_MS - 1
  const r2 = await subCache.ensureFreshCache()
  assert.equal(r2.recached, false)
  assert.equal(mock.getCalls(), 1)

  // At 30 minutes: refreshes
  clock += 1
  const r3 = await subCache.ensureFreshCache()
  assert.equal(r3.recached, true)
  assert.equal(mock.getCalls(), 2)
})

test('computeEpisodeCacheTtlDetails skips past episodes, picks first future <24h exact remaining time, else 1 day', () => {
  const nowSec = 1_700_000_000
  const nowMs = nowSec * 1000
  const sevenHoursThirtyMinSec = 7 * 3600 + 30 * 60

  const subSnapshot = buildSubScheduleSnapshot(
    [
      {
        id: 215,
        schedule: {
          sub: [
            { episode: 1, airingAt: nowSec - 3600 }, // past (ignored)
            { episode: 2, airingAt: nowSec + sevenHoursThirtyMinSec }, // first future (< 24h)
            { episode: 3, airingAt: nowSec + sevenHoursThirtyMinSec + 604800 } // later
          ]
        }
      },
      {
        id: 300,
        schedule: {
          sub: [{ episode: 1, airingAt: nowSec + 2 * 24 * 3600 }] // >= 24h
        }
      },
      {
        id: 400,
        schedule: {
          sub: [{ episode: 1, airingAt: nowSec - 100 }] // only past
        }
      }
    ],
    { cachedAt: nowMs }
  )

  assert.equal(findNextFutureAiringMs(subSnapshot.byAnilistId.get('215'), nowMs), (nowSec + sevenHoursThirtyMinSec) * 1000)

  const soon = computeEpisodeCacheTtlDetails(215, subSnapshot, nowMs)
  assert.equal(soon.ttlMs, sevenHoursThirtyMinSec * 1000)
  assert.equal(soon.nextAiringAt, (nowSec + sevenHoursThirtyMinSec) * 1000)

  const far = computeEpisodeCacheTtlDetails(300, subSnapshot, nowMs)
  assert.equal(far.ttlMs, CACHE_TTL_MS)

  const allPast = computeEpisodeCacheTtlDetails(400, subSnapshot, nowMs)
  assert.equal(allPast.ttlMs, CACHE_TTL_MS)
  assert.equal(allPast.nextAiringAt, null)

  const missing = computeEpisodeCacheTtlDetails(999999, subSnapshot, nowMs)
  assert.equal(missing.ttlMs, CACHE_TTL_MS)
  assert.equal(missing.nextAiringAt, null)
})

test('episodeCache enforces exact 18 allowlisted ID fields, rejects raw URLs and extra IDs, and respects dynamic TTL', () => {
  assert.equal(ALLOWED_EPISODE_CACHE_FIELDS.length, 18)

  // Disallowed IDs and raw URLs must be rejected
  assert.equal(buildEpisodeCacheKey('tvdb_id', 76885), null)
  assert.equal(buildEpisodeCacheKey('tmdb_id', 30991), null)
  assert.equal(buildEpisodeCacheKey('imdb_id', 'tt0213338'), null)
  assert.equal(buildEpisodeCacheKey('trakt_id', 30857), null)
  assert.equal(buildEpisodeCacheKey('letterboxd_id', 'cowboy-bebop'), null)
  assert.equal(buildEpisodeCacheKey('id', 1), null)
  assert.equal(buildEpisodeCacheKey('https://api.example.com/mappings?anilist=1', 1), null)
  assert.equal(buildEpisodeCacheKey('anilist_id', 'https://example.com/mappings?anilist=1'), null)

  // Extract keys from ENTRY_1: only allowlisted non-null fields
  const extracted = extractAllowedEpisodeCacheKeys(ENTRY_1)
  const extractedFields = extracted.map(k => k.split(':')[0])
  for (const field of extractedFields) {
    assert.ok(
      (ALLOWED_EPISODE_CACHE_FIELDS as readonly string[]).includes(field),
      `Unexpected non-allowlisted field saved: ${field}`
    )
  }
  assert.equal(extractedFields.includes('tvdb_id'), false)
  assert.equal(extractedFields.includes('tmdb_id'), false)
  assert.equal(extractedFields.includes('imdb_id'), false)
  assert.equal(extractedFields.includes('trakt_id'), false)
  assert.equal(extractedFields.includes('letterboxd_id'), false)
  assert.equal(extractedFields.includes('id'), false)
  assert.equal(extractedFields.includes('anilist_id'), true)
  assert.equal(extractedFields.includes('annict_id'), true)
  assert.equal(extractedFields.includes('silveryasha_id'), true)
  assert.equal(extractedFields.includes('otakotaku_id'), true)

  let clock = 1_700_000_000_000
  const epCache = createEpisodeCache<Record<string, { Episode: string }>>({ now: () => clock })
  const payload = { '1': { Episode: '1' } }

  // Direct URL / disallowed set returns false and saves nothing
  assert.equal(epCache.setCachedEpisodes('tvdb_id', 76885, payload), false)
  assert.equal(epCache.setCachedEpisodes('https://example.com/x', 1, payload), false)
  assert.equal(epCache.listKeys().length, 0)

  // Save with exact 7h 30m TTL
  const ttlMs = (7 * 3600 + 30 * 60) * 1000
  const savedKeys = epCache.setCachedEpisodesForEntry(ENTRY_1, payload, ttlMs, clock + ttlMs)
  assert.ok(savedKeys.length > 0)

  // Hit returns a fresh clone
  const hit = epCache.getCachedEpisodesForEntry(ENTRY_1)
  assert.deepEqual(hit, payload)
  hit!['1'].Episode = 'MUTATED'
  assert.equal(epCache.getCachedEpisodes('myanimelist_id', 1)?.['1'].Episode, '1')

  // Just before expiry: still cached
  clock += ttlMs - 1
  assert.deepEqual(epCache.getCachedEpisodes('anilist_id', 1), payload)

  // At exact expiry: evicted
  clock += 1
  assert.equal(epCache.getCachedEpisodes('anilist_id', 1), null)
  assert.equal(epCache.getCachedEpisodesForEntry(ENTRY_1), null)
})

test('episodeCache shares cache hit across different tracker IDs (anilist 21, mal 21, anidb 69)', () => {
  const onePiece: MappingEntry = {
    ...ENTRY_1,
    Id: 21,
    Anilist_Id: 21,
    MyAnimeList_Id: 21,
    AniDb_Id: 69,
    Kitsu_Id: 12
  }

  const epCache = createEpisodeCache<{ titles: Record<string, string>; episodes: Record<string, unknown> }>()
  const payload = {
    titles: { en: 'One Piece' },
    episodes: { '1': { Episode: '1' } }
  }

  epCache.setCachedEpisodesForEntry(onePiece, payload, CACHE_TTL_MS)

  assert.deepEqual(epCache.getCachedEpisodes('anilist_id', 21), payload)
  assert.deepEqual(epCache.getCachedEpisodes('myanimelist_id', 21), payload)
  assert.deepEqual(epCache.getCachedEpisodes('anidb_id', 69), payload)
  assert.deepEqual(
    epCache.getCachedEpisodesForEntry({
      ...onePiece,
      Anilist_Id: null,
      MyAnimeList_Id: null,
      AniDb_Id: 69
    }),
    payload
  )
})
