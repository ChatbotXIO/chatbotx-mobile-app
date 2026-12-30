import { brand } from './brand';

/** The brand's public legal pages, shown in Settings. Both app stores require a reachable privacy
 * policy URL. Set per brand in `brands/<id>/brand.json` `legal`. */
export const LEGAL_URLS = {
  termsOfService: brand.legal.termsUrl,
  privacyPolicy: brand.legal.privacyUrl,
} as const;
