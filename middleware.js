/**
 * Vercel Routing Middleware: cá nhân hoá khung xem trước khi gửi link qua Zalo/Messenger/Facebook.
 *
 * Link dạng  /nha-trai?moi=Anh+Tuấn  hoặc  /nha-gai?moi=Bác+Hải
 *   => tiêu đề, mô tả, og:title, og:description, og:url được chèn tên khách
 *      (bot của Zalo/Messenger không chạy JavaScript nên phải sửa ngay trong HTML trả về).
 * Link không có ?moi => không làm gì, Vercel trả trang tĩnh như bình thường.
 *
 * Lưu ý: chỉ chạy trên Vercel. GitHub Pages là hosting tĩnh nên khung xem trước không có tên khách
 * (trong thiệp vẫn hiện tên vì script.js tự đọc ?moi).
 */

export const config = {
  matcher: ['/', '/nha-trai', '/nha-gai', '/trang-thang', '/Trang-Thang', '/trangthang', '/nhagai'],
};

const SITE = 'https://thangtrangwedding.vercel.app';

const SIDES = {
  'nha-trai': { file: '/nha-trai.html', couple: 'Đức Thắng & Kiều Trang', path: '/nha-trai' },
  'nha-gai': { file: '/trang-thang.html', couple: 'Kiều Trang & Đức Thắng', path: '/nha-gai' },
};

const BRIDE_PATHS = new Set(['/nha-gai', '/trang-thang', '/Trang-Thang', '/trangthang', '/nhagai']);

export function escapeAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function cleanGuestName(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 60);
}

/** Thay nội dung các thẻ meta chia sẻ trong HTML bằng bản có tên khách. */
export function personalizeHtml(html, guest, side, pageUrl) {
  const info = SIDES[side];
  const g = escapeAttr(guest);
  const couple = escapeAttr(info.couple);
  const title = `Trân trọng kính mời ${g} | Thiệp cưới ${couple}`;
  const desc = `${couple} trân trọng kính mời ${g} đến dự tiệc mừng lễ thành hôn vào Chủ Nhật, ngày 20.12.2026.`;
  const url = escapeAttr(pageUrl);

  const setMeta = (src, attr, key, value) =>
    src.replace(new RegExp(`(<meta ${attr}="${key}" content=")[^"]*(">)`), `$1${value}$2`);

  let out = html.replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`);
  out = setMeta(out, 'name', 'description', desc);
  out = setMeta(out, 'property', 'og:title', title);
  out = setMeta(out, 'property', 'og:description', desc);
  out = setMeta(out, 'property', 'og:url', url);
  out = setMeta(out, 'name', 'twitter:title', title);
  out = setMeta(out, 'name', 'twitter:description', desc);
  return out;
}

export default async function middleware(request) {
  const url = new URL(request.url);
  const guest = cleanGuestName(url.searchParams.get('moi') || url.searchParams.get('to'));
  if (!guest) return; // không có tên khách => trang tĩnh bình thường

  const side = BRIDE_PATHS.has(url.pathname) ? 'nha-gai' : 'nha-trai';
  const info = SIDES[side];

  try {
    // Lấy trang tĩnh gốc (không kèm ?moi nên không gọi lại middleware này)
    const res = await fetch(new URL(info.file, url.origin), { redirect: 'follow' });
    if (!res.ok) return;
    const html = await res.text();

    // Mã hoá giống trang tao-link.html (URLSearchParams) để og:url trùng khớp link đã gửi
    const pageUrl = `${SITE}${info.path}?${new URLSearchParams({ moi: guest }).toString()}`;
    return new Response(personalizeHtml(html, guest, side, pageUrl), {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'public, max-age=0, must-revalidate',
        'x-robots-tag': 'noindex',
      },
    });
  } catch (e) {
    return; // lỗi bất ngờ => vẫn trả trang tĩnh, khách không bị ảnh hưởng
  }
}
