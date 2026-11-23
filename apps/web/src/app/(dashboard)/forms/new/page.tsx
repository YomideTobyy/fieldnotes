import { requireAdmin } from '../../../../lib/server';
import { NewFormForm } from './new-form';

export default async function NewFormPage() {
  await requireAdmin();
  return (
    <>
      <h1>New form</h1>
      <p className="muted">
        Give the form a title. Next you add its questions; enumerators see it once you publish it.
      </p>
      <NewFormForm />
    </>
  );
}
