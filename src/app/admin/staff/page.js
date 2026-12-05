import { AdminPageHeader } from '@/components/admin/DataTable';
import StaffManager from '@/components/admin/StaffManager';
import { connectDB } from '@/lib/db';
import Staff from '@/models/Staff';

export const metadata = { title: 'Staff', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/** Admin → Staff: who may sign in to the call tracker app. */
export default async function StaffPage() {
  await connectDB();
  const rows = await Staff.find({}).sort({ createdAt: -1 }).select('name mobile role status lastLoginAt createdAt').lean();
  const staff = rows.map((s) => ({
    id: String(s._id),
    name: s.name,
    mobile: s.mobile,
    role: s.role || 'sales',
    status: s.status,
    lastLoginAt: s.lastLoginAt ? s.lastLoginAt.toISOString() : null,
    createdAt: s.createdAt ? s.createdAt.toISOString() : null,
  }));

  return (
    <div>
      <AdminPageHeader
        title="Staff"
        subtitle="Team members who sign in to the call tracker app with their mobile and an OTP. Their calls show under Call Tracker."
        count={staff.length}
      />
      <StaffManager staff={staff} />
    </div>
  );
}
