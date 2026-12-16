import { useState, type ReactNode } from 'react';
import { ProblemBox, type Problem } from '../ui/field';
import { Banner } from '../ui/kit';

type Outcome = { ok: true; text: string } | ({ ok: false } & Problem);

/** Doing something that needs the server: busy while it runs, then what came of it. */
export function useOutcome(testID: string): { busy: boolean; outcome: ReactNode; run(work: () => Promise<Outcome>): Promise<void> } {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Outcome | null>(null);
  return {
    busy,
    outcome: !note ? null : note.ok ? <Banner tone="ok" announce text={note.text} testID={testID} /> : <ProblemBox problem={note} testID={testID} />,
    async run(work) {
      setBusy(true);
      setNote(null);
      try {
        setNote(await work());
      } finally {
        setBusy(false);
      }
    },
  };
}
