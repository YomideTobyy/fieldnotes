'use client';

import { MAX_TRANSCRIPT_CHARACTERS, textFromTranscriptFile, TRANSCRIPT_FILE_EXTENSIONS, type TranscriptView } from '@fieldnotes/shared';
import { useEffect, useRef, useState, useTransition } from 'react';
import { saveTranscriptAction } from '../actions';

/**
 * An interview's transcript, next to the interview: upload a text or
 * subtitle file, paste or type, correct, save. Saving says which version the
 * edit started from, so someone else's newer save is never overwritten
 * (the server refuses, and this says who saved and what to do).
 */
export function TranscriptEditor({
  projectId,
  participantId,
  interviewId,
  transcript,
  downloadHref,
  fileName,
}: {
  projectId: string;
  participantId: string;
  interviewId: string;
  transcript: TranscriptView | null;
  downloadHref: string;
  fileName: string;
}) {
  const [saved, setSaved] = useState<TranscriptView | null>(transcript);
  const [text, setText] = useState(transcript?.text ?? '');
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);
  const dirty = text !== (saved?.text ?? '');

  // Leaving with unsaved changes: the browser asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  async function upload(file: File) {
    const lower = file.name.toLowerCase();
    if (!TRANSCRIPT_FILE_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
      setNotice({ ok: false, message: `Choose a text file (${TRANSCRIPT_FILE_EXTENSIONS.join(', ')}). For a Word document, copy the text and paste it here.` });
      return;
    }
    const content = textFromTranscriptFile(file.name, await file.text());
    if (text.trim() !== '' && !window.confirm('Replace the text in the box with this file?')) return;
    setText(content);
    setNotice({ ok: true, message: `Loaded ${file.name}. Check it, then save.` });
  }

  function save() {
    startTransition(async () => {
      const result = await saveTranscriptAction(projectId, participantId, interviewId, saved?.updatedAt ?? null, text);
      if (!result.ok) {
        setNotice({ ok: false, message: result.message });
        return;
      }
      setSaved(result.transcript);
      setText(result.transcript?.text ?? '');
      setNotice({ ok: true, message: result.transcript ? 'Saved.' : 'Transcript removed.' });
    });
  }

  return (
    <div className="transcript" data-testid="transcript">
      <div className="transcript-head">
        <h5>Transcript</h5>
        {saved && !dirty && (
          <a href={downloadHref} download={fileName} data-testid="download-transcript">
            Download .txt
          </a>
        )}
      </div>
      <p className="muted">
        {saved
          ? `Last saved by ${saved.updatedBy.name}, ${saved.updatedAt.slice(0, 16).replace('T', ' ')} UTC.`
          : 'No transcript yet: upload one (.txt, .srt or .vtt), or paste or type it below.'}
      </p>
      <textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        maxLength={MAX_TRANSCRIPT_CHARACTERS}
        aria-label="Transcript"
        placeholder={'Interviewer: ...\nParticipant: ...'}
        spellCheck
      />
      <div className="transcript-actions">
        <button className="button" type="button" onClick={save} disabled={pending || !dirty}>
          {pending ? 'Saving...' : 'Save transcript'}
        </button>
        <button className="button secondary" type="button" onClick={() => fileInput.current?.click()} disabled={pending}>
          Upload file
        </button>
        <input
          ref={fileInput}
          type="file"
          accept={TRANSCRIPT_FILE_EXTENSIONS.join(',')}
          hidden
          aria-label="Transcript file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void upload(file);
          }}
        />
        {dirty && <span className="muted">Not saved yet</span>}
        <span className="muted transcript-count">{`${text.length.toLocaleString('en')} characters`}</span>
      </div>
      {notice && (
        <p className={`notice ${notice.ok ? 'info' : 'error'}`} role={notice.ok ? 'status' : 'alert'} data-testid="transcript-notice">
          {notice.message}
        </p>
      )}
    </div>
  );
}
