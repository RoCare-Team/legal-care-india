import { AdminPageHeader } from '@/components/admin/DataTable';
import WhatsAppInbox from '@/components/admin/WhatsAppInbox';

/**
 * /admin/whatsapp — messages sent to Justiceland's WhatsApp business number,
 * received through Limbu's webhook, with replies sent from here.
 */
export const dynamic = 'force-dynamic';

export default function AdminWhatsAppPage() {
  return (
    <div>
      <AdminPageHeader
        title="WhatsApp Inbox"
        subtitle="Messages to your WhatsApp business number. Updates every 10 seconds."
      />
      <WhatsAppInbox />
    </div>
  );
}
