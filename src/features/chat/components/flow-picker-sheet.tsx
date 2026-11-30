import type { BottomSheetModal } from '@gorhom/bottom-sheet';
import { BottomSheetFlatList } from '@gorhom/bottom-sheet';
import { forwardRef, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { EmptyState } from '@/components/ui/empty-state';
import { ListItem } from '@/components/ui/list-item';
import { SheetHeader, SheetModal } from '@/components/ui/sheet';
import type { FlowListItem, FlowScope } from '@/features/flows/api/use-flows';
import { useFlows } from '@/features/flows/api/use-flows';
import { useApprovedWhatsappTemplates } from '@/features/whatsapp-templates/api/use-whatsapp-templates';

interface FlowPickerSheetProps {
  workspaceId: string;
  /** Set while the WhatsApp messaging window is closed: lists only the template-first flows of
   * this WhatsApp number (`inboxId`), the one kind the server still accepts. */
  templateInboxId?: string;
  onSelect: (flow: FlowListItem) => void;
  onClose: () => void;
}

const TEMPLATE_START_TYPE = 'sendWaTemplateMessage';

/** "Send flow" composer entry: lists flows filtered to `active && enableInInbox` — per the plan's
 * verified backend note, only flows meeting both are valid to trigger from the inbox composer
 * (the endpoint doesn't reject others itself, but the web app applies this same filter when
 * building its own picker). */
export const FlowPickerSheet = forwardRef<BottomSheetModal, FlowPickerSheetProps>(
  function FlowPickerSheet({ workspaceId, templateInboxId, onSelect, onClose }, ref) {
    const { t } = useTranslation();

    // The flows endpoint needs the WhatsApp integration id (it returns nothing without one); it
    // comes with the inbox's approved templates, the same query the template sheet already uses.
    const isTemplateOnly = templateInboxId !== undefined;
    const templates = useApprovedWhatsappTemplates(
      workspaceId,
      templateInboxId ?? '',
      isTemplateOnly,
    );
    const integrationWhatsappId = templates.data?.[0]?.integrationWhatsapp.id;
    const scope: FlowScope | undefined = integrationWhatsappId
      ? { startType: TEMPLATE_START_TYPE, integrationWhatsappId }
      : undefined;

    // Until the integration resolves a template-only picker has nothing to list.
    const isAwaitingScope = isTemplateOnly && scope === undefined;
    const flowsQuery = useFlows(workspaceId, scope, !isAwaitingScope);
    const data = flowsQuery.data;
    const isLoading = flowsQuery.isLoading || templates.isLoading;

    const flows = useMemo(
      () =>
        isAwaitingScope ? [] : (data ?? []).filter((flow) => flow.active && flow.enableInInbox),
      [data, isAwaitingScope],
    );

    return (
      <SheetModal ref={ref} snapPoints={['60%', '90%']}>
        <SheetHeader title={t('chat.sendFlow')} onClose={onClose} />
        <BottomSheetFlatList
          data={flows}
          keyExtractor={(flow) => flow.id}
          ListEmptyComponent={!isLoading ? <EmptyState title={t('flows.empty')} /> : undefined}
          renderItem={({ item }) => (
            <ListItem title={item.name} showChevron onPress={() => onSelect(item)} />
          )}
        />
      </SheetModal>
    );
  },
);
