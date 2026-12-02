/**
 * POST /api/wish   body: { side, name, text, cid, vid, moi, src, ts? }
 * Lưu 1 lời chúc vào đúng bên (nhà trai / nhà gái). "cid" là mã do máy khách tạo
 * để gửi lại nhiều lần (mạng chập chờn) cũng không bị trùng.
 */
import {
  acceptClientTime, cleanId, cleanSide, cleanText, handleError, json, LIMITS, newId,
  preflight, rateLimited, readBody, redis,
} from './_lib.js';

export const config = { runtime: 'edge' };

export default async function handler(request) {
  if (request.method === 'OPTIONS') return preflight();
  if (request.method !== 'POST') return json({ ok: false, error: 'method' }, 405);

  const body = await readBody(request);
  if (!body) return json({ ok: false, error: 'body' }, 400);

  const side = cleanSide(body.side);
  const name = cleanText(body.name, 60);
  const text = cleanText(body.text, 600, true);
  if (!side || !name || !text) return json({ ok: false, error: 'invalid' }, 400);

  try {
    if (await rateLimited(request, 'wish', 20)) return json({ ok: false, error: 'rate_limited' }, 429);

    const cid = cleanId(body.cid) || newId();
    const [isNew] = await redis([['SADD', `tc:wishcid:${side}`, cid]]);

    const wish = {
      id: cid,
      name,
      text,
      ts: acceptClientTime(body.ts),
      vid: cleanId(body.vid),
      moi: cleanText(body.moi, 60),
      src: body.src === 'rsvp' ? 'rsvp' : 'guestbook',
    };

    if (Number(isNew) === 1) {
      await redis([
        ['LPUSH', `tc:wishes:${side}`, JSON.stringify(wish)],
        ['LTRIM', `tc:wishes:${side}`, '0', String(LIMITS.wishesKept - 1)],
        ['HINCRBY', `tc:count:${side}`, 'wishes', '1'],
      ]);
    }

    return json({ ok: true, wish: { id: wish.id, name: wish.name, text: wish.text, ts: wish.ts } });
  } catch (err) {
    return handleError(err);
  }
}
