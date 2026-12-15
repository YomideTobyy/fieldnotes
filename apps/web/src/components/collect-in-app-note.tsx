import Link from 'next/link';

/**
 * For research leads, on the Participants and Submissions pages (Phase 9):
 * where the data comes from (the mobile app), and a warning when they have
 * no participant prefix of their own in this project.
 */
export function CollectInAppNote({ base, myPrefix }: { base: string; myPrefix: string | null }) {
  return (
    <>
      <p className="notice info" data-testid="collect-in-app">
        Participants, surveys and interviews are collected in the <strong>FieldNotes mobile app</strong>. Field workers
        install it, create an account and join this project with its join code (on the{' '}
        <Link href={`${base}/team`}>Team page</Link>), where you also give each of them a participant prefix.
      </p>
      {!myPrefix && (
        <p className="notice error" role="alert" data-testid="no-own-prefix">
          You have no participant prefix in this project, so you can&apos;t add participants in the app yourself.{' '}
          <Link href={`${base}/team`}>Set one on the Team page</Link> (for example your initials).
        </p>
      )}
    </>
  );
}
