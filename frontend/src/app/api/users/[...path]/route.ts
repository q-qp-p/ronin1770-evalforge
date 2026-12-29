import { NextRequest, NextResponse } from 'next/server';
import { internalApiOrigin } from '@/lib/api';
import { getSession } from '@/lib/session';
import { tenantContext } from '@/lib/tenant';
import { hasPermission } from '@/lib/permissions';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function route(path: string[], method: string): { upstream: string; tenantId?: string; directory: boolean } | null {
  if (path.length === 2 && path[0] === 'membership-invitations' && path[1] === 'accept' && method === 'POST')
    return { upstream: '/membership-invitations/accept', directory: false };
  if (path.length < 4 || path[0] !== 'tenants' || !uuid.test(path[1]) || path[2] !== 'memberships') return null;
  const tenantId = path[1];
  const tail = path.slice(3);
  if (tail.length === 1 && tail[0] === 'directory' && method === 'GET')
    return { upstream: `/tenants/${tenantId}/memberships/directory`, tenantId, directory: true };
  if (tail.length === 1 && tail[0] === 'lookup' && method === 'POST')
    return { upstream: `/tenants/${tenantId}/memberships/lookup`, tenantId, directory: false };
  if (tail.length === 1 && tail[0] === 'browser' && method === 'POST')
    return { upstream: `/tenants/${tenantId}/memberships/browser`, tenantId, directory: false };
  if (tail.length === 2 && tail[0] === 'browser' && uuid.test(tail[1]) && method === 'PATCH')
    return { upstream: `/tenants/${tenantId}/memberships/browser/${tail[1]}`, tenantId, directory: false };
  if (tail.length === 1 && tail[0] === 'invitations' && method === 'POST')
    return { upstream: `/tenants/${tenantId}/memberships/invitations`, tenantId, directory: false };
  return null;
}

async function proxy(request: NextRequest, path: string[], method: 'GET' | 'POST' | 'PATCH') {
  const match = route(path, method);
  if (!match) return new NextResponse(null, { status: 404, headers: { 'cache-control': 'no-store' } });
  if (!match.directory && request.nextUrl.search)
    return new NextResponse(null, { status: 400, headers: { 'cache-control': 'no-store' } });
  if (method !== 'GET') {
    if (request.headers.get('origin') !== request.nextUrl.origin)
      return NextResponse.json({ error: 'Invalid request origin' }, { status: 403, headers: { 'cache-control': 'no-store' } });
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
      return NextResponse.json({ error: 'Expected JSON' }, { status: 415, headers: { 'cache-control': 'no-store' } });
    if (!request.headers.get('x-csrf-token'))
      return NextResponse.json({ error: 'Invalid CSRF token' }, { status: 403, headers: { 'cache-control': 'no-store' } });
  }
  const session = await getSession();
  if (session.status === 'unauthenticated') return new NextResponse(null, { status: 401, headers: { 'cache-control': 'no-store' } });
  if (session.status !== 'authenticated') return new NextResponse(null, { status: 503, headers: { 'cache-control': 'no-store' } });
  if (match.tenantId) {
    const context = tenantContext(session.userId, session.memberships, match.tenantId);
    if (!context || !hasPermission(context.membership.role, 'membership:manage'))
      return new NextResponse(null, { status: 403, headers: { 'cache-control': 'no-store' } });
  }
  try {
    const upstream = await fetch(`${internalApiOrigin()}/api/v1${match.upstream}${match.directory ? request.nextUrl.search : ''}`, {
      method,
      headers: {
        cookie: request.headers.get('cookie') ?? '',
        origin: request.nextUrl.origin,
        ...(method !== 'GET' ? { 'content-type': 'application/json', 'x-csrf-token': request.headers.get('x-csrf-token')! } : {}),
      },
      body: method === 'GET' ? undefined : await request.text(),
      cache: 'no-store',
      signal: request.signal,
    });
    const headers = new Headers({
      'content-type': upstream.headers.get('content-type') ?? 'application/json',
      'cache-control': 'no-store',
    });
    for (const name of ['x-request-id', 'retry-after']) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new NextResponse(upstream.status === 204 ? null : upstream.body, { status: upstream.status, headers });
  } catch {
    return NextResponse.json({ error: 'Users service unavailable' }, { status: 502, headers: { 'cache-control': 'no-store' } });
  }
}

type Context = { params: Promise<{ path: string[] }> };
export async function GET(request: NextRequest, context: Context) {
  return proxy(request, (await context.params).path, 'GET');
}
export async function POST(request: NextRequest, context: Context) {
  return proxy(request, (await context.params).path, 'POST');
}
export async function PATCH(request: NextRequest, context: Context) {
  return proxy(request, (await context.params).path, 'PATCH');
}
