import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { apiClient } from '@/api/client';
import { queryKeys } from '@/api/query-keys';

import { TagFilterSection } from './tag-filter-section';

jest.mock('@/api/client', () => ({ apiClient: { GET: jest.fn() } }));

const mockedGet = apiClient.GET as jest.Mock;
const workspaceId = '1';
const tag = { id: '10', name: 'VIP', workspaceId };
const tagsResponse = { data: { data: [tag], pageCount: 1 } };
const networkError = new TypeError('Network request failed');
const errorMessage = "Can't connect. Check your internet connection and try again.";

let queryClient: QueryClient;

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
});

afterEach(() => {
  queryClient.clear();
  mockedGet.mockReset();
});

function renderTagFilter(selectedIds: string[] = [], onChange = jest.fn()) {
  return render(
    <QueryClientProvider client={queryClient}>
      <TagFilterSection
        workspaceId={workspaceId}
        label="Tags"
        selectedIds={selectedIds}
        onChange={onChange}
      />
    </QueryClientProvider>,
  );
}

it('shows loading until tags are available, then renders the tags', async () => {
  let resolveRequest!: () => void;
  mockedGet.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveRequest = () => resolve(tagsResponse);
      }),
  );

  await renderTagFilter();

  expect(screen.getByLabelText('Loading…')).toBeOnTheScreen();
  expect(screen.queryByText('No tags')).toBeNull();

  await act(async () => resolveRequest());

  expect(await screen.findByRole('button', { name: 'VIP' })).toBeOnTheScreen();
  expect(screen.queryByLabelText('Loading…')).toBeNull();
});

it('shows the empty message for a successful empty response', async () => {
  mockedGet.mockResolvedValueOnce({ data: { data: [], pageCount: 0 } });

  await renderTagFilter();

  expect(await screen.findByText('No tags')).toBeOnTheScreen();
  expect(screen.queryByText(errorMessage)).toBeNull();
});

it('shows a load error and retries the current query to display tags', async () => {
  mockedGet.mockRejectedValueOnce(networkError).mockResolvedValueOnce(tagsResponse);

  await renderTagFilter();

  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(screen.getByText(errorMessage)).toBeOnTheScreen();
  expect(screen.queryByText('No tags')).toBeNull();

  await fireEvent.press(retry);

  expect(await screen.findByRole('button', { name: 'VIP' })).toBeOnTheScreen();
  expect(mockedGet).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(errorMessage)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
});

it('keeps cached tags visible and selected after a refetch fails', async () => {
  mockedGet.mockResolvedValueOnce(tagsResponse).mockRejectedValueOnce(networkError);
  const onChange = jest.fn();

  await renderTagFilter([tag.id], onChange);
  await screen.findByRole('button', { name: 'VIP', selected: true });

  await act(async () => {
    await queryClient.refetchQueries({ queryKey: queryKeys.ws.tags.catalog(workspaceId) });
  });

  expect(await screen.findByText(errorMessage)).toBeOnTheScreen();
  const selectedTag = screen.getByRole('button', { name: 'VIP', selected: true });
  expect(screen.queryByText('No tags')).toBeNull();
  expect(onChange).not.toHaveBeenCalled();

  await fireEvent.press(selectedTag);

  expect(onChange).toHaveBeenCalledWith([]);
});
