import { requireLead } from '../../../../../lib/server';
import { ProjectSettingsForm } from './settings-form';

/** Rename the project, or change its description (research leads only). */
export default async function SettingsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { project } = await requireLead(projectId);
  return (
    <>
      <h2>Settings</h2>
      <ProjectSettingsForm projectId={project.id} name={project.name} description={project.description ?? ''} />
    </>
  );
}
