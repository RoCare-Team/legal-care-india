import { adminGetUsers } from '@/lib/admin';
import { AdminPageHeader } from '@/components/admin/DataTable';
import UsersTable from '@/components/admin/UsersTable';
import { assignmentsByUser } from '@/lib/lawyerAssignments'; // [assign-lawyer] trial feature

export default async function AdminUsersPage() {
  // [assign-lawyer] trial feature: live assignments, for the table's "Lawyer" column.
  const [users, assignments] = await Promise.all([adminGetUsers(), assignmentsByUser()]);

  return (
    <div>
      <AdminPageHeader title="Users" subtitle="All registered client accounts." count={users.length} />
      <UsersTable users={users} assignments={assignments} />
    </div>
  );
}
