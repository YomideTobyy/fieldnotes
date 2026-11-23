import Link from 'next/link';
import { requireAdmin } from '../../../../lib/server';
import { NewUserForm } from './new-user-form';

export default async function NewUserPage() {
  await requireAdmin();
  return (
    <>
      <p>
        <Link href="/users">&larr; Users</Link>
      </p>
      <h1>New user</h1>
      <NewUserForm />
    </>
  );
}
