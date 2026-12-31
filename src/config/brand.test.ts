const VALID_EXTRA = {
  brandId: 'chatbotx',
  brandScheme: 'chatbotxmobileapp',
  brandColor: '#3c6df0',
  legal: { privacyUrl: 'https://acme.test/privacy', termsUrl: 'https://acme.test/terms' },
};

function loadBrandWith(extra: Record<string, unknown> | undefined): () => typeof import('./brand') {
  jest.resetModules();
  jest.doMock('expo-constants', () => ({
    __esModule: true,
    default: { expoConfig: extra === undefined ? undefined : { extra } },
  }));
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- fresh module load per mock
  return () => require('./brand') as typeof import('./brand');
}

describe('brand', () => {
  afterEach(() => {
    jest.dontMock('expo-constants');
  });

  it('exposes the brand fields from Expo config extra', () => {
    const { brand } = loadBrandWith(VALID_EXTRA)();
    expect(brand).toEqual({ ...VALID_EXTRA, tenantMode: 'fixed' });
  });

  it.each(['brandId', 'brandScheme', 'brandColor', 'legal'] as const)(
    'throws at load when "%s" is missing',
    (field) => {
      const { [field]: _omitted, ...rest } = VALID_EXTRA;
      expect(loadBrandWith(rest)).toThrow(new RegExp(`extra\\.${field}`));
    },
  );

  it.each(['privacyUrl', 'termsUrl'] as const)(
    'throws at load when "legal.%s" is missing',
    (key) => {
      const legal = { ...VALID_EXTRA.legal, [key]: '' };
      expect(loadBrandWith({ ...VALID_EXTRA, legal })).toThrow(/extra\.legal/);
    },
  );

  it('serves the brand links as the legal URLs', () => {
    loadBrandWith(VALID_EXTRA);
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- fresh module load per mock
    const { LEGAL_URLS } = require('./legal-urls') as typeof import('./legal-urls');
    expect(LEGAL_URLS).toEqual({
      privacyPolicy: VALID_EXTRA.legal.privacyUrl,
      termsOfService: VALID_EXTRA.legal.termsUrl,
    });
  });

  it('throws at load when expoConfig is absent entirely', () => {
    expect(loadBrandWith(undefined)).toThrow(/extra\.brandId/);
  });
});
