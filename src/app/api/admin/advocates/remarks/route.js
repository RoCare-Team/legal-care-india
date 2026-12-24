import Advocate from '@/models/Advocate';
import { remarksHandlers } from '@/lib/adminRemarks';

export const dynamic = 'force-dynamic';

/**
 * Admin remarks on a lawyer (internal notes, never shown to them).
 *
 *   GET    /api/admin/advocates/remarks?advocateId=…              → { remarks }
 *   POST   /api/admin/advocates/remarks { advocateId, text }      → { remarks }
 *   DELETE /api/admin/advocates/remarks?advocateId=…&id=…         → { remarks }
 */
export const { GET, POST, DELETE } = remarksHandlers(Advocate, 'advocateId', 'Lawyer');
