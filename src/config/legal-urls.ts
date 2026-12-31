import * as WebBrowser from 'expo-web-browser';
import { useTranslation } from 'react-i18next';

import { useToast } from '@/components/ui/toast';
import type { Tenant } from '@/stores/use-tenant-store';

import { brand } from './brand';

type TenantLegalLinks = Pick<Tenant, 'policyUrl' | 'termsOfServiceUrl'>;

/** Optional user info, then a host that is not empty. */
const HTTP_URL = /^https?:\/\/(?:[^\s/?#@]*@)?[^\s/?#@:][^\s/?#@]*(?:[/?#]\S*)?$/i;

/** Null for anything the browser should not be asked to open: a reseller types these freely. The
 * scheme is lowercased because the in-app browser of iOS refuses `Https://`. */
function httpUrlOrNull(url: string | null | undefined): string | null {
  return url && HTTP_URL.test(url)
    ? url.replace(/^https?/i, (scheme) => scheme.toLowerCase())
    : null;
}

/** Public legal pages: the whitelabel's own, each falling back to the brand's (`legal` in
 * `brands/<id>/brand.json`). Both app stores require a reachable privacy policy URL. Pass null
 * while no whitelabel is known, as in a fixed brand or on the sign-in screen. */
export function getLegalUrls(tenant: TenantLegalLinks | null) {
  return {
    termsOfService: httpUrlOrNull(tenant?.termsOfServiceUrl) ?? brand.legal.termsUrl,
    privacyPolicy: httpUrlOrNull(tenant?.policyUrl) ?? brand.legal.privacyUrl,
  };
}

/** Opens a legal page in the in-app browser and tells the user when that fails. Never rejects. */
export function useOpenLegalLink() {
  const { t } = useTranslation();
  const toast = useToast();

  return async function openLegalLink(url: string): Promise<void> {
    try {
      await WebBrowser.openBrowserAsync(url);
    } catch {
      toast({ message: t('errors.unknown'), tone: 'danger' });
    }
  };
}
