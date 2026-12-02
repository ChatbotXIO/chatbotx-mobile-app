import type { operations } from '@/api/generated/schema';

/** The `contactFilter` accepted by `contacts.list` / `conversations.list` (same shape on both). */
export type ContactFilter = NonNullable<
  NonNullable<operations['contacts.list']['parameters']['query']>['contactFilter']
>;
type ContactFilterCondition = ContactFilter['conditions'][number];

/** The tags shortcut reads/writes the `tags` + `in` condition; any other condition is preserved
 * untouched so a later condition builder can edit the same object. */
type TagsCondition = Extract<ContactFilterCondition, { field: 'tags' }>;

function isTagsCondition(condition: ContactFilterCondition): condition is TagsCondition {
  return condition.field === 'tags' && condition.operator === 'in';
}

export function getTagIds(filter: ContactFilter | undefined): string[] {
  const condition = filter?.conditions.find(isTagsCondition);
  const value = condition?.value;
  return Array.isArray(value) ? (value as string[]) : [];
}

/** Adds, replaces or removes the tags condition. Returns `undefined` when no conditions remain. */
export function setTagIds(
  filter: ContactFilter | undefined,
  tagIds: string[],
): ContactFilter | undefined {
  const others = (filter?.conditions ?? []).filter((condition) => !isTagsCondition(condition));
  const conditions: ContactFilterCondition[] =
    tagIds.length > 0 ? [...others, { field: 'tags', operator: 'in', value: tagIds }] : others;
  if (conditions.length === 0) return undefined;
  return { operator: filter?.operator ?? 'and', conditions };
}

export function countConditions(filter: ContactFilter | undefined): number {
  return filter?.conditions.length ?? 0;
}
