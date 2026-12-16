import Link from 'next/link';
import { getT } from '../i18n/server';

/**
 * For research leads, on the Participants and Submissions pages (Phase 9):
 * where the data comes from (the mobile app), and a warning when they have
 * no participant prefix of their own in this project.
 */
export async function CollectInAppNote({ base, myPrefix }: { base: string; myPrefix: string | null }) {
  const t = await getT();
  return (
    <>
      <p className="notice info" data-testid="collect-in-app">
        {t.rich('collect.participantsSurveysInterviewsCollectedFieldnotes', {}, { b: (text) => <strong>{text}</strong>, link: (text) => <Link href={`${base}/team`}>{text}</Link> })}
      </p>
      {!myPrefix && (
        <p className="notice error" role="alert" data-testid="no-own-prefix">
          {t.rich('collect.youHaveNoParticipantPrefix', {}, { link: (text) => <Link href={`${base}/team`}>{text}</Link> })}
        </p>
      )}
    </>
  );
}
