import { ApiError, normalizeError } from './api';
import { csrfToken } from './csrf';
import type { Role } from './tenant';

export type MembershipStatus = 'active' | 'suspended';
export type Membership = {
  id: string;
  tenant_id: string;
  user_id: string;
  role: Role;
  status: MembershipStatus | 'invited';
  created_at: string;
  revision: number;
};
export type MembershipDirectoryItem = Membership & {
  display_name: string | null;
  email: string;
  is_active: boolean;
};
export type MembershipDirectoryPage = {
  items: MembershipDirectoryItem[];
  total: number;
  limit: number;
  offset: number;
};
export type MembershipDirectoryFilters = {
  search?: string;
  role?: Role;
  status?: MembershipStatus;
  limit?: number;
  offset?: number;
};
export type AccountLookup = {
  status: 'available' | 'unavailable';
  user_id: string | null;
  display_name: string | null;
};
export type InvitationAcceptance = {
  membership_id: string;
  tenant_id: string;
  revision: number;
};

async function usersRequest<T>(path: string, method: 'GET' | 'POST' | 'PATCH', body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers = new Headers();
  if (method !== 'GET') {
    headers.set('content-type', 'application/json');
    headers.set('x-csrf-token', await csrfToken());
  }
  let response: Response;
  try {
    response = await fetch(`/api/users/${path}`, {
      method,
      headers,
      body: method === 'GET' ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    });
  } catch (cause) {
    if (signal?.aborted) throw cause;
    throw new ApiError('network');
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const error = response.status === 400
      ? new ApiError('validation', 400)
      : response.status === 419
        ? new ApiError('unauthorized', 419)
        : normalizeError(response.status);
    error.code = typeof data?.error?.code === 'string' ? data.error.code : undefined;
    error.requestId = response.headers.get('x-request-id') ?? undefined;
    const retryAfter = response.headers.get('retry-after');
    error.retryAfter = retryAfter ? Number(retryAfter) || undefined : undefined;
    throw error;
  }
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError('unknown', response.status, 'response_unreadable');
  }
}

const membershipPath = (tenantId: string) => `tenants/${encodeURIComponent(tenantId)}/memberships`;

export function listMembershipDirectory(tenantId: string, filters: MembershipDirectoryFilters = {}, signal?: AbortSignal): Promise<MembershipDirectoryPage> {
  const query = new URLSearchParams();
  if (filters.search !== undefined) query.set('search', filters.search);
  if (filters.role !== undefined) query.set('role', filters.role);
  if (filters.status !== undefined) query.set('status', filters.status);
  if (filters.limit !== undefined) query.set('limit', String(filters.limit));
  if (filters.offset !== undefined) query.set('offset', String(filters.offset));
  return usersRequest(`${membershipPath(tenantId)}/directory${query.size ? `?${query}` : ''}`, 'GET', undefined, signal);
}

export function lookupAccount(tenantId: string, email: string, signal?: AbortSignal): Promise<AccountLookup> {
  return usersRequest(`${membershipPath(tenantId)}/lookup`, 'POST', { email }, signal);
}

export function addMembership(tenantId: string, userId: string, role: Role, signal?: AbortSignal): Promise<Membership> {
  return usersRequest(`${membershipPath(tenantId)}/browser`, 'POST', { user_id: userId, role }, signal);
}

export function updateMembership(tenantId: string, membershipId: string, change: { expected_revision: number; role?: Role; status?: MembershipStatus }, signal?: AbortSignal): Promise<Membership> {
  return usersRequest(`${membershipPath(tenantId)}/browser/${encodeURIComponent(membershipId)}`, 'PATCH', change, signal);
}

export function inviteMembership(tenantId: string, email: string, role: Role, signal?: AbortSignal): Promise<{ status: 'created'; url: string; expires_at: string }> {
  return usersRequest(`${membershipPath(tenantId)}/invitations`, 'POST', { email, role }, signal);
}

export function acceptMembershipInvitation(token: string, signal?: AbortSignal): Promise<InvitationAcceptance> {
  return usersRequest('membership-invitations/accept', 'POST', { token }, signal);
}
