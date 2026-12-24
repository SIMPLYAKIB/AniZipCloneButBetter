import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CACHE_TTL_MS,
  createMappingsCache,
  type CacheStore,
  type MappingsCacheSnapshot,
  type MappingEntry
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

test('loads once, serves repeated lookups from cache, and supports short + *_id + case-insensitive params', async () => {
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

  const r4 = await cache.lookupMappings('id', '41')
  assert.equal((r4.data as MappingEntry).Anilist_Id, 59)

  const multi = await cache.lookupMappings('anilist', '1,59')
  assert.equal(multi.isMulti, true)
  assert.equal(multi.recached, false)
  const map = multi.data as Record<string, MappingEntry | null>
  assert.equal(map['1']?.Anilist_Id, 1)
  assert.equal(map['59']?.Anilist_Id, 59)
  assert.equal(mock.getCalls(), 1)
})

test('does not cache query responses (mutations to returned object never affect cache)', async () => {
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

test('replaces the whole cache after 7 days expire', async () => {
  let clock = 1_000_000
  const mock = makeMockFetch([
    [ENTRY_1, { lastUpdated: 1000 }],
    [ENTRY_59, ENTRY_NEW, { lastUpdated: 2000 }]
  ])
  const cache = createMappingsCache({ fetchImpl: mock.fetchImpl, now: () => clock })

  const initial = await cache.lookupMappings('anilist', '1')
  assert.equal((initial.data as MappingEntry).Anilist_Id, 1)
  assert.equal(mock.getCalls(), 1)

  // Still inside 7 days: no refresh
  clock += CACHE_TTL_MS - 1
  const beforeExpiry = await cache.lookupMappings('anilist', '1')
  assert.equal(beforeExpiry.recached, false)
  assert.equal(mock.getCalls(), 1)

  // At 7 days: full cache replacement (ENTRY_1 removed because dataset no longer has it)
  clock += 1
  const afterExpiry = await cache.lookupMappings('anilist', '59')
  assert.equal(afterExpiry.recached, true)
  assert.equal((afterExpiry.data as MappingEntry).Anilist_Id, 59)
  assert.equal(mock.getCalls(), 2)
  assert.equal(cache.getSnapshot()?.entries.length, 2)
  assert.equal(cache.getSnapshot()?.lastUpdated, 2000)
  assert.equal(cache.getSnapshot()?.indexes.Anilist_Id.has('1'), false)
})

test('replaces the whole cache immediately when requested ID is not found before 7 days', async () => {
  const clock = 1_000_000
  const mock = makeMockFetch([
    [ENTRY_1, { lastUpdated: 1000 }],
    [ENTRY_NEW, { lastUpdated: 2000 }]
  ])
  const cache = createMappingsCache({ fetchImpl: mock.fetchImpl, now: () => clock })

  // Warm cache with dataset 1 (contains only ENTRY_1)
  await cache.lookupMappings('anilist', '1')
  assert.equal(mock.getCalls(), 1)

  // Search for ID 99999 (missing in dataset 1, present in dataset 2) before 7 days pass
  const miss = await cache.lookupMappings('anilist', '99999')
  assert.equal(miss.recached, true)
  assert.equal((miss.data as MappingEntry).Anilist_Id, 99999)
  assert.equal(mock.getCalls(), 2)

  // Entire cache was replaced, not merged (old ENTRY_1 is gone)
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
