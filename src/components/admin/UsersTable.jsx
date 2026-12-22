'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Phone, Mail, ChevronRight, Trash2, Loader2 } from 'lucide-react';
import DataTable, { AdminAvatar } from '@/components/admin/DataTable';
import ImpersonateButton from '@/components/admin/ImpersonateButton';
import { SearchBox } from '@/components/admin/TableControls';
import ClientPager, { useClientPages } from '@/components/admin/ClientPager';
import WalletAdjust from '@/components/admin/WalletAdjust';
import AssignLawyer from '@/components/admin/AssignLawyer'; // [assign-lawyer] trial feature
import UserRemarks from '@/components/admin/UserRemarks';
import { formatDateTime } from '@/utils/formatters';

/** Destructive delete, in its own column away from the Login/View controls. */
function DeleteAction({ user }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    if (!window.confirm(`Delete ${user.name}? This permanently removes their account. Their consultations and call history stay on record.`)) {
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/users?id=${user.id}`, { method: 'DELETE' });
      if (res.ok) router.refresh();
    } finally {
      setBusy(false);
    }
  };

  if (busy) {
    return <Loader2 className="h-4 w-4 animate-spin text-rose-500" aria-hidden="true" />;
  }

  return (
    <button
      type="button"
      onClick={remove}
      title="Delete user"
      aria-label={`Delete ${user.name}`}
      className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-rose-500 transition-colors hover:bg-rose-500/10 hover:text-rose-600"
    >
      <Trash2 className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

/**
 * UsersTable — client-side searchable/filterable users table.
 *
 * @param {object} props
 * @param {Array} props.users
 * @param {Object<string, Array>} [props.assignments] [assign-lawyer] userId → live lawyer assignments
 */
export default function UsersTable({ users, assignments = {} }) {
  const [q, setQ] = useState('');

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return users;
    return users.filter((u) => {
      const hay = [u.name, u.email, u.phone].join(' ').toLowerCase();
      return hay.includes(term);
    });
  }, [users, q]);

  const active = Boolean(q);

  // Fifty to a page; a new search starts again at page one.
  const { page, totalPages, pageRows, goToPage, topRef } = useClientPages(filtered, [q]);

  const columns = [
    {
      key: 'name',
      label: 'User',
      render: (u) => (
        <Link href={`/admin/users/${u.id}`} className="group flex items-center gap-3">
          <AdminAvatar name={u.name} tone="bg-blue-500/10 text-blue-600" />
          <span className="font-semibold text-ink group-hover:text-primary">{u.name}</span>
        </Link>
      ),
    },
    {
      key: 'email',
      label: 'Email',
      render: (u) => (
        <span className="flex items-center gap-1.5 text-ink/70">
          <Mail className="h-3.5 w-3.5 text-ink/35" aria-hidden="true" />
          {u.email}
        </span>
      ),
    },
    {
      key: 'phone',
      label: 'Phone',
      render: (u) =>
        u.phone ? (
          <span className="flex items-center gap-1.5 text-ink/70">
            <Phone className="h-3.5 w-3.5 text-ink/35" aria-hidden="true" />
            {u.phone}
          </span>
        ) : (
          <span className="text-ink/30">—</span>
        ),
    },
    {
      key: 'wallet',
      label: 'Wallet',
      render: (u) => (
        <span
          className={
            u.walletBalance > 0
              ? 'font-display text-[15px] font-bold text-emerald-600'
              : 'text-ink/30'
          }
        >
          {u.walletBalance > 0 ? `₹${u.walletBalance.toLocaleString('en-IN')}` : '—'}
        </span>
      ),
    },
    // [assign-lawyer] trial feature: which lawyer(s) this client is assigned to.
    {
      key: 'lawyer',
      label: 'Lawyer',
      render: (u) => {
        const list = assignments[u.id] || [];
        if (!list.length) return <span className="text-ink/30">—</span>;
        return (
          <div className="space-y-0.5">
            {list.slice(0, 2).map((a, i) => (
              <p
                key={i}
                className="whitespace-nowrap text-[12.5px]"
                title={`${a.category}${a.subCategory ? ` › ${a.subCategory}` : ''} — assigned ${formatDateTime(a.assignedAt)}`}
              >
                <span className="font-semibold text-ink">{a.advocateName}</span>
                <span className="text-ink/45"> · {a.subCategory || a.category}</span>
              </p>
            ))}
            {list.length > 2 && <p className="text-[11px] text-ink/40">+{list.length - 2} more</p>}
          </div>
        );
      },
    },
    {
      key: 'remarks',
      label: 'Remarks',
      render: (u) => <UserRemarks user={u} />,
    },
    { key: 'createdAt', label: 'Joined', render: (u) => <span className="whitespace-nowrap text-ink/60">{formatDateTime(u.createdAt)}</span> },
    {
      key: 'access',
      label: 'Access',
      render: (u) => (
        <div className="flex items-center gap-2 whitespace-nowrap">
          <WalletAdjust userId={u.id} name={u.name} balance={u.walletBalance || 0} />
          {/* [assign-lawyer] trial feature */}
          <AssignLawyer user={u} />
          <ImpersonateButton id={u.id} name={u.name} role="user" />
        </div>
      ),
    },
    {
      key: 'view',
      label: '',
      render: (u) => (
        <Link href={`/admin/users/${u.id}`} className="inline-flex items-center gap-1 text-xs font-semibold text-primary/70 hover:text-primary">
          View <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      ),
    },
    {
      key: 'delete',
      label: '',
      className: 'w-px',
      render: (u) => <DeleteAction user={u} />,
    },
  ];

  return (
    <div ref={topRef} className="scroll-mt-4">
      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <SearchBox value={q} onChange={setQ} placeholder="Search name, email, phone…" />
        <span className="ml-auto text-sm text-ink/50">
          {filtered.length} of {users.length}
        </span>
      </div>

      <DataTable
        columns={columns}
        rows={pageRows}
        empty={active ? 'No users match your search or filters.' : 'No users registered yet.'}
      />

      <ClientPager
        page={page}
        totalPages={totalPages}
        total={filtered.length}
        onPage={goToPage}
        label="Users pages"
      />
    </div>
  );
}
