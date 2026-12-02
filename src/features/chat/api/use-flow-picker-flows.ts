import { useMemo } from 'react';

import type { ClosedSendOption } from '@/features/chat/lib/messaging-window';
import type { FlowListItem, FlowScope } from '@/features/flows/api/use-flows';
import {
  MESSENGER_TEMPLATE_FLOW_SCOPE,
  useFlows,
  whatsappTemplateFlowScope,
} from '@/features/flows/api/use-flows';
import { useApprovedWhatsappTemplates } from '@/features/whatsapp-templates/api/use-whatsapp-templates';

/** Set while the messaging window is closed: only what the server still accepts is listed. */
export interface ClosedWindowFlowScope {
  sendOptions: readonly ClosedSendOption[];
  /** WhatsApp integration behind the inbox (served with the conversation). */
  integrationWhatsappId?: string | null;
  /** WhatsApp inbox, used to resolve the integration from approved templates on a backend that
   * does not serve `integrationWhatsappId` yet. */
  inboxId?: string;
}

/** Flows the inbox composer may trigger. With `closed`, only the template-first flows the channel
 * still allows are listed; without a flow option the list is legitimately empty. */
export function useFlowPickerFlows(workspaceId: string, closed?: ClosedWindowFlowScope) {
  const wantsWhatsappFlow = closed?.sendOptions.includes('whatsappTemplateFlow') ?? false;
  const wantsMessengerFlow = closed?.sendOptions.includes('messengerTemplateFlow') ?? false;

  const needsTemplateLookup = wantsWhatsappFlow && !closed?.integrationWhatsappId;
  const templates = useApprovedWhatsappTemplates(
    workspaceId,
    needsTemplateLookup ? (closed?.inboxId ?? null) : null,
  );

  // `undefined` lists every flow, `null` means nothing can be sent (no fetch).
  let scope: FlowScope | null | undefined;
  if (!closed) {
    scope = undefined;
  } else if (wantsWhatsappFlow) {
    const integrationId =
      closed.integrationWhatsappId ?? templates.data?.[0]?.integrationWhatsapp.id;
    scope = integrationId ? whatsappTemplateFlowScope(integrationId) : null;
  } else if (wantsMessengerFlow) {
    scope = MESSENGER_TEMPLATE_FLOW_SCOPE;
  } else {
    scope = null;
  }

  const isEmpty = scope === null;
  const flowsQuery = useFlows(workspaceId, scope);
  const data = flowsQuery.data;

  const flows = useMemo<FlowListItem[]>(
    () => (isEmpty ? [] : (data ?? []).filter((flow) => flow.active && flow.enableInInbox)),
    [data, isEmpty],
  );

  return {
    flows,
    isLoading: (needsTemplateLookup && templates.isLoading) || flowsQuery.isLoading,
    error: (needsTemplateLookup ? templates.error : null) ?? flowsQuery.error,
  };
}
