import type { ProjectAi } from '@fieldnotes/shared';
import { ProjectAiRecord, ProjectAiStatus } from '../../../../../components/project-ai';
import { load, requireLead } from '../../../../../lib/server';
import { AiSwitch } from './ai-switch';
import { ProjectSettingsForm } from './settings-form';
import { getT } from '../../../../../i18n/server';

/** The project's name and description, and its AI switch (research leads only). */
export default async function SettingsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const t = await getT();
  const { projectId } = await params;
  const { project, accessToken } = await requireLead(projectId);
  const ai = await load<ProjectAi>(`/projects/${project.id}/ai`, accessToken);
  return (
    <>
      <h2>{t('settings.settings')}</h2>
      <ProjectSettingsForm projectId={project.id} name={project.name} description={project.description ?? ''} />
      <section className="card" aria-labelledby="ai-heading" id="ai">
        <h3 id="ai-heading">{t('aiSwitch.title')}</h3>
        <p className="muted">{t('aiSwitch.intro')}</p>
        <ProjectAiStatus ai={ai} />
        <AiSwitch projectId={project.id} ai={ai} />
        <ProjectAiRecord ai={ai} />
      </section>
    </>
  );
}
