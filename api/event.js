/**
 * POST /api/event   body: { side, vid, name, moi, events: [{ type, detail?, n? }] }
 * Ghi nhận tương tác của khách: mở thiệp, thả tim, bắn tim, mở hộp quà, sao chép STK, xem QR.
 * Máy khách gom nhiều lần bấm thành 1 lần gửi nên mỗi sự kiện có thể kèm số lần "n".
 */
import {
  cleanId, cleanSide, cleanText, handleError, json, LIMITS, preflight, rateLimited, readBody, redis,
} from './_lib.js';

export const config = { runtime: 'edge' };

const OWNER = new Set(['groom', 'bride']);

/** type -> trường bộ đếm tương ứng (null = không hợp lệ) */
function counterField(type, detail) {
  switch (type) {
    case 'visit': return 'visits';
    case 'like': return 'likes';
    case 'burst': return 'bursts';
    case 'gift_open': return 'gift_open';
    case 'heart':
    case 'unheart': return OWNER.has(detail) ? `heart_${detail}` : null;
    case 'copy_stk': return OWNER.has(detail) ? `copy_${detail}` : null;
    case 'qr_view': return OWNER.has(detail) ? `qr_${detail}` : null;
    default: return null;
  }
}

export default async function handler(request) {
  if (request.method === 'OPTIONS') return preflight();
  if (request.method !== 'POST') return json({ ok: false, error: 'method' }, 405);

  const body = await readBody(request);
  const side = body && cleanSide(body.side);
  if (!side || !Array.isArray(body.events)) return json({ ok: false, error: 'invalid' }, 400);

  // Gom các sự kiện giống nhau trong cùng 1 lần gửi
  const grouped = new Map();
  for (const ev of body.events.slice(0, 100)) {
    if (!ev) continue;
    const type = String(ev.type || '');
    const detail = OWNER.has(ev.detail) ? ev.detail : '';
    const field = counterField(type, detail);
    if (!field) continue;
    const n = Math.min(Math.max(parseInt(ev.n, 10) || 1, 1), 50);
    const key = `${type}|${detail}`;
    const cur = grouped.get(key) || { type, detail, field, n: 0 };
    cur.n += n;
    grouped.set(key, cur);
  }
  if (!grouped.size) return json({ ok: true });

  try {
    if (await rateLimited(request, 'event', 120)) return json({ ok: false, error: 'rate_limited' }, 429);

    const who = {
      vid: cleanId(body.vid),
      name: cleanText(body.name, 60),
      moi: cleanText(body.moi, 60),
    };
    const ts = Date.now();
    const commands = [];
    for (const g of grouped.values()) {
      const n = Math.min(g.n, 200);
      commands.push(['HINCRBY', `tc:count:${side}`, g.field, String(g.type === 'unheart' ? -n : n)]);
      if (g.type !== 'unheart') {
        commands.push(['LPUSH', `tc:events:${side}`, JSON.stringify({ ts, type: g.type, detail: g.detail, n, ...who })]);
      }
    }
    commands.push(['LTRIM', `tc:events:${side}`, '0', String(LIMITS.eventsKept - 1)]);
    await redis(commands);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
}
