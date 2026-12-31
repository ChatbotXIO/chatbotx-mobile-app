import { getLegalUrls } from './legal-urls';

const BRAND_PRIVACY = 'https://example.test/privacy';
const BRAND_TERMS = 'https://example.test/terms';

describe('getLegalUrls', () => {
  it('uses the brand links when no whitelabel is known', () => {
    expect(getLegalUrls(null)).toEqual({
      privacyPolicy: BRAND_PRIVACY,
      termsOfService: BRAND_TERMS,
    });
  });

  it('uses the links of the whitelabel', () => {
    const links = { policyUrl: 'https://acme.test/p?a=1', termsOfServiceUrl: 'http://acme.test/t' };
    expect(getLegalUrls(links)).toEqual({
      privacyPolicy: links.policyUrl,
      termsOfService: links.termsOfServiceUrl,
    });
  });

  it('replaces only the link the whitelabel is missing', () => {
    expect(getLegalUrls({ policyUrl: null, termsOfServiceUrl: 'https://acme.test/t' })).toEqual({
      privacyPolicy: BRAND_PRIVACY,
      termsOfService: 'https://acme.test/t',
    });
    expect(getLegalUrls({ policyUrl: 'https://acme.test/p', termsOfServiceUrl: null })).toEqual({
      privacyPolicy: 'https://acme.test/p',
      termsOfService: BRAND_TERMS,
    });
  });

  it('lowercases the scheme, which the in-app browser of iOS compares as is', () => {
    const links = { policyUrl: 'Https://Acme.test/P', termsOfServiceUrl: 'HTTP://acme.test:80' };
    expect(getLegalUrls(links)).toEqual({
      privacyPolicy: 'https://Acme.test/P',
      termsOfService: 'http://acme.test:80',
    });
  });

  it.each([
    'javascript:alert(1)',
    'intent://acme.test',
    'acme.test/p',
    'https://',
    'https://:443',
    'https://user@/p',
    'tel:1 http://a',
  ])('never opens %s', (url) => {
    expect(getLegalUrls({ policyUrl: url, termsOfServiceUrl: url })).toEqual({
      privacyPolicy: BRAND_PRIVACY,
      termsOfService: BRAND_TERMS,
    });
  });
});
