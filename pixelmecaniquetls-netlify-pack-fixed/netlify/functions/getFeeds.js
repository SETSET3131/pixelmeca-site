/**
 * Netlify Function: getFeeds (repaired + caching + debug)
 * - Reads feeds.json colocated with the function (to avoid path issues)
 * - Caches aggregated items in-memory for CACHE_TTL_MS (default 5min)
 * - Robust per-feed error handling (continues on failures)
 * - Debug mode: /api/getFeeds?debug=1 returns errors + feed diagnostics
 *
 * Requirements: Node >= 18, rss-parser@3 (see package.json)
 */
import Parser from 'rss-parser';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// IMPORTANT: read feeds.json from the SAME directory as this function
const FEEDS_PATH = resolve(__dirname, 'feeds.json');

const FEED_TIMEOUT_MS = parseInt(process.env.FEED_TIMEOUT_MS || '8000', 10);
const CACHE_TTL_MS   = parseInt(process.env.CACHE_TTL_MS || '300000', 10); // 5 minutes

// In-memory cache (survives warm function invocations on same instance)
let CACHE = { ts: 0, key: '', data: null, debug: null };

const parser = new Parser({
  timeout: FEED_TIMEOUT_MS,
  headers: {
    'User-Agent': 'PixelMecaniqueNewsBot/1.0 (+https://pixelmecaniquetls.netlify.app/)',
    'Accept': 'application/rss+xml, application/atom+xml;q=0.9, application/xml;q=0.8, text/xml;q=0.8, */*;q=0.5'
  }
});

function pickImage(entry) {
  if (entry.enclosure?.url) return entry.enclosure.url;
  if (entry['media:content']?.$?.url) return entry['media:content'].$.url;
  if (entry['media:thumbnail']?.$?.url) return entry['media:thumbnail'].$.url;
  const html = entry['content:encoded'] || entry.content || entry.summary || '';
  const m = /<img[^>]+src=["']([^"']+)["']/i.exec(html);
  return m ? m[1] : null;
}

function normalizeItem(item, source) {
  const date = item.isoDate || item.pubDate || item.published || item.updated || null;
  return {
    id: item.guid || item.id || (item.link ?? null),
    title: (item.title || '').trim(),
    link: item.link || null,
    date,
    source,
    summary: (item.contentSnippet || '').trim(),
    image: pickImage(item)
  };
}

function parseQuery(rawUrl, rawQuery){
  const u = rawUrl ? new URL(rawUrl) : new URL('https://dummy'+(rawQuery ? ('?'+rawQuery) : ''));
  const p = u.searchParams;
  return {
    limit: Math.min(parseInt(p.get('limit') || '40', 10), 100),
    page: Math.max(parseInt(p.get('page') || '1', 10), 1),
    source: p.get('source') || null,
    tag: p.get('tag') || null,
    q: p.get('q') || null,
    debug: p.get('debug') === '1'
  };
}

function cacheKey(opts){
  return JSON.stringify({ // cache per filters (except page)
    limit: opts.limit,
    source: opts.source, tag: opts.tag, q: opts.q
  });
}

export async function handler(event) {
  const opts = parseQuery(event.rawUrl, event.rawQuery);
  const key = cacheKey(opts);
  const now = Date.now();

  // Serve from cache if valid
  if (CACHE.data && CACHE.key === key && (now - CACHE.ts) < CACHE_TTL_MS) {
    const total = CACHE.data.length;
    const pageCount = Math.max(Math.ceil(total / opts.limit), 1);
    const start = (opts.page - 1) * opts.limit;
    const pageItems = CACHE.data.slice(start, start + opts.limit);
    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=60'
      },
      body: JSON.stringify({
        ok: true, cached: true, total, page: opts.page, pageCount, limit: opts.limit,
        items: pageItems,
        ...(opts.debug ? { debug: CACHE.debug } : {})
      })
    };
  }

  const debugInfo = { feedsTried: [], errors: [] };

  try {
    // Load feeds.json colocated with function
    const raw = await readFile(FEEDS_PATH, 'utf-8');
    let FEEDS = JSON.parse(raw);

    if (opts.source) FEEDS = FEEDS.filter(f => (f.source || '').toLowerCase() == opts.source.toLowerCase());
    if (opts.tag) FEEDS = FEEDS.filter(f => (f.tags || []).map(t => String(t).toLowerCase()).includes(opts.tag.toLowerCase()));

    const perFeedCap = Math.max(5, Math.ceil(opts.limit * 1.5 / Math.max(FEEDS.length, 1)));

    const results = await Promise.all(FEEDS.map(async (f) => {
      const info = { source: f.source, url: f.url, ok: false, count: 0, error: null };
      try {
        const parsed = await parser.parseURL(f.url);
        const items = (parsed.items || []).slice(0, perFeedCap).map(it => normalizeItem(it, f.source));
        info.ok = true; info.count = items.length;
        debugInfo.feedsTried.push(info);
        return items;
      } catch (e) {
        info.error = e?.message || String(e);
        debugInfo.feedsTried.push(info);
        debugInfo.errors.push({ source: f.source, error: info.error });
        return [];
      }
    }));

    let items = results.flat();

    if (opts.q) {
      const ql = opts.q.toLowerCase();
      items = items.filter(it =>
        (it.title && it.title.toLowerCase().includes(ql)) ||
        (it.summary && it.summary.toLowerCase().includes(ql)) ||
        (it.source && it.source.toLowerCase().includes(ql))
      );
    }

    items.sort((a,b) => (Date.parse(b.date || 0) - Date.parse(a.date || 0)));

    // Update cache with full aggregated (un-paginated) list
    CACHE = { ts: now, key, data: items, debug: debugInfo };

    const total = items.length;
    const pageCount = Math.max(Math.ceil(total / opts.limit), 1);
    const start = (opts.page - 1) * opts.limit;
    const pageItems = items.slice(start, start + opts.limit);

    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=60'
      },
      body: JSON.stringify({
        ok: true, cached: false, total, page: opts.page, pageCount, limit: opts.limit,
        items: pageItems,
        ...(opts.debug ? { debug: debugInfo } : {})
      })
    };
  } catch (e) {
    console.error(e);
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ ok:false, error: e.message || String(e), debug: debugInfo })
    };
  }
}