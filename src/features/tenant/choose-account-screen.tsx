import { Redirect, router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView } from 'react-native';

import type { SharedAccount } from '@/api/shared-sign-in';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { ErrorBanner } from '@/components/ui/error-banner';
import { ListItem } from '@/components/ui/list-item';
import { Screen } from '@/components/ui/screen';
import { Card } from '@/components/ui/surface';
import { Text } from '@/components/ui/text';
import { useResolvedScheme, useTheme } from '@/theme/use-theme';

import { leaveSharedSignIn, useSharedSignIn } from './use-shared-sign-in';

const SIGN_IN = '/(auth)/sign-in';
const backToSignIn = () => router.dismissTo(SIGN_IN);

/** Lists the whitelabels the typed email and password match. Its data exists in memory only, so
 * opening it any other way, or spending a code, leads back to sign-in. */
export function ChooseAccountScreen() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const scheme = useResolvedScheme();
  const { matches, isSubmitting, errorMessage, choose } = useSharedSignIn();
  const [chosenOrigin, setChosenOrigin] = useState<string | null>(null);

  // False when opened by a link. The router may not be ready then, so that takes a <Redirect>.
  const [hadMatches] = useState(matches !== null);

  // On blur, not only on unmount: a link can open another sign-in screen on top of this one.
  useFocusEffect(useCallback(() => leaveSharedSignIn, []));
  // Only while focused, so that a covered screen does not navigate; it does once it is back on top.
  useFocusEffect(
    useCallback(() => {
      if (hadMatches && !matches) backToSignIn();
    }, [hadMatches, matches]),
  );

  if (!matches) return hadMatches ? <Screen /> : <Redirect href={SIGN_IN} />;

  function handleChoose(account: SharedAccount) {
    setChosenOrigin(account.origin);
    void choose(account);
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}>
        <Text variant="heading">{t('auth.chooseAccount')}</Text>
        <Text variant="body" color="secondary">
          {t('auth.chooseAccountBody')}
        </Text>

        {errorMessage ? <ErrorBanner message={errorMessage} /> : null}

        {matches.accounts.map((account) => {
          // Named after the logo's own color, as on the web: the light logo is for a dark theme.
          const logo = scheme === 'dark' ? account.logoLightUrl : account.logoDarkUrl;
          const isEntering = isSubmitting && account.origin === chosenOrigin;
          const hasNamesake = matches.accounts.some(
            (other) => other !== account && other.name === account.name,
          );
          return (
            <Card key={account.origin}>
              <ListItem
                title={account.name}
                subtitle={hasNamesake ? account.domain : undefined}
                leading={logo ? <Avatar uri={logo} name={account.name} size={44} /> : undefined}
                trailing={isEntering ? <ActivityIndicator /> : undefined}
                showChevron={!isEntering}
                disabled={isSubmitting}
                onPress={() => handleChoose(account)}
              />
            </Card>
          );
        })}

        <Button label={t('auth.backToSignIn')} variant="ghost" onPress={backToSignIn} fullWidth />
      </ScrollView>
    </Screen>
  );
}
