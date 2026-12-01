const DEFAULT_SETTINGS = {
  minImages: 2,
  qualityMode: 'original', // 'original' | 'cdn_jpeg' | 'cdn_auto'
  filenameTemplate: 'bsky/{handle}_{rkey}_{index}',
};

const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

const MAX_PDS_CACHE_ENTRIES = 200;
const HEAD_TIMEOUT_MS = 6000;
const RESOLVE_CONCURRENCY = 4;

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    const existing = await chrome.storage.local.get(['settings', 'stats']);
    if (!existing.settings) {
      await chrome.storage.local.set({ settings: DEFAULT_SETTINGS });
    }
    if (!existing.stats) {
      await chrome.storage.local.set({
        stats: { totalDownloaded: 0, totalPosts: 0, lastDownloadAt: null },
      });
    }
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'DOWNLOAD_POST_IMAGES') {
    (async () => {
      try {
        const result = await handleDownloadPostImages(message.payload);
        sendResponse(result);
      } catch (err) {
        console.error('[bskdown] Download failed:', err);
        sendResponse({
          ok: false,
          error: err?.message || 'ダウンロード中にエラーが発生しました',
        });
      }
    })();
    return true;
  }

  if (message?.type === 'GET_SETTINGS') {
    (async () => {
      const settings = await getSettings();
      sendResponse({ ok: true, settings });
    })();
    return true;
  }
});

async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

function sanitizeSegment(value, fallback = 'unknown') {
  const cleaned = String(value || '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
}

function extFromContentType(contentType) {
  if (!contentType) return null;
  const mime = contentType.split(';')[0].trim().toLowerCase();
  return MIME_TO_EXT[mime] || null;
}

function extFromUrlHint(url) {
  if (!url) return 'jpg';
  const match = url.match(/@(jpeg|jpg|png|webp|gif|avif)(?:$|[?#])/i);
  if (match) {
    const raw = match[1].toLowerCase();
    return raw === 'jpeg' ? 'jpg' : raw;
  }
  const pathMatch = url.match(/\.(jpe?g|png|webp|gif|avif)(?:$|[?#])/i);
  if (pathMatch) {
    const raw = pathMatch[1].toLowerCase();
    return raw === 'jpeg' ? 'jpg' : raw;
  }
  return 'jpg';
}

async function resolvePdsEndpoint(did) {
  if (!did) return 'https://bsky.social';

  const { pdsCache = {} } = await chrome.storage.session.get('pdsCache');
  if (pdsCache[did]) {
    return pdsCache[did];
  }

  let endpoint = 'https://bsky.social';
  try {
    let didDocUrl = null;
    if (did.startsWith('did:plc:')) {
      didDocUrl = `https://plc.directory/${encodeURIComponent(did)}`;
    } else if (did.startsWith('did:web:')) {
      const domain = did.slice('did:web:'.length).split(':')[0];
      if (domain) {
        didDocUrl = `https://${domain}/.well-known/did.json`;
      }
    }

    if (didDocUrl) {
      const res = await fetch(didDocUrl, {
        signal: AbortSignal.timeout(HEAD_TIMEOUT_MS),
      });
      if (res.ok) {
        const doc = await res.json();
        const pdsService = Array.isArray(doc?.service)
          ? doc.service.find(
              (s) =>
                s?.type === 'AtprotoPersonalDataServer' ||
                s?.id === '#atproto_pds'
            )
          : null;
        if (
          pdsService?.serviceEndpoint &&
          typeof pdsService.serviceEndpoint === 'string' &&
          pdsService.serviceEndpoint.startsWith('https://')
        ) {
          endpoint = pdsService.serviceEndpoint.replace(/\/+$/, '');
        }
      }
    }
  } catch (err) {
    console.warn('[bskdown] PDS lookup fallback to bsky.social:', err?.message);
  }

  const keys = Object.keys(pdsCache);
  const nextCache =
    keys.length >= MAX_PDS_CACHE_ENTRIES ? {} : { ...pdsCache };
  nextCache[did] = endpoint;
  await chrome.storage.session.set({ pdsCache: nextCache });

  return endpoint;
}

async function probeImageHead(url) {
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: AbortSignal.timeout(HEAD_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.toLowerCase().startsWith('image/')) return null;
    const ext = extFromContentType(contentType);
    return { ok: true, ext: ext || extFromUrlHint(url) };
  } catch {
    return null;
  }
}

async function resolveBestImageSource(item, qualityMode) {
  const { url, did, cid } = item;
  const cdnBase =
    did && cid
      ? `https://cdn.bsky.app/img/feed_fullsize/plain/${encodeURIComponent(did)}/${encodeURIComponent(cid)}`
      : null;

  if (qualityMode === 'cdn_jpeg') {
    const targetUrl = cdnBase ? `${cdnBase}@jpeg` : url;
    return { url: targetUrl, ext: 'jpg' };
  }

  if (qualityMode === 'cdn_auto') {
    const targetUrl = cdnBase || url;
    const head = await probeImageHead(targetUrl);
    return {
      url: targetUrl,
      ext: head?.ext || extFromUrlHint(targetUrl),
    };
  }

  // 'original': try PDS getBlob first for full un-recompressed original upload
  if (did && cid) {
    const pdsEndpoint = await resolvePdsEndpoint(did);
    const blobUrl = `${pdsEndpoint}/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(did)}&cid=${encodeURIComponent(cid)}`;
    const blobHead = await probeImageHead(blobUrl);
    if (blobHead?.ok) {
      return { url: blobUrl, ext: blobHead.ext };
    }
  }

  // Fallback to CDN feed_fullsize
  const fallbackUrl = cdnBase ? `${cdnBase}@jpeg` : url;
  const cdnHead = await probeImageHead(fallbackUrl);
  return {
    url: fallbackUrl,
    ext: cdnHead?.ext || extFromUrlHint(fallbackUrl),
  };
}

function buildFilename(template, { handle, rkey, index, total, ext }) {
  const safeHandle = sanitizeSegment(handle, 'bluesky');
  const safeRkey = sanitizeSegment(rkey, 'post');
  const padLen = Math.max(2, String(total).length);
  const paddedIndex = String(index + 1).padStart(padLen, '0');
  const safeExt = sanitizeSegment(ext, 'jpg');

  const rawPath = (template || DEFAULT_SETTINGS.filenameTemplate)
    .replace(/\{handle\}/g, safeHandle)
    .replace(/\{rkey\}/g, safeRkey)
    .replace(/\{index\}/g, paddedIndex);

  const normalizedSegments = rawPath
    .split('/')
    .map((seg) => sanitizeSegment(seg, ''))
    .filter(Boolean);

  if (normalizedSegments.length === 0) {
    return `bsky/${safeHandle}_${safeRkey}_${paddedIndex}.${safeExt}`;
  }

  return `${normalizedSegments.join('/')}.${safeExt}`;
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function runNext() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const runners = Array.from(
    { length: Math.min(concurrency, items.length) },
    () => runNext()
  );
  await Promise.all(runners);
  return results;
}

async function handleDownloadPostImages(payload) {
  const images = Array.isArray(payload?.images) ? payload.images : [];
  if (images.length === 0) {
    return { ok: false, error: '保存できる画像が見つかりませんでした' };
  }

  const settings = await getSettings();
  const handle = payload?.handle || 'bluesky';
  const rkey = payload?.rkey || `post_${Date.now()}`;

  const resolved = await mapWithConcurrency(
    images,
    RESOLVE_CONCURRENCY,
    async (item) => resolveBestImageSource(item, settings.qualityMode)
  );

  let downloaded = 0;
  let failed = 0;
  const errors = [];

  for (let i = 0; i < resolved.length; i += 1) {
    const target = resolved[i];
    const filename = buildFilename(settings.filenameTemplate, {
      handle,
      rkey,
      index: i,
      total: resolved.length,
      ext: target.ext,
    });

    try {
      await chrome.downloads.download({
        url: target.url,
        filename,
        conflictAction: 'uniquify',
        saveAs: false,
      });
      downloaded += 1;
    } catch (err) {
      failed += 1;
      errors.push(err?.message || 'download error');
      console.error(`[bskdown] Failed downloading ${target.url}:`, err);
    }
  }

  if (downloaded > 0) {
    const { stats = {} } = await chrome.storage.local.get('stats');
    await chrome.storage.local.set({
      stats: {
        totalDownloaded: (stats.totalDownloaded || 0) + downloaded,
        totalPosts: (stats.totalPosts || 0) + 1,
        lastDownloadAt: new Date().toISOString(),
      },
    });
  }

  return {
    ok: failed === 0 && downloaded > 0,
    partial: downloaded > 0 && failed > 0,
    total: images.length,
    downloaded,
    failed,
    errors,
  };
}
