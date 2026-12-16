import { EmailChange } from '../../src/auth/email-change';
import { t } from '../../src/i18n';
import { goBack, Screen } from '../../src/ui/kit';

export default function EmailScreen() {
  return (
    <Screen title={t('emailChange.title')} back={() => goBack('/account')}>
      <EmailChange />
    </Screen>
  );
}
