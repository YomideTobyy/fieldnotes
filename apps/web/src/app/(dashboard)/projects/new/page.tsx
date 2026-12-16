import { requireUser } from '../../../../lib/server';
import { NewProjectForm } from './new-project-form';
import { getT } from '../../../../i18n/server';

export default async function NewProjectPage() {
  const t = await getT();
  const { user } = await requireUser();
  return (
    <>
      <h1>{t('projects.createProject2')}</h1>
      {user.canCreateProjects ? (
        <>
          <p className="muted">
            {t('projects.projectHoldsOneStudyIts')}
          </p>
          <NewProjectForm />
        </>
      ) : (
        <p className="notice info" role="status">
          {t('projects.startingNewProjectsTurnedOff')}
        </p>
      )}
    </>
  );
}
