import { resources } from '@dartclub/shared/i18n';

/** Back-office texts. The back-office is in French (the staff's language). */
export const bo = resources.fr.translation.backoffice;

/** Fills {{name}} placeholders. */
export const fill = (template: string, values: Record<string, string>): string =>
  template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name] ?? '');
