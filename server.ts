/**
 * Standalone HTTP server for anime-mappings-api.
 * Serves ONLY `/mappings?<id_param>=<value>` with NO UI and NO other API endpoints.
 * Powered solely by cache.ts -> SIMPLYAKIB/Mappings + SIMPLYAKIB/AnimeSchedules `sub.json`.
 */

import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import {
  CACHE_GZIP_LEVEL,
  CACHE_MAX_BYTES,
  RESPONSE_GZIP_LEVEL,
  SUPPORTED_QUERY_PARAMS,
  computeEpisodeCacheTtlDetails,
  episodeCache,
  gunzipToBuffer,
  gzipBuffer,
  lookupMappings,
  mappingsCache,
  subScheduleCache,
  type MappingEntry
} from './cache.js'
import { formatAniZipEntry, type AniZipFormattedOutput } from './formatter.js'
import { fetchLiveMetadata } from './metadata.js'

const PORT = Number(process.env.PORT) || 3000

const NO_CACHE_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
  Expires: '0',
  Vary: 'Accept-Encoding'
} as const

function acceptsGzip(req: IncomingMessage): boolean {
  const header = req.headers['accept-encoding']
  if (!header || typeof header !== 'string') return false
  return header.split(',').some(part => {
    const [encoding, ...params] = part.trim().toLowerCase().split(';')
    if (encoding !== 'gzip') return false
    const qParam = params.find(p => p.trim().startsWith('q='))
    if (!qParam) return true
    const q = Number(qParam.trim().slice(2))
    return Number.isFinite(q) && q > 0
  })
}

function sendBuffer(
  res: ServerResponse,
  status: number,
  body: Buffer,
  isGzip: boolean,
  headOnly = false
): void {
  const headers: Record<string, string | number> = {
    ...NO_CACHE_HEADERS,
    'Content-Length': body.byteLength
  }
  if (isGzip) {
    headers['Content-Encoding'] = 'gzip'
  }
  res.writeHead(status, headers)
  if (headOnly) {
    res.end()
    return
  }
  res.end(body)
}

function sendGzippedBuffer(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  cachedGzipBuffer: Buffer,
  headOnly = false
): void {
  if (acceptsGzip(req)) {
    if (CACHE_GZIP_LEVEL === RESPONSE_GZIP_LEVEL) {
      sendBuffer(res, status, cachedGzipBuffer, true, headOnly)
      return
    }
    const raw = gunzipToBuffer(cachedGzipBuffer)
    const responseGz = gzipBuffer(raw, RESPONSE_GZIP_LEVEL)
    sendBuffer(res, status, responseGz, true, headOnly)
    return
  }
  const raw = gunzipToBuffer(cachedGzipBuffer)
  sendBuffer(res, status, raw, false, headOnly)
}

function sendJson(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  payload: unknown,
  headOnly = false
): void {
  const raw = Buffer.from(JSON.stringify(payload), 'utf8')
  if (acceptsGzip(req)) {
    const gz = gzipBuffer(raw, RESPONSE_GZIP_LEVEL)
    sendBuffer(res, status, gz, true, headOnly)
    return
  }
  sendBuffer(res, status, raw, false, headOnly)
}

function findQueryParam(
  searchParams: URLSearchParams,
  queryParamToField: Record<string, string>
): { key: string; value: string } | null {
  for (const [rawKey, rawValue] of searchParams.entries()) {
    const key = rawKey.trim().toLowerCase()
    const value = rawValue.trim()
    if (key in queryParamToField && value.length > 0) {
      return { key, value }
    }
  }
  return null
}

async function resolveEntryGzip(entry: MappingEntry): Promise<Buffer> {
  const cached = episodeCache.getCachedRecordForEntry(entry)
  if (cached) {
    return cached.gzipBuffer
  }

  const metadata = await fetchLiveMetadata(entry)
  const formatted = formatAniZipEntry(entry, metadata)

  const subSnapshot = await subScheduleCache
    .ensureFreshCache()
    .then(r => r.snapshot)
    .catch(() => null)

  const { ttlMs, nextAiringAt } = computeEpisodeCacheTtlDetails(
    entry.Anilist_Id,
    subSnapshot,
    Date.now()
  )
  const { gzipBuffer } = episodeCache.setCachedRecordForEntry(entry, formatted, ttlMs, nextAiringAt)
  return gzipBuffer
}

async function resolveEntryObject(entry: MappingEntry): Promise<AniZipFormattedOutput> {
  const gz = await resolveEntryGzip(entry)
  return JSON.parse(gunzipToBuffer(gz).toString('utf8')) as AniZipFormattedOutput
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const method = (req.method || 'GET').toUpperCase()
  const requestUrl = new URL(req.url || '/', `http://localhost:${PORT}`)
  const pathname = requestUrl.pathname.replace(/\/+$/, '') || '/'

  if (pathname !== '/mappings') {
    sendJson(
      req,
      res,
      404,
      {
        error: 'Not found',
        usage: '/mappings?anilist=1'
      },
      method === 'HEAD'
    )
    return
  }

  if (method === 'OPTIONS') {
    res.writeHead(204, NO_CACHE_HEADERS)
    res.end()
    return
  }

  if (method !== 'GET' && method !== 'HEAD') {
    sendJson(req, res, 405, { error: 'Method not allowed' })
    return
  }

  let queryParamToField: Record<string, string>
  let supportedParams: string[]
  try {
    const { snapshot } = await mappingsCache.ensureFreshCache()
    queryParamToField = snapshot.queryParamToField
    supportedParams = snapshot.supportedQueryParams
  } catch {
    queryParamToField = Object.fromEntries(SUPPORTED_QUERY_PARAMS.map(p => [p, p]))
    supportedParams = SUPPORTED_QUERY_PARAMS
  }

  const matched = findQueryParam(requestUrl.searchParams, queryParamToField)
  if (!matched) {
    sendJson(
      req,
      res,
      400,
      {
        error: 'Missing or unsupported ID query parameter',
        example: '/mappings?anilist=1',
        supportedParams
      },
      method === 'HEAD'
    )
    return
  }

  try {
    const result = await lookupMappings(matched.key, matched.value)
    if (!result.data) {
      sendJson(
        req,
        res,
        404,
        {
          error: 'Anime not found'
        },
        method === 'HEAD'
      )
      return
    }

    if (!result.isMulti) {
      const gzipBuffer = await resolveEntryGzip(result.data as MappingEntry)
      sendGzippedBuffer(req, res, 200, gzipBuffer, method === 'HEAD')
      return
    }

    const rawMap = result.data as Record<string, MappingEntry | null>
    const pairs = await Promise.all(
      Object.entries(rawMap).map(async ([id, entry]) => {
        if (!entry) return [id, null] as const
        return [id, await resolveEntryObject(entry)] as const
      })
    )
    const formattedMap: Record<string, AniZipFormattedOutput | null> = {}
    for (const [id, value] of pairs) {
      formattedMap[id] = value
    }

    sendJson(req, res, 200, formattedMap, method === 'HEAD')
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Internal server error'
    sendJson(req, res, 502, { error: message }, method === 'HEAD')
  }
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch(err => {
    console.error('[server] Unhandled request error:', err)
    if (!res.headersSent) {
      sendJson(req, res, 500, { error: 'Internal server error' })
    } else {
      res.end()
    }
  })
})

server.listen(PORT, '0.0.0.0', () => {
  const maxMb = Number((CACHE_MAX_BYTES / (1024 * 1024)).toFixed(2))
  console.log(
    `anime-mappings-api /mappings server listening on http://localhost:${PORT} (episode cache limit: ${maxMb} MB, cache gzip: ${CACHE_GZIP_LEVEL}, response gzip: ${RESPONSE_GZIP_LEVEL})`
  )
  // Warm up both the mappings dataset cache and the 30-min sub.json schedule cache on boot
  Promise.all([
    mappingsCache
      .ensureFreshCache()
      .then(({ snapshot }) => {
        console.log(
          `[cache] Loaded ${snapshot.entries.length} entries (${snapshot.idFields.length} ID fields) from ${snapshot.sourceUrl} (expires ${new Date(snapshot.expiresAt).toISOString()})`
        )
      })
      .catch(err => {
        console.error('[cache] Initial mappings warmup failed (will retry on first request):', err)
      }),
    subScheduleCache
      .ensureFreshCache()
      .then(({ snapshot }) => {
        console.log(
          `[cache] Loaded ${snapshot.byAnilistId.size} sub schedules from ${snapshot.sourceUrl} (expires ${new Date(snapshot.expiresAt).toISOString()})`
        )
      })
      .catch(err => {
        console.error('[cache] Initial sub schedule warmup failed (will retry on first request):', err)
      })
  ])
})
