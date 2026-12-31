import Constants from 'expo-constants';

type TenantMode = 'fixed' | 'shared';

interface BrandExtraConfig {
  brandId: string;
  brandScheme: string;
  brandColor: string;
  legal: { privacyUrl: string; termsUrl: string };
  /** `fixed`: one server, set at build time. `shared`: the server is the whitelabel the user
   * signs in to; `API_BASE_URL` is only the platform that finds it. */
  tenantMode: TenantMode;
}

const REQUIRED_FIELDS: readonly (keyof BrandExtraConfig)[] = [
  'brandId',
  'brandScheme',
  'brandColor',
  'legal',
];

function readExtra(): BrandExtraConfig {
  const extra = (Constants.expoConfig?.extra ?? {}) as Partial<BrandExtraConfig>;

  for (const field of REQUIRED_FIELDS) {
    if (!extra[field]) {
      throw new Error(
        `Missing "extra.${field}" in Expo config. Check app.config.ts and the BRAND env var.`,
      );
    }
  }

  const { privacyUrl, termsUrl } = extra.legal!;
  if (!privacyUrl || !termsUrl) {
    throw new Error('Missing "extra.legal" links in Expo config. Check brand.json.');
  }

  return {
    brandId: extra.brandId!,
    brandScheme: extra.brandScheme!,
    brandColor: extra.brandColor!,
    legal: { privacyUrl, termsUrl },
    tenantMode: extra.tenantMode === 'shared' ? 'shared' : 'fixed',
  };
}

/**
 * Brand identity the app reads at runtime, sourced from `brands/<BRAND>/brand.json` via
 * app.config.ts `extra`. Only what src/ actually consumes is exposed here — the display name is
 * available as `Constants.expoConfig.name`, and the environment/update channel are build-time
 * concerns owned by eas.json. See docs/white-label.md for how a new brand is created and built.
 */
export const brand: BrandExtraConfig = readExtra();
