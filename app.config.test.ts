import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadBrand, readAppEnv, resolveNotificationIcon, validateBrand } from './app.config';

const VALID_BRAND = {
  id: 'acme',
  displayName: 'Acme',
  slug: 'acme-app',
  scheme: 'acmeapp',
  ios: { bundleIdentifier: 'com.acme.app' },
  android: { package: 'com.acme.app', adaptiveIconBackgroundColor: '#ffffff' },
  colors: { brand: '#3c6df0', splashBackground: '#ffffff' },
  legal: { privacyUrl: 'https://acme.test/privacy', termsUrl: 'https://acme.test/terms' },
  eas: { projectId: 'abc-123' },
};

describe('validateBrand', () => {
  test('returns a normalized BrandConfig for a fully valid brand.json', () => {
    const result = validateBrand(VALID_BRAND, 'acme');

    expect(result).toEqual({
      id: 'acme',
      displayName: 'Acme',
      slug: 'acme-app',
      scheme: 'acmeapp',
      ios: { bundleIdentifier: 'com.acme.app' },
      android: { package: 'com.acme.app', adaptiveIconBackgroundColor: '#ffffff' },
      colors: { brand: '#3c6df0', splashBackground: '#ffffff' },
      legal: { privacyUrl: 'https://acme.test/privacy', termsUrl: 'https://acme.test/terms' },
      eas: { projectId: 'abc-123', owner: undefined },
    });
  });

  test('keeps a non-empty eas.owner', () => {
    const result = validateBrand(
      { ...VALID_BRAND, eas: { projectId: 'abc-123', owner: 'my-org' } },
      'acme',
    );
    expect(result.eas.owner).toBe('my-org');
  });

  test('treats an empty eas.owner as absent', () => {
    const result = validateBrand(
      { ...VALID_BRAND, eas: { projectId: 'abc-123', owner: '' } },
      'acme',
    );
    expect(result.eas.owner).toBeUndefined();
  });

  test('accepts uppercase hex colors', () => {
    const result = validateBrand(
      { ...VALID_BRAND, colors: { brand: '#136EF1', splashBackground: '#FFFFFF' } },
      'acme',
    );
    expect(result.colors.brand).toBe('#136EF1');
  });

  test('allows an empty eas.projectId (no EAS project configured yet)', () => {
    const result = validateBrand({ ...VALID_BRAND, eas: { projectId: '' } }, 'acme');
    expect(result.eas.projectId).toBe('');
  });

  test.each([
    ['id', { ...VALID_BRAND, id: '' }],
    ['displayName', { ...VALID_BRAND, displayName: undefined }],
    ['slug', { ...VALID_BRAND, slug: 123 }],
    ['scheme', { ...VALID_BRAND, scheme: '' }],
    ['ios.bundleIdentifier', { ...VALID_BRAND, ios: {} }],
    ['android.package', { ...VALID_BRAND, android: { adaptiveIconBackgroundColor: '#ffffff' } }],
    [
      'android.adaptiveIconBackgroundColor',
      { ...VALID_BRAND, android: { package: 'com.acme.app' } },
    ],
    ['colors.brand', { ...VALID_BRAND, colors: { splashBackground: '#ffffff' } }],
    ['colors.brand', { ...VALID_BRAND, colors: { ...VALID_BRAND.colors, brand: '#fff' } }],
    [
      'android.adaptiveIconBackgroundColor',
      { ...VALID_BRAND, android: { ...VALID_BRAND.android, adaptiveIconBackgroundColor: 'blue' } },
    ],
    ['colors.splashBackground', { ...VALID_BRAND, colors: { brand: '#ffffff' } }],
    ['eas.projectId', { ...VALID_BRAND, eas: {} }],
    ['legal.privacyUrl', { ...VALID_BRAND, legal: undefined }],
    ['legal.termsUrl', { ...VALID_BRAND, legal: { privacyUrl: 'https://acme.test/privacy' } }],
    [
      'legal.privacyUrl',
      { ...VALID_BRAND, legal: { ...VALID_BRAND.legal, privacyUrl: 'http://acme.test/privacy' } },
    ],
    ['legal.termsUrl', { ...VALID_BRAND, legal: { ...VALID_BRAND.legal, termsUrl: 'https://' } }],
  ])('throws a message naming the missing field "%s"', (field, invalidBrand) => {
    expect(() => validateBrand(invalidBrand, 'acme')).toThrow(
      new RegExp(field.replace('.', '\\.')),
    );
  });

  test('throws for a non-object root', () => {
    expect(() => validateBrand(null, 'acme')).toThrow(/brands\/acme\/brand\.json/);
  });
});

describe('loadBrand', () => {
  let repoRoot: string;

  beforeEach(() => {
    repoRoot = mkdtempSync(join(tmpdir(), 'load-brand-test-'));
  });

  afterEach(() => {
    rmSync(repoRoot, { recursive: true, force: true });
  });

  test('reads and validates brands/<id>/brand.json', () => {
    const brandDir = join(repoRoot, 'brands', 'acme');
    mkdirSync(brandDir, { recursive: true });
    writeFileSync(join(brandDir, 'brand.json'), JSON.stringify(VALID_BRAND));

    const result = loadBrand('acme', repoRoot);
    expect(result.id).toBe('acme');
  });

  test('throws a clear error when the brand folder does not exist', () => {
    expect(() => loadBrand('missing-brand', repoRoot)).toThrow(
      /no brands\/missing-brand\/brand\.json found/,
    );
  });
});

describe('notification icon', () => {
  let repoRoot: string;

  beforeEach(() => {
    repoRoot = mkdtempSync(join(tmpdir(), 'notification-icon-test-'));
    mkdirSync(join(repoRoot, 'brands', 'acme', 'assets'), { recursive: true });
    writeFileSync(join(repoRoot, 'brands', 'acme', 'brand.json'), JSON.stringify(VALID_BRAND));
  });

  afterEach(() => {
    rmSync(repoRoot, { recursive: true, force: true });
    delete process.env.BRAND;
    jest.restoreAllMocks();
  });

  const addIcon = () =>
    writeFileSync(join(repoRoot, 'brands', 'acme', 'assets', 'notification-icon.png'), '');

  /** Evaluates app.config.ts for the temp brand and returns the expo-notifications props. */
  const pluginProps = () => {
    process.env.BRAND = 'acme';
    jest.spyOn(process, 'cwd').mockReturnValue(repoRoot);
    let plugins: unknown[] = [];
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- fresh evaluation
      plugins = (require('./app.config') as typeof import('./app.config')).default.plugins!;
    });
    const entry = plugins.find((p) => Array.isArray(p) && p[0] === 'expo-notifications');
    return (entry as [string, Record<string, unknown>])[1];
  };

  test("uses the brand's assets/notification-icon.png when it exists", () => {
    addIcon();
    const icon = './brands/acme/assets/notification-icon.png';
    expect(resolveNotificationIcon('acme', repoRoot)).toBe(icon);
    expect(pluginProps()).toEqual({ icon, color: '#3c6df0' });
  });

  test('keeps the default icon when the brand has none', () => {
    expect(resolveNotificationIcon('acme', repoRoot)).toBeUndefined();
    expect(pluginProps()).toEqual({ color: '#3c6df0' });
  });
});

describe('readAppEnv', () => {
  test('defaults to development when unset', () => {
    expect(readAppEnv(undefined)).toBe('development');
  });

  test.each(['development', 'preview', 'production'] as const)('accepts "%s"', (value) => {
    expect(readAppEnv(value)).toBe(value);
  });

  test('throws for an invalid value', () => {
    expect(() => readAppEnv('staging')).toThrow(/Invalid APP_ENV "staging"/);
  });
});
