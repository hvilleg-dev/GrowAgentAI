import { mentionsFaith } from '@/config/faithGate';

/**
 * What is never remembered between sessions: health, faith, sexuality, abuse, crisis or distress, and data that
 * identifies other people. A word list cannot be complete; it errs on the side of not saving, and it is only one of the
 * barriers (the coach is also told not to quote these, and distress turns save nothing at all).
 */
const stripAccents = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '');

/** Word beginnings, matched without accents and in lower case. */
const EXCLUDED_STEMS = [
  // health
  'salud', 'medic', 'doctor', 'hospital', 'clinic', 'enferm', 'diagnos', 'terap', 'psicolog', 'psiquiatr', 'ansiedad',
  'ansios', 'depres', 'panico', 'pastilla', 'cancer', 'diabet', 'embaraz', 'aborto', 'adicc', 'alcohol', 'droga', 'fumar',
  'dieta', 'adelgaz', 'discapacid', 'health', 'illness', 'disease', 'therap', 'psych', 'anxi', 'depress',
  'panic', 'pregnan', 'abortion', 'addict', 'drug', 'smok', 'diet', 'weight', 'disabil',
  // sexuality
  'sexual', 'homosex', 'heterosex', 'transex', 'gay', 'lesbian', 'bisexual', 'transgen', 'porn', 'masturb', 'intim', 'orientacion',
  // abuse and violence
  'abus', 'golpe', 'pega', 'violen', 'violac', 'maltrat', 'acoso', 'acosa', 'amenaz', 'agred', 'agresi', 'hit me', 'rape',
  'harass', 'bully', 'threat', 'assault',
  // crisis and distress
  'suicid', 'matarme', 'morir', 'muert', 'autolesi', 'cortarme', 'hacerme dano', 'desesper', 'no puedo mas', 'crisis',
  'kill', 'dying', 'death', 'self harm', 'hurt myself', 'hopeless', 'desperate',
  // more health terms
  'bipolar', 'insulin', 'esquizo', 'schizo', 'tdah', 'adhd', 'autis', 'tumor', 'cirug', 'surgery', 'hormon'
];

/** Short words matched only whole: as beginnings they would also drop "diez", "sexto" or "pillow". */
const EXCLUDED_WORDS = ['sex', 'sexo', 'trans', 'queer', 'vih', 'hiv', 'sida', 'peso', 'pill', 'pills', 'die', 'dies', 'died', 'beat', 'acoso'];

const EXCLUDED = new RegExp(`(^|[^\\p{L}])((${EXCLUDED_STEMS.join('|')})|(${EXCLUDED_WORDS.join('|')})(?![\\p{L}]))`, 'u');
/** English days and months are written with a capital and name nobody. */
const CALENDAR = /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December|I|I'm|I'll|I've|I'd)$/;

/** True when the text carries an address, a long number or what looks like a proper name after the first word. */
function identifiesSomeone(text: string): boolean {
  if (/@|(\d[\s-]?){7,}/.test(text)) return true;
  return text
    .split(/(?<=[.!?¡¿])\s*/)
    .some(sentence => sentence.trim().split(/\s+/).slice(1).map(w => w.replace(/[^\p{L}']/gu, '')).some(w => /^\p{Lu}/u.test(w) && !CALENDAR.test(w)));
}

export function isExcludedFromMemory(text: string): boolean {
  const plain = stripAccents(text).toLowerCase();
  return EXCLUDED.test(plain) || mentionsFaith(text) || identifiesSomeone(text);
}
