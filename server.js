import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import mysql from 'mysql2/promise';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
const rateLimitWindowMs = Number(process.env.API_RATE_LIMIT_WINDOW_MS || 60_000);
const rateLimitMaxRequests = Number(process.env.API_RATE_LIMIT_MAX || 120);
const requireKnownApiSource = process.env.API_REQUIRE_KNOWN_SOURCE === 'true';
const accessLogEnabled = process.env.API_ACCESS_LOG_ENABLED !== 'false';
const accessLogTableName = normalizeSqlIdentifier(process.env.API_ACCESS_LOG_TABLE || 'api_access_log');
const juniorHighLocationCacheTableName = normalizeSqlIdentifier(
  process.env.JUNIOR_HIGH_LOCATION_CACHE_TABLE || 'junior_high_location_cache'
);
const baiduMapBrowserAk = process.env.BAIDU_MAP_BROWSER_AK || process.env.BAIDU_MAP_AK || '';
const baiduMapServerAk = process.env.BAIDU_MAP_SERVER_AK || process.env.BAIDU_MAP_AK || baiduMapBrowserAk;
const accessLogExcludedPaths = new Set([
  '/api/access-logs',
  '/api/school-suggestions',
  '/api/junior-high-suggestions'
]);
const trustProxy = parseTrustProxy(process.env.TRUST_PROXY || 'loopback');

const dbConfig = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  namedPlaceholders: true
};

if (!dbConfig.database) {
  console.warn('DB_NAME is not set. The application queries require a MySQL database name.');
}

if (process.env.NODE_ENV === 'production' && ['127.0.0.1', 'localhost'].includes(dbConfig.host)) {
  console.warn(
    'DB_HOST points to localhost in production. In Docker this means the app container itself, not the host machine or another database container.'
  );
}

app.set('trust proxy', trustProxy);

const rateLimitBuckets = new Map();
const configuredAllowedOrigins = parseAllowedOrigins(
  process.env.API_ALLOWED_ORIGINS || process.env.ALLOWED_ORIGINS || ''
);
const defaultAllowedOrigins = parseAllowedOrigins([
  `http://127.0.0.1:${port}`,
  `http://localhost:${port}`
]);
const allowedApiOrigins = new Set(configuredAllowedOrigins.length ? configuredAllowedOrigins : defaultAllowedOrigins);

if (configuredAllowedOrigins.length === 0) {
  console.warn(
    `API_ALLOWED_ORIGINS is not set. API source checks default to local development origins: ${[...allowedApiOrigins].join(', ')}`
  );
}

function parseAllowedOrigins(value) {
  const origins = Array.isArray(value) ? value : String(value).split(',');

  return origins
    .map((origin) => normalizeOrigin(origin, true))
    .filter(Boolean);
}

function normalizeOrigin(value, warn = false) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return '';

  try {
    return new URL(trimmed).origin;
  } catch {
    if (warn) console.warn(`Ignoring invalid API origin: ${trimmed}`);
    return '';
  }
}

function getRequestHostOrigins(req) {
  const hostHeader = req.get('host');
  if (!hostHeader) return new Set();

  return new Set([`http://${hostHeader}`, `https://${hostHeader}`]);
}

function isAllowedRequestOrigin(req, origin) {
  const normalizedOrigin = normalizeOrigin(origin);
  if (!normalizedOrigin) return false;

  return allowedApiOrigins.has(normalizedOrigin) || getRequestHostOrigins(req).has(normalizedOrigin);
}

function normalizeSqlIdentifier(value) {
  const identifier = String(value || '').trim();
  if (/^[A-Za-z0-9_]+$/.test(identifier)) return identifier;

  console.warn(`Invalid API_ACCESS_LOG_TABLE "${identifier}". Falling back to api_access_log.`);
  return 'api_access_log';
}

function quoteIdentifier(identifier) {
  return `\`${identifier.replaceAll('`', '``')}\``;
}

function parseTrustProxy(value) {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  if (/^\d+$/.test(normalized)) return Number(normalized);
  return value;
}

function getClientIp(req) {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function getClientIpChain(req) {
  const forwardedFor = req.get('x-forwarded-for');
  if (!forwardedFor) return '';
  return forwardedFor
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .join(', ');
}

function getApiPath(req) {
  return `${req.baseUrl || ''}${req.path || ''}` || req.originalUrl.split('?')[0];
}

function getApiFeature(apiPath) {
  const featureMap = {
    '/api/health': 'health_check',
    '/api/filters': 'load_filters',
    '/api/school-suggestions': 'school_suggestions',
    '/api/junior-high-suggestions': 'junior_high_suggestions',
    '/api/scores': 'score_search',
    '/api/trend': 'trend_chart',
    '/api/compare': 'score_compare',
    '/api/map-config': 'map_config',
    '/api/junior-high-map-points': 'junior_high_map',
    '/api/access-logs': 'access_log_viewer'
  };

  return featureMap[apiPath] || 'unknown_api';
}

function safeJson(value) {
  try {
    return JSON.stringify(value ?? {});
  } catch {
    return '{}';
  }
}

function apiRateLimit(req, res, next) {
  const now = Date.now();
  const key = `${getClientIp(req)}:${req.path}`;
  const bucket = rateLimitBuckets.get(key);

  if (!bucket || now > bucket.resetAt) {
    rateLimitBuckets.set(key, {
      count: 1,
      resetAt: now + rateLimitWindowMs
    });
    next();
    return;
  }

  bucket.count += 1;

  if (bucket.count > rateLimitMaxRequests) {
    res.set('Retry-After', String(Math.ceil((bucket.resetAt - now) / 1000)));
    res.status(429).json({ message: 'Too many API requests. Please try again later.' });
    return;
  }

  next();
}

function apiCorsOptions(req, callback) {
  const origin = req.get('origin');

  callback(null, {
    origin: origin && isAllowedRequestOrigin(req, origin) ? origin : false,
    methods: ['GET', 'OPTIONS'],
    optionsSuccessStatus: 204,
    maxAge: 86_400
  });
}

function apiSourceGuard(req, res, next) {
  const origin = req.get('origin');
  const referer = req.get('referer');
  const secFetchSite = req.get('sec-fetch-site')?.toLowerCase();

  if (origin && !isAllowedRequestOrigin(req, origin)) {
    res.status(403).json({ message: 'API request origin is not allowed.' });
    return;
  }

  if (secFetchSite === 'cross-site' && (!origin || !isAllowedRequestOrigin(req, origin))) {
    res.status(403).json({ message: 'Cross-site API requests are not allowed.' });
    return;
  }

  if (referer) {
    const refererOrigin = normalizeOrigin(referer);
    if (!refererOrigin || !isAllowedRequestOrigin(req, refererOrigin)) {
      res.status(403).json({ message: 'API request referrer is not allowed.' });
      return;
    }
  }

  if (requireKnownApiSource && !origin && !referer && !secFetchSite) {
    res.status(403).json({ message: 'API request source could not be verified.' });
    return;
  }

  next();
}

function writeApiAccessLog(entry) {
  if (!accessLogEnabled) return;

  pool.execute(
    `INSERT INTO ${quoteIdentifier(accessLogTableName)} (
      ip_address,
      ip_chain,
      method,
      path,
      feature,
      query_params,
      status_code,
      duration_ms,
      user_agent,
      origin,
      referer
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.ipAddress,
      entry.ipChain || null,
      entry.method,
      entry.path,
      entry.feature,
      entry.queryParams,
      entry.statusCode,
      entry.durationMs,
      entry.userAgent || null,
      entry.origin || null,
      entry.referer || null
    ]
  ).catch((error) => {
    console.warn(`Failed to write API access log: ${error.message}`);
  });
}

function apiAccessLogger(req, res, next) {
  const apiPath = getApiPath(req);

  if (!accessLogEnabled || accessLogExcludedPaths.has(apiPath)) {
    next();
    return;
  }

  const startedAt = Date.now();

  res.on('finish', () => {
    writeApiAccessLog({
      ipAddress: getClientIp(req),
      ipChain: getClientIpChain(req),
      method: req.method,
      path: apiPath,
      feature: getApiFeature(apiPath),
      queryParams: safeJson(req.query),
      statusCode: res.statusCode,
      durationMs: Date.now() - startedAt,
      userAgent: req.get('user-agent'),
      origin: req.get('origin'),
      referer: req.get('referer')
    });
  });

  next();
}

app.use(express.json());
app.use('/api', apiAccessLogger);
app.use('/api', apiSourceGuard);
app.use('/api', cors(apiCorsOptions));
app.use('/api', apiRateLimit);
app.use(express.static(path.join(__dirname, 'public')));

const pool = mysql.createPool(dbConfig);
let schoolNames = [];
let juniorHighNames = [];

function normalizeText(value) {
  if (typeof value !== 'string') return '';
  return value.trim();
}

function normalizeInt(value) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeDate(value) {
  const date = normalizeText(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '';
}

function normalizeTime(value) {
  const time = normalizeText(value);
  if (/^\d{2}:\d{2}$/.test(time)) return `${time}:00`;
  if (/^\d{2}:\d{2}:\d{2}$/.test(time)) return time;
  return '';
}

function normalizePage(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

async function loadSchoolNames() {
  try {
    const [rows] = await pool.query(
      'SELECT DISTINCT school_name AS value FROM admission_score WHERE school_name IS NOT NULL AND school_name <> "" ORDER BY school_name'
    );
    schoolNames = rows.map((row) => row.value).filter(Boolean);
    console.log(`Loaded ${schoolNames.length} school names for suggestions.`);
  } catch (error) {
    schoolNames = [];
    console.warn(`School suggestions are disabled because school names failed to load: ${error.message}`);
  }
}

async function loadJuniorHighNames() {
  try {
    const [rows] = await pool.query(
      'SELECT DISTINCT junior_high_name AS value FROM admission_score WHERE junior_high_name IS NOT NULL AND junior_high_name <> "" ORDER BY junior_high_name'
    );
    juniorHighNames = rows.map((row) => row.value).filter(Boolean);
    console.log(`Loaded ${juniorHighNames.length} junior high names for suggestions.`);
  } catch (error) {
    juniorHighNames = [];
    console.warn(`Junior high suggestions are disabled because junior high names failed to load: ${error.message}`);
  }
}

function getSuggestions(source, query) {
  const keyword = normalizeText(query).toLowerCase();
  if (!keyword) return [];

  const startsWithMatches = [];
  const containsMatches = [];

  for (const name of source) {
    const normalizedName = name.toLowerCase();
    if (normalizedName.startsWith(keyword)) {
      startsWithMatches.push(name);
    } else if (normalizedName.includes(keyword)) {
      containsMatches.push(name);
    }

    if (startsWithMatches.length >= 10) break;
  }

  if (startsWithMatches.length >= 10) {
    return startsWithMatches.slice(0, 10);
  }

  return [...startsWithMatches, ...containsMatches].slice(0, 10);
}

function buildTrendGroupKey(row) {
  return JSON.stringify([
    row.districtName ?? '',
    row.batchType ?? '',
    row.juniorHighName ?? '',
    row.schoolName ?? ''
  ]);
}

function buildCompareRowKey(row) {
  return JSON.stringify([
    row.districtName ?? '',
    row.batchType ?? '',
    row.juniorHighName ?? '',
    row.schoolName ?? '',
    row.score ?? ''
  ]);
}

function shouldIgnoreJuniorHighName(batchType) {
  return ['平行志愿', '名额分配到区'].includes(batchType);
}

function buildWhere(query) {
  const where = [];
  const params = {};

  const keyword = normalizeText(query.keyword);
  const districtName = normalizeText(query.districtName);
  const batchType = normalizeText(query.batchType);
  const schoolName = normalizeText(query.schoolName);
  const juniorHighName = normalizeText(query.juniorHighName);
  const year = normalizeInt(query.year);
  const minScore = query.minScore === '' ? null : Number(query.minScore);
  const maxScore = query.maxScore === '' ? null : Number(query.maxScore);

  if (keyword) {
    where.push(`(
      school_name LIKE :keyword
      OR district_name LIKE :keyword
      OR junior_high_name LIKE :keyword
      OR batch_type LIKE :keyword
    )`);
    params.keyword = `%${keyword}%`;
  }

  if (districtName) {
    where.push('district_name = :districtName');
    params.districtName = districtName;
  }

  if (batchType) {
    where.push('batch_type = :batchType');
    params.batchType = batchType;
  }

  if (schoolName) {
    where.push('school_name LIKE :schoolName');
    params.schoolName = `%${schoolName}%`;
  }

  if (juniorHighName && !shouldIgnoreJuniorHighName(batchType)) {
    where.push('junior_high_name = :juniorHighName');
    params.juniorHighName = juniorHighName;
  }

  if (year) {
    where.push('year = :year');
    params.year = year;
  }

  if (Number.isFinite(minScore)) {
    where.push('score >= :minScore');
    params.minScore = minScore;
  }

  if (Number.isFinite(maxScore)) {
    where.push('score <= :maxScore');
    params.maxScore = maxScore;
  }

  return {
    sql: where.length ? `WHERE ${where.join(' AND ')}` : '',
    params
  };
}

function hasRequiredJuniorHighMapFilters(query) {
  return (
    normalizeText(query.batchType) === '名额分配到校' &&
    normalizeInt(query.year) !== null &&
    normalizeText(query.districtName) !== ''
  );
}

function parseCoordinate(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatScoreSummary(scores) {
  const numericScores = scores.map((score) => Number(score)).filter(Number.isFinite);
  if (!numericScores.length) return '-';

  const minScore = Math.min(...numericScores);
  const maxScore = Math.max(...numericScores);
  const format = (score) => score.toFixed(1);
  return minScore === maxScore ? format(minScore) : `${format(minScore)} - ${format(maxScore)}`;
}

function groupJuniorHighMapRows(rows) {
  const groups = new Map();

  rows.forEach((row) => {
    const juniorHighName = normalizeText(row.juniorHighName);
    if (!juniorHighName) return;

    const key = `${row.districtName || ''}::${juniorHighName}`;
    if (!groups.has(key)) {
      groups.set(key, {
        juniorHighName,
        districtName: row.districtName,
        scores: [],
        admissions: []
      });
    }

    const group = groups.get(key);
    group.scores.push(row.score);
    group.admissions.push({
      schoolName: row.schoolName,
      score: row.score
    });
  });

  return [...groups.values()].map((group) => ({
    juniorHighName: group.juniorHighName,
    districtName: group.districtName,
    scoreSummary: formatScoreSummary(group.scores),
    admissions: group.admissions.sort((a, b) => {
      const scoreDiff = Number(b.score) - Number(a.score);
      if (Number.isFinite(scoreDiff) && scoreDiff !== 0) return scoreDiff;
      return String(a.schoolName || '').localeCompare(String(b.schoolName || ''), 'zh-Hans-CN');
    })
  }));
}

async function readJuniorHighLocationCache(districtName, juniorHighName) {
  try {
    const [rows] = await pool.execute(
      `SELECT
        address,
        longitude,
        latitude,
        baidu_uid AS baiduUid,
        status
      FROM ${quoteIdentifier(juniorHighLocationCacheTableName)}
      WHERE district_name = ? AND junior_high_name = ?
      LIMIT 1`,
      [districtName, juniorHighName]
    );

    return rows[0] || null;
  } catch (error) {
    console.warn(`Junior high location cache read failed: ${error.message}`);
    return null;
  }
}

async function writeJuniorHighLocationCache(districtName, juniorHighName, location) {
  try {
    await pool.execute(
      `INSERT INTO ${quoteIdentifier(juniorHighLocationCacheTableName)} (
        junior_high_name,
        district_name,
        address,
        longitude,
        latitude,
        baidu_uid,
        source,
        status,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())
      ON DUPLICATE KEY UPDATE
        address = VALUES(address),
        longitude = VALUES(longitude),
        latitude = VALUES(latitude),
        baidu_uid = VALUES(baidu_uid),
        source = VALUES(source),
        status = VALUES(status),
        updated_at = NOW()`,
      [
        juniorHighName,
        districtName,
        location.address ?? null,
        location.longitude,
        location.latitude,
        location.baiduUid || null,
        location.source || 'baidu_place_search',
        location.status
      ]
    );
  } catch (error) {
    console.warn(`Junior high location cache write failed: ${error.message}`);
  }
}

async function fetchBaiduJuniorHighLocation(districtName, juniorHighName, address = '') {
  if (!baiduMapServerAk) return null;

  const queryAddress = normalizeText(address);
  const query = queryAddress || `上海市${districtName}${juniorHighName}`;
  const params = new URLSearchParams({
    query,
    region: '上海',
    city_limit: 'true',
    output: 'json',
    ak: baiduMapServerAk
  });

  const response = await fetch(`https://api.map.baidu.com/place/v2/search?${params.toString()}`);
  if (!response.ok) throw new Error(`Baidu place search failed with ${response.status}`);

  const result = await response.json();
  const item = Array.isArray(result.results) ? result.results[0] : null;
  const lng = parseCoordinate(item?.location?.lng);
  const lat = parseCoordinate(item?.location?.lat);

  if (!item || lng === null || lat === null) return null;

  return {
    address: queryAddress || item.address || '',
    longitude: lng,
    latitude: lat,
    baiduUid: item.uid || '',
    source: queryAddress ? 'manual_address_baidu_place_search' : 'baidu_place_search',
    status: 'resolved'
  };
}

async function resolveJuniorHighLocation(districtName, juniorHighName) {
  const cached = await readJuniorHighLocationCache(districtName, juniorHighName);
  const cachedLng = parseCoordinate(cached?.longitude);
  const cachedLat = parseCoordinate(cached?.latitude);
  const cachedAddress = normalizeText(cached?.address);
  const cachedStatus = normalizeText(cached?.status);
  const shouldRefreshFromManualAddress = cachedAddress && !cachedStatus;

  if (!shouldRefreshFromManualAddress && cachedStatus === 'resolved' && cachedLng !== null && cachedLat !== null) {
    return {
      address: cached.address || '',
      longitude: cachedLng,
      latitude: cachedLat,
      baiduUid: cached.baiduUid || '',
      source: 'cache',
      status: 'resolved'
    };
  }

  if (!shouldRefreshFromManualAddress && cachedStatus === 'unresolved') return null;

  if (!baiduMapServerAk) {
    if (cachedLng !== null && cachedLat !== null) {
      return {
        address: cachedAddress,
        longitude: cachedLng,
        latitude: cachedLat,
        baiduUid: cached?.baiduUid || '',
        source: 'cache',
        status: 'resolved'
      };
    }

    return null;
  }

  try {
    const location = await fetchBaiduJuniorHighLocation(
      districtName,
      juniorHighName,
      shouldRefreshFromManualAddress ? cachedAddress : ''
    );
    if (location) {
      await writeJuniorHighLocationCache(districtName, juniorHighName, location);
      return location;
    }

    await writeJuniorHighLocationCache(districtName, juniorHighName, {
      address: cachedAddress,
      longitude: null,
      latitude: null,
      status: 'unresolved'
    });
    return null;
  } catch (error) {
    console.warn(`Junior high location lookup failed for ${juniorHighName}: ${error.message}`);
    return null;
  }
}

function buildAccessLogWhere(query) {
  const where = [];
  const params = {};
  const legacyDate = normalizeDate(query.date);
  const startDate = normalizeDate(query.startDate) || legacyDate;
  const endDate = normalizeDate(query.endDate) || legacyDate;
  const timeFrom = normalizeTime(query.timeFrom);
  const timeTo = normalizeTime(query.timeTo);
  const apiName = normalizeText(query.apiName);

  if (startDate) {
    where.push('accessed_at >= TIMESTAMP(:startDate, :startTime)');
    params.startDate = startDate;
    params.startTime = timeFrom || '00:00:00';
  }

  if (endDate) {
    where.push('accessed_at <= TIMESTAMP(:endDate, :endTime)');
    params.endDate = endDate;
    params.endTime = timeTo || '23:59:59';
  }

  if (!startDate && timeFrom) {
    where.push('TIME(accessed_at) >= :timeFrom');
    params.timeFrom = timeFrom;
  }

  if (!endDate && timeTo) {
    where.push('TIME(accessed_at) <= :timeTo');
    params.timeTo = timeTo;
  }

  if (apiName) {
    where.push('(feature LIKE :apiName OR path LIKE :apiName)');
    params.apiName = `%${apiName}%`;
  }

  return {
    sql: where.length ? `WHERE ${where.join(' AND ')}` : '',
    params
  };
}

function parseLogQueryParams(value) {
  if (value === null || value === undefined || value === '') return {};
  if (typeof value === 'object') return value;

  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

function buildAccessLogDashboard(apiRows, statusRows) {
  const statsByApi = new Map();

  apiRows.forEach((row) => {
    const key = `${row.feature}|${row.path}`;
    statsByApi.set(key, {
      feature: row.feature,
      path: row.path,
      total: row.total,
      uniqueIpCount: row.uniqueIpCount,
      statuses: []
    });
  });

  statusRows.forEach((row) => {
    const key = `${row.feature}|${row.path}`;
    if (!statsByApi.has(key)) {
      statsByApi.set(key, {
        feature: row.feature,
        path: row.path,
        total: 0,
        uniqueIpCount: 0,
        statuses: []
      });
    }

    statsByApi.get(key).statuses.push({
      statusCode: row.statusCode,
      count: row.count
    });
  });

  return [...statsByApi.values()].map((item) => ({
    ...item,
    statuses: item.statuses.sort((a, b) => a.statusCode - b.statusCode)
  }));
}

function getCompareCriteriaList(query) {
  const bracketSeries = [];

  Object.entries(query).forEach(([key, value]) => {
    const match = key.match(/^series\[(\d+)]\[(school|year|districtName|batchType|juniorHighName)]$/);
    if (!match) return;
    const index = Number(match[1]);
    const field = match[2];
    if (!bracketSeries[index]) bracketSeries[index] = {};
    bracketSeries[index][field] = value;
  });

  const series = bracketSeries.length
    ? bracketSeries.filter(Boolean)
    : Array.isArray(query.series)
      ? query.series
      : Object.values(query.series || {});
  const criteriaList = series
    .map((item, index) => ({
      label: `条件 ${index + 1}`,
      schoolName: normalizeText(item?.school),
      year: normalizeInt(item?.year),
      districtName: normalizeText(item?.districtName),
      batchType: normalizeText(item?.batchType),
      juniorHighName: normalizeText(item?.juniorHighName)
    }))
    .filter((criteria) => criteria.schoolName);

  if (criteriaList.length) return criteriaList;

  return ['A', 'B']
    .map((suffix, index) => ({
      ...buildCompareCriteria(query, suffix),
      label: `条件 ${index + 1}`
    }))
    .filter((criteria) => criteria.schoolName);
}

function buildCompareCriteria(query, suffix) {
  return {
    label: suffix === 'A' ? '学校 A' : '学校 B',
    schoolName: normalizeText(query[`school${suffix}`]),
    year: normalizeInt(query[`year${suffix}`]),
    districtName: normalizeText(query[`districtName${suffix}`]),
    batchType: normalizeText(query[`batchType${suffix}`]),
    juniorHighName: normalizeText(query[`juniorHighName${suffix}`])
  };
}

function buildCompareWhere(criteria, suffix) {
  const where = [];
  const params = {};

  if (!criteria.schoolName) {
    return {
      error: `${criteria.label}的高中学校名不能为空。`
    };
  }

  where.push(`school_name LIKE :schoolName${suffix}`);
  params[`schoolName${suffix}`] = `%${criteria.schoolName}%`;

  if (criteria.year) {
    where.push(`year = :year${suffix}`);
    params[`year${suffix}`] = criteria.year;
  }

  if (criteria.districtName) {
    where.push(`district_name = :districtName${suffix}`);
    params[`districtName${suffix}`] = criteria.districtName;
  }

  if (criteria.batchType) {
    where.push(`batch_type = :batchType${suffix}`);
    params[`batchType${suffix}`] = criteria.batchType;
  }

  if (criteria.juniorHighName && !shouldIgnoreJuniorHighName(criteria.batchType)) {
    where.push(`junior_high_name = :juniorHighName${suffix}`);
    params[`juniorHighName${suffix}`] = criteria.juniorHighName;
  }

  return {
    sql: `WHERE ${where.join(' AND ')}`,
    params
  };
}

function findAmbiguousCompareRows(rows, criteria) {
  const rowsByYear = new Map();

  rows.forEach((row) => {
    if (!Number.isFinite(Number(row.year))) return;
    if (!rowsByYear.has(row.year)) rowsByYear.set(row.year, []);
    rowsByYear.get(row.year).push(row);
  });

  for (const [year, yearRows] of rowsByYear.entries()) {
    const uniqueRows = new Set(yearRows.map(buildCompareRowKey));
    if (uniqueRows.size > 1) {
      return {
        year,
        count: uniqueRows.size,
        message: `“${criteria.schoolName}”在 ${year} 年匹配到 ${uniqueRows.size} 条分数线，请继续填写录取区、批次或初中学校后再比较。`
      };
    }
  }

  return null;
}

function normalizeCompareSeries(rows, criteria) {
  const pointsByYear = new Map();

  rows.forEach((row) => {
    if (!Number.isFinite(Number(row.year))) return;
    if (!pointsByYear.has(row.year)) {
      pointsByYear.set(row.year, {
        year: row.year,
        score: row.score === null ? null : Number(row.score),
        districtName: row.districtName,
        batchType: row.batchType,
        juniorHighName: row.juniorHighName,
        schoolName: row.schoolName
      });
    }
  });

  return {
    label: criteria.label,
    querySchoolName: criteria.schoolName,
    displaySchoolName: rows[0]?.schoolName || criteria.schoolName,
    points: [...pointsByYear.values()].sort((a, b) => a.year - b.year)
  };
}

function buildCompareResultRows(seriesList) {
  const pointMaps = seriesList.map((series) => new Map(series.points.map((point) => [point.year, point])));
  const years = [...new Set(seriesList.flatMap((series) => series.points.map((point) => point.year)))].sort((a, b) => a - b);

  return years.map((year) => ({
    year: String(year),
    scores: pointMaps.map((pointMap) => pointMap.get(year)?.score ?? null)
  }));
}

async function loadCompareSeries(criteria, suffix) {
  const built = buildCompareWhere(criteria, suffix);
  if (built.error) {
    return {
      ok: false,
      message: built.error
    };
  }

  const [rows] = await pool.execute(
    `SELECT
      year,
      district_name AS districtName,
      batch_type AS batchType,
      junior_high_name AS juniorHighName,
      school_name AS schoolName,
      CAST(score AS CHAR) AS score
    FROM admission_score
    ${built.sql}
    ORDER BY year ASC, district_name ASC, batch_type ASC, junior_high_name ASC, school_name ASC, score DESC`,
    built.params
  );

  const ambiguity = findAmbiguousCompareRows(rows, criteria);
  if (ambiguity) {
    return {
      ok: false,
      message: ambiguity.message,
      ambiguity
    };
  }

  return {
    ok: true,
    series: normalizeCompareSeries(rows, criteria)
  };
}

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, message: error.message });
  }
});

app.get('/api/filters', async (_req, res, next) => {
  try {
    const [years] = await pool.query(
      'SELECT DISTINCT year AS value FROM admission_score WHERE year IS NOT NULL ORDER BY year DESC'
    );
    const [districts] = await pool.query(
      'SELECT DISTINCT district_name AS value FROM admission_score WHERE district_name IS NOT NULL AND district_name <> "" ORDER BY district_name'
    );
    const [batches] = await pool.query(
      'SELECT DISTINCT batch_type AS value FROM admission_score WHERE batch_type IS NOT NULL AND batch_type <> "" ORDER BY batch_type'
    );

    res.json({
      years: years.map((item) => item.value),
      districts: districts.map((item) => item.value),
      batches: batches.map((item) => item.value)
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/map-config', (_req, res) => {
  res.json({
    baiduMapAk: baiduMapBrowserAk,
    enabled: Boolean(baiduMapBrowserAk)
  });
});

app.get('/api/junior-high-map-points', async (req, res, next) => {
  try {
    if (!hasRequiredJuniorHighMapFilters(req.query)) {
      res.json({
        available: false,
        message: '请选择“名额分配到校”、具体年份和具体录取区后查看初中学校地图。',
        points: [],
        unresolved: []
      });
      return;
    }

    const { sql, params } = buildWhere(req.query);
    const [rows] = await pool.execute(
      `SELECT
        year,
        district_name AS districtName,
        batch_type AS batchType,
        junior_high_name AS juniorHighName,
        school_name AS schoolName,
        CAST(score AS CHAR) AS score
      FROM admission_score
      ${sql}
      AND junior_high_name IS NOT NULL
      AND junior_high_name <> ""
      ORDER BY junior_high_name ASC, score DESC, school_name ASC`,
      params
    );

    const groups = groupJuniorHighMapRows(rows);
    const points = [];
    const unresolved = [];

    for (const group of groups) {
      const location = await resolveJuniorHighLocation(group.districtName, group.juniorHighName);

      if (location) {
        points.push({
          ...group,
          address: location.address,
          longitude: location.longitude,
          latitude: location.latitude,
          locationSource: location.source
        });
      } else {
        unresolved.push({
          juniorHighName: group.juniorHighName,
          districtName: group.districtName,
          scoreSummary: group.scoreSummary
        });
      }
    }

    res.json({
      available: points.length > 0,
      message: points.length
        ? `已定位 ${points.length} 所初中学校。`
        : '当前结果中的初中学校暂未定位，请检查百度地图 AK 或定位缓存表。',
      points,
      unresolved
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/access-logs', async (req, res, next) => {
  try {
    const page = normalizePage(req.query.page, 1);
    const pageSize = Math.min(normalizePage(req.query.pageSize, 20), 100);
    const offset = (page - 1) * pageSize;
    const { sql, params } = buildAccessLogWhere(req.query);

    const [countRows] = await pool.execute(
      `SELECT COUNT(*) AS total FROM ${quoteIdentifier(accessLogTableName)} ${sql}`,
      params
    );

    const [statsRows] = await pool.execute(
      `SELECT COUNT(DISTINCT ip_address) AS uniqueIpCount FROM ${quoteIdentifier(accessLogTableName)} ${sql}`,
      params
    );

    const [apiStatsRows] = await pool.execute(
      `SELECT
        feature,
        path,
        COUNT(*) AS total,
        COUNT(DISTINCT ip_address) AS uniqueIpCount
      FROM ${quoteIdentifier(accessLogTableName)}
      ${sql}
      GROUP BY feature, path
      ORDER BY total DESC, feature ASC, path ASC`,
      params
    );

    const [statusStatsRows] = await pool.execute(
      `SELECT
        feature,
        path,
        status_code AS statusCode,
        COUNT(*) AS count
      FROM ${quoteIdentifier(accessLogTableName)}
      ${sql}
      GROUP BY feature, path, status_code
      ORDER BY feature ASC, path ASC, status_code ASC`,
      params
    );

    const [rows] = await pool.execute(
      `SELECT
        id,
        DATE_FORMAT(accessed_at, '%Y-%m-%d %H:%i:%s') AS accessedAt,
        ip_address AS ipAddress,
        ip_chain AS ipChain,
        method,
        path,
        feature,
        query_params AS queryParams,
        status_code AS statusCode,
        duration_ms AS durationMs,
        user_agent AS userAgent,
        origin,
        referer
      FROM ${quoteIdentifier(accessLogTableName)}
      ${sql}
      ORDER BY accessed_at DESC, id DESC
      LIMIT ${pageSize} OFFSET ${offset}`,
      params
    );

    res.json({
      page,
      pageSize,
      total: countRows[0].total,
      uniqueIpCount: statsRows[0].uniqueIpCount,
      dashboard: buildAccessLogDashboard(apiStatsRows, statusStatsRows),
      data: rows.map((row) => ({
        ...row,
        queryParams: parseLogQueryParams(row.queryParams)
      }))
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/school-suggestions', (req, res) => {
  res.json({
    suggestions: getSuggestions(schoolNames, req.query.q)
  });
});

app.get('/api/junior-high-suggestions', (req, res) => {
  res.json({
    suggestions: getSuggestions(juniorHighNames, req.query.q)
  });
});

app.get('/api/scores', async (req, res, next) => {
  try {
    const page = normalizePage(req.query.page, 1);
    const pageSize = Math.min(normalizePage(req.query.pageSize, 20), 100);
    const offset = (page - 1) * pageSize;
    const { sql, params } = buildWhere(req.query);

    const [countRows] = await pool.execute(
      `SELECT COUNT(*) AS total FROM admission_score ${sql}`,
      params
    );

    const [rows] = await pool.execute(
      `SELECT
        id,
        year,
        district_name AS districtName,
        batch_type AS batchType,
        junior_high_name AS juniorHighName,
        school_name AS schoolName,
        CAST(score AS CHAR) AS score
      FROM admission_score
      ${sql}
      ORDER BY year DESC, batch_type ASC, score DESC, district_name ASC, school_name ASC
      LIMIT ${pageSize} OFFSET ${offset}`,
      params
    );

    res.json({
      page,
      pageSize,
      total: countRows[0].total,
      data: rows
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/trend', async (req, res, next) => {
  try {
    const { sql, params } = buildWhere(req.query);
    const [rows] = await pool.execute(
      `SELECT
        year,
        district_name AS districtName,
        batch_type AS batchType,
        junior_high_name AS juniorHighName,
        school_name AS schoolName,
        CAST(score AS CHAR) AS score
      FROM admission_score
      ${sql}
      ORDER BY year ASC`,
      params
    );

    const groups = new Map();
    rows.forEach((row) => {
      const key = buildTrendGroupKey(row);

      if (!groups.has(key)) {
        groups.set(key, {
          districtName: row.districtName,
          batchType: row.batchType,
          juniorHighName: row.juniorHighName,
          schoolName: row.schoolName,
          points: []
        });
      }

      groups.get(key).points.push({
        year: row.year,
        score: row.score === null ? null : Number(row.score)
      });
    });

    if (rows.length === 0) {
      res.json({
        available: false,
        groupCount: groups.size,
        message: '当前条件下没有可绘制趋势图的数据。'
      });
      return;
    }

    if (groups.size !== 1) {
      res.json({
        available: false,
        groupCount: groups.size,
        message: '当前查询结果中除年份和分数线外仍包含多组不同字段，请继续收窄查询条件后查看趋势图。'
      });
      return;
    }

    const group = [...groups.values()][0];
    const chartPoints = group.points.filter(
      (point) => Number.isFinite(Number(point.year)) && Number.isFinite(point.score)
    );
    const years = new Set(chartPoints.map((point) => point.year));

    if (years.size < 2) {
      res.json({
        available: false,
        groupCount: groups.size,
        message: '当前查询结果至少需要包含两个年份且分数线不能为空，才能绘制分数趋势图。'
      });
      return;
    }

    const pointsByYear = new Map();
    chartPoints.forEach((point) => {
      const existing = pointsByYear.get(point.year);
      if (!existing || point.score > existing.score) {
        pointsByYear.set(point.year, point);
      }
    });

    res.json({
      available: true,
      series: {
        districtName: group.districtName,
        batchType: group.batchType,
        juniorHighName: group.juniorHighName,
        schoolName: group.schoolName,
        points: [...pointsByYear.values()].sort((a, b) => a.year - b.year)
      }
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/compare', async (req, res, next) => {
  try {
    const criteriaList = getCompareCriteriaList(req.query);

    if (criteriaList.length < 2) {
      res.status(400).json({
        available: false,
        messages: ['请至少填写两组高中学校名。']
      });
      return;
    }

    const results = await Promise.all(criteriaList.map((criteria, index) => loadCompareSeries(criteria, `series${index}`)));
    const failedResults = results.filter((result) => !result.ok);

    if (failedResults.length) {
      res.status(400).json({
        available: false,
        messages: failedResults.map((result) => result.message)
      });
      return;
    }

    const series = results.map((result) => result.series);

    res.json({
      available: true,
      series,
      rows: buildCompareResultRows(series)
    });
  } catch (error) {
    next(error);
  }
});

app.use((error, _req, res, _next) => {
  console.error(error);
  if (error.message === 'Not allowed by CORS') {
    res.status(403).json({
      message: 'API request origin is not allowed.'
    });
    return;
  }

  res.status(500).json({
    message: '服务器暂时无法完成查询，请检查数据库连接或稍后再试。'
  });
});

app.listen(port, host, () => {
  console.log(`Admission score query site is running at http://${host}:${port}`);
  console.log(`MySQL target: ${dbConfig.user}@${dbConfig.host}:${dbConfig.port}/${dbConfig.database || '(missing DB_NAME)'}`);
  console.log(
    accessLogEnabled
      ? `API access logging is enabled. Writing to ${accessLogTableName}.`
      : 'API access logging is disabled.'
  );
  loadSchoolNames();
  loadJuniorHighNames();
});
