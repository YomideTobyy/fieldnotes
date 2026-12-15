import type { ProjectRole } from '@fieldnotes/shared';

/**
 * What to say when this person has no participant prefix in a project
 * (Phase 9): exactly what to do, and who can do it.
 *
 * A prefix (like "TO") makes participant codes TO-001, TO-002... Only a
 * research lead of the project can set one, on the dashboard's Team page.
 */
export function missingPrefixHelp(projectName: string, role: ProjectRole): string {
  const after = 'Then come back to the home screen and tap "Update forms".';
  if (role === 'OWNER') {
    return (
      `You don't have a participant prefix in "${projectName}" yet. You are a research lead here, so you can set ` +
      `it yourself: open the FieldNotes dashboard in a browser, go to this project's Team page and type a prefix ` +
      `(for example "TO") next to your name. ${after}`
    );
  }
  return (
    `You don't have a participant prefix in "${projectName}" yet (for example "TO", so your participants become ` +
    `TO-001, TO-002...). Only a research lead of this project can give you one: ask them to open the FieldNotes ` +
    `dashboard, go to the Team page and type a prefix next to your name. ${after}`
  );
}
