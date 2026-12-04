'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, UserPlus } from 'lucide-react';
import { formatDate } from '@/utils/formatters';

/**
 * Admin → Staff: add a team member who may sign in to the call tracker app,
 * and block or unblock one. Blocking signs them out of the app at once.
 *
 * @param {object} props
 * @param {Array} props.staff
 */
export default function StaffManager({ staff }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const add = async (e) => {
    e.preventDefault();
    setBusy('add');
    setError('');
    const res = await fetch('/api/admin/staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mobile }),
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
        <button
          type="submit"
          disabled={busy === 'add'}
          className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark disabled:opacity-60"
        >
          {busy === 'add' ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
          Add staff
        </button>
        {error && <p className="w-full text-sm font-medium text-rose-600">{error}</p>}
      </form>

      <div className="overflow-x-auto rounded-2xl border border-ink/8 bg-surface shadow-card">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="border-b border-ink/8 bg-muted/50 text-[11.5px] uppercase tracking-wide text-ink/50">
            <tr>
              {['Name', 'Mobile', 'Status', 'Last login', 'Added', ''].map((h) => <th key={h} className="px-4 py-2.5 font-semibold">{h}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-ink/6">
            {staff.length === 0 && (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-ink/45">No staff added yet.</td></tr>
            )}
            {staff.map((s) => (
              <tr key={s.id}>
                <td className="px-4 py-3 font-semibold text-ink">{s.name}</td>
                <td className="px-4 py-3 text-ink/70">{s.mobile}</td>
                <td className="px-4 py-3">
                  <span className={`rounded-full px-2 py-0.5 text-[11.5px] font-semibold ring-1 ring-inset ${
                    s.status === 'active' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-rose-50 text-rose-700 ring-rose-200'
                  }`}>
                    {s.status === 'active' ? 'Active' : 'Blocked'}
                  </span>
                </td>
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
