import { requireLead } from '../../../../../../lib/server';
import { NewFormForm } from './new-form';

export default async function NewFormPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { project } = await requireLead(projectId);
  return (
    <>
      <h1>New form</h1>
      <p className="muted">
        Give the form a title. Next you add its questions; field workers get it once you publish it.
      </p>
      <NewFormForm projectId={project.id} />
    </>
  );
}
