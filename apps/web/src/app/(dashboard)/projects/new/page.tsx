import { requireUser } from '../../../../lib/server';
import { NewProjectForm } from './new-project-form';

export default async function NewProjectPage() {
  const { user } = await requireUser();
  return (
    <>
      <h1>Create a project</h1>
      {user.canCreateProjects ? (
        <>
          <p className="muted">
            A project holds one study: its forms, its team and its data, kept apart from every other project on this
            server. You become its research lead.
          </p>
          <NewProjectForm />
        </>
      ) : (
        <p className="notice info" role="status">
          Starting new projects is turned off on this server. Ask the person who runs it, or join a project with its code.
        </p>
      )}
    </>
  );
}
