import type { ProjectAi } from '@fieldnotes/shared';
import { ProjectAiRecord, ProjectAiStatus } from '../../../../../components/project-ai';
import { getT } from '../../../../../i18n/server';
import { load, requireProject } from '../../../../../lib/server';

/** Whether this project uses AI, and who decided that: for every member (leads change it in Settings). */
export default async function ProjectAiPage({ params }: { params: Promise<{ projectId: string }> }) {
  const t = await getT();
  const { projectId } = await params;
  const { project, accessToken } = await requireProject(projectId);
  const ai = await load<ProjectAi>(`/projects/${project.id}/ai`, accessToken);
  return (
    <>
      <h2>{t('aiSwitch.title')}</h2>
      <section className="card">
        <p className="muted">{t('aiSwitch.intro')}</p>
        <ProjectAiStatus ai={ai} />
        <ProjectAiRecord ai={ai} />
      </section>
    </>
  );
}
