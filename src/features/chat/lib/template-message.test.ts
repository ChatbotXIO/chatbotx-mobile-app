import { parseTemplate } from './template-message';

/** Mirrors what the worker writes for a flow step with buttons. */
const workerButtonMessage = {
  type: 'template',
  flowId: 'flow-1',
  stepId: 'step-1',
  payload: {
    templateType: 'button',
    buttons: [
      { id: 'b1', label: 'Open', buttonType: 'url', url: 'https://x.test' },
      { id: 'b2', label: 'Call', buttonType: 'phoneNumber', phoneNumber: '+8412345' },
      { id: 'b3', label: 'Copy', buttonType: 'copyText', copyText: 'ABC' },
      { id: 'b4', label: 'Reply', buttonType: 'postback', postback: 'p' },
    ],
  },
};

describe('parseTemplate', () => {
  it('returns null for non-template attributes', () => {
    expect(parseTemplate(null)).toBeNull();
    expect(parseTemplate([])).toBeNull();
    expect(parseTemplate({ type: 'other' })).toBeNull();
  });

  it('returns null when payload is missing or the type is not "template"', () => {
    expect(parseTemplate({ type: 'template' })).toBeNull();
    expect(parseTemplate({ type: 'template', payload: [] })).toBeNull();
    expect(parseTemplate({ ...workerButtonMessage, type: 'whatsapp_template' })).toBeNull();
  });

  it('returns null for an unknown templateType', () => {
    expect(
      parseTemplate({ type: 'template', payload: { templateType: 'list', buttons: [] } }),
    ).toBeNull();
  });

  it('parses every buttonType from the worker shape', () => {
    expect(parseTemplate(workerButtonMessage)).toEqual({
      kind: 'button',
      buttons: [
        { id: 'b1', label: 'Open', kind: 'url', url: 'https://x.test' },
        { id: 'b2', label: 'Call', kind: 'phone', phoneNumber: '+8412345' },
        { id: 'b3', label: 'Copy', kind: 'copy', text: 'ABC' },
        { id: 'b4', label: 'Reply', kind: 'postback' },
      ],
    });
  });

  it('treats a phone number that is not +digits as an inert postback', () => {
    const parsed = parseTemplate({
      type: 'template',
      payload: {
        templateType: 'button',
        buttons: [{ id: 'b', label: 'Call', buttonType: 'phoneNumber', phoneNumber: '0912 345' }],
      },
    });
    expect(parsed).toEqual({
      kind: 'button',
      buttons: [{ id: 'b', label: 'Call', kind: 'postback' }],
    });
  });

  it('drops url buttons without a url and buttons without id or label', () => {
    const parsed = parseTemplate({
      type: 'template',
      payload: {
        templateType: 'button',
        buttons: [
          { id: 'b1', label: 'Broken', buttonType: 'url' },
          { label: 'No id', buttonType: 'postback' },
          { id: 'b3', buttonType: 'postback' },
          { id: 'b4', label: 'Ok', buttonType: 'postback' },
        ],
      },
    });
    expect(parsed).toEqual({
      kind: 'button',
      buttons: [{ id: 'b4', label: 'Ok', kind: 'postback' }],
    });
  });

  it('returns null for a button template without usable buttons', () => {
    expect(
      parseTemplate({ type: 'template', payload: { templateType: 'button', buttons: [] } }),
    ).toBeNull();
  });

  it('parses carousel cards and drops cards without id or without title and image', () => {
    const parsed = parseTemplate({
      type: 'template',
      payload: {
        templateType: 'carousel',
        cards: [
          {
            id: 'c1',
            title: 'A',
            subtitle: 'sub',
            imageUrl: 'https://img.test/a.png',
            buttons: [{ id: 'b1', label: 'Go', buttonType: 'url', url: 'https://x.test' }],
          },
          { id: 'c2', imageUrl: 'https://img.test/b.png' },
          { title: 'No id' },
          { id: 'c4', subtitle: 'only subtitle' },
        ],
      },
    });
    expect(parsed).toEqual({
      kind: 'carousel',
      cards: [
        {
          id: 'c1',
          title: 'A',
          subtitle: 'sub',
          imageUrl: 'https://img.test/a.png',
          buttons: [{ id: 'b1', label: 'Go', kind: 'url', url: 'https://x.test' }],
        },
        { id: 'c2', title: '', subtitle: null, imageUrl: 'https://img.test/b.png', buttons: [] },
      ],
    });
  });
});
