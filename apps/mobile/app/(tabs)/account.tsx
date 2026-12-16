import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { emailChangeStatus } from '../../src/auth/account';
import { useSession, useSessionState } from '../../src/auth/session-context';
import { useForms } from '../../src/forms/forms-context';
import { t } from '../../src/i18n';
import { Button, List, ListRow, LoadingScreen, Screen } from '../../src/ui/kit';
import { APP_VERSION, MenuButton, SignOutSheet } from '../../src/ui/menu';
import { useStyles } from '../../src/ui/theme';

/** Who is signed in, and a row for everything about the account. */
export default function Account() {
  const session = useSession();
  const state = useSessionState();
  const { projects } = useForms();
  const styles = useStyles();
  const [canChangeEmail, setCanChangeEmail] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  useEffect(() => {
    void emailChangeStatus(session).then((status) => setCanChangeEmail(status?.available === true));
  }, [session]);
  if (state.status !== 'signed_in') return <LoadingScreen />;

  return (
    <Screen inTabs title={t('tabs.account')} right={<MenuButton />}>
      <View style={styles.card}>
        <Text style={styles.strong}>{state.user.name}</Text>
        <Text style={styles.muted} testID="signed-in-as">
          {state.user.email}
        </Text>
      </View>

      <List>
        <ListRow first link icon="tune" title={t('preferences.title')} detail={t('account.preferencesDetail')} onPress={() => router.push('/account/preferences')} />
        <ListRow link icon="edit" title={t('account.name')} onPress={() => router.push('/account/name')} />
        {canChangeEmail && <ListRow link icon="mail-outline" title={t('account.email')} onPress={() => router.push('/account/email')} />}
        <ListRow link icon="lock" title={t('account.password')} onPress={() => router.push('/account/password')} />
        <ListRow link icon="devices" title={t('account.otherDevices')} onPress={() => router.push('/account/devices')} />
        <ListRow link icon="folder-open" title={t('account.yourProjects')} detail={t('labels.projects', { count: projects.length })} onPress={() => router.push('/account/projects')} />
      </List>

      <List>
        <ListRow first icon="dns" title={t('account.server')} detail={state.serverUrl} testID="server-address" />
        <ListRow icon="info-outline" title={t('account.appVersion')} detail={APP_VERSION} testID="app-version" />
      </List>

      <Button kind="dangerQuiet" icon="logout" label={t('menu.signOut')} onPress={() => setSigningOut(true)} />
      <SignOutSheet open={signingOut} onClose={() => setSigningOut(false)} />
    </Screen>
  );
}
