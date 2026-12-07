import {
  BottomSheetScrollView,
  BottomSheetTextInput,
  type BottomSheetModal,
} from '@gorhom/bottom-sheet';
import { useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { Button } from '@/components/ui/button';
import { ErrorBanner } from '@/components/ui/error-banner';
import { SheetHeader, SheetModal } from '@/components/ui/sheet';
import { Text } from '@/components/ui/text';
import { useToast } from '@/components/ui/toast';
import type { ContactDetail } from '@/features/contacts/api/use-contact-detail';
import { useContactEditPermissions } from '@/features/contacts/api/use-contact-edit-permissions';
import {
  useUpdateContact,
  type ContactEditChanges,
  type ContactEditFields,
  type ContactEditValues,
} from '@/features/contacts/api/use-update-contact';
import { validateCustomFieldValue } from '@/features/contacts/lib/validate-custom-field-value';
import { describeApiError } from '@/lib/describe-api-error';
import { useTheme } from '@/theme/use-theme';

interface ContactEditorSheetProps {
  sheetRef: RefObject<BottomSheetModal | null>;
  workspaceId: string;
  contact: ContactDetail;
  onDismiss: () => void;
}

/** Mounted afresh for each open, so cancelled edits and errors never leak into the next session. */
export function ContactEditorSheet({
  sheetRef,
  workspaceId,
  contact,
  onDismiss,
}: ContactEditorSheetProps) {
  const { t } = useTranslation();
  const { colors, spacing, radius } = useTheme();
  const showToast = useToast();
  const { canEditContact, canEditEmailAndPhone } = useContactEditPermissions(workspaceId);
  const update = useUpdateContact(workspaceId, contact.id);
  const submitting = useRef(false);
  const [values, setValues] = useState<ContactEditValues>(() => ({
    firstName: contact.firstName ?? '',
    lastName: contact.lastName ?? '',
    email: contact.email ?? '',
    phoneNumber: contact.phoneNumber ?? '',
  }));

  const fields: ContactEditFields[] = canEditEmailAndPhone
    ? ['firstName', 'lastName', 'email', 'phoneNumber']
    : ['firstName', 'lastName'];
  const changes: ContactEditChanges = {};
  for (const field of fields) {
    if (values[field].trim() !== (contact[field] ?? '').trim())
      changes[field] = values[field].trim();
  }
  const invalidField =
    (changes.email !== undefined && validateCustomFieldValue('email', changes.email)) ||
    (changes.phoneNumber !== undefined &&
      validateCustomFieldValue('phoneNumber', changes.phoneNumber));
  const canSave =
    canEditContact && Object.keys(changes).length > 0 && !invalidField && !update.isSuccess;
  const labels = {
    firstName: t('contacts.firstName'),
    lastName: t('contacts.lastName'),
    email: t('contacts.email'),
    phoneNumber: t('contacts.phone'),
  };

  function handleSave() {
    if (!canSave || submitting.current) return;
    submitting.current = true;
    update.mutate(changes, {
      onSuccess: () => {
        showToast({ message: t('contacts.updated'), tone: 'success' });
        sheetRef.current?.dismiss();
      },
      onError: () => {
        submitting.current = false;
      },
    });
  }

  return (
    <SheetModal ref={sheetRef} snapPoints={['85%']} onDismiss={onDismiss} scrollable>
      <BottomSheetScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: spacing.xxl }}
      >
        <SheetHeader
          title={t('contacts.editContact')}
          onClose={() => sheetRef.current?.dismiss()}
        />
        <View style={{ paddingHorizontal: spacing.md, gap: spacing.md }}>
          {update.error ? <ErrorBanner message={describeApiError(update.error, t)} /> : null}
          {invalidField ? (
            <ErrorBanner message={t(`contacts.customFieldInvalid.${invalidField}`)} />
          ) : null}
          {canEditContact
            ? fields.map((field) => (
                <View key={field} style={{ gap: spacing.xs }}>
                  <Text variant="caption" color="secondary">
                    {labels[field]}
                  </Text>
                  <BottomSheetTextInput
                    accessibilityLabel={labels[field]}
                    value={values[field]}
                    onChangeText={(value) =>
                      setValues((current) => ({ ...current, [field]: value }))
                    }
                    editable={!update.isPending && !update.isSuccess}
                    maxLength={field === 'phoneNumber' ? 20 : 100}
                    autoCapitalize={field === 'email' || field === 'phoneNumber' ? 'none' : 'words'}
                    autoCorrect={false}
                    keyboardType={
                      field === 'email'
                        ? 'email-address'
                        : field === 'phoneNumber'
                          ? 'phone-pad'
                          : 'default'
                    }
                    style={{
                      borderWidth: 1,
                      borderColor: colors.borderSubtle,
                      borderRadius: radius.sm,
                      padding: spacing.md,
                      color: colors.textPrimary,
                    }}
                  />
                </View>
              ))
            : null}
          <Button
            label={t('common.save')}
            accessibilityLabel={t('common.save')}
            disabled={!canSave}
            loading={update.isPending}
            onPress={handleSave}
          />
        </View>
      </BottomSheetScrollView>
    </SheetModal>
  );
}
