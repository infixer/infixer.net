import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import {
  EDGE_TTL_SECONDS,
  edgeCache,
  mediaCacheKey,
} from '../../lib/diary/media-cache';

// ブラウザには 1 年キャッシュさせる。キーには一意な ID が入るので中身は変わらない
const BROWSER_CACHE_CONTROL = 'public, max-age=31536000, immutable';

const notModified = (request: Request, response: Response) => {
  const etag = response.headers.get('ETag');
  if (!etag || request.headers.get('If-None-Match') !== etag) return null;
  return new Response(null, { status: 304, headers: response.headers });
};

// 日記の添付画像を配信する。エッジキャッシュにあればそれを返し、なければ R2 から読む
export const GET: APIRoute = async ({ params, request, url, locals }) => {
  const key = params.key ?? '';
  if (!/^diary\/[\w/-]+\.(webp|jpe?g|png|gif)$/.test(key)) {
    return new Response('Not Found', { status: 404 });
  }

  const cache = edgeCache();
  const cacheKey = mediaCacheKey(url.origin, key);

  const cached = await cache?.match(cacheKey);
  if (cached) {
    const headers = new Headers(cached.headers);
    headers.set('Cache-Control', BROWSER_CACHE_CONTROL);
    const response = new Response(cached.body, { headers });
    return notModified(request, response) ?? response;
  }

  const object = await env.DIARY_MEDIA.get(key);
  if (!object) return new Response('Not Found', { status: 404 });

  const headers = new Headers({
    'Content-Type':
      object.httpMetadata?.contentType ?? 'application/octet-stream',
    'Cache-Control': BROWSER_CACHE_CONTROL,
    ETag: object.httpEtag,
  });
  const response = new Response(object.body, { headers });

  if (cache) {
    // エッジにはブラウザより短い期間だけ置く（media-cache.ts 参照）
    const edgeHeaders = new Headers(headers);
    edgeHeaders.set('Cache-Control', `public, max-age=${EDGE_TTL_SECONDS}`);
    const put = cache.put(
      cacheKey,
      new Response(response.clone().body, { headers: edgeHeaders }),
    );
    const cfContext = (
      locals as { cfContext?: { waitUntil(promise: Promise<unknown>): void } }
    ).cfContext;
    if (cfContext) cfContext.waitUntil(put.catch(() => {}));
    else await put.catch(() => {});
  }

  return notModified(request, response) ?? response;
};
