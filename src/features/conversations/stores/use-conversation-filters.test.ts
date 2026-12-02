import { setTagIds } from '@/features/contacts/lib/contact-filter';

import { useConversationFilters } from './use-conversation-filters';

afterEach(() => {
  useConversationFilters.setState({ contactFilterByWorkspace: {} });
  useConversationFilters.getState().reset();
});

describe('contact filter per workspace', () => {
  it('does not apply a filter saved for workspace 1 in workspace 2', () => {
    const { setContactFilter } = useConversationFilters.getState();
    setContactFilter('1', setTagIds(undefined, ['10']));

    const byWorkspace = useConversationFilters.getState().contactFilterByWorkspace;
    expect(byWorkspace['1']).toBeDefined();
    expect(byWorkspace['2']).toBeUndefined();
  });

  it('removes the entry when the filter is cleared', () => {
    const { setContactFilter } = useConversationFilters.getState();
    setContactFilter('1', setTagIds(undefined, ['10']));
    setContactFilter('1', undefined);

    expect(useConversationFilters.getState().contactFilterByWorkspace).toEqual({});
  });

  it('reset(workspaceId) clears only that workspace and the quick filters', () => {
    const state = useConversationFilters.getState();
    state.setContactFilter('1', setTagIds(undefined, ['10']));
    state.setContactFilter('2', setTagIds(undefined, ['20']));
    state.setChannel('whatsapp');

    useConversationFilters.getState().reset('1');

    const after = useConversationFilters.getState();
    expect(after.contactFilterByWorkspace['1']).toBeUndefined();
    expect(after.contactFilterByWorkspace['2']).toBeDefined();
    expect(after.channel).toBeUndefined();
  });
});
