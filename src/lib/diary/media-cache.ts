/**
 * 日記の添付画像を Cloudflare のエッジ（Cache API）にキャッシュする。
 *
 * Worker が返すレスポンスは Cache-Control を付けてもエッジにはキャッシュされないため、
 * 何もしないと閲覧のたびに R2 の読み取り（Class B 操作）が発生する。
 * Cache API に入れておけば、同じデータセンターからの 2 回目以降は R2 を読まずに返せる。
 *
 * Cache API はデータセンターごとのキャッシュで、削除も実行したデータセンターにしか効かない。
 * 削除した画像が他の地域に残り続けないよう、エッジ側の保持期間は短めにしている。
 */

/** エッジに置いておく期間（秒）。ブラウザ側は immutable で 1 年キャッシュさせる */
export const EDGE_TTL_SECONDS = 60 * 60 * 24;

/** Workers の Cache API のうち、使うものだけの型 */
interface EdgeCache {
  match(key: string): Promise<Response | undefined>;
  put(key: string, response: Response): Promise<void>;
  delete(key: string): Promise<boolean>;
}

/** caches.default を返す。Cache API がない環境（テストなど）では undefined */
export const edgeCache = (): EdgeCache | undefined =>
  (globalThis as { caches?: { default?: EdgeCache } }).caches?.default;

/** キャッシュのキー。クエリ文字列を付けて R2 を読ませることができないよう、パスだけで作る */
export const mediaCacheKey = (origin: string, key: string) =>
  `${origin}/media/${key}`;

/** R2 から消した画像を、このデータセンターのエッジキャッシュからも消す */
export const purgeMediaCache = async (origin: string, keys: string[]) => {
  const cache = edgeCache();
  if (!cache) return;
  await Promise.all(
    keys.map((key) =>
      cache.delete(mediaCacheKey(origin, key)).catch(() => false),
    ),
  );
};
