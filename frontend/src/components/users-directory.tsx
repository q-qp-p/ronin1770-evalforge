'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, errorMessage } from '@/lib/api';
import { roleLabel, type Role } from '@/lib/tenant';
import {
  listMembershipDirectory,
  inviteMembership,
  type MembershipDirectoryItem,
  type MembershipDirectoryPage,
  type MembershipStatus,
} from '@/lib/users-api';

const pageSize = 20;
const roles: Role[] = ['owner', 'admin', 'evaluator', 'viewer'];
const membershipStatusLabel = (status: MembershipDirectoryItem['status']) =>
  status === 'suspended' ? 'Suspended' : status === 'invited' ? 'Invited' : 'Active';

export function UsersDirectory({ tenantId, tenantName, callerRole }: { tenantId: string; tenantName: string; callerRole: Role }) {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  const [status, setStatus] = useState<MembershipStatus | ''>('');
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const [page, setPage] = useState<MembershipDirectoryPage | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [inviting, setInviting] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Role>('viewer');
  const [inviteError, setInviteError] = useState('');
  const [inviteResult, setInviteResult] = useState<{ url: string; expires_at: string; email: string; role: Role } | null>(null);
  const [invitePending, setInvitePending] = useState(false);
  const inviteBusy = useRef(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const openRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (inviteResult) urlRef.current?.focus();
  }, [inviteResult]);

  const closeInvite = () => {
    if (inviteBusy.current) return;
    setInviting(false);
    setInviteResult(null);
    setInviteError('');
    openRef.current?.focus();
  };

  const submitInvite = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (inviteBusy.current) return;
    const email = inviteEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setInviteError('Enter a valid email address.');
      emailRef.current?.focus();
      return;
    }
    inviteBusy.current = true;
    setInvitePending(true);
    setInviteError('');
    try {
      const result = await inviteMembership(tenantId, email, inviteRole);
      setInviteResult({ url: result.url, expires_at: result.expires_at, email, role: inviteRole });
      setInviteEmail('');
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'invitation_unavailable')
        setInviteError('An invitation cannot be created for this address in this workspace. It may already have access or a pending invitation.');
      else if (cause instanceof ApiError && cause.kind === 'rate_limited')
        setInviteError(`Too many requests. Try again${cause.retryAfter ? ` in ${cause.retryAfter} seconds` : ' later'}.`);
      else setInviteError(errorMessage(cause));
    } finally {
      inviteBusy.current = false;
      setInvitePending(false);
    }
  };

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
    <section className="space-y-5" aria-label="Workspace members">
      <div>
        <button ref={openRef} type="button" onClick={() => { setInviting(true); setInviteResult(null); setInviteError(''); window.setTimeout(() => emailRef.current?.focus(), 0); }} className="mt-3 rounded bg-[var(--accent)] px-4 py-2 font-medium text-white">Generate invitation</button>
      </div>
      {inviting && <div className="panel space-y-4 p-4" role="region" aria-label="Generate invitation" onKeyDown={(event) => { if (event.key === 'Escape') closeInvite(); }}>
        <h2 className="text-lg font-semibold">Generate invitation</h2>
        <p>Workspace: <strong>{tenantName}</strong></p>
        {inviteResult ? <div className="space-y-3" role="status">
          <p>Invitation created for {inviteResult.email} as {roleLabel[inviteResult.role]}. Expires {new Date(inviteResult.expires_at).toLocaleString()}.</p>
          <p>Share this link only with the intended recipient. Anyone holding it can attempt to redeem the invitation as the matching authenticated account.</p>
          <label className="block" htmlFor="invitation-url">Invitation link</label>
          <input ref={urlRef} id="invitation-url" readOnly value={inviteResult.url} onFocus={(event) => event.currentTarget.select()} className="w-full rounded border border-[var(--border)] p-2" />
          <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(inviteResult.url); setInviteError('Link copied.'); } catch { setInviteError('Copy failed. Select and copy the link above.'); } }} className="rounded border border-[var(--border)] px-4 py-2">Copy link</button>
        </div> : <form onSubmit={submitInvite} noValidate className="space-y-3">
          <label className="block" htmlFor="invite-email">Recipient email</label>
          <input ref={emailRef} id="invite-email" type="email" required autoComplete="email" value={inviteEmail} onChange={(event) => { setInviteEmail(event.target.value); setInviteError(''); }} aria-invalid={Boolean(inviteError)} aria-describedby={inviteError ? 'invite-error' : undefined} className="w-full rounded border border-[var(--border)] p-2" />
          <label className="block" htmlFor="invite-role">Role in {tenantName}</label>
          <select id="invite-role" value={inviteRole} onChange={(event) => setInviteRole(event.target.value as Role)} className="w-full rounded border border-[var(--border)] p-2">{roles.filter((value) => callerRole === 'owner' || value !== 'owner').map((value) => <option key={value} value={value}>{roleLabel[value]}</option>)}</select>
          <p>Access begins only after the recipient signs in and accepts. The link expires in 72 hours.</p>
          <button type="submit" disabled={invitePending} className="rounded bg-[var(--accent)] px-4 py-2 text-white disabled:opacity-50">{invitePending ? 'Generating…' : 'Generate link'}</button>
        </form>}
        {inviteError && <p id="invite-error" role={inviteError === 'Link copied.' ? 'status' : 'alert'}>{inviteError}</p>}
        <button type="button" onClick={closeInvite} disabled={invitePending} className="rounded border border-[var(--border)] px-4 py-2">Close</button>
      </div>}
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
