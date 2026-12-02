import type { BottomSheetModal } from '@gorhom/bottom-sheet';
import { BottomSheetFlatList } from '@gorhom/bottom-sheet';
import { forwardRef } from 'react';
import { useTranslation } from 'react-i18next';

import { EmptyState } from '@/components/ui/empty-state';
import { ErrorBanner } from '@/components/ui/error-banner';
import { ListItem } from '@/components/ui/list-item';
import { SheetHeader, SheetModal } from '@/components/ui/sheet';
import type { FlowListItem } from '@/features/flows/api/use-flows';
import { describeApiError } from '@/lib/describe-api-error';

import { type ClosedWindowFlowScope, useFlowPickerFlows } from '../api/use-flow-picker-flows';

interface FlowPickerSheetProps {
  workspaceId: string;
  /** Set while the messaging window is closed: lists only the template-first flows the server
   * still accepts on this channel. */
  closedWindow?: ClosedWindowFlowScope;
  onSelect: (flow: FlowListItem) => void;
  onClose: () => void;
}

/** "Send flow" composer entry. Only active, inbox-enabled flows can be triggered from the inbox
 * composer; load failures are shown as an error rather than an empty list. */
export const FlowPickerSheet = forwardRef<BottomSheetModal, FlowPickerSheetProps>(
  function FlowPickerSheet({ workspaceId, closedWindow, onSelect, onClose }, ref) {
    const { t } = useTranslation();
    const { flows, isLoading, error } = useFlowPickerFlows(workspaceId, closedWindow);

    return (
      <SheetModal ref={ref} snapPoints={['60%', '90%']}>
        <SheetHeader title={t('chat.sendFlow')} onClose={onClose} />
        <BottomSheetFlatList
          data={flows}
          keyExtractor={(flow) => flow.id}
          ListEmptyComponent={
            error ? (
              <ErrorBanner message={describeApiError(error, t)} />
            ) : !isLoading ? (
              <EmptyState title={t('flows.empty')} />
            ) : undefined
          }
          renderItem={({ item }) => (
            <ListItem title={item.name} showChevron onPress={() => onSelect(item)} />
          )}
        />
      </SheetModal>
    );
  },
);
