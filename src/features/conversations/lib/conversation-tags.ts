import type { ConversationListItem } from '@/features/conversations/api/use-conversations-infinite';

type ListContact = NonNullable<ConversationListItem['contact']>;

export type ConversationTagPreview = ListContact['tagPreview'][number];

/** Mirrors the server's row preview size: `conversations.list` sends at most this many tags per
 * contact, ordered by name, plus the total in `tagCount`. The server sorts names with its own
 * collation, so a non-ASCII or mixed-case name can briefly sit in a different position than our
 * JS comparison puts it, until the settle-time refetch. Don't treat the local sort as exact. */
export const TAG_PREVIEW_LIMIT = 3;

export interface ConversationTags {
  preview: readonly ConversationTagPreview[];
  count: number;
}

const NO_TAGS: ConversationTags = { preview: [], count: 0 };

/** Tag preview + total count of the conversation's contact. */
export function conversationTagsOf(conversation: ConversationListItem): ConversationTags {
  const contact = conversation.contact;
  if (!contact) return NO_TAGS;
  return { preview: contact.tagPreview, count: contact.tagCount };
}

function compareTags(a: ConversationTagPreview, b: ConversationTagPreview): number {
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  if (a.id === b.id) return 0;
  // IDs are numeric strings (bigint): shorter means smaller, equal length compares lexically.
  if (a.id.length !== b.id.length) return a.id.length < b.id.length ? -1 : 1;
  return a.id < b.id ? -1 : 1;
}

/** Adds `tag` the way the server would: counted, then kept in the preview only if it sorts into
 * the first `TAG_PREVIEW_LIMIT`. Returns the same object when the tag is already previewed. */
export function addTagToPreview(contact: ListContact, tag: ConversationTagPreview): ListContact {
  if (contact.tagPreview.some((existing) => existing.id === tag.id)) return contact;
  const tagPreview = [...contact.tagPreview, tag].sort(compareTags).slice(0, TAG_PREVIEW_LIMIT);
  return { ...contact, tagPreview, tagCount: contact.tagCount + 1 };
}

/** Removes a tag. A tag outside a full preview only lowers the count; a hole left in the preview
 * is filled by the settle-time refetch. Returns the same object when nothing applies. */
export function removeTagFromPreview(contact: ListContact, tagId: string): ListContact {
  if (contact.tagPreview.some((existing) => existing.id === tagId)) {
    return {
      ...contact,
      tagPreview: contact.tagPreview.filter((existing) => existing.id !== tagId),
      tagCount: Math.max(0, contact.tagCount - 1),
    };
  }
  if (contact.tagPreview.length >= TAG_PREVIEW_LIMIT && contact.tagCount > TAG_PREVIEW_LIMIT) {
    return { ...contact, tagCount: contact.tagCount - 1 };
  }
  return contact;
}

/** Immutable page mapper for `patchConversationListCache`: rewrites the contact of every row
 * belonging to `contactId`. Returns the same array (and row objects) when nothing changed so
 * memoized rows don't re-render. */
export function mapContactTags(
  contactId: string,
  update: (contact: ListContact) => ListContact,
): (rows: ConversationListItem[]) => ConversationListItem[] {
  return (rows) => {
    let changed = false;
    const next = rows.map((row) => {
      if (row.contactId !== contactId || !row.contact) return row;
      const contact = update(row.contact);
      if (contact === row.contact) return row;
      changed = true;
      return { ...row, contact };
    });
    return changed ? next : rows;
  };
}
