'use client';

import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import WhatsAppChat from './WhatsAppChat';

/**
 * WhatsAppChatModal — a lawyer's WhatsApp chat over the Lawyers table: read
 * the whole history and reply without leaving the list.
 *
 * @param {object} props
 * @param {string} props.phone     91XXXXXXXXXX
 * @param {string} props.name
 * @param {string} [props.lawyerId]
 * @param {() => void} props.onClose
 */
export default function WhatsAppChatModal({ phone, name, lawyerId, onClose }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-2 sm:p-6" role="dialog" aria-modal="true" aria-label={`WhatsApp chat with ${name}`}>
      <div className="absolute inset-0 bg-ink/55 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
      <div className="relative flex h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-black/5">
        {/* A thin WhatsApp-green band, so the popup reads as WhatsApp at a glance. */}
        <div className="h-1.5 shrink-0 bg-gradient-to-r from-[#00a884] to-[#25d366]" aria-hidden="true" />
        <WhatsAppChat phone={phone} name={name} lawyerId={lawyerId} onClose={onClose} />
      </div>
    </div>,
    document.body
  );
}
