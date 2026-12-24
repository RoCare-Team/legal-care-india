'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, EyeOff, Loader2, ShieldCheck, ShieldOff } from 'lucide-react';

/**
 * Approve / unpublish and verify / remove-badge for one lawyer, on their own
 * admin page — the same PATCH the Lawyers table uses, so an admin reviewing a
 * profile can act on it without going back to the list.
 *
 * Publishing and verifying stay two separate buttons (see AdvocatesTable):
 * one puts the profile in the directory, the other says someone checked it.
 *
 * @param {{advocate: {id: string, status: string, verified: boolean}}} props
 */
export default function AdvocateQuickActions({ advocate }) {
  const router = useRouter();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const run = async (action) => {
    setBusy(action);
    setError('');
    try {
      const res = await fetch('/api/admin/advocates', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: advocate.id, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update this lawyer.');
      router.refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const spin = (a) => busy === a && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />;
  const pill = 'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50';

  return (
    <>
      {advocate.status === 'pending' ? (
        <button type="button" onClick={() => run('approve')} disabled={Boolean(busy)} className={`${pill} bg-emerald-600 text-white hover:bg-emerald-700`}>
          {spin('approve') || <Check className="h-3.5 w-3.5" aria-hidden="true" />}
          Approve
        </button>
      ) : (
        <button
          type="button"
          onClick={() => window.confirm('Take this lawyer out of the public directory?') && run('unpublish')}
          disabled={Boolean(busy)}
          className={`${pill} border border-ink/10 text-ink/60 hover:bg-rose-500/10 hover:text-rose-600`}
        >
          {spin('unpublish') || <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />}
          Unpublish
        </button>
      )}

      {advocate.verified ? (
        <button
          type="button"
          onClick={() => window.confirm('Remove the verified badge from this lawyer?') && run('unverify')}
          disabled={Boolean(busy)}
          className={`${pill} border border-ink/10 text-ink/60 hover:bg-rose-500/10 hover:text-rose-600`}
        >
          {spin('unverify') || <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />}
          Remove badge
        </button>
      ) : (
        <button
          type="button"
          onClick={() => run('verify')}
          disabled={Boolean(busy)}
          title="Mark this lawyer's Bar Council enrolment as checked"
          className={`${pill} bg-primary text-white hover:bg-primary-dark`}
        >
          {spin('verify') || <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />}
          Mark verified
        </button>
      )}

      {error && <p className="w-full text-right text-xs font-medium text-rose-600">{error}</p>}
    </>
  );
}
