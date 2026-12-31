import { Redirect, router } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TextInputInstance } from 'react-native';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';

import { describeAuthError } from '@/lib/describe-auth-error';
import { changePassword } from '@/api/auth-endpoints';
import { clearAuthToken } from '@/api/auth-token';
import { Button } from '@/components/ui/button';
import { ErrorBanner } from '@/components/ui/error-banner';
import { Screen } from '@/components/ui/screen';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { useSignOut, useSignOutLocally } from '@/features/auth/use-sign-out';
import { useAuthStore } from '@/stores/use-auth-store';
import { useTheme } from '@/theme/use-theme';

/**
 * Forced password-change screen — reached when `/v1/me` reports
 * `mustChangePassword: true` (reseller-provisioned temporary password). Every other
 * mobile-authenticated call is blocked server-side until this completes, so the only ways
 * out are a successful change and signing out.
 */
export default function ChangePasswordScreen() {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const status = useAuthStore((state) => state.status);
  const signOut = useSignOut();
  const signOutLocally = useSignOutLocally();
  const setMustChangePassword = useAuthStore((state) => state.setMustChangePassword);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [isCurrentPasswordVisible, setIsCurrentPasswordVisible] = useState(false);
  const [isNewPasswordVisible, setIsNewPasswordVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const newPasswordInputRef = useRef<TextInputInstance>(null);

  const handleSubmit = async () => {
    // The keyboard's done key also lands here, past the disabled button.
    if (isSubmitting) return;
    setError(null);
    setIsSubmitting(true);
    const userId = useAuthStore.getState().user?.id;
    try {
      await changePassword(currentPassword, newPassword);
      const session = useAuthStore.getState();
      if (session.user?.id !== userId) {
        // The session ended meanwhile, and the answer has stored a token pair of its user. A user
        // who signed in since would act with it, so that session ends too: without a revoke, which
        // could leave it running for as long as the server takes to answer.
        if (session.status === 'signed-out') await clearAuthToken();
        else await signOutLocally({ revokeToken: false });
        return;
      }
      setMustChangePassword(false);
      router.replace('/');
    } catch (err) {
      setError(describeAuthError(err, t));
    } finally {
      setIsSubmitting(false);
    }
  };

  const canSubmit = currentPassword.length > 0 && newPassword.length >= 8 && !isSubmitting;

  // The `(auth)` layout only sends signed-in users away, so signing out here has to leave by itself.
  if (status === 'signed-out') return <Redirect href="/(auth)/sign-in" />;

  return (
    <Screen>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}
      >
        <ScrollView
          contentContainerStyle={[styles.scrollContent, { padding: spacing.lg }]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={[styles.form, { gap: spacing.md }]}>
            <Text variant="heading">{t('auth.changePassword')}</Text>
            <Text variant="body" color="secondary">
              {t('auth.changePasswordRequired')}
            </Text>

            {error ? <ErrorBanner message={error} /> : null}

            <TextField
              label={t('auth.currentPassword')}
              value={currentPassword}
              onChangeText={setCurrentPassword}
              secureTextEntry={!isCurrentPasswordVisible}
              autoCapitalize="none"
              textContentType="password"
              returnKeyType="next"
              blurOnSubmit={false}
              onSubmitEditing={() => newPasswordInputRef.current?.focus()}
              trailingIcon={isCurrentPasswordVisible ? 'eye-off' : 'eye'}
              trailingIconAccessibilityLabel={
                isCurrentPasswordVisible ? t('auth.hidePassword') : t('auth.showPassword')
              }
              onTrailingIconPress={() => setIsCurrentPasswordVisible((visible) => !visible)}
            />
            <TextField
              ref={newPasswordInputRef}
              label={t('auth.newPassword')}
              value={newPassword}
              onChangeText={setNewPassword}
              secureTextEntry={!isNewPasswordVisible}
              autoCapitalize="none"
              textContentType="newPassword"
              returnKeyType="done"
              blurOnSubmit
              onSubmitEditing={handleSubmit}
              trailingIcon={isNewPasswordVisible ? 'eye-off' : 'eye'}
              trailingIconAccessibilityLabel={
                isNewPasswordVisible ? t('auth.hidePassword') : t('auth.showPassword')
              }
              onTrailingIconPress={() => setIsNewPasswordVisible((visible) => !visible)}
            />

            <Button
              label={t('auth.changePassword')}
              onPress={handleSubmit}
              loading={isSubmitting}
              disabled={!canSubmit}
              size="lg"
              fullWidth
            />
            {/* A late answer would end the session of the next user. */}
            <Button
              label={t('auth.signOut')}
              variant="ghost"
              onPress={signOut}
              disabled={isSubmitting}
              fullWidth
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  form: {
    width: '100%',
  },
});
