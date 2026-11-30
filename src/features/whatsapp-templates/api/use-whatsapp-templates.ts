import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiClient } from '@/api/client';
import { ApiError } from '@/api/errors';
import type { operations } from '@/api/generated/schema';
import { queryKeys } from '@/api/query-keys';

type ListResponse =
  operations['whatsappTemplates.list']['responses'][200]['content']['application/json'];
export type WhatsappTemplate = ListResponse[number];

type GetResponse =
  operations['whatsappTemplates.get']['responses'][200]['content']['application/json'];
export type WhatsappTemplateParameter = GetResponse['parameters'][number];

/** Approved templates on the WhatsApp number (`inboxId`) the conversation is on. */
export function useApprovedWhatsappTemplates(workspaceId: string, inboxId: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: queryKeys.ws.whatsappTemplates.list(workspaceId, inboxId),
    queryFn: async (): Promise<WhatsappTemplate[]> => {
      const { data, error } = await apiClient.GET('/v1/whatsapp/templates', {
        params: { query: { inboxId, status: 'APPROVED' } },
      });
      if (error) throw new ApiError(error);
      return data;
    },
    enabled: workspaceId.length > 0 && inboxId.length > 0,
  });
}

export function useWhatsappTemplateDetail(workspaceId: string, templateId: string | null) {
  return useQuery({
    queryKey: queryKeys.ws.whatsappTemplates.detail(workspaceId, templateId ?? ''),
    queryFn: templateId
      ? async (): Promise<GetResponse> => {
          const { data, error } = await apiClient.GET('/v1/whatsapp/templates/{id}', {
            params: { path: { id: templateId } },
          });
          if (error) throw new ApiError(error);
          return data;
        }
      : skipToken,
  });
}

interface SendTemplateInput {
  templateId: string;
  templateParams?: Record<string, string>;
  inboxId: string;
}

/** Sends an approved template into the conversation, bypassing the 24h window. Delivery is
 * asynchronous, so the message list is refetched rather than patched. */
export function useSendWhatsappTemplate(workspaceId: string, conversationId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ templateId, templateParams, inboxId }: SendTemplateInput) => {
      const { error } = await apiClient.POST(
        '/v1/conversations/{conversationId}/whatsapp-template',
        {
          params: { path: { conversationId } },
          body: { templateId, inboxId, ...(templateParams ? { templateParams } : {}) },
        },
      );
      if (error) throw new ApiError(error);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.ws.messages.list(workspaceId, conversationId),
      });
    },
  });
}
