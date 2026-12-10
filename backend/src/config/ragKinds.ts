/**
 * The kinds of material in the corpus, told by the file name (`<number>_<kind>_...`):
 *   metodo    how the five steps are led (one of them is shown per turn, the one of the current step)
 *   patrones  conversation patterns for typical situations
 *   alertas   safeguards (harassment, violence, scams, eating disorders...). They take precedence over the rest
 *   anything else is a topic or a conversation situation.
 * The model sees a short label of the kind, never the file name.
 */
export type RagKind = 'metodo' | 'patron' | 'alerta' | 'tema';

const KIND_BY_FILE: Array<[RegExp, RagKind]> = [
  [/^\d+_metodo_/, 'metodo'],
  [/^\d+_patrones_/, 'patron'],
  [/^\d+_alertas_/, 'alerta']
];

export function ragKindOf(archivo: string): RagKind {
  const found = KIND_BY_FILE.find(([pattern]) => pattern.test(archivo));
  return found ? found[1] : 'tema';
}

export const RAG_KIND_LABELS: Record<'es' | 'en', Record<RagKind, string>> = {
  es: { metodo: 'MÉTODO', patron: 'PATRÓN', alerta: 'ALERTA: manda sobre lo demás', tema: 'TEMA' },
  en: { metodo: 'METHOD', patron: 'PATTERN', alerta: 'ALERT: takes precedence', tema: 'TOPIC' }
};
