import { t } from '../../src/i18n';
import { PreferencesCard } from '../../src/preferences/preferences-card';
import { goBack, Screen } from '../../src/ui/kit';

export default function PreferencesScreen() {
  return (
    <Screen title={t('preferences.title')} back={() => goBack('/account')}>
      <PreferencesCard />
    </Screen>
  );
}
