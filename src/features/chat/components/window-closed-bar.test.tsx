import { fireEvent, render, screen } from '@testing-library/react-native';

import { initI18n } from '@/i18n';

import { WindowClosedBar } from './window-closed-bar';

beforeAll(() => {
  initI18n();
});

describe('WindowClosedBar', () => {
  it('offers the flow and template actions it is given', async () => {
    const onSendFlow = jest.fn();
    const onSendTemplate = jest.fn();
    await render(
      <WindowClosedBar
        channel="whatsapp"
        onSendFlow={onSendFlow}
        onSendTemplate={onSendTemplate}
      />,
    );

    await fireEvent.press(screen.getByText('Send flow'));
    await fireEvent.press(screen.getByText('Send WhatsApp template'));

    expect(onSendFlow).toHaveBeenCalledTimes(1);
    expect(onSendTemplate).toHaveBeenCalledTimes(1);
  });

  it('shows only the banner when the channel allows no send outside the window', async () => {
    await render(<WindowClosedBar channel="instagram" />);

    expect(screen.getByText(/More than 7 days/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says a template-first flow is allowed on a Messenger window that offers one', async () => {
    await render(<WindowClosedBar channel="messenger" onSendFlow={jest.fn()} />);

    expect(screen.getByText(/You can only send a template-first flow/)).toBeTruthy();
    expect(screen.getByText('Send flow')).toBeTruthy();
    expect(screen.queryByText('Send WhatsApp template')).toBeNull();
  });
});
