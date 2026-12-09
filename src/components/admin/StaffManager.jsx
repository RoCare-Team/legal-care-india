'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, UserPlus } from 'lucide-react';
import { formatDate } from '@/utils/formatters';
import { STAFF_ROLES, DEFAULT_STAFF_ROLE } from '@/constants/staffRoles';
import RecorderBadge from './RecorderBadge';

/**
 * Admin → Staff: add a team member who may sign in to the call tracker app,
 * give them a role, and block or unblock one. Blocking signs them out of the
 * app at once. The roles are in constants/staffRoles.
 *
 * @param {object} props
 * @param {Array} props.staff
 */
export default function StaffManager({ staff }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [role, setRole] = useState(DEFAULT_STAFF_ROLE);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const add = async (e) => {
    e.preventDefault();
    setBusy('add');
    setError('');
    const res = await fetch('/api/admin/staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mobile, role }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setBusy('');
    if (!res?.ok) {
      setError(data.error || 'Could not add. Please try again.');
      return;
    }
    setName('');
    setMobile('');
    router.refresh();
  };

  const setRoleOf = async (id, next) => {
    setBusy(id);
    await fetch('/api/admin/staff', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, role: next }),
    }).catch(() => null);
    setBusy('');
    router.refresh();
  };

  const setStatus = async (id, status) => {
    if (status === 'blocked' && !window.confirm('Block this staff member? They will be signed out of the app.')) return;
    setBusy(id);
    await fetch('/api/admin/staff', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, status }),
    }).catch(() => null);
    setBusy('');
    router.refresh();
  };

  const input = 'h-10 rounded-lg border border-ink/12 bg-white px-3 text-sm outline-none focus:border-primary';

  return (
    <div className="space-y-4">
      <form onSubmit={add} className="flex flex-wrap items-end gap-3 rounded-2xl border border-ink/8 bg-surface p-4 shadow-card">
        <label className="min-w-[180px] flex-1">
          <span className="mb-1 block text-[11.5px] font-semibold text-ink/55">Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} className={`${input} w-full`} placeholder="e.g. Naveen Kumar" />
        </label>
        <label className="min-w-[160px] flex-1">
          <span className="mb-1 block text-[11.5px] font-semibold text-ink/55">Mobile</span>
          <input value={mobile} onChange={(e) => setMobile(e.target.value)} inputMode="numeric" className={`${input} w-full`} placeholder="10-digit mobile" />
        </label>
        <label className="min-w-[180px] flex-1">
          <span className="mb-1 block text-[11.5px] font-semibold text-ink/55">Role</span>
          <select value={role} onChange={(e) => setRole(e.target.value)} className={`${input} w-full`}>
            {STAFF_ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
        </label>
        <button
          type="submit"
          disabled={busy === 'add'}
          className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark disabled:opacity-60"
        >
          {busy === 'add' ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
          Add staff
        </button>
        {error && <p className="w-full text-sm font-medium text-rose-600">{error}</p>}
        <p className="w-full text-xs text-ink/45">
          {STAFF_ROLES.find((r) => r.key === role)?.description}
        </p>
      </form>

      <div className="overflow-x-auto rounded-2xl border border-ink/8 bg-surface shadow-card">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="border-b border-ink/8 bg-muted/50 text-[11.5px] uppercase tracking-wide text-ink/50">
            <tr>
              {['Name', 'Mobile', 'Role', 'Status', 'Recorder', 'Last login', 'Added', ''].map((h) => <th key={h} className="px-4 py-2.5 font-semibold">{h}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-ink/6">
            {staff.length === 0 && (
              <tr><td colSpan={8} className="px-4 py-10 text-center text-ink/45">No staff added yet.</td></tr>
            )}
            {staff.map((s) => (
              <tr key={s.id}>
                <td className="px-4 py-3 font-semibold text-ink">{s.name}</td>
                <td className="px-4 py-3 text-ink/70">{s.mobile}</td>
                <td className="px-4 py-3">
                  <select
                    value={s.role}
                    disabled={busy === s.id}
                    onChange={(e) => setRoleOf(s.id, e.target.value)}
                    aria-label={`Role of ${s.name}`}
                    className="h-8 rounded-lg border border-ink/12 bg-white px-2 text-[13px] text-ink outline-none focus:border-primary"
                  >
                    {STAFF_ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
                  </select>
                </td>
                <td className="px-4 py-3">
                  <span className={`rounded-full px-2 py-0.5 text-[11.5px] font-semibold ring-1 ring-inset ${
                    s.status === 'active' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-rose-50 text-rose-700 ring-rose-200'
                  }`}>
                    {s.status === 'active' ? 'Active' : 'Blocked'}
                  </span>
                </td>
                <td className="px-4 py-3"><RecorderBadge device={s.device} details /></td>
                <td className="px-4 py-3 text-ink/60">{s.lastLoginAt ? formatDate(s.lastLoginAt) : '—'}</td>
                <td className="px-4 py-3 text-ink/60">{formatDate(s.createdAt)}</td>
                <td className="px-4 py-3 text-right">
                  <button
                    type="button"
                    disabled={busy === s.id}
                    onClick={() => setStatus(s.id, s.status === 'active' ? 'blocked' : 'active')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      s.status === 'active' ? 'text-rose-600 hover:bg-rose-50' : 'text-emerald-700 hover:bg-emerald-50'
                    }`}
                  >
                    {s.status === 'active' ? 'Block' : 'Unblock'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
