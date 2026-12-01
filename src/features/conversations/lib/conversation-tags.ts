import type { ConversationListItem } from '@/features/conversations/api/use-conversations-infinite';

export interface ConversationTag {
  id: string;
  name: string;
  folderId?: string | null;
}

const NO_TAGS: readonly ConversationTag[] = [];

/** Tags of the conversation's contact. Read defensively: older backends omit `contact.tags` from
 * `conversations.list`, in which case the row simply shows no tag line. */
export function conversationTagsOf(conversation: ConversationListItem): readonly ConversationTag[] {
  const tags = (conversation.contact as { tags?: ConversationTag[] } | null | undefined)?.tags;
  return Array.isArray(tags) ? tags : NO_TAGS;
}

/** Immutable page mapper for `patchConversationListCache`: rewrites `contact.tags` on every row
 * belonging to `contactId`, leaving other rows (and their references) untouched. */
export function mapContactTags(
  contactId: string,
  update: (tags: readonly ConversationTag[]) => ConversationTag[],
): (rows: ConversationListItem[]) => ConversationListItem[] {
  return (rows) =>
    rows.map((row) => {
      if (row.contact?.id !== contactId) return row;
      return {
        ...row,
        contact: { ...row.contact, tags: update(conversationTagsOf(row)) },
      } as ConversationListItem;
    });
}
