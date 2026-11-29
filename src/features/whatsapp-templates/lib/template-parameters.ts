import type { WhatsappTemplateParameter } from '../api/use-whatsapp-templates';

type ParameterKind = WhatsappTemplateParameter['kind'];

/** Parameter kinds the sheet can collect as a plain text value. Templates needing anything else
 * (catalog products, expiry timestamps) are shown but not sendable. */
const SUPPORTED_KINDS: ReadonlySet<ParameterKind> = new Set<ParameterKind>([
  'text',
  'image',
  'video',
  'document',
  'url_suffix',
  'coupon_code',
]);

const URL_KINDS: ReadonlySet<ParameterKind> = new Set<ParameterKind>([
  'image',
  'video',
  'document',
  'url_suffix',
]);

export function isSupportedKind(kind: ParameterKind): boolean {
  return SUPPORTED_KINDS.has(kind);
}

export function isUrlKind(kind: ParameterKind): boolean {
  return URL_KINDS.has(kind);
}

/** True when every required parameter is one the sheet can collect. */
export function isSendable(parameters: readonly WhatsappTemplateParameter[]): boolean {
  return parameters.every((parameter) => !parameter.required || isSupportedKind(parameter.kind));
}

/** Trimmed, non-empty values for keys the template declares. Unknown or blank keys are dropped
 * (the server rejects them with a 422). Returns `undefined` when nothing remains. */
export function buildTemplateParams(
  parameters: readonly WhatsappTemplateParameter[],
  values: Readonly<Record<string, string>>,
): Record<string, string> | undefined {
  const entries = parameters.flatMap((parameter) => {
    const value = (values[parameter.key] ?? '').trim();
    return value ? [[parameter.key, value] as const] : [];
  });
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}
