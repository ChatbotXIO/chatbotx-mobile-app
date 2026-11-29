import type { WhatsappTemplateParameter } from '../api/use-whatsapp-templates';
import { buildTemplateParams, isSendable, isUrlKind } from './template-parameters';

function param(
  key: string,
  kind: WhatsappTemplateParameter['kind'] = 'text',
  required = true,
): WhatsappTemplateParameter {
  return { key, kind, required } as WhatsappTemplateParameter;
}

describe('isSendable', () => {
  it('is true when all required parameters are supported', () => {
    expect(isSendable([param('1'), param('header', 'image')])).toBe(true);
  });

  it('is false when a required parameter is unsupported', () => {
    expect(isSendable([param('p', 'catalog_product' as never)])).toBe(false);
  });

  it('ignores unsupported optional parameters', () => {
    expect(isSendable([param('p', 'catalog_product' as never, false)])).toBe(true);
  });
});

describe('isUrlKind', () => {
  it('flags media kinds only', () => {
    expect(isUrlKind('image')).toBe(true);
    expect(isUrlKind('text')).toBe(false);
  });
});

describe('buildTemplateParams', () => {
  it('trims values and drops blanks', () => {
    expect(buildTemplateParams([param('1'), param('2')], { '1': '  Ann ', '2': '   ' })).toEqual({
      '1': 'Ann',
    });
  });

  it('drops keys the template does not declare', () => {
    expect(buildTemplateParams([param('1')], { '1': 'a', stale: 'b' })).toEqual({ '1': 'a' });
  });

  it('returns undefined when nothing is left', () => {
    expect(buildTemplateParams([param('1')], { '1': '' })).toBeUndefined();
  });
});
