import test from 'node:test'
import assert from 'node:assert/strict'
import type { MappingEntry } from './cache.js'
import {
  buildEpisodeSkeletons,
  buildMappingsObject,
  expandSeasonRanges,
  formatAniZipEntry,
  getMetadataSourcePlan,
  hasEpisodeAired,
  needsTmdbSeasonOffsetCheck,
  type LiveMetadata
} from './formatter.js'

const COWBOY_BEBOP: MappingEntry = {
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
  Tvdb_Season: [
    { season: 1, start: 13, end: 13 },
    { season: 1, start: 1, end: 2 },
    { season: 1, start: 14, end: 16 }
  ],
  Tmdb_Season: [{ season: 1, start: 1, end: 6 }]
}

const CHOBITS: MappingEntry = {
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
    { season: 1, start: 1, end: 2 },
    { season: 0, start: 1, end: 1 },
    { season: 1, start: 3, end: 4 }
  ],
  Tmdb_Season: [{ season: 1, start: 1, end: 5 }]
}

const SPECIAL_ANIME: MappingEntry = {
  Id: 18545,
  Anilist_Id: 162314,
  MyAnimeList_Id: null,
  AniDb_Id: null,
  Kitsu_Id: 47132,
  Tmdb_Id: 1429,
  Tvdb_Id: 267440,
  Imdb_Id: null,
  Simkl_Id: null,
  AnimePlanet_Id: null,
  AniSearch_Id: null,
  LiveChart_Id: null,
  AnimeNewsNetwork_Id: null,
  AnimeCountdown_Id: null,
  Type: 'Special',
  Tvdb_Season: [
    { season: 0, start: 5, end: 5 },
    { season: 4, start: 30, end: 30 }
  ],
  Tmdb_Season: [{ season: 0, start: 37, end: 38 }]
}

const MOVIE_ENTRY: MappingEntry = {
  Id: 2,
  Anilist_Id: 5,
  MyAnimeList_Id: 5,
  AniDb_Id: 219,
  Kitsu_Id: 2,
  Tmdb_Id: 11299,
  Tvdb_Id: 3646,
  Imdb_Id: 'tt0275277',
  Simkl_Id: 38382,
  AnimePlanet_Id: 'cowboy-bebop-the-movie',
  AniSearch_Id: 261,
  LiveChart_Id: 3419,
  AnimeNewsNetwork_Id: 353,
  AnimeCountdown_Id: 38382,
  Type: 'Movie'
}

test('expandSeasonRanges expands exact order including single-ep blocks and null end', () => {
  const slots = expandSeasonRanges([
    { season: 1, start: 1, end: 2 },
    { season: 0, start: 1, end: 1 },
    { season: 1, start: 9, end: null }
  ])
  assert.deepEqual(slots, [
    { season: 1, episode: 1 },
    { season: 1, episode: 2 },
    { season: 0, episode: 1 },
    { season: 1, episode: 9 }
  ])
})

test('user example: s1 1..2 then s0 1..1 makes episode 3 map to season 0 ep 1 and excludes it from AbsoluteEpisode', () => {
  const skeletons = buildEpisodeSkeletons(CHOBITS)!
  assert.equal(skeletons.length, 5)

  assert.deepEqual(skeletons[0], {
    episodeNumber: 1,
    episodeKey: '1',
    TvdbSeason: 1,
    TvdbEpisode: 1,
    TmdbSeason: 1,
    TmdbEpisode: 1,
    AbsoluteEpisode: 1
  })
  assert.deepEqual(skeletons[2], {
    episodeNumber: 3,
    episodeKey: '3',
    TvdbSeason: 0,
    TvdbEpisode: 1,
    TmdbSeason: 1,
    TmdbEpisode: 3,
    AbsoluteEpisode: null
  })
  assert.deepEqual(skeletons[3], {
    episodeNumber: 4,
    episodeKey: '4',
    TvdbSeason: 1,
    TvdbEpisode: 3,
    TmdbSeason: 1,
    TmdbEpisode: 4,
    AbsoluteEpisode: 3
  })
})

test('out-of-order Cowboy Bebop blocks align with TmdbSeason accurately', () => {
  const skeletons = buildEpisodeSkeletons(COWBOY_BEBOP)!
  assert.equal(skeletons[0].TvdbSeason, 1)
  assert.equal(skeletons[0].TvdbEpisode, 13)
  assert.equal(skeletons[0].TmdbSeason, 1)
  assert.equal(skeletons[0].TmdbEpisode, 1)
  assert.equal(skeletons[0].AbsoluteEpisode, 1)

  assert.equal(skeletons[2].TvdbSeason, 1)
  assert.equal(skeletons[2].TvdbEpisode, 2)
  assert.equal(skeletons[2].TmdbSeason, 1)
  assert.equal(skeletons[2].TmdbEpisode, 3)
  assert.equal(skeletons[2].AbsoluteEpisode, 3)
})

test('Special anime counts AbsoluteEpisode sequentially even for season 0', () => {
  const skeletons = buildEpisodeSkeletons(SPECIAL_ANIME)!
  assert.equal(skeletons[0].AbsoluteEpisode, 1)
  assert.equal(skeletons[1].AbsoluteEpisode, 2)
})

test('exact episode key order, no S1/S2 keys, and future unaired episodes excluded', () => {
  const nowMs = Date.parse('2026-12-23T00:00:00Z')
  const meta: LiveMetadata = {
    titles: { en: 'Chobits' },
    images: [],
    episodesByKey: new Map([
      ['S1', { overview: 'must never appear' }],
      ['5', { airDate: '2027-01-01', overview: 'future unaired' }]
    ]),
    episodesByTvdbCoord: new Map([
      [
        '1:1',
        {
          title: { en: 'Chi Awakens' },
          airDate: '2002-04-02',
          runtime: 24,
          overview: 'Overview',
          image: 'https://img/1.jpg',
          anidbEid: 677,
          length: 25,
          airdate: '2002-04-03',
          rating: '7.50',
          summary: 'Summary'
        }
      ]
    ]),
    episodesByTmdbCoord: new Map()
  }

  const out = formatAniZipEntry(CHOBITS, meta, nowMs)
  assert.deepEqual(Object.keys(out), ['titles', 'episodes', 'images', 'mappings'])
  assert.deepEqual(out.titles, { en: 'Chobits' })
  assert.deepEqual(out.images, [])
  assert.equal('S1' in out.episodes, false)
  assert.equal('5' in out.episodes, false)
  assert.deepEqual(Object.keys(out.episodes), ['1', '2', '3', '4'])
  assert.equal('id' in out.mappings, false)
  const mappingKeys = Object.keys(out.mappings)
  assert.equal(mappingKeys[mappingKeys.length - 1], 'type')
  assert.equal(out.mappings.type, 'Tv Show')

  assert.deepEqual(Object.keys(out.episodes['1']), [
    'TvdbSeason',
    'TvdbEpisode',
    'TmdbSeason',
    'TmdbEpisode',
    'AbsoluteEpisode',
    'Title',
    'AirDate',
    'Runtime',
    'Overview',
    'Image',
    'Episode',
    'AnidbEid',
    'Rating'
  ])
  assert.equal(out.episodes['1'].AirDate, '2002-04-02')
  assert.equal(out.episodes['1'].Runtime, 24)
  assert.equal(out.episodes['1'].Overview, 'Overview')
  assert.equal(out.episodes['1'].Image, 'https://img/1.jpg')
  assert.equal(out.episodes['1'].Episode, '1')
  assert.equal(out.episodes['1'].AnidbEid, 677)
  assert.equal(out.episodes['1'].Rating, '7.50')
})

test('hasEpisodeAired excludes NOT_YET_RELEASED and nextAiringEpisode+', () => {
  const now = Date.parse('2026-12-23T00:00:00Z')
  assert.equal(
    hasEpisodeAired(1, '2026-01-01', null, { status: 'NOT_YET_RELEASED', nextAiringEpisode: null, duration: null, startDate: null, averageScore: null, description: null }, now),
    false
  )
  assert.equal(
    hasEpisodeAired(12, '2026-01-01', null, { status: 'RELEASING', nextAiringEpisode: 12, duration: null, startDate: null, averageScore: null, description: null }, now),
    false
  )
  assert.equal(
    hasEpisodeAired(11, '2026-01-01', null, { status: 'RELEASING', nextAiringEpisode: 12, duration: null, startDate: null, averageScore: null, description: null }, now),
    true
  )
})

test('movies always use TMDB and emit only episode 1 with full fields and null missing coords', () => {
  const moviePlan = getMetadataSourcePlan(MOVIE_ENTRY)
  assert.equal(moviePlan.isMovie, true)
  assert.equal(moviePlan.useTvdb, false)
  assert.equal(moviePlan.useTmdb, true)
  assert.equal(moviePlan.primaryProvider, 'tmdb')

  const noTvdbEntry: MappingEntry = { ...COWBOY_BEBOP, Tvdb_Id: null, Tvdb_Season: null }
  const fallbackPlan = getMetadataSourcePlan(noTvdbEntry)
  assert.equal(fallbackPlan.useTvdb, false)
  assert.equal(fallbackPlan.useTmdb, true)
  assert.equal(fallbackPlan.primaryProvider, 'tmdb')

  const out = formatAniZipEntry(MOVIE_ENTRY, {
    titles: { en: 'Cowboy Bebop: The Movie' },
    images: [{ coverType: 'Fanart', url: 'https://img/fanart.jpg' }],
    episodesByKey: new Map([
      ['1', { image: 'https://img/movie-ep1.jpg', anidbEid: 8544, overview: 'Ep1 desc' }],
      ['2', { overview: 'must be ignored for movies' }]
    ]),
    episodesByTvdbCoord: new Map(),
    episodesByTmdbCoord: new Map(),
    details: { overview: 'A movie', airDate: '2001-09-01', runtime: 115, rating: '8.20' }
  })
  assert.deepEqual(Object.keys(out.episodes), ['1'])
  assert.equal(out.episodes['1'].TvdbSeason, null)
  assert.equal(out.episodes['1'].TvdbEpisode, null)
  assert.equal(out.episodes['1'].TmdbSeason, null)
  assert.equal(out.episodes['1'].TmdbEpisode, null)
  assert.equal(out.episodes['1'].AbsoluteEpisode, 1)
  assert.equal(out.episodes['1'].Image, 'https://img/movie-ep1.jpg')
  assert.equal(out.episodes['1'].Overview, 'Ep1 desc')
  assert.equal(out.episodes['1'].AirDate, '2001-09-01')
  assert.equal(out.episodes['1'].Runtime, 115)
  assert.equal(out.episodes['1'].Rating, '8.20')
  assert.equal(out.episodes['1'].AnidbEid, 8544)
  assert.equal(out.episodes['1'].Episode, '1')
  assert.deepEqual(out.images, [{ coverType: 'Fanart', url: 'https://img/fanart.jpg' }])
})

test('future extra ID fields in SIMPLYAKIB/Mappings are preserved automatically in mappings without id and with type last', () => {
  const extended: MappingEntry = {
    ...MOVIE_ENTRY,
    SilverYasha_Id: 2652,
    NewPlatform_Id: 424242
  }
  const mappings = buildMappingsObject(extended)
  assert.equal(mappings.new_platform_id, 424242)
  assert.equal(mappings.silveryasha_id, 2652)
  assert.equal(mappings.anilist_id, 5)
  assert.equal('id' in mappings, false)
  const keys = Object.keys(mappings)
  assert.equal(keys[keys.length - 1], 'type')
  assert.equal(mappings.type, 'Movie')
})

test('null end expands up to last episode of season and filters out non-aired episodes', () => {
  const nowMs = Date.parse('2026-12-23T00:00:00Z')
  const openEnded: MappingEntry = {
    ...COWBOY_BEBOP,
    Tvdb_Season: [{ season: 1, start: 2, end: null }],
    Tmdb_Season: null
  }
  const meta: LiveMetadata = {
    titles: { en: 'Open Ended' },
    images: [],
    episodesByKey: new Map(),
    episodesByTvdbCoord: new Map([
      ['1:1', { airDate: '2026-01-01' }],
      ['1:2', { airDate: '2026-01-08' }],
      ['1:3', { airDate: '2026-01-15' }],
      ['1:4', { airDate: '2027-02-01' }] // unaired future ep
    ]),
    episodesByTmdbCoord: new Map()
  }

  const out = formatAniZipEntry(openEnded, meta, nowMs)
  assert.deepEqual(Object.keys(out.episodes), ['1', '2'])
  assert.equal(out.episodes['1'].TvdbEpisode, 2)
  assert.equal(out.episodes['2'].TvdbEpisode, 3)
})

test('null start starts from very first episode and both null expands full season', () => {
  const bothNull: MappingEntry = {
    ...SPECIAL_ANIME,
    Tvdb_Season: [{ season: 0, start: null, end: null }],
    Tmdb_Season: null
  }
  const startNull: MappingEntry = {
    ...COWBOY_BEBOP,
    Tvdb_Season: [{ season: 1, start: null, end: 3 }],
    Tmdb_Season: null
  }
  const meta: LiveMetadata = {
    titles: {},
    images: [],
    episodesByKey: new Map(),
    episodesByTvdbCoord: new Map([
      ['0:1', { airDate: '2020-01-01' }],
      ['0:2', { airDate: '2020-01-02' }],
      ['0:3', { airDate: '2020-01-03' }],
      ['1:1', { airDate: '2020-01-01' }],
      ['1:2', { airDate: '2020-01-02' }],
      ['1:3', { airDate: '2020-01-03' }],
      ['1:4', { airDate: '2020-01-04' }]
    ]),
    episodesByTmdbCoord: new Map()
  }

  const outBoth = formatAniZipEntry(bothNull, meta)
  assert.deepEqual(Object.keys(outBoth.episodes), ['1', '2', '3'])
  assert.equal(outBoth.episodes['1'].TvdbEpisode, 1)
  assert.equal(outBoth.episodes['3'].TvdbEpisode, 3)

  const outStart = formatAniZipEntry(startNull, meta)
  assert.deepEqual(Object.keys(outStart.episodes), ['1', '2', '3'])
  assert.equal(outStart.episodes['1'].TvdbEpisode, 1)
  assert.equal(outStart.episodes['3'].TvdbEpisode, 3)
})

test('whole season null keeps episodes structure with null TVDB/TMDB fields', () => {
  const emptyEntry: MappingEntry = {
    ...COWBOY_BEBOP,
    Tvdb_Season: null,
    Tmdb_Season: null
  }
  const out = formatAniZipEntry(emptyEntry, {
    titles: { en: 'No Season Mapping Show' },
    images: [],
    episodesByKey: new Map([['1', { title: { en: 'Ep 1' }, airDate: '2020-01-01', overview: 'Desc' }]]),
    episodesByTvdbCoord: new Map(),
    episodesByTmdbCoord: new Map()
  })
  assert.deepEqual(Object.keys(out.episodes), ['1'])
  assert.equal(out.episodes['1'].TvdbSeason, null)
  assert.equal(out.episodes['1'].TvdbEpisode, null)
  assert.equal(out.episodes['1'].TmdbSeason, null)
  assert.equal(out.episodes['1'].TmdbEpisode, null)
  assert.equal(out.episodes['1'].AbsoluteEpisode, 1)
  assert.equal(out.episodes['1'].Overview, 'Desc')
})

test('TMDB fills missing fields when TVDB entry is partial or empty, and null titles are stripped', () => {
  const out = formatAniZipEntry(CHOBITS, {
    titles: { en: null as unknown as string, ja: 'ちょびっツ' },
    images: [],
    episodesByKey: new Map([
      ['1', { title: { en: null as unknown as string, ja: 'ちぃ 目覚める' }, anidbEid: 34 }]
    ]),
    episodesByTvdbCoord: new Map([['1:1', { airDate: '2002-04-02' }]]),
    episodesByTmdbCoord: new Map([
      [
        '1:1',
        {
          title: { en: 'Chi Awakens', de: 'Chii erwacht' },
          overview: 'TMDB overview fallback',
          image: 'https://image.tmdb.org/ep1.jpg',
          runtime: 24,
          rating: '7.50'
        }
      ]
    ])
  })
  assert.deepEqual(out.titles, { ja: 'ちょびっツ' })
  assert.equal(out.episodes['1'].AirDate, '2002-04-02')
  assert.equal(out.episodes['1'].Overview, 'TMDB overview fallback')
  assert.equal(out.episodes['1'].Image, 'https://image.tmdb.org/ep1.jpg')
  assert.equal(out.episodes['1'].Runtime, 24)
  assert.equal(out.episodes['1'].Rating, '7.50')
  assert.equal(out.episodes['1'].AnidbEid, 34)
  assert.deepEqual(out.episodes['1'].Title, {
    ja: 'ちぃ 目覚める',
    en: 'Chi Awakens',
    de: 'Chii erwacht'
  })
})

test('open-ended Tmdb_Season end:null aligns up to resolved Tvdb_Season length when TMDB bounds are missing', () => {
  const conanLike: MappingEntry = {
    ...COWBOY_BEBOP,
    Tvdb_Season: [
      { season: 1, start: 1, end: 2 },
      { season: 2, start: 1, end: 3 }
    ],
    Tmdb_Season: [{ season: 1, start: 1, end: null }]
  }
  const skeletons = buildEpisodeSkeletons(conanLike)!
  assert.equal(skeletons.length, 5)
  assert.equal(skeletons[4].TvdbSeason, 2)
  assert.equal(skeletons[4].TvdbEpisode, 3)
  assert.equal(skeletons[4].TmdbSeason, 1)
  assert.equal(skeletons[4].TmdbEpisode, 5)
})

test('One Piece continuous TMDB numbering shifts S2 start:1..16 to 62..77 via tmdbSeasonStarts or live bounds', () => {
  const onePieceLike: MappingEntry = {
    ...COWBOY_BEBOP,
    Anilist_Id: 21,
    Tmdb_Id: 37854,
    Tvdb_Season: [{ season: 1, start: 1, end: 64 }],
    Tmdb_Season: [
      { season: 1, start: 1, end: 61 },
      { season: 2, start: 1, end: 16 }
    ]
  }
  assert.equal(needsTmdbSeasonOffsetCheck(onePieceLike), true)
  assert.equal(needsTmdbSeasonOffsetCheck(CHOBITS), false)
  assert.equal(needsTmdbSeasonOffsetCheck(MOVIE_ENTRY), false)

  const viaStarts = buildEpisodeSkeletons(onePieceLike, {
    titles: {},
    images: [],
    episodesByKey: new Map(),
    episodesByTvdbCoord: new Map(),
    episodesByTmdbCoord: new Map(),
    tmdbSeasonStarts: new Map([
      [1, 1],
      [2, 62]
    ])
  })!
  assert.equal(viaStarts[60].TmdbSeason, 1)
  assert.equal(viaStarts[60].TmdbEpisode, 61)
  assert.equal(viaStarts[61].TmdbSeason, 2)
  assert.equal(viaStarts[61].TmdbEpisode, 62)
  assert.equal(viaStarts[62].TmdbSeason, 2)
  assert.equal(viaStarts[62].TmdbEpisode, 63)

  const viaLiveBounds = buildEpisodeSkeletons(onePieceLike, {
    titles: {},
    images: [],
    episodesByKey: new Map(),
    episodesByTvdbCoord: new Map(),
    episodesByTmdbCoord: new Map([
      ['1:1', {}],
      ['1:61', {}],
      ['2:62', {}],
      ['2:77', {}]
    ])
  })!
  assert.equal(viaLiveBounds[61].TmdbSeason, 2)
  assert.equal(viaLiveBounds[61].TmdbEpisode, 62)
})

test('reset-to-1 TMDB multi-season show stays at episode 1 when real TMDB S2 starts at 1', () => {
  const resetShow: MappingEntry = {
    ...COWBOY_BEBOP,
    Tmdb_Season: [
      { season: 1, start: 1, end: 12 },
      { season: 2, start: 1, end: 12 }
    ]
  }
  const skeletons = buildEpisodeSkeletons(resetShow, {
    titles: {},
    images: [],
    episodesByKey: new Map(),
    episodesByTvdbCoord: new Map(),
    episodesByTmdbCoord: new Map(),
    tmdbSeasonStarts: new Map([
      [1, 1],
      [2, 1]
    ])
  })!
  assert.equal(skeletons[11].TmdbSeason, 1)
  assert.equal(skeletons[11].TmdbEpisode, 12)
  assert.equal(skeletons[12].TmdbSeason, 2)
  assert.equal(skeletons[12].TmdbEpisode, 1)
})
