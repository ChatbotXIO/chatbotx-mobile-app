/** Parsed shape of a button-template / carousel message. The server stores these as
 * `contentAttributes = { type: 'template', payload: { templateType, buttons?, cards? } }` (written
 * by flow steps and quick replies on every channel). The step's text lives in `message.text`, not
 * in the payload. `contentAttributes` is a loose JSON-value union in the generated schema, so
 * everything here is parsed defensively — anything that doesn't look like a template yields `null`
 * and the bubble falls back to its plain text. */

export type TemplateButton = { id: string; label: string } & (
  | { kind: 'url'; url: string }
  | { kind: 'phone'; phoneNumber: string }
  | { kind: 'copy'; text: string }
  | { kind: 'postback' }
);

export interface TemplateCard {
  id: string;
  title: string;
  subtitle: string | null;
  imageUrl: string | null;
  buttons: TemplateButton[];
}

export type ParsedTemplate =
  { kind: 'button'; buttons: TemplateButton[] } | { kind: 'carousel'; cards: TemplateCard[] };

/** Only E.164-style numbers become `tel:` links; anything else is shown as an inert button, the
 * same rule the web inbox applies. */
const TEL_NUMBER = /^\+\d+$/;

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function parseButton(raw: unknown): TemplateButton | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id);
  const label = str(raw.label);
  if (!id || !label) return null;
  const base = { id, label };

  switch (raw.buttonType) {
    case 'url': {
      const url = str(raw.url);
      return url ? { ...base, kind: 'url', url } : null;
    }
    case 'phoneNumber': {
      const phoneNumber = str(raw.phoneNumber);
      return phoneNumber && TEL_NUMBER.test(phoneNumber)
        ? { ...base, kind: 'phone', phoneNumber }
        : { ...base, kind: 'postback' };
    }
    case 'copyText': {
      const text = str(raw.copyText);
      return text ? { ...base, kind: 'copy', text } : null;
    }
    default:
      // Postbacks (and unknown types) are shown but not actionable on the agent side.
      return { ...base, kind: 'postback' };
  }
}

function parseButtons(raw: unknown): TemplateButton[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => parseButton(item) ?? []);
}

function parseCard(raw: unknown): TemplateCard | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id);
  if (!id) return null;
  const title = str(raw.title);
  const imageUrl = str(raw.imageUrl);
  if (!title && !imageUrl) return null;
  return {
    id,
    title: title ?? '',
    subtitle: str(raw.subtitle),
    imageUrl,
    buttons: parseButtons(raw.buttons),
  };
}

export function parseTemplate(contentAttributes: unknown): ParsedTemplate | null {
  if (!isRecord(contentAttributes) || contentAttributes.type !== 'template') return null;
  const payload = contentAttributes.payload;
  if (!isRecord(payload)) return null;

  switch (payload.templateType) {
    case 'button': {
      const buttons = parseButtons(payload.buttons);
      return buttons.length > 0 ? { kind: 'button', buttons } : null;
    }
    case 'carousel': {
      const cards = Array.isArray(payload.cards)
        ? payload.cards.flatMap((item) => parseCard(item) ?? [])
        : [];
      return cards.length > 0 ? { kind: 'carousel', cards } : null;
    }
    default:
      return null;
  }
}
