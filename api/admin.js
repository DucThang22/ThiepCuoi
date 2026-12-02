/**
 * API cho trang admin.html — bắt buộc gửi mật khẩu qua header "x-admin-key"
 * (đặt trong biến môi trường ADMIN_PASSWORD trên Vercel).
 *
 * GET  /api/admin                 -> toàn bộ lời chúc, RSVP, nhật ký tương tác, bộ đếm của 2 bên
 * POST /api/admin { action, side, id }
 *      action = "delete_wish" | "delete_rsvp"  -> xoá 1 lời chúc / 1 RSVP (spam, thử nghiệm)
 */
import {
  cleanId, cleanSide, clientIp, handleError, hashToObject, json, LIMITS, parseList, preflight,
  readBody, redis, SIDES,
} from './_lib.js';

export const config = { runtime: 'edge' };

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Kiểm tra mật khẩu; sai quá 10 lần / 15 phút từ 1 IP thì khoá tạm. */
async function authorize(request) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) return json({ ok: false, error: 'no_password', message: 'Chưa đặt biến ADMIN_PASSWORD trên Vercel' }, 503);

  const failKey = `tc:adminfail:${clientIp(request)}`;
  const [fails] = await redis([['GET', failKey]]);
  if (Number(fails) >= 10) return json({ ok: false, error: 'locked' }, 429);

  const given = request.headers.get('x-admin-key') || '';
  if (!safeEqual(given, expected)) {
    await redis([['INCR', failKey], ['EXPIRE', failKey, '900']]);
    return json({ ok: false, error: 'unauthorized' }, 401);
  }
  return null;
}

async function removeById(listKey, id) {
  const [items] = await redis([['LRANGE', listKey, '0', '-1']]);
  const raw = (items || []).find((s) => {
    try { return JSON.parse(s).id === id; } catch (e) { return false; }
  });
  if (!raw) return false;
  await redis([['LREM', listKey, '1', raw]]);
  return true;
}

export default async function handler(request) {
  if (request.method === 'OPTIONS') return preflight();

  try {
    const denied = await authorize(request);
    if (denied) return denied;

    if (request.method === 'GET') {
      const commands = [];
      for (const side of SIDES) {
        commands.push(
          ['LRANGE', `tc:wishes:${side}`, '0', '-1'],
          ['LRANGE', `tc:rsvp:${side}`, '0', '-1'],
          ['LRANGE', `tc:events:${side}`, '0', String(LIMITS.eventsKept - 1)],
          ['HGETALL', `tc:count:${side}`],
        );
      }
      const results = await redis(commands);
      const data = {};
      SIDES.forEach((side, i) => {
        const [w, r, e, c] = results.slice(i * 4, i * 4 + 4);
        data[side] = { wishes: parseList(w), rsvp: parseList(r), events: parseList(e), counts: hashToObject(c) };
      });
      return json({ ok: true, now: Date.now(), data });
    }

    if (request.method === 'POST') {
      const body = await readBody(request);
      const side = body && cleanSide(body.side);
      const id = body && cleanId(body.id);
      if (!side || !id) return json({ ok: false, error: 'invalid' }, 400);

      if (body.action === 'delete_wish') {
        const removed = await removeById(`tc:wishes:${side}`, id);
        if (removed) await redis([['HINCRBY', `tc:count:${side}`, 'wishes', '-1']]);
        return json({ ok: true, removed });
      }
      if (body.action === 'delete_rsvp') {
        return json({ ok: true, removed: await removeById(`tc:rsvp:${side}`, id) });
      }
      return json({ ok: false, error: 'action' }, 400);
    }

    return json({ ok: false, error: 'method' }, 405);
  } catch (err) {
    return handleError(err);
  }
}
