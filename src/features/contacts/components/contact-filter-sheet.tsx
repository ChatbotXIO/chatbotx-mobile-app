import type { BottomSheetModal } from '@gorhom/bottom-sheet';
import { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { SheetModal } from '@/components/ui/sheet';
import { Text } from '@/components/ui/text';
import { TagFilterSection } from '@/features/contacts/components/tag-filter-section';
import { getTagIds, setTagIds, type ContactFilter } from '@/features/contacts/lib/contact-filter';
import { useTheme } from '@/theme/use-theme';

interface ContactFilterSheetProps {
  sheetRef: RefObject<BottomSheetModal | null>;
  workspaceId: string | null;
  contactFilter: ContactFilter | undefined;
  onChange: (filter: ContactFilter | undefined) => void;
}

/** Filter sheet for the contacts list — currently just the Tags shortcut over `contactFilter`. */
export function ContactFilterSheet({
  sheetRef,
  workspaceId,
  contactFilter,
  onChange,
}: ContactFilterSheetProps) {
  const { t } = useTranslation();
  const { spacing } = useTheme();
  const insets = useSafeAreaInsets();

  return (
    <SheetModal ref={sheetRef} snapPoints={['60%']} scrollable>
      <BottomSheetScrollView
        contentContainerStyle={{
          padding: spacing.md,
          paddingBottom: insets.bottom + spacing.md,
          gap: spacing.md,
        }}
      >
        <Text variant="title">{t('contacts.filters')}</Text>
        <TagFilterSection
          workspaceId={workspaceId}
          label={t('contacts.filterTags')}
          selectedIds={getTagIds(contactFilter)}
          onChange={(ids) => onChange(setTagIds(contactFilter, ids))}
        />
        <Button
          label={t('contacts.clearFilters')}
          variant="secondary"
          onPress={() => onChange(undefined)}
        />
        <Button
          label={t('common.done')}
          variant="primary"
          onPress={() => sheetRef.current?.dismiss()}
        />
      </BottomSheetScrollView>
    </SheetModal>
  );
}
