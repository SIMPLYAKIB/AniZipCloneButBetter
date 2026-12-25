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
  UnsupportedParamError,
  computeEpisodeCacheTtlDetails,
  episodeCache,
  getCacheMemoryStats,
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
  if (res.writableEnded || res.destroyed) return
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

function sendJson(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  payload: unknown,
  headOnly = false
): void {
  if (res.writableEnded || res.destroyed) return
  const raw = Buffer.from(JSON.stringify(payload), 'utf8')
  if (acceptsGzip(req)) {
    try {
      const gz = gzipBuffer(raw, RESPONSE_GZIP_LEVEL)
      sendBuffer(res, status, gz, true, headOnly)
      return
    } catch (err) {
      console.error('[server] Response gzip compression failed, sending uncompressed:', err)
    }
  }
  sendBuffer(res, status, raw, false, headOnly)
}

function sendError(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  message: string,
  extras: Record<string, unknown> = {},
  headOnly = false
): void {
  sendJson(req, res, status, { error: true, message, ...extras }, headOnly)
}

function sendGzippedBuffer(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  cachedGzipBuffer: Buffer,
  headOnly = false
): void {
  if (res.writableEnded || res.destroyed) return
  try {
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
  } catch (err) {
    console.error('[server] Failed to prepare gzipped response:', err)
    sendError(req, res, 500, 'Failed to decompress cached response', {}, headOnly)
  }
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
  try {
    return JSON.parse(gunzipToBuffer(gz).toString('utf8')) as AniZipFormattedOutput
  } catch (err) {
    const cached = episodeCache.getCachedRecordForEntry(entry)
    if (cached && cached.gzipBuffer === gz) {
      episodeCache.deleteRecord(cached)
    }
    throw err
  }
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const method = (req.method || 'GET').toUpperCase()
  const headOnly = method === 'HEAD'

  let requestUrl: URL
  try {
    requestUrl = new URL(req.url || '/', `http://localhost:${PORT}`)
  } catch {
    sendError(req, res, 400, 'Invalid request URL', {}, headOnly)
    return
  }

  const pathname = requestUrl.pathname.replace(/\/+$/, '') || '/'

  if (pathname !== '/mappings') {
    sendError(req, res, 404, 'Not found', { usage: '/mappings?anilist=1' }, headOnly)
    return
  }

  if (method === 'OPTIONS') {
    if (!res.writableEnded && !res.destroyed) {
      res.writeHead(204, NO_CACHE_HEADERS)
      res.end()
    }
    return
  }

  if (method !== 'GET' && method !== 'HEAD') {
    sendError(req, res, 405, 'Method not allowed')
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
    sendError(
      req,
      res,
      400,
      'Missing or unsupported ID query parameter',
      { example: '/mappings?anilist=1', supportedParams },
      headOnly
    )
    return
  }

  try {
    const result = await lookupMappings(matched.key, matched.value)
    if (!result.data) {
      sendError(req, res, 404, 'Anime not found', {}, headOnly)
      return
    }

    if (!result.isMulti) {
      const gzipBuffer = await resolveEntryGzip(result.data as MappingEntry)
      sendGzippedBuffer(req, res, 200, gzipBuffer, headOnly)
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

    sendJson(req, res, 200, formattedMap, headOnly)
  } catch (err) {
    if (err instanceof UnsupportedParamError) {
      sendError(req, res, 400, err.message, { supportedParams: err.supportedParams }, headOnly)
      return
    }
    const message = err instanceof Error && err.message ? err.message : 'Internal server error'
    sendError(req, res, 502, message, {}, headOnly)
  }
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

const server = http.createServer((req, res) => {
  res.on('error', err => {
    const code = (err as NodeJS.ErrnoException).code
    if (code !== 'EPIPE' && code !== 'ECONNRESET') {
      console.error('[server] Response stream error:', err)
    }
  })

  handleRequest(req, res).catch(err => {
    console.error('[server] Unhandled request error:', err)
    if (res.writableEnded || res.destroyed) return
    if (!res.headersSent) {
      sendError(req, res, 500, 'Internal server error')
    } else {
      res.end()
    }
  })
})

server.on('error', err => {
  console.error('[server] Server error:', err)
})

process.on('unhandledRejection', reason => {
  console.error('[process] Unhandled promise rejection:', reason)
})

process.on('uncaughtException', err => {
  console.error('[process] Uncaught exception:', err)
})

server.listen(PORT, '0.0.0.0', () => {
  const maxMb = Number((CACHE_MAX_BYTES / (1024 * 1024)).toFixed(2))
  console.log(
    `anime-mappings-api /mappings server listening on http://localhost:${PORT} (shared cache limit: ${maxMb} MB, cache gzip: ${CACHE_GZIP_LEVEL}, response gzip: ${RESPONSE_GZIP_LEVEL})`
  )
  // Warm up both the mappings dataset cache and the 30-min sub.json schedule cache on boot
  Promise.all([
    mappingsCache
      .ensureFreshCache()
      .then(({ snapshot }) => {
        console.log(
          `[cache] Loaded ${snapshot.entryCount} entries (${snapshot.idFields.length} ID fields, ${snapshot.chunks.length} gzip chunks, ${formatMb(snapshot.byteLength)}) from ${snapshot.sourceUrl} (expires ${new Date(snapshot.expiresAt).toISOString()})`
        )
      })
      .catch(err => {
        console.error('[cache] Initial mappings warmup failed (will retry on first request):', err)
      }),
    subScheduleCache
      .ensureFreshCache()
      .then(({ snapshot }) => {
        console.log(
          `[cache] Loaded ${snapshot.entryCount} sub schedules (${formatMb(snapshot.byteLength)} gzip) from ${snapshot.sourceUrl} (expires ${new Date(snapshot.expiresAt).toISOString()})`
        )
      })
      .catch(err => {
        console.error('[cache] Initial sub schedule warmup failed (will retry on first request):', err)
      })
  ]).then(() => {
    const stats = getCacheMemoryStats()
    console.log(
      `[cache] Shared RAM budget: mappings ${formatMb(stats.mappingsBytes)} + sub ${formatMb(stats.subScheduleBytes)} + episodes ${formatMb(stats.episodeBytes)} = ${formatMb(stats.totalBytes)} / ${stats.maxMb} MB (${formatMb(stats.remainingBytes)} free for episodes)`
    )
  })
})
