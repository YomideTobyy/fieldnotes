import { requireLead } from '../../../../../../lib/server';
import { NewFormForm } from './new-form';
import { getT } from '../../../../../../i18n/server';

export default async function NewFormPage({ params }: { params: Promise<{ projectId: string }> }) {
  const t = await getT();
  const { projectId } = await params;
  const { project } = await requireLead(projectId);
  return (
    <>
      <h1>{t('forms.newForm')}</h1>
      <p className="muted">
        {t('forms.giveFormTitleNextYou')}
      </p>
      <NewFormForm projectId={project.id} />
    </>
  );
}
