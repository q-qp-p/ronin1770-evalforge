'use client';

import { useEffect, useState } from 'react';
import { ApiError, errorMessage } from '@/lib/api';
import { roleLabel, type Role } from '@/lib/tenant';
import {
  listMembershipDirectory,
  type MembershipDirectoryItem,
  type MembershipDirectoryPage,
  type MembershipStatus,
} from '@/lib/users-api';

const pageSize = 20;
const roles: Role[] = ['owner', 'admin', 'evaluator', 'viewer'];
const membershipStatusLabel = (status: MembershipDirectoryItem['status']) =>
  status === 'suspended' ? 'Suspended' : status === 'invited' ? 'Invited' : 'Active';

export function UsersDirectory({ tenantId }: { tenantId: string }) {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  const [status, setStatus] = useState<MembershipStatus | ''>('');
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const [page, setPage] = useState<MembershipDirectoryPage | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    // Clear the previous tenant or filter result before requesting another page.
    queueMicrotask(() => {
      if (!controller.signal.aborted) {
        setPage(null);
        setError(null);
        setLoading(true);
      }
    });
    void listMembershipDirectory(tenantId, {
      search: debouncedSearch || undefined,
      role: role || undefined,
      status: status || undefined,
      limit: pageSize,
      offset,
    }, controller.signal).then((result) => {
      if (!controller.signal.aborted) {
        setPage(result);
        setLoading(false);
      }
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) {
        setError(cause);
        setLoading(false);
      }
    });
    return () => controller.abort();
  }, [tenantId, debouncedSearch, role, status, offset, retry]);

  const changeSearch = (value: string) => {
    setSearch(value);
    setPage(null);
    setLoading(true);
    setOffset(0);
  };
  const rows = page?.items ?? [];
  const pendingSearch = search.trim() !== debouncedSearch;
  const showingLoading = loading || pendingSearch;
  const hasFilters = Boolean(debouncedSearch || role || status);
  const resultMessage = showingLoading ? 'Loading users…' : error
    ? errorMessage(error)
    : page ? `${page.total} ${page.total === 1 ? 'membership' : 'memberships'} found.` : '';

  return (
    <section className="space-y-5" aria-labelledby="users-heading">
      <div>
        <h1 id="users-heading" className="text-2xl font-bold">Users</h1>
        <p className="muted text-sm">Members of this workspace</p>
      </div>
      <div className="panel grid gap-4 p-4 sm:grid-cols-3">
        <label className="grid gap-1 text-sm" htmlFor="users-search">
          <span>Search members by name or email</span>
          <input id="users-search" type="search" value={search} onChange={(event) => changeSearch(event.target.value)} className="w-full rounded border border-[var(--border)] bg-[var(--panel)] p-2" />
        </label>
        <label className="grid gap-1 text-sm" htmlFor="users-role">
          <span>Role</span>
          <select id="users-role" value={role} onChange={(event) => { setRole(event.target.value as Role | ''); setOffset(0); }} className="w-full rounded border border-[var(--border)] bg-[var(--panel)] p-2">
            <option value="">All roles</option>
            {roles.map((value) => <option key={value} value={value}>{roleLabel[value]}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm" htmlFor="users-status">
          <span>Membership status</span>
          <select id="users-status" value={status} onChange={(event) => { setStatus(event.target.value as MembershipStatus | ''); setOffset(0); }} className="w-full rounded border border-[var(--border)] bg-[var(--panel)] p-2">
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </select>
        </label>
      </div>
      <p role={error ? 'alert' : 'status'} aria-live="polite" aria-atomic="true" className="text-sm">{resultMessage}</p>
      {showingLoading && <div className="panel space-y-3 p-5" aria-hidden="true">{[0, 1, 2].map((item) => <div key={item} className="h-10 animate-pulse rounded bg-[var(--border)]" />)}</div>}
      {!showingLoading && error && <div className="panel space-y-3 p-5"><button type="button" onClick={() => setRetry((value) => value + 1)} className="rounded border border-[var(--border)] px-4 py-2">Retry</button>{error instanceof ApiError && error.kind === 'unauthorized' && <a href="/login" className="ml-4 underline">Sign in</a>}</div>}
      {!showingLoading && !error && page && rows.length === 0 && <p className="panel p-5" role="status">{hasFilters ? 'No members match these filters.' : 'This workspace has no members.'}</p>}
      {!showingLoading && !error && rows.length > 0 && <>
        <div className="panel hidden overflow-x-auto md:block">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Workspace membership directory</caption>
            <thead><tr><th scope="col" className="p-3">Name</th><th scope="col" className="p-3">Email</th><th scope="col" className="p-3">Role</th><th scope="col" className="p-3">Membership status</th><th scope="col" className="p-3">Account status</th></tr></thead>
            <tbody>{rows.map((member) => <DirectoryRow key={member.id} member={member} />)}</tbody>
          </table>
        </div>
        <ul className="grid gap-3 md:hidden" aria-label="Workspace membership directory">{rows.map((member) => <li key={member.id} className="panel space-y-1 p-4 text-sm"><p className="font-semibold">{member.display_name || 'Name unavailable'}</p><p className="break-all">{member.email}</p><p>Role: {roleLabel[member.role]}</p><p>Membership status: {membershipStatusLabel(member.status)}</p><p>Account status: {member.is_active ? 'Active' : 'Inactive'}</p></li>)}</ul>
        {page && <nav aria-label="Directory pages" className="flex flex-wrap items-center gap-3 text-sm">
          <span>Showing {page.offset + 1}–{page.offset + rows.length} of {page.total}</span>
          <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - pageSize))} className="rounded border border-[var(--border)] px-3 py-2 disabled:opacity-50">Previous</button>
          <button type="button" disabled={offset + rows.length >= page.total} onClick={() => setOffset(offset + pageSize)} className="rounded border border-[var(--border)] px-3 py-2 disabled:opacity-50">Next</button>
        </nav>}
      </>}
    </section>
  );
}

function DirectoryRow({ member }: { member: MembershipDirectoryItem }) {
  return <tr className="border-t border-[var(--border)]"><th scope="row" className="p-3 font-medium">{member.display_name || 'Name unavailable'}</th><td className="break-all p-3">{member.email}</td><td className="p-3">{roleLabel[member.role]}</td><td className="p-3">{membershipStatusLabel(member.status)}</td><td className="p-3">{member.is_active ? 'Active' : 'Inactive'}</td></tr>;
}
