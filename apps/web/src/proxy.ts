import { type NextRequest, NextResponse } from 'next/server';

/**
 * Sends each host to its part of the website (ADR-0003, ADR-0014 §9):
 *   admin.<domain>  → the Super Admin panel (pages under /admin)
 *   any other host  → the public/company pages; /admin is not offered there (404)
 * The API (/api/...) and Next.js files are not touched.
 *
 * This is navigation only. The protection is in the API: Super Admin routes answer 404 on company hosts
 * and 401 without a Super Admin session, whatever page the browser shows.
 */
const ADMIN_HOST = (process.env.PLATFORM_ADMIN_HOST?.trim() || 'admin.localhost').toLowerCase();
/** Marks the internal rewrite, because Next.js runs this proxy again for the rewritten path. */
const REWRITTEN = 'x-taxi-admin-rewrite';

export function proxy(request: NextRequest): NextResponse {
  const host = (request.headers.get('host') ?? '').split(':')[0]!.toLowerCase();
  const { pathname } = request.nextUrl;
  const isAdminPath = pathname === '/admin' || pathname.startsWith('/admin/');

  if (host === ADMIN_HOST && !isAdminPath) {
    // The browser shows admin.localhost/companies; inside, the page is /admin/companies.
    const url = request.nextUrl.clone();
    url.pathname = `/admin${pathname === '/' ? '' : pathname}`;
    const headers = new Headers(request.headers);
    headers.set(REWRITTEN, '1');
    return NextResponse.rewrite(url, { request: { headers } });
  }
  if (isAdminPath && host !== ADMIN_HOST && request.headers.get(REWRITTEN) !== '1') {
    return new NextResponse(null, { status: 404 });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!api/|_next/|favicon.ico|robots.txt).*)'],
};
