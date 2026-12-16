import type { ProjectRole } from '@fieldnotes/shared';
import { t } from '../i18n';

/**
 * What to say when this person has no participant prefix in a project
 * (Phase 9): exactly what to do, and who can do it.
 *
 * A prefix (like "TO") makes participant codes TO-001, TO-002... Only a
 * research lead of the project can set one, on the dashboard's Team page.
 */
export function missingPrefixHelp(projectName: string, role: ProjectRole): string {
  return t(role === 'OWNER' ? 'project.noPrefixLead' : 'project.noPrefix', { projectName });
}
