/**
 * POST /api/rsvp   body: { side, name, phone, attendance, guests, note, cid, vid, moi, ts? }
 * Lưu xác nhận tham dự. Chỉ trang admin (có mật khẩu) mới đọc được.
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
  if (!side || !name) return json({ ok: false, error: 'invalid' }, 400);

  try {
    if (await rateLimited(request, 'rsvp', 20)) return json({ ok: false, error: 'rate_limited' }, 429);

    const cid = cleanId(body.cid) || newId();
    const [isNew] = await redis([['SADD', `tc:rsvpcid:${side}`, cid]]);
    if (Number(isNew) !== 1) return json({ ok: true, duplicate: true });

    const attending = body.attendance === 'yes';
    const guests = attending ? Math.min(Math.max(parseInt(body.guests, 10) || 1, 1), 20) : 0;
    const entry = {
      id: cid,
      name,
      phone: cleanText(body.phone, 20),
      attending,
      guests,
      note: cleanText(body.note, 600, true),
      ts: acceptClientTime(body.ts),
      vid: cleanId(body.vid),
      moi: cleanText(body.moi, 60),
    };

    await redis([
      ['LPUSH', `tc:rsvp:${side}`, JSON.stringify(entry)],
      ['LTRIM', `tc:rsvp:${side}`, '0', String(LIMITS.rsvpKept - 1)],
    ]);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
}
