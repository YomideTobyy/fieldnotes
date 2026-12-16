'use client';

import { MAX_TRANSCRIPT_CHARACTERS, textFromTranscriptFile, TRANSCRIPT_FILE_EXTENSIONS, type TranscriptView } from '@fieldnotes/shared';
import { useEffect, useRef, useState, useTransition } from 'react';
import { saveTranscriptAction } from '../actions';
import { useT } from '../../../../../../i18n/client';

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
  const t = useT();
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
      setNotice({ ok: false, message: t('transcript.chooseTextFileValueWord', { value: TRANSCRIPT_FILE_EXTENSIONS.join(', ') }) });
      return;
    }
    const content = textFromTranscriptFile(file.name, await file.text());
    if (text.trim() !== '' && !window.confirm(t('transcript.replaceTextBoxThisFile'))) return;
    setText(content);
    setNotice({ ok: true, message: t('transcript.loadedNameCheckThenSave', { name: file.name }) });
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
      setNotice({ ok: true, message: result.transcript ? t('transcript.saved') : t('transcript.transcriptRemoved') });
    });
  }

  return (
    <div className="transcript" data-testid="transcript">
      <div className="transcript-head">
        <h5>{t('transcript.transcript')}</h5>
        {saved && !dirty && (
          <a href={downloadHref} download={fileName} data-testid="download-transcript">
            {t('transcript.downloadTxt')}
          </a>
        )}
      </div>
      <p className="muted">
        {saved
          ? t('transcript.lastSavedByUpdatedbynameValue', { updatedByName: saved.updatedBy.name, value: t.when(saved.updatedAt) })
          : t('transcript.noTranscriptYetUploadOne')}
      </p>
      <textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        maxLength={MAX_TRANSCRIPT_CHARACTERS}
        aria-label={t('transcript.transcript')}
        placeholder={t('transcript.interviewerParticipant')}
        spellCheck
      />
      <div className="transcript-actions">
        <button className="button" type="button" onClick={save} disabled={pending || !dirty}>
          {pending ? t('transcript.saving') : t('transcript.saveTranscript')}
        </button>
        <button className="button secondary" type="button" onClick={() => fileInput.current?.click()} disabled={pending}>
          {t('transcript.uploadFile')}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept={TRANSCRIPT_FILE_EXTENSIONS.join(',')}
          hidden
          aria-label={t('transcript.transcriptFile')}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void upload(file);
          }}
        />
        {dirty && <span className="muted">{t('transcript.notSavedYet')}</span>}
        <span className="muted transcript-count">{t('transcript.valueCharacters', { value: t.number(text.length) })}</span>
      </div>
      {notice && (
        <p className={`notice ${notice.ok ? 'info' : 'error'}`} role={notice.ok ? 'status' : 'alert'} data-testid="transcript-notice">
          {notice.message}
        </p>
      )}
    </div>
  );
}
