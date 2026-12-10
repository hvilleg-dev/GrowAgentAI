/**
 * Fragments about faith are only for people who bring faith up. The coach must not open the subject, assume that
 * the person believes (or does not), or lean either way. A written header in the fragment is not enough to
 * guarantee that, so retrieval itself leaves those fragments out unless the person has spoken about faith,
 * religion or spirituality in this conversation.
 *
 * A fragment is "faith-gated" when its file name has the form `<number>_fe_...` (for example `13_fe_explicita_es.md`).
 * Everything else in the corpus, including the neutral material on meaning and purpose, is always available.
 */

/** Matches the file names of faith-gated fragments (also used in SQL, as a POSIX regular expression). */
export const FAITH_GATED_FILE_PATTERN = '^[0-9]+_fe_';

const FAITH_GATED_FILE = new RegExp(FAITH_GATED_FILE_PATTERN);

export const isFaithGatedFile = (archivo: string): boolean => FAITH_GATED_FILE.test(archivo);

/** How many of the person's latest messages are looked at (the current one included). */
export const FAITH_LOOKBACK_MESSAGES = 6;

const stripAccents = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/**
 * Words with which a person brings up faith, in Spanish and English. They are deliberately not generic ("belief",
 * "creencia" is also a coaching term: limiting beliefs): the gate must open only when the subject really is faith.
 */
const FAITH_WORDS = new RegExp(
  '\\b(' +
    [
      'dios', 'fe', 'oracion(es)?', 'orar', 'orando', 'rezar', 'rezo', 'rezando', 'iglesia', 'biblia', 'cristian[oa]s?', 'catolic[oa]s?',
      'evangelic[oa]s?', 'pastor(a)?', 'parroquia', 'espiritual(es|idad)?', 'religion(es)?', 'religios[oa]s?', 'creyente', 'jesus',
      'cristo', 'espiritu santo', 'mezquita', 'islam', 'musulman(a|es)?', 'judi[oa]s?', 'sinagoga', 'hindu(es|ismo)?', 'budis(mo|ta)',
      'ateo', 'atea', 'agnostic[oa]', 'culto', 'bautizo', 'misa', 'sacerdote', 'dios mio', 'senor jesus',
      'god', 'faith', 'pray(er|ers|ing)?', 'church', 'bible', 'christian(s|ity)?', 'catholic(s|ism)?', 'spiritual(ity)?', 'religion',
      'religious', 'jesus', 'christ', 'holy spirit', 'mosque', 'muslim(s)?', 'jewish', 'synagogue', 'hindu(ism)?', 'buddhis(m|t)',
      'atheis(t|m)', 'agnostic', 'worship', 'baptism', 'priest'
    ].join('|') +
    ')\\b'
);

/** True when the text brings up faith, religion or spirituality. */
export function mentionsFaith(text: string | null | undefined): boolean {
  if (!text) return false;
  return FAITH_WORDS.test(stripAccents(text).toLowerCase());
}

/** The faith-gated fragments may be used when any of the person's latest messages (newest last) brings faith up. */
export function faithIsOpen(userMessages: Array<string | null | undefined>): boolean {
  return userMessages.slice(-FAITH_LOOKBACK_MESSAGES).some(mentionsFaith);
}
