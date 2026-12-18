'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Scale, LogOut, ArrowLeft, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { ADMIN_NAV } from '@/constants/adminNav';
import { cn } from '@/utils/cn';

/** Remembers, per browser, whether the admin left the sidebar collapsed. */
const STORAGE_KEY = 'lci_admin_sidebar_collapsed';

/**
 * AdminSidebar — the full-height dark navigation rail for the admin panel
 * (desktop only; a horizontal nav covers mobile). Shows the brand, the
 * section links, the signed-in admin and log-out.
 *
 * It collapses to a slim icon rail so wide screens like the WhatsApp inbox get
 * the room. Collapsed, every link is still one click away — the icon stays,
 * the label moves to a tooltip, and a badge becomes a dot on the icon. The
 * choice is kept in localStorage, so it survives navigation and reloads.
 *
 * @param {object} props
 * @param {string} props.adminEmail
 * @param {Record<string, number>} [props.badges]  count to show beside a link, by href
 */
export default function AdminSidebar({ adminEmail, badges = {} }) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);

  // Read after mount: the server cannot know what this browser chose.
  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(STORAGE_KEY) === '1');
    } catch {
      /* storage blocked — stay expanded */
    }
  }, []);

  const toggle = () => {
    setCollapsed((c) => {
      const next = !c;
      try {
        localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
      } catch {
        /* not remembered, still toggles */
      }
      return next;
    });
  };

  const logout = async () => {
    await fetch('/api/admin/logout', { method: 'POST' }).catch(() => {});
    router.refresh();
  };

  return (
    <aside
      className={cn(
        'sticky top-0 hidden h-screen shrink-0 flex-col bg-[#0F172A] text-white transition-[width] duration-200 ease-out lg:flex',
        collapsed ? 'w-[72px]' : 'w-64'
      )}
    >
      {/* Brand + toggle */}
      <div
        className={cn(
          'flex items-center border-b border-white/10 py-[1.05rem]',
          collapsed ? 'flex-col gap-2 px-2' : 'gap-2.5 px-4'
        )}
      >
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary text-white shadow-lg shadow-primary/30">
          <Scale className="h-5 w-5" aria-hidden="true" />
        </span>
        {!collapsed && (
          <div className="min-w-0 flex-1 leading-tight">
            <p className="font-display text-sm font-bold">Justiceland</p>
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-accent">Admin</p>
          </div>
        )}
        <button
          type="button"
          onClick={toggle}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-white/55 transition-colors hover:bg-white/10 hover:text-white"
          aria-label={collapsed ? 'Open sidebar' : 'Close sidebar'}
          aria-expanded={!collapsed}
          title={collapsed ? 'Open sidebar' : 'Close sidebar'}
        >
          {collapsed ? <PanelLeftOpen className="h-[18px] w-[18px]" /> : <PanelLeftClose className="h-[18px] w-[18px]" />}
        </button>
      </div>

      {/* Nav */}
      <nav className={cn('flex-1 overflow-y-auto overflow-x-hidden', collapsed ? 'px-2 py-3' : 'p-3')}>
        {!collapsed && (
          <p className="px-3 pb-2 pt-2 text-[10px] font-semibold uppercase tracking-wider text-white/35">
            Manage
          </p>
        )}
        <ul className="space-y-1">
          {ADMIN_NAV.map((item) => {
            const active = pathname === item.href;
            const Icon = item.icon;
            const count = badges[item.href] > 0 ? badges[item.href] : 0;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  title={collapsed ? `${item.label}${count ? ` (${count})` : ''}` : undefined}
                  aria-label={collapsed ? item.label : undefined}
                  className={cn(
                    'group relative flex items-center rounded-xl text-sm font-medium transition-colors',
                    collapsed ? 'h-11 justify-center' : 'gap-3 px-3 py-2.5',
                    active ? 'bg-white/10 text-white' : 'text-white/55 hover:bg-white/5 hover:text-white'
                  )}
                >
                  {active && collapsed && (
                    <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r bg-accent" aria-hidden="true" />
                  )}
                  <Icon
                    className={cn(
                      'shrink-0 transition-colors',
                      collapsed ? 'h-5 w-5' : 'h-4 w-4',
                      active ? 'text-accent' : 'text-white/45 group-hover:text-white/80'
                    )}
                    aria-hidden="true"
                  />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                  {count > 0 &&
                    (collapsed ? (
                      <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-accent ring-2 ring-[#0F172A]" aria-hidden="true" />
                    ) : (
                      <span className="ml-auto rounded-full bg-accent px-2 py-0.5 text-[11px] font-bold text-[#241B02]">
                        {count}
                      </span>
                    ))}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Footer */}
      <div className={cn('border-t border-white/10', collapsed ? 'space-y-1 px-2 py-3' : 'p-3')}>
        {collapsed ? (
          <span
            className="mx-auto mb-1 grid h-8 w-8 place-items-center rounded-full bg-white/10 text-xs font-semibold uppercase text-white/80"
            title={adminEmail}
          >
            {adminEmail?.charAt(0) || 'A'}
          </span>
        ) : (
          <div className="mb-1 flex items-center gap-2.5 rounded-xl px-3 py-2">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/10 text-xs font-semibold uppercase text-white/80">
              {adminEmail?.charAt(0) || 'A'}
            </span>
            <p className="min-w-0 truncate text-xs text-white/50">{adminEmail}</p>
          </div>
        )}
        <Link
          href="/"
          title={collapsed ? 'Back to site' : undefined}
          aria-label={collapsed ? 'Back to site' : undefined}
          className={cn(
            'flex items-center rounded-lg text-sm text-white/55 transition-colors hover:bg-white/5 hover:text-white',
            collapsed ? 'h-10 justify-center' : 'gap-2 px-3 py-2'
          )}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {!collapsed && 'Back to site'}
        </Link>
        <button
          type="button"
          onClick={logout}
          title={collapsed ? 'Log out' : undefined}
          aria-label={collapsed ? 'Log out' : undefined}
          className={cn(
            'mt-0.5 flex w-full items-center rounded-lg text-sm text-red-300 transition-colors hover:bg-red-500/10 hover:text-red-200',
            collapsed ? 'h-10 justify-center' : 'gap-2 px-3 py-2'
          )}
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          {!collapsed && 'Log out'}
        </button>
      </div>
    </aside>
  );
}
