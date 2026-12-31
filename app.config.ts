import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ExpoConfig } from 'expo/config';
import { withEntitlementsPlist } from 'expo/config-plugins';

/**
 * Using app.config.ts (instead of a static app.json) so we can read process.env at build/start
 * time and expose runtime-configurable values (like the API base URL) via `expo-constants`.
 *
 * Values consumed by the app at runtime must be read through `expo-constants`
 * (see src/config/env.ts, src/config/brand.ts) — process.env is only available here, in the
 * Expo config context.
 *
 * Brand-loading/validation logic lives inline here (not in a separate `config/` module) because
 * Expo's config loader only Babel-transpiles this one entry file — a `require()` from inside it
 * to another sibling `.ts` file fails with "Cannot find module" (no TS-stripping registered for
 * transitive requires). See app.config.test.ts, which imports these exports directly under Jest
 * (which *does* handle the full `.ts` require graph) to unit-test them.
 */

type TenantMode = 'fixed' | 'shared';

export interface BrandConfig {
  id: string;
  displayName: string;
  slug: string;
  scheme: string;
  ios: { bundleIdentifier: string };
  android: { package: string; adaptiveIconBackgroundColor: string };
  colors: { brand: string; splashBackground: string };
  legal: { privacyUrl: string; termsUrl: string };
  eas: { projectId: string; owner?: string };
  /** `fixed` (default): one server, `API_BASE_URL`. `shared`: one app for every white-label
   * reseller; `API_BASE_URL` is the platform, used only to sign in and reset a password. */
  tenantMode: TenantMode;
}

/** `APP_ENV` selects the environment suffix applied to bundle id / display name / update channel
 * — lets dev/preview/production builds coexist on one device and route to distinct EAS Update
 * channels. See docs/deploy.md. */
export type AppEnv = 'development' | 'preview' | 'production';

export const APP_ENV_CONFIG: Record<
  AppEnv,
  { idSuffix: string; nameSuffix: string; channel: string }
> = {
  development: { idSuffix: '.dev', nameSuffix: ' (Dev)', channel: 'development' },
  preview: { idSuffix: '.preview', nameSuffix: ' (Test)', channel: 'preview' },
  production: { idSuffix: '', nameSuffix: '', channel: 'production' },
};

const APP_ENVS = Object.keys(APP_ENV_CONFIG) as AppEnv[];

function isAppEnv(value: string): value is AppEnv {
  return (APP_ENVS as string[]).includes(value);
}

export function readAppEnv(raw: string | undefined): AppEnv {
  const value = raw ?? 'development';
  if (isAppEnv(value)) return value;
  throw new Error(
    `Invalid APP_ENV "${value}" — expected ${APP_ENVS.map((e) => `"${e}"`).join(', ')}.`,
  );
}

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const HTTPS_URL_PATTERN = /^https:\/\/[^\s/?#]+\S*$/;

/** Hand-rolled validation (matching the src/config/env.ts pattern elsewhere in the repo) rather
 * than pulling in zod for one call site that only ever runs in the Node config-evaluation
 * context, never bundled into the app. */
export function validateBrand(raw: unknown, brandId: string): BrandConfig {
  const fail = (field: string): never => {
    throw new Error(`brands/${brandId}/brand.json is missing or has an invalid "${field}" field.`);
  };

  const asRecord = (value: unknown, field: string): Record<string, unknown> =>
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : fail(field);

  /** Reads `path` (e.g. "ios.bundleIdentifier") off the raw object as a string. Empty strings are
   * rejected unless `allowEmpty`; `optional` also accepts an absent key (returned as ''); `hex`
   * additionally requires a 6-digit `#rrggbb` color so a bad value fails here, naming the file,
   * instead of at module load deep inside src/theme/tokens.ts; `https` requires an https URL. */
  const requireString = (
    path: string,
    {
      allowEmpty = false,
      optional = false,
      hex = false,
      https = false,
    }: { allowEmpty?: boolean; optional?: boolean; hex?: boolean; https?: boolean } = {},
  ): string => {
    const value = path.split('.').reduce<unknown>((obj, key) => asRecord(obj, path)[key], raw);
    if (value === undefined && optional) return '';
    if (typeof value !== 'string') return fail(path);
    if (!allowEmpty && !value) return fail(path);
    if (hex && !HEX_COLOR_PATTERN.test(value)) return fail(path);
    if (https && !HTTPS_URL_PATTERN.test(value)) return fail(path);
    return value;
  };

  asRecord(raw, '(root)');
  const owner = requireString('eas.owner', { optional: true, allowEmpty: true });
  const tenantMode = requireString('tenantMode', { optional: true }) || 'fixed';
  if (tenantMode !== 'fixed' && tenantMode !== 'shared') return fail('tenantMode');

  return {
    id: requireString('id'),
    displayName: requireString('displayName'),
    slug: requireString('slug'),
    scheme: requireString('scheme'),
    ios: { bundleIdentifier: requireString('ios.bundleIdentifier') },
    android: {
      package: requireString('android.package'),
      adaptiveIconBackgroundColor: requireString('android.adaptiveIconBackgroundColor', {
        hex: true,
      }),
    },
    colors: {
      brand: requireString('colors.brand', { hex: true }),
      splashBackground: requireString('colors.splashBackground', { hex: true }),
    },
    // Required, so a new brand never falls back to another brand's legal pages.
    legal: {
      privacyUrl: requireString('legal.privacyUrl', { https: true }),
      termsUrl: requireString('legal.termsUrl', { https: true }),
    },
    // `owner` is optional; an absent or empty value means "use the logged-in EAS account".
    eas: {
      projectId: requireString('eas.projectId', { allowEmpty: true }),
      owner: owner || undefined,
    },
    tenantMode,
  };
}

/** Loads and validates `brands/<id>/brand.json` relative to the repo root. */
export function loadBrand(brandId: string, repoRoot: string): BrandConfig {
  const brandDir = join(repoRoot, 'brands', brandId);
  const brandJsonPath = join(brandDir, 'brand.json');

  if (!existsSync(brandJsonPath)) {
    throw new Error(
      `Unknown BRAND "${brandId}": no brands/${brandId}/brand.json found. ` +
        `Run "pnpm brand:new ${brandId}" to create it, or set BRAND to an existing brand folder.`,
    );
  }

  const raw: unknown = JSON.parse(readFileSync(brandJsonPath, 'utf8'));
  return validateBrand(raw, brandId);
}

/** Optional `assets/notification-icon.png` (Android: white silhouette on transparent). Without it
 * expo-notifications keeps its default icon. */
export function resolveNotificationIcon(brandId: string, repoRoot: string): string | undefined {
  const icon = `brands/${brandId}/assets/notification-icon.png`;
  return existsSync(join(repoRoot, icon)) ? `./${icon}` : undefined;
}

const brandId = process.env.BRAND ?? 'chatbotx';
// `process.cwd()` instead of `__dirname`: Node 26 loads this `.ts` natively as an ES module (no
// `__dirname` there; `import.meta.dirname` would break under Jest's CJS transform). Expo CLI and
// eas-cli always evaluate the config with cwd set to the project root.
const brand = loadBrand(brandId, process.cwd());
const appEnv = readAppEnv(process.env.APP_ENV);
const envConfig = APP_ENV_CONFIG[appEnv];
// Uses the BRAND folder name, not `brand.id` — the two commonly diverge for `_template` (folder
// `_template`, placeholder `id: "example"`) and must not be assumed identical.
const assetsDir = `./brands/${brandId}/assets`;

// Loud stdout log: `BRAND` must be correct wherever eas-cli evaluates this file locally (e.g. to
// resolve `extra.eas.projectId` before a build upload) — a silently-wrong brand would build straight
// into the wrong customer's EAS project. See plan risk notes in docs/deploy.md. Skipped under Jest
// (app.config.ts is exercised directly by app.config.test.ts) since it's pure noise there.
if (!process.env.JEST_WORKER_ID) {
  // eslint-disable-next-line no-console -- deliberate build-time diagnostic, not app runtime code
  console.log(`[app.config] brand=${brand.id} appEnv=${appEnv}`);
}

const notificationIcon = resolveNotificationIcon(brandId, process.cwd());
// The shared app signs in with email and password only.
const hasAppleSignIn = brand.tenantMode !== 'shared';
const hasEasProject = brand.eas.projectId.length > 0;

function resolveGoogleServicesFile(): string | undefined {
  const candidates = [process.env.GOOGLE_SERVICES_JSON, './google-services.json'];
  return candidates.find((path): path is string => Boolean(path) && existsSync(path as string));
}

const config: ExpoConfig = {
  name: `${brand.displayName}${envConfig.nameSuffix}`,
  slug: brand.slug,
  description: `${brand.displayName} — omnichannel chatbot inbox, contacts and live chat on your phone.`,
  version: '1.1.0',
  orientation: 'portrait',
  icon: `${assetsDir}/icon.png`,
  scheme: brand.scheme,
  userInterfaceStyle: 'automatic',
  // New Architecture is mandatory (no opt-out) as of this SDK — no `newArchEnabled` property
  // exists in the config schema to set.
  ios: {
    // Brand icon (not the stock Expo template `.icon` bundle) so white-label builds ship their own.
    icon: `${assetsDir}/icon.png`,
    // iPhone-only: the UI isn't designed for iPad, and `true` would make the App Store require
    // iPad screenshots.
    supportsTablet: false,
    bundleIdentifier: `${brand.ios.bundleIdentifier}${envConfig.idSuffix}`,
    // Only OS-provided TLS/Keychain + random UUIDs — no custom crypto, so export-compliance exempt.
    // Skips the App Store Connect "App Encryption Documentation" prompt on every upload.
    infoPlist: { ITSAppUsesNonExemptEncryption: false },
    // Adds the `com.apple.developer.applesignin` entitlement (native Sign in with Apple, required
    // by App Store guideline 4.8 because the app offers other social logins). EAS syncs the
    // capability to the App ID on the next build.
    usesAppleSignIn: hasAppleSignIn,
  },
  android: {
    package: `${brand.android.package}${envConfig.idSuffix}`,
    adaptiveIcon: {
      backgroundColor: brand.android.adaptiveIconBackgroundColor,
      foregroundImage: `${assetsDir}/android-icon-foreground.png`,
      backgroundImage: `${assetsDir}/android-icon-background.png`,
      monochromeImage: `${assetsDir}/android-icon-monochrome.png`,
    },
    predictiveBackGestureEnabled: false,
    // Edge-to-edge display is mandatory (no opt-out) as of this SDK — no `edgeToEdgeEnabled` knob
    // exists in the Android config schema to set.
    // Required for Android FCM V1 push delivery — prerequisite: a Firebase project with this
    // package name registered, its google-services.json downloaded to the repo root (gitignored,
    // not committed). Conditional on the file actually existing locally: it's a per-developer/CI
    // secret (see docs/deploy.md for the EAS file-secret setup), and an unconditional reference here
    // fails every clean checkout's Android build/prebuild before that secret is provisioned.
    // On EAS the file secret is exposed as a path in `GOOGLE_SERVICES_JSON`; locally it lives at
    // the repo root.
    googleServicesFile: resolveGoogleServicesFile(),
  },
  plugins: [
    'expo-router',
    'expo-font',
    'expo-status-bar',
    [
      'expo-splash-screen',
      {
        backgroundColor: brand.colors.splashBackground,
        image: `${assetsDir}/splash-icon.png`,
        imageWidth: 160,
      },
    ],
    'expo-image',
    'expo-web-browser',
    // Native Sign in with Apple button/credential API (pairs with `ios.usesAppleSignIn`).
    // Leaving it out is not enough to drop the entitlement; see `withoutAppleSignIn`.
    ...(hasAppleSignIn ? ['expo-apple-authentication'] : []),
    'expo-secure-store',
    [
      'expo-image-picker',
      {
        photosPermission: 'Allow $(PRODUCT_NAME) to access your photos to attach them to messages.',
      },
    ],
    [
      'expo-camera',
      {
        cameraPermission:
          'Allow $(PRODUCT_NAME) to access your camera to attach photos to messages.',
        // Photo capture only (src/app/camera.tsx) — skip the unused microphone permission prompt.
        recordAudioAndroid: false,
        microphonePermission: false,
        // No barcode scanning anywhere — drops ML Kit's libbarhopper (~5 MB per ABI) on Android
        // and ZXingObjC on iOS from the binary.
        barcodeScannerEnabled: false,
      },
    ],
    [
      'expo-localization',
      {
        // Native RTL layout for `ar`/`he`. Requires a new dev/production build to take effect —
        // Expo Go can't apply native Info.plist/strings.xml changes, so `extra.supportsRTL` below
        // mirrors this for the app's own Expo-Go-safe RTL bootstrap logic (see src/i18n/reconcile-rtl.ts).
        supportsRTL: true,
      },
    ],
    [
      'expo-notifications',
      {
        // Native (Android only): a changed icon needs a new build, not an OTA update. `color` tints
        // the icon with the brand color.
        ...(notificationIcon ? { icon: notificationIcon } : {}),
        color: brand.colors.brand,
      },
    ],
    'expo-updates',
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
  // EAS Update: OTA JS-bundle updates without an app-store resubmission. `runtimeVersion` gates
  // which updates a given build can receive — 'appVersion' policy means any build sharing the
  // same `version` above can receive the same update (no native code change assumed between
  // updates to the same version).
  runtimeVersion: { policy: 'appVersion' },
  // A brand with no EAS project yet (e.g. a fresh open-source fork, or `_template`) omits
  // `updates`/`extra.eas` entirely so `expo start`/Expo Go work with zero EAS setup. Run
  // `eas init` (writes the resulting projectId into brands/<id>/brand.json, not app.json) to
  // opt back in — see docs/deploy.md.
  ...(hasEasProject
    ? {
        updates: { url: `https://u.expo.dev/${brand.eas.projectId}` },
      }
    : {}),
  extra: {
    // Falls back to the backend's default local dev URL. Override via `API_BASE_URL` env var
    // (e.g. in `.env`, loaded by `expo start` through the standard EXPO_PUBLIC_ / dotenv support,
    // or exported in the shell before running Expo CLI commands).
    apiBaseUrl: process.env.API_BASE_URL ?? 'http://localhost:3123',
    supportsRTL: true,
    brandId: brand.id,
    brandScheme: brand.scheme,
    brandColor: brand.colors.brand,
    legal: brand.legal,
    tenantMode: brand.tenantMode,
    ...(hasEasProject
      ? {
          // Written by `eas init` — required by `getExpoPushTokenAsync` in src/lib/notifications.ts.
          eas: { projectId: brand.eas.projectId },
        }
      : {}),
  },
  ...(brand.eas.owner ? { owner: brand.eas.owner } : {}),
};

/** Prebuild applies the plugin of every installed Expo package, listed or not, and
 * expo-apple-authentication's adds the entitlement. A mod registered here runs after it. */
function withoutAppleSignIn(base: ExpoConfig): ExpoConfig {
  return withEntitlementsPlist(base, (mod) => {
    delete mod.modResults['com.apple.developer.applesignin'];
    return mod;
  });
}

export default hasAppleSignIn ? config : withoutAppleSignIn(config);
