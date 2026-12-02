/**
 * Thư viện dùng chung cho các API của thiệp (Vercel Edge Functions).
 * File bắt đầu bằng "_" nên Vercel không coi là một đường dẫn API.
 *
 * Dữ liệu lưu trong Upstash Redis (Vercel → Storage → Upstash for Redis → Connect Project).
 * Biến môi trường được Vercel tự thêm khi kết nối: KV_REST_API_URL + KV_REST_API_TOKEN
 * (hoặc UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN).
 * Mật khẩu trang admin: biến ADMIN_PASSWORD (tự đặt trong Settings → Environment Variables).
 *
 * Khoá Redis (mỗi bên một bộ riêng nên lời chúc nhà trai / nhà gái không bao giờ lẫn nhau):
 *   tc:wishes:<side>  danh sách lời chúc (mới nhất ở đầu)
 *   tc:rsvp:<side>    danh sách xác nhận tham dự
 *   tc:events:<side>  nhật ký thả tim / mở quà / sao chép STK / mở thiệp
 *   tc:count:<side>   bộ đếm tổng (hash)
 */

export const SIDES = ['nha-trai', 'nha-gai'];

export const LIMITS = {
  wishesKept: 2000,
  wishesPublic: 300,
  rsvpKept: 2000,
  eventsKept: 10000,
};

export const COUNTER_FIELDS = [
  'visits', 'likes', 'bursts', 'heart_groom', 'heart_bride',
  'gift_open', 'copy_groom', 'copy_bride', 'qr_groom', 'qr_bride',
];

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, x-admin-key',
  'access-control-max-age': '86400',
};

export class ConfigError extends Error {}

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...CORS_HEADERS,
    },
  });
}

export function preflight() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

/** Gửi nhiều lệnh Redis trong 1 lần gọi (pipeline). Trả về mảng kết quả theo thứ tự. */
export async function redis(commands) {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new ConfigError('Chưa kết nối cơ sở dữ liệu Upstash Redis');

  const res = await fetch(url.replace(/\/+$/, '') + '/pipeline', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(commands),
  });
  if (!res.ok) throw new Error(`Redis HTTP ${res.status}`);
  const data = await res.json();
  return data.map((item) => {
    if (item && item.error) throw new Error(item.error);
    return item ? item.result : null;
  });
}

export function cleanSide(value) {
  return SIDES.includes(value) ? value : null;
}

/** Bỏ ký tự điều khiển, gọn khoảng trắng, cắt độ dài. */
export function cleanText(value, max, keepNewlines = false) {
  let s = String(value == null ? '' : value);
  s = keepNewlines
    ? s.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').replace(/\n{3,}/g, '\n\n')
    : s.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ');
  return s.trim().slice(0, max);
}

export function cleanId(value) {
  return String(value || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
}

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/** Đọc body dạng JSON (client gửi text/plain để tránh preflight CORS). */
export async function readBody(request) {
  try {
    const text = await request.text();
    if (text.length > 20000) return null;
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

export function clientIp(request) {
  const fwd = request.headers.get('x-forwarded-for') || '';
  return fwd.split(',')[0].trim() || request.headers.get('x-real-ip') || 'unknown';
}

/**
 * Giới hạn số lần ghi theo IP trong mỗi phút (chống spam).
 * Mạng di động VN hay dùng chung IP nên mức giới hạn để rộng.
 */
export async function rateLimited(request, bucket, maxPerWindow, windowSec = 60) {
  const slot = Math.floor(Date.now() / 1000 / windowSec);
  const key = `tc:rl:${bucket}:${clientIp(request)}:${slot}`;
  const [count] = await redis([['INCR', key], ['EXPIRE', key, String(windowSec + 5)]]);
  return Number(count) > maxPerWindow;
}

/** Thời điểm client gửi kèm (dùng khi đồng bộ lời chúc cũ lưu trên máy khách). */
export function acceptClientTime(value) {
  const t = Number(value);
  const now = Date.now();
  if (Number.isFinite(t) && t > now - 60 * 24 * 3600 * 1000 && t <= now) return Math.floor(t);
  return now;
}

export function handleError(err) {
  if (err instanceof ConfigError) return json({ ok: false, error: 'not_configured', message: err.message }, 503);
  return json({ ok: false, error: 'server_error' }, 500);
}

export function parseList(items) {
  return (items || [])
    .map((raw) => {
      try { return JSON.parse(raw); } catch (e) { return null; }
    })
    .filter(Boolean);
}

export function hashToObject(arr) {
  const out = {};
  for (let i = 0; Array.isArray(arr) && i < arr.length; i += 2) out[arr[i]] = Number(arr[i + 1]) || 0;
  return out;
}
