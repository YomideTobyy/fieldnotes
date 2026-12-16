import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { useSession, useSessionState } from '../auth/session-context';
import { useForms } from '../forms/forms-context';
import { formsText } from '../forms/forms-text';
import { t } from '../i18n';
import { useInterviews } from '../interviews/interviews-context';
import { workOn } from '../interviews/work';
import { Button, IconButton, List, ListRow, Sheet } from './kit';
import { useStyles } from './theme';

export const APP_VERSION = Constants.expoConfig?.version ?? '';

type View = 'menu' | 'forms' | 'about' | 'signOut' | null;

/** The header's menu: the things you need now and then. */
export function MenuButton() {
  const [view, setView] = useState<View>(null);
  const styles = useStyles();
  const { update, status, syncedAt } = useForms();
  const close = () => setView(null);

  return (
    <>
      <IconButton icon="menu" label={t('menu.open')} onPress={() => setView('menu')} />
      <Sheet open={view === 'menu'} onClose={close} title={t('menu.title')} testID="menu">
        <List>
          <ListRow
            first
            icon="refresh"
            title={t('menu.updateForms')}
            onPress={() => {
              setView('forms');
              void update();
            }}
          />
          <ListRow
            icon="group-add"
            title={t('menu.joinProject')}
            onPress={() => {
              close();
              router.push('/join');
            }}
          />
          <ListRow icon="info-outline" title={t('menu.about')} onPress={() => setView('about')} />
          <ListRow icon="logout" danger title={t('menu.signOut')} onPress={() => setView('signOut')} />
        </List>
      </Sheet>
      <Sheet open={view === 'forms'} onClose={close} title={t('menu.updateForms')} testID="forms-result">
        <Text style={styles.text} accessibilityLiveRegion="polite">
          {formsText(status, syncedAt)}
        </Text>
        <Button label={t('common.ok')} onPress={close} busy={status.kind === 'updating'} />
      </Sheet>
      <Sheet open={view === 'about'} onClose={close} title={t('menu.about')} testID="about">
        <Text style={styles.text}>{t('menu.aboutText')}</Text>
        <Text style={styles.muted}>{t('menu.version', { version: APP_VERSION })}</Text>
        <Button label={t('common.ok')} onPress={close} />
      </Sheet>
      <SignOutSheet open={view === 'signOut'} onClose={close} />
    </>
  );
}

/** Asks before signing out; says what is not sent yet. */
export function SignOutSheet({ open, onClose }: { open: boolean; onClose(): void }) {
  const session = useSession();
  const state = useSessionState();
  const interviews = useInterviews();
  const styles = useStyles();
  const { unsent } = workOn(interviews, interviews.fieldwork);
  const email = state.status === 'signed_in' ? state.user.email : '';
  return (
    <Sheet open={open} onClose={onClose} title={unsent > 0 ? t('menu.notSentYet', { count: unsent }) : t('menu.signOutTitle')} testID="confirm-sign-out">
      <Text style={styles.text}>{unsent > 0 ? t('menu.notSentText', { email }) : t('menu.signOutText')}</Text>
      <Button kind="danger" label={unsent > 0 ? t('menu.signOutAnyway') : t('menu.signOutYes')} onPress={() => void session.signOut()} />
      <Button kind="secondary" label={t('menu.stay')} onPress={onClose} />
    </Sheet>
  );
}
