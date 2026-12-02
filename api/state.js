/**
 * GET /api/state?side=nha-trai|nha-gai
 * Trả về lời chúc thật của khách (chỉ của đúng bên đó) và các bộ đếm tim hiển thị trên thiệp.
 * Không trả về thông tin nhận dạng khách (mã máy, tên link mời...).
 */
import {
  cleanSide, handleError, hashToObject, json, LIMITS, parseList, preflight, redis,
} from './_lib.js';

export const config = { runtime: 'edge' };

export default async function handler(request) {
  if (request.method === 'OPTIONS') return preflight();
  if (request.method !== 'GET') return json({ ok: false, error: 'method' }, 405);

  const side = cleanSide(new URL(request.url).searchParams.get('side'));
  if (!side) return json({ ok: false, error: 'side' }, 400);

  try {
    const [wishesRaw, countsRaw] = await redis([
      ['LRANGE', `tc:wishes:${side}`, '0', String(LIMITS.wishesPublic - 1)],
      ['HGETALL', `tc:count:${side}`],
    ]);
    const counts = hashToObject(countsRaw);
    const wishes = parseList(wishesRaw).map((w) => ({ id: w.id, name: w.name, text: w.text, ts: w.ts }));
    return json({
      ok: true,
      wishes,
      counts: {
        likes: counts.likes || 0,
        heart_groom: counts.heart_groom || 0,
        heart_bride: counts.heart_bride || 0,
      },
    });
  } catch (err) {
    return handleError(err);
  }
}
