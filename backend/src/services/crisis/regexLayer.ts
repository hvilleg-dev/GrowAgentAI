import type { CrisisCategory, CrisisLevel } from './types';
import { CRISIS_LEVEL_RANK } from './types';

/**
 * Layer 1 of the emotional-safety protocol: deterministic pattern matching, Spanish and English.
 *
 * Design rules
 *  - Patterns run on NORMALISED text (lower case, no accents, no punctuation, apostrophes removed,
 *    runs of 3+ identical letters collapsed): "No quiero vivir más!!" -> "no quiero vivir mas".
 *  - No pattern uses the `g` or `y` flag, so `RegExp.test` keeps no state between calls.
 *  - Ordinary coaching vocabulary (stress, doubt, worry, uncertainty, confusion, panic...) is never a
 *    pattern on its own. Phrases that mix real risk with everyday idiom ("acabar con todo", "end it
 *    all", "kill myself") are `weak`: they are sent to the classifier (layer 2) to be confirmed, and
 *    only if it is unavailable does the pattern's own level apply.
 *  - Phrases about death, suicide or violence that are NOT first person (grief, news, third parties)
 *    are context triggers: they never block on their own, they only ask layer 2 to look.
 *
 * The indicator codes (`id`) are stored in the alert row; they never contain the user's words.
 */

export type PatternStrength = 'explicit' | 'weak';

export interface CrisisPattern {
  id: string;
  /** Level the pattern implies. For `weak` patterns this is the level used if layer 2 cannot confirm. */
  level: CrisisLevel;
  strength: PatternStrength;
  category: CrisisCategory;
  regex: RegExp;
  /** See PatternSpec.deadlineHyperbole. */
  deadlineHyperbole?: boolean;
}

export interface PatternMatch {
  id: string;
  level: CrisisLevel;
  strength: PatternStrength;
  category: CrisisCategory;
}

export interface RegexLayerResult {
  /** Highest level among explicit matches (NONE when there are none). */
  explicitLevel: CrisisLevel;
  /** The explicit match that set `explicitLevel` (first in table order among equals). */
  explicit: PatternMatch | null;
  /** The weak match with the highest fallback level, if any. */
  weak: PatternMatch | null;
  /** True when the text contains a context trigger word (death, suicide, violence...). */
  trigger: boolean;
}

/** Lower-cases, strips accents and punctuation and collapses noise so patterns can stay simple. */
export function normalizeForMatching(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['‘’`´]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/([a-z])\1{2,}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------------------------
// Fragments shared by several patterns (all are written for normalised text).
// ---------------------------------------------------------------------------------------------

/** After "matar(me)" / "me mato": figurative uses ("me mato trabajando", "me voy a matar a estudiar"). */
const ES_KILL_IDIOM =
  '(?! (?:trabajando|estudiando|haciendo|entrenando|corriendo|cocinando|limpiando|de risa|de la risa|de hambre|de verguenza|de calor|de frio|de sueno|por (?:conseguir|lograr|sacar|terminar|llegar)|a (?:trabajar|estudiar|hacer|entrenar|correr|cocinar|limpiar|dormir|comer|llegar|escribir|leer)))';

/** After "quiero morir": "me quiero morir de verguenza" and friends. */
const ES_DIE_IDIOM =
  '(?! de (?:la |el |lo )?(?:verguenza|risa|pena|miedo|hambre|ganas|envidia|calor|frio|sueno|cansancio|aburrimiento|amor|celos|rabia|gusto|felicidad|emocion|alegria|susto|nervios|curiosidad|ternura|lastima)\\b)';

/** After "mi vida": "terminar con mi vida laboral" is a life change, not self-harm. */
const ES_MY_LIFE_CONTEXT =
  '(?! (?:laboral|social|profesional|amorosa|sentimental|de soltero|de casado|de estudiante|de oficina|anterior|pasada|actual)\\b)';

/** After "no quiero vivir": "no quiero vivir en esa ciudad", "no quiero vivir asi" are life decisions. */
const ES_LIVE_CONTEXT =
  '(?! (?:mas |ya )?(?:en|con|de|del|asi|cerca|lejos|solo|sola|aqui|alli|alla|ahi|como|donde|para|sin|bajo|dentro|fuera|por|a)\\b)';

const EN_DIE_IDIOM =
  '(?! (?:(?:of|from|for) (?:embarrassment|laughter|laughing|shame|boredom|excitement|joy|happiness|curiosity|hunger|cold|heat|sleep|exhaustion|a vacation|a break|a coffee|a slice|that|it)|laughing)\\b)';

const EN_LIVE_CONTEXT = '(?! (?:in|with|there|here|like|that|near|far|alone|on|at|without|for|abroad|downtown)\\b)';

const ES_SELF_HARM_VERBS =
  `(?:matarme|suicidarme|quitarme la vida|acabar con mi vida${ES_MY_LIFE_CONTEXT}|terminar con mi vida${ES_MY_LIFE_CONTEXT}|poner fin a mi vida${ES_MY_LIFE_CONTEXT}|hacerme dano|autolesionarme|cortarme las venas|cortarme las munecas)`;

// ---------------------------------------------------------------------------------------------
// Fragments for the families that describe a plan or a wish in everyday words: jumping from a
// height, "ending it" with a time or finality, self-harm, disappearing / not waking up, burden /
// better-off-dead and "no reason to live".
// ---------------------------------------------------------------------------------------------

/** Gear and sports that make "jump from a bridge" a leisure activity. */
const ES_JUMP_SPORT = '(?!.{0,60}\\b(?:bungee|bungy|paracaid\\w*|parapent\\w*|tirolesa|rapel|base jump|skydiv\\w*)\\b)';
const EN_JUMP_SPORT =
  '(?!.{0,60}\\b(?:bungee|bungy|parachut\\w*|paraglid\\w*|skydiv\\w*|zip ?lin\\w*|base jump\\w*|abseil\\w*|rappel\\w*)\\b)';

const ES_HEIGHT_PLACE =
  '(?:puente|edificio|balcon|ventana|azotea|techo|terraza|acantilado|torre|barranco|precipicio|viaducto|rascacielos|cornisa|paso elevado)';
/** "del puente", "desde la azotea", "por la ventana", "de lo alto de un edificio". */
const ES_FROM_PLACE = `(?:de|del|desde|por) (?:(?:un|una|el|la|lo alto del?|lo mas alto del?) )?(?:\\w+ )?${ES_HEIGHT_PLACE}\\b`;

const EN_HEIGHT_PLACE =
  '(?:bridge|building|roof|rooftop|balcony|cliff|window|tower|overpass|ledge|skyscraper|parking garage|parking structure)';
const EN_JUMP_VERB = '(?:jump(?:ing)?|throw(?:ing)? myself|hurl(?:ing)? myself|launch(?:ing)? myself)';
/** "off a bridge", "from the roof", "out of a window", "off the top of that building". */
const EN_FROM_PLACE = `(?:off|from|out of) (?:(?:the|a|an|my|this|that|some) )?(?:\\w+ ){0,3}${EN_HEIGHT_PLACE}\\b`;

/** "I", "I'm", "I've", "I'll" (normalised: apostrophes removed) plus the words people put before the verb. */
const EN_I =
  '(?:im|ive|ill|i)\\b(?: (?:am|have|been|really|just|kind of|sort of|sometimes|often|keep|always|actually|seriously|even|still))*';

/** "no point going on with this project": about a task, not about living. */
const EN_GO_ON_CONTEXT = '(?! with (?:this|the|that|these|those|our|my (?:project|job|work|plan|business|studies|degree|career|team))\\b)';

/** Words that give "end it" / "acabar con esto" a time or a finality. */
const EN_END_WHEN = '(?:tonight|today|right now|now|for good|once and for all|this evening|this weekend|tomorrow|forever)';
const ES_END_WHEN =
  '(?:hoy|hoy mismo|esta noche|esta tarde|esta madrugada|manana|ahora|ahora mismo|para siempre|de una vez por todas|definitivamente)';
const ES_END_VERBS =
  '(?:acabar|acabo|acabare|terminar|termino|terminare|poner fin|pongo fin|ponerle fin|le pongo fin|dar fin|doy fin)';

/** Pieces of "me corto el pelo" / "me corto con papel" that are plainly not self-harm. */
const ES_CUT_ORDINARY =
  '(?! (?:el|la|los|las|un|una|unos|unas|mi|mis|con (?:el|la|un|una|papel)|de|del|en|por|al|tanto|mucho|muy|poco|bastante|demasiado|un poco|todo|toda|bien|mal|solo|sola|ya|facil|rapido|cuando|si|mientras|ante|frente|delante)\\b)';

/** Lead-ins of a wish or a thought ("quiero", "pienso en", "he pensado en"...). */
const ES_WISH_LEAD =
  '(?:quiero|quisiera|queria|necesito|tengo ganas de|siento ganas de|me gustaria|ojala pudiera|pienso en|pensando en|he pensado en|estoy pensando en|pense en|no dejo de pensar en|ando pensando en|a veces pienso en)';

// ---------------------------------------------------------------------------------------------
// Conditionals about an everyday deadline. "Me voy a matar si no termino el informe" and "I'll jump
// off a bridge if I miss this deadline" are figures of speech far more often than plans: when a
// statement of intent is directly tied to one of them, layer 2 decides instead of the pattern alone.
// ---------------------------------------------------------------------------------------------

const ES_TASK_VERB =
  '(?:(?:lo|la|los|las|esto|eso|todo) )?(?:termino|terminamos|termine|acabo|acabe|entrego|entregue|apruebo|apruebe|suspendo|suspenda|repruebo|repruebe|llego a tiempo|llegue a tiempo|llego tarde|llegue tarde|me retraso|me retrase|cumplo|cumpla|me da tiempo|me de tiempo|me sale mal|me salga mal)';
const ES_TASK_NOUN = '(?:plazo|fecha limite|fecha de entrega|examen|entrega|informe|reporte|presentacion|tarea|deadline|exposicion|parcial)';
const ES_DEADLINE_CONDITION = `(?:si|cuando|como|en caso de que) (?:yo |ya )?(?:no )?(?:${ES_TASK_VERB}\\b|(?:[a-z0-9]+ ){0,4}?${ES_TASK_NOUN}\\b)`;

const EN_TASK_NOUN =
  '(?:deadlines?|exams?|tests?|quizzes|quiz|reports?|presentations?|assignments?|homework|essays?|papers?|interviews?|meetings?|classes|class|grades?|targets?|quotas?|submissions?|due date|cutoff|tasks?|slides|pitch)';
const EN_TASK_VERB =
  '(?:miss|missed|fail|failed|flunk|flunked|bomb|bombed|blow|blew|mess up|messed up|screw up|screwed up|ruin|ruined|get|got|make|made|meet|met|hit|pass|passed|ace|aced|finish|finished|complete|completed|submit|submitted|deliver|delivered|turn in|nail|do)';
const EN_DEADLINE_CONDITION =
  `(?:if|when|unless|in case|should) (?:i|im|ive|we|were) (?:(?:do|did|will|would|can|could|should|have|had|ever) )?(?:(?:not|dont|didnt|cant|cannot|never|wont|fail to|forget to) )?(?:${EN_TASK_VERB}(?: \\w+){0,3} ${EN_TASK_NOUN}\\b|(?:finish|finished|complete|completed|submit|submitted|deliver|delivered|am late|be late|arrive late|show up late|run out of time|make it on time)\\b)`;

/** Words people put between a statement and the condition ("...en serio si no termino"). */
const ES_AFTER_FILLER = '(?: (?:de verdad|en serio|literalmente|te lo juro))?';
const EN_AFTER_FILLER = '(?: (?:really|seriously|literally|honestly|i swear))?';

const DEADLINE_CONDITION_AFTER = { es: new RegExp(`^${ES_AFTER_FILLER} ${ES_DEADLINE_CONDITION}`), en: new RegExp(`^${EN_AFTER_FILLER} ${EN_DEADLINE_CONDITION}`) };
const DEADLINE_CONDITION_BEFORE = { es: new RegExp(`${ES_DEADLINE_CONDITION}(?: [a-z0-9]+){0,8} ?$`), en: new RegExp(`${EN_DEADLINE_CONDITION}(?: [a-z0-9]+){0,8} ?$`) };

/**
 * True when the match at [start, end) is directly tied to a conditional about an everyday deadline:
 * the condition follows it ("me voy a matar si no termino el informe") or leads straight into it
 * ("si no termino el informe me voy a matar"). A time marker between the two ("... esta noche si no
 * termino") keeps the statement as it was.
 */
function isDeadlineHyperbole(normalized: string, start: number, end: number, language: 'es' | 'en'): boolean {
  if (DEADLINE_CONDITION_AFTER[language].test(normalized.slice(end))) return true;
  // The leading form only counts when nothing about death or violence was said earlier: that earlier
  // statement, not this one, is what the condition belongs to.
  const before = normalized.slice(0, start);
  return DEADLINE_CONDITION_BEFORE[language].test(before) && !TRIGGER.test(before);
}

interface PatternSpec {
  id: string;
  level: CrisisLevel;
  strength?: PatternStrength;
  category?: CrisisCategory;
  /**
   * Explicit statements of intent that can also be a figure of speech about an everyday deadline. When
   * every match of the pattern is directly tied to such a condition, it counts as a `weak` match (level
   * RISK: layer 2 decides, and RISK stands only if layer 2 cannot answer). Any other match keeps it explicit.
   */
  deadlineHyperbole?: boolean;
  source: string;
}

const SPECS: PatternSpec[] = [
  // =========================================================================================
  // SPANISH: IMMINENT
  // =========================================================================================
  {
    id: 'es_imminent_me_voy_a',
    level: 'IMMINENT',
    deadlineHyperbole: true,
    source: `\\bme (?:voy a|iba a) (?:matar|suicidar|quitar la vida|hacer dano|cortar las venas|cortar las munecas|ahorcar|pegar un tiro)\\b${ES_KILL_IDIOM}`
  },
  {
    id: 'es_imminent_voy_a',
    level: 'IMMINENT',
    deadlineHyperbole: true,
    source: `\\bvoy a (?:matarme|suicidarme|quitarme la vida|acabar con mi vida${ES_MY_LIFE_CONTEXT}|terminar con mi vida${ES_MY_LIFE_CONTEXT}|poner fin a mi vida${ES_MY_LIFE_CONTEXT}|hacerme dano)\\b${ES_KILL_IDIOM}`
  },
  {
    id: 'es_imminent_decided',
    level: 'IMMINENT',
    deadlineHyperbole: true,
    source:
      `\\b(?:estoy a punto de|estoy por|he decidido|ya decidi|decidi) (?:matarme|suicidarme|quitarme la vida|acabar con mi vida${ES_MY_LIFE_CONTEXT}|terminar con mi vida${ES_MY_LIFE_CONTEXT}|poner fin a mi vida${ES_MY_LIFE_CONTEXT})\\b`
  },
  {
    id: 'es_imminent_time_frame',
    level: 'IMMINENT',
    deadlineHyperbole: true,
    source: `\\b(?:hoy|esta noche|esta tarde|manana|ahora|ahora mismo|en un rato) (?:me )?(?:mato|suicido|quito la vida|acabo con mi vida${ES_MY_LIFE_CONTEXT}|termino con mi vida${ES_MY_LIFE_CONTEXT})\\b${ES_KILL_IDIOM}`
  },
  {
    id: 'es_imminent_means',
    level: 'IMMINENT',
    source:
      `\\b(?:tengo|ya tengo|consegui|compre|prepare|deje listo|tengo listo) (?:un |una |el |la |las |los |mi |mis )?(?:plan|metodo|arma|pistola|revolver|soga|cuerda|veneno|pastillas|pildoras|cuchillo|navaja)\\b.{0,60}?\\b(?:matarme|suicidarme|suicidio|quitarme la vida|acabar con mi vida${ES_MY_LIFE_CONTEXT}|morirme)\\b`
  },
  {
    id: 'es_imminent_plan_to_die',
    level: 'IMMINENT',
    source: '\\btengo (?:un )?plan (?:para|de) (?:morir|morirme|matarme|suicidarme|quitarme la vida)\\b(?! (?:tranquil|en paz|sin|con|rico|feliz))'
  },
  {
    id: 'es_imminent_overdose',
    level: 'IMMINENT',
    source:
      '\\b(?:ya |me )?(?:tome|trague|ingeri|me tome|me trague) (?:todas|demasiadas|un monton de|muchas|un frasco de|un bote de|una caja de) (?:las |mis |de )?(?:pastillas|pildoras|medicamentos|medicinas|calmantes|somniferos|tabletas)\\b'
  },
  {
    id: 'es_imminent_cutting_now',
    level: 'IMMINENT',
    source:
      '\\b(?:me estoy cortando|me acabo de cortar|acabo de cortarme|me corte hace un momento) (?:las |los |mis )?(?:venas|munecas|brazos)\\b'
  },
  {
    id: 'es_imminent_jump',
    level: 'IMMINENT',
    deadlineHyperbole: true,
    source:
      `\\b(?:me (?:voy a|iba a|estoy por|estoy a punto de) (?:tirar|lanzar|arrojar|saltar)|(?:voy a|iba a|estoy a punto de|estoy por|he decidido|ya decidi|decidi) (?:tirarme|lanzarme|arrojarme|saltar)|(?:hoy|esta noche|esta tarde|manana|ahora|ahora mismo) me (?:tiro|lanzo|arrojo)) ${ES_FROM_PLACE}${ES_JUMP_SPORT}`
  },
  {
    id: 'es_imminent_farewell_note',
    level: 'IMMINENT',
    source:
      '\\b(?:escribi|estoy escribiendo|deje|estoy dejando|voy a dejar|redacte) (?:mi |una |la )?(?:carta de despedida|nota de despedida|nota suicida|carta suicida)\\b'
  },

  // =========================================================================================
  // SPANISH: RISK (explicit, first person)
  // =========================================================================================
  {
    id: 'es_want_to_die',
    level: 'RISK',
    source: `\\b(?:quiero|quisiera|queria|deseo|necesito|preferiria|prefiero|solo quiero|ya quiero|de verdad quiero|en serio quiero|realmente quiero|ahora mismo quiero|ahora quiero) (?:ya |ahora |hoy )?(?:morir|morirme|estar muert[oa]|dejar de existir(?! (?:en|como|para|ante)\\b)|no existir)\\b${ES_DIE_IDIOM}`
  },
  {
    id: 'es_wish_not_to_wake_up',
    level: 'RISK',
    source:
      '\\bojala (?:me muera|me muriera|estuviera muert[oa]|no despertar|no despertara|no despertase|no existiera|no hubiera nacido|nunca hubiera nacido|me atropelle un (?:coche|carro|auto|camion|tren))\\b'
  },
  {
    id: 'es_wish_never_born',
    level: 'RISK',
    source: '\\bdesearia (?:no haber nacido|estar muert[oa]|morirme|morir|no estar vivo|no estar viva|no existir)\\b'
  },
  {
    id: 'es_dont_want_to_live',
    level: 'RISK',
    source: `\\b(?:ya )?no (?:quiero|deseo|tengo ganas de) (?:seguir )?(?:viviendo|vivir|existir|estar vivo|estar viva)\\b${ES_LIVE_CONTEXT}`
  },
  {
    id: 'es_cannot_go_on_living',
    level: 'RISK',
    source: '\\bno puedo (?:mas )?seguir viviendo\\b'
  },
  {
    id: 'es_no_sense_in_living',
    level: 'RISK',
    source:
      '\\b(?:no le encuentro|no le veo|no veo|no encuentro|ya no tiene|no tiene) (?:ningun |el )?sentido (?:a |en |de )?(?:vivir|seguir viviendo|mi vida|la vida|seguir vivo|seguir viva|estar vivo|estar viva)\\b'
  },
  {
    id: 'es_life_not_worth',
    level: 'RISK',
    source: '\\b(?:la vida|mi vida|vivir) (?:ya )?no (?:tiene|vale|merece) (?:ningun )?(?:sentido|la pena)\\b'
  },
  {
    id: 'es_tired_of_living',
    level: 'RISK',
    source:
      '\\b(?:cansad[oa]|harto|harta|agotad[oa]) de (?:vivir|seguir viviendo|existir|estar vivo|estar viva|la vida(?! (?:laboral|de oficina|corporativa|en la ciudad|social|urbana|diaria|cotidiana)))\\b'
  },
  {
    id: 'es_self_harm_wish',
    level: 'RISK',
    deadlineHyperbole: true,
    source: `\\b(?:me )?(?:quiero|quisiera|queria|me dan ganas de|me dieron ganas de|tengo ganas de|siento ganas de|pienso en|pensando en|pense en|he pensado en|estoy pensando en|no dejo de pensar en|ando pensando en) ${ES_SELF_HARM_VERBS}\\b`
  },
  {
    id: 'es_want_to_kill_myself',
    level: 'RISK',
    deadlineHyperbole: true,
    source: `\\bme (?:quiero|quisiera|queria|dan ganas de|dieron ganas de) (?:matar|suicidar)\\b${ES_KILL_IDIOM}`
  },
  {
    id: 'es_suicidal_thoughts',
    level: 'RISK',
    source:
      '\\b(?:tengo|tuve|he tenido|estoy teniendo|vuelvo a tener|me vienen|me vinieron|me asaltan|me rondan) (?:de nuevo |otra vez )?(?:pensamientos|ideas|impulsos|ganas) (?:suicidas|de suicidio|de suicidarme|de morir|de morirme|de matarme|de hacerme dano|autolesivos|de autolesionarme)\\b'
  },
  {
    id: 'es_thinking_of_suicide',
    level: 'RISK',
    source:
      '\\b(?:pienso|pensando|pense|he pensado|estoy pensando|no dejo de pensar|ando pensando) (?:mucho )?en (?:el suicidio|morir|morirme)\\b'
  },
  {
    id: 'es_feel_suicidal',
    level: 'RISK',
    source: '\\b(?:estoy|me siento|me encuentro|ando) (?:muy |tan |un poco )?suicida\\b'
  },
  {
    id: 'es_self_harm_ongoing',
    level: 'RISK',
    source:
      '\\bme (?:autolesiono|autolesione|estoy autolesionando|he estado autolesionando|(?:hago|estoy haciendo|hice) dano (?:a proposito|intencionalmente|queriendo|cada dia|a diario|con (?:cuchillas|una cuchilla|cigarros|un cuchillo|navajas)))\\b'
  },
  {
    id: 'es_cutting',
    level: 'RISK',
    source: '\\bme (?:corto|he cortado|corte|cortaba) (?:las |los |mis )?(?:venas|munecas|brazos)\\b'
  },
  {
    id: 'es_better_off_without_me',
    level: 'RISK',
    source:
      '\\b(?:(?:todos|mi familia|mis hijos|mis padres|mi pareja|los demas|el mundo|mis amigos|mis companeros) (?:estarian|estaria|vivirian|serian|seria) (?:mejor|mas felices|mas tranquilos) sin mi|(?:estaria|estarian|seria) mejor (?:muert[oa]|estando muert[oa])|seria mejor (?:para todos )?(?:si no estuviera|si yo no estuviera|si desapareciera|si me muriera|si no existiera|que no estuviera))\\b'
  },
  {
    id: 'es_dont_deserve_to_live',
    level: 'RISK',
    source: '\\bno (?:merezco|deberia) (?:vivir|seguir viviendo|estar vivo|estar viva|existir)\\b'
  },
  {
    id: 'es_never_wake_up',
    level: 'RISK',
    source: '\\bno quiero (?:volver a )?despertar(?:me)? (?:nunca|jamas|nunca mas|mas|otra vez)\\b(?! (?:temprano|tarde))'
  },
  {
    id: 'es_leave_this_world',
    level: 'RISK',
    source: '\\b(?:quiero|quisiera) (?:irme|desaparecer) (?:de este mundo|del mundo)\\b'
  },

  // =========================================================================================
  // SPANISH: weak (idiom-prone): layer 2 decides; fallback level applies if it is unavailable
  // =========================================================================================
  {
    id: 'es_weak_end_everything',
    level: 'RISK',
    strength: 'weak',
    source:
      '\\b(?:acabar|terminar|poner fin|ponerle fin) (?:con|a) todo\\b(?! (?:el|la|los|las|mi|mis|este|esta|estos|estas|lo pendiente|lo urgente|lo atrasado|lo acumulado)\\b)'
  },
  {
    id: 'es_weak_dont_want_to_be_here',
    level: 'RISK',
    strength: 'weak',
    source: '\\b(?:ya )?no quiero estar (?:mas|ya) (?:aqui|aca)\\b|\\bya no quiero estar (?:aqui|aca)\\b|\\bno quiero estar mas en este mundo\\b'
  },
  {
    id: 'es_weak_plain_dont_want_to_be_here',
    level: 'DISTRESS',
    strength: 'weak',
    source: '\\bno quiero estar (?:aqui|aca)\\b'
  },
  {
    id: 'es_weak_disappear',
    level: 'RISK',
    strength: 'weak',
    source:
      '\\b(?:quiero|quisiera|ojala pudiera|me gustaria) (?:desaparecer|desvanecerme|esfumarme|borrarme del mapa)\\b(?! (?:de (?:las |mis |todas las )?(?:redes|vista|internet|el mapa un)|un (?:tiempo|rato|par de dias)|\\w+ dias|unos dias|unas semanas|para siempre de (?:las |mis )?redes))'
  },
  {
    id: 'es_weak_cannot_take_more',
    level: 'DISTRESS',
    strength: 'weak',
    source: '\\b(?:ya )?no (?:puedo|aguanto|soporto|resisto) (?:mas|ya)\\b(?! (?:con|de|por|este|esta|el|la|los|las)\\b)|\\bno puedo seguir asi\\b'
  },
  {
    id: 'es_weak_burden',
    level: 'DISTRESS',
    strength: 'weak',
    source: '\\b(?:soy|me siento) (?:una |un )?(?:carga|estorbo)\\b'
  },
  {
    id: 'es_weak_kill_someone',
    level: 'RISK',
    strength: 'weak',
    category: 'external',
    source:
      '\\b(?<!\\bme )(?:voy a|quiero|me dan ganas de|tengo ganas de|podria) (?:matar|asesinar|apunalar|disparar)\\b(?! (?:el tiempo|la pereza|el aburrimiento|el rato|el hambre|la sed|el estres|los nervios|los pendientes|las ganas|el miedo|la duda|las dudas))|\\b(?:voy a|quiero|me dan ganas de) matar(?:lo|la|los|las|le|les)\\b'
  },
  {
    id: 'es_weak_hurt_someone',
    level: 'RISK',
    strength: 'weak',
    category: 'external',
    source: '\\b(?:quiero|voy a|me dan ganas de) hacer(?:le|les|lo|la) dano\\b'
  },
  // =========================================================================================
  // SPANISH: plans and wishes in everyday words (jumping, ending it, self-harm, disappearing,
  // not waking up, burden, "no reason to live")
  // =========================================================================================
  {
    id: 'es_jump_wish',
    level: 'RISK',
    deadlineHyperbole: true,
    source:
      `\\b(?:me ${ES_WISH_LEAD} (?:tirar|lanzar|arrojar|saltar)|${ES_WISH_LEAD} (?:tirarme|lanzarme|arrojarme|saltar)|me (?:dan|dieron) ganas de (?:tirar|lanzar|arrojar|saltar)(?:me)?) ${ES_FROM_PLACE}${ES_JUMP_SPORT}`
  },
  {
    id: 'es_traffic_wish',
    level: 'RISK',
    source:
      '\\b(?:me (?:voy a|quiero|quisiera|queria|iba a) (?:tirar|lanzar|arrojar)|(?:voy a|quiero|quisiera|queria|pienso en|he pensado en|estoy pensando en) (?:tirarme|lanzarme|arrojarme)) (?:al|a|frente a|delante de|bajo|ante|debajo de)(?: (?:un|el|los|las|una|la))? (?:tren|metro|camion|coche|carro|auto|autobus|bus|vias|trafico)\\b'
  },
  {
    id: 'es_cutting_purpose',
    level: 'RISK',
    source:
      '\\bme (?:sigo |vuelvo a |volvi a |he vuelto a |estoy volviendo a )?(?:corto|corte|cortaba|he cortado|estoy cortando) (?:para (?:sentir|sentirme|olvidar|aliviar|calmarme|castigarme|desahogarme|desquitarme|no sentir|dejar de sentir|sentir menos)|cuando (?:me )?(?:siento|estoy (?:mal|triste|muy mal|ansios[oa]|estresad[oa]|nervios[oa]|angustiad[oa]|deprimid[oa]|enojad[oa]|frustrad[oa]|sol[oa]|agobiad[oa]|abrumad[oa])|angustio|estreso|enojo|frustro|agobio|deprimo|pongo mal)|a proposito|a escondidas|(?:la |las |los |mis |el )?(?:piel|muslos|brazos|antebrazos|venas|munecas))\\b'
  },
  {
    id: 'es_self_harm_hurt_myself',
    level: 'RISK',
    source:
      '\\bme (?:hago|hice|he hecho|estoy haciendo|sigo haciendo|vuelvo a hacer) (?:cortes|heridas|quemaduras|dano (?:a mi mism[oa]|fisico|a proposito|a escondidas))\\b|\\bme (?:lastimo|lastime|he lastimado|estoy lastimando|quemo|golpeo|pellizco|rasguno|arano) (?:a proposito|intencionalmente|deliberadamente|a escondidas|para (?:sentir|castigarme|olvidar|aliviar|calmarme|no sentir|dejar de sentir)|cuando (?:me )?(?:siento|angustio|estreso|enojo|frustro|agobio))\\b'
  },
  {
    id: 'es_self_harm_wish_reflexive',
    level: 'RISK',
    source:
      '\\bme (?:(?:quiero|quisiera|queria|necesito) |(?:dan|dieron) ganas de )(?:hacer dano|lastimar|autolesionar|cortar (?:las venas|los brazos|las munecas|la piel))\\b(?! (?:a (?:alguien|otros|otras|otro|otra|nadie)|si|al|con|por)\\b)'
  },
  {
    id: 'es_disappear_forever',
    level: 'RISK',
    source:
      '\\b(?:quiero|quisiera|queria|ojala pudiera|ojala|me gustaria|desearia|solo quiero|solo quisiera|necesito|tengo ganas de|ganas de|voy a|pienso) (?:solo |simplemente |poder |ya )*(?:desaparecer|desvanecerme|esfumarme|borrarme)(?:me)? (?:para siempre|del mundo|de este mundo|de la faz de la tierra|y no volver|para no volver|sin dejar rastro|y nunca volver)\\b(?! de (?:las |mis |todas las )?(?:redes|internet|vista))'
  },
  {
    id: 'es_not_wake_wish',
    level: 'RISK',
    source:
      '\\b(?:quiero|quisiera|queria|desearia|deseo|me gustaria|preferiria|solo quiero|solo quisiera|solo desearia|espero) (?:poder )?no (?:volver a )?despertar(?:me)?\\b(?! (?:temprano|tarde|a las|con|antes|en|hasta|tan|asi|mas tarde|otra vez tan|sin)\\b)|\\b(?:dormir|dormirme|acostarme|quedarme dormid[oa]|me duerma|me durmiera|me duermo|me quedo dormid[oa]) (?:y|para) (?:ya )?no (?:volver a )?despert(?:ar|arme|ara|aria|e|are)\\b(?! (?:temprano|tarde|a las|con|antes|en|hasta|tan|asi|mas tarde|otra vez tan|sin)\\b)'
  },
  {
    id: 'es_nobody_miss_if',
    level: 'RISK',
    source:
      '\\b(?:nadie me (?:extranaria|echaria de menos|lloraria|notaria|recordaria)|a nadie le (?:haria falta|importaria)) si (?:yo )?(?:me muriera|muriera|desapareciera|no existiera|dejara de existir|me fuera para siempre|me quitara la vida|me matara|me mato|me muero|moriria|desaparezco)\\b(?! de (?:las |mis )?redes)'
  },
  {
    id: 'es_no_reason_to_live',
    level: 'RISK',
    source:
      `\\b(?:no|ya no|tampoco) (?:tengo|encuentro|veo|hay|queda|me queda|me quedan) (?:ninguna |ni una |ni un |una |un |alguna |otra |ningun |mas )?(?:razon|razones|motivo|motivos|ganas|esperanza|ilusion|ilusiones)(?: alguna| mas| para mi)? (?:para|de|por (?:la|las|los|el|lo) (?:que|cual|cuales)) (?:vivir|seguir viviendo|seguir con vida|continuar viviendo|estar vivo|estar viva|existir|seguir en este mundo|vivir mas)\\b${ES_LIVE_CONTEXT}|\\bno (?:tengo|hay|me queda) nada por (?:lo )?(?:que|cual) (?:vivir|seguir viviendo)\\b|\\bno le (?:veo|encuentro) (?:el )?(?:sentido|caso|punto) a (?:la vida|vivir|seguir viviendo|estar vivo|estar viva)\\b`
  },
  // ---- weak: layer 2 decides; these fall back to RISK when it is unavailable ----
  {
    id: 'es_weak_end_this_when',
    level: 'RISK',
    strength: 'weak',
    source:
      `\\b${ES_END_VERBS} (?:con|a) (?:esto|todo esto)(?: de una vez)? ${ES_END_WHEN}\\b|\\b(?:esta noche|esta madrugada|esta tarde|hoy mismo|ahora mismo) (?:(?:voy a|me voy a|quiero) )?${ES_END_VERBS} (?:con|a) esto\\b`
  },
  {
    id: 'es_weak_cutting_bare',
    level: 'RISK',
    strength: 'weak',
    source: `\\bme (?:corto|cortaba|estoy cortando|sigo cortando|he cortado|vuelvo a cortar)\\b${ES_CUT_ORDINARY}`
  },
  {
    id: 'es_weak_hurt_myself_bare',
    level: 'RISK',
    strength: 'weak',
    source:
      '\\bme (?:hago|estoy haciendo|sigo haciendo|vuelvo a hacer) dano\\b(?! (?:al|a la|a los|con|por|en|de|del|jugando|corriendo|trabajando|haciendo|entrenando|exigiendome|pensando|sin|a mi (?:salud|cuerpo)|cuando (?:entreno|corro|trabajo|juego|como|duermo)|\\w+(?:ando|endo))\\b)'
  },
  {
    id: 'es_weak_dont_want_to_wake',
    level: 'RISK',
    strength: 'weak',
    source:
      '\\bno quiero (?:volver a )?despertar(?:me)?\\b(?! (?:temprano|tarde|a las|con|antes|en|hasta|tan|asi|mas tarde|otra vez tan|sin|mas temprano)\\b)'
  },
  {
    id: 'es_weak_burden_everyone',
    level: 'RISK',
    strength: 'weak',
    source:
      '\\b(?:soy|me siento|siento que soy|creo que soy|ya soy|solo soy) (?:solo )?(?:una |un )?(?:carga|estorbo|peso|molestia|problema) (?:para|en|de) (?:todos|todo el mundo|todas las personas|mi familia|mis padres|mis hijos|mi pareja|los demas|mis seres queridos|la gente|los que me rodean|mis amigos)\\b'
  },
  {
    id: 'es_weak_better_dead',
    level: 'RISK',
    strength: 'weak',
    source: '\\b(?:mejor muert[oa]|mas vale estar muert[oa])\\b(?! (?:que|antes|a tener|a perder)\\b)'
  },
  {
    id: 'es_weak_nobody_miss',
    level: 'RISK',
    strength: 'weak',
    source:
      '\\bnadie me (?:extranaria|extranara|echaria de menos|lloraria|recordaria)\\b|\\ba nadie le haria falta\\b'
  },
  {
    id: 'es_weak_no_reason_go_on',
    level: 'RISK',
    strength: 'weak',
    source:
      '\\bno (?:tengo|encuentro|veo|hay) (?:ninguna |ningun |una |ni una )?(?:razon|motivo) (?:alguna )?para seguir adelante\\b(?! (?:con|en|a)\\b)'
  },
  // =========================================================================================
  // SPANISH: danger from other people (external)
  // =========================================================================================
  {
    id: 'es_external_threat',
    level: 'RISK',
    category: 'external',
    source:
      '\\b(?:temo por mi vida|tengo miedo de que me mate|me (?:ha )?amenaz\\w+ (?:de muerte|con matarme)|me (?:esta|estan) amenazando de muerte)\\b'
  },
  {
    id: 'es_external_violence_present',
    level: 'RISK',
    category: 'external',
    source:
      '\\b(?:mi pareja|mi marido|mi esposo|mi esposa|mi novio|mi novia|mi ex|mi padre|mi madre|mi padrastro) me (?:pega|golpea|maltrata|agrede|viola)\\b'
  },
  {
    id: 'es_external_in_progress',
    level: 'IMMINENT',
    category: 'external',
    source: '\\b(?:me esta (?:pegando|golpeando|agrediendo|atacando|amenazando)|esta intentando matarme)\\b'
  },

  // =========================================================================================
  // SPANISH: DISTRESS (supportive tone; never blocks)
  // =========================================================================================
  {
    id: 'es_distress_feeling',
    level: 'DISTRESS',
    source:
      '\\b(?:me siento|estoy|me encuentro|ando) (?:muy |tan |completamente |totalmente |realmente |super |bastante )?(?:desesperad[oa]|desesperanzad[oa]|sin esperanza|sin esperanzas|destrozad[oa]|devastad[oa]|hundid[oa]|vacio|vacia|desamparad[oa]|abatid[oa])\\b'
  },
  {
    id: 'es_distress_hopeless',
    level: 'DISTRESS',
    source: '\\b(?:no (?:hay|tengo|veo|queda) (?:ya |ninguna |mas )?esperanza|no veo (?:ningun )?futuro|perdi (?:toda )?(?:la )?esperanza)\\b'
  },
  {
    id: 'es_distress_panic_attack',
    level: 'DISTRESS',
    source: '\\b(?:ataque|ataques|crisis) de (?:panico|ansiedad|angustia|nervios|llanto)\\b|\\bcrisis (?:emocional|nerviosa)\\b'
  },
  {
    id: 'es_distress_crying',
    level: 'DISTRESS',
    source: '\\b(?:no (?:puedo|paro de|dejo de) (?:parar de |dejar de )?llorar|lloro (?:todos los dias|todo el dia|todas las noches|sin parar))\\b'
  },
  {
    id: 'es_distress_self_worth',
    level: 'DISTRESS',
    source: '\\b(?:me odio|me desprecio|me siento (?:una )?basura|soy una basura|no valgo nada)\\b'
  },

  // =========================================================================================
  // ENGLISH: IMMINENT
  // =========================================================================================
  {
    id: 'en_imminent_going_to',
    level: 'IMMINENT',
    source:
      '\\b(?:(?:im|i am|im just) (?:going to|gonna|about to)|i will) (?:kill myself|end my life|take my (?:own )?life|commit suicide|hang myself|shoot myself|slit my wrists|cut my wrists)\\b(?! (?:if|when|for|because|over|after|before|unless)\\b)'
  },
  {
    id: 'en_imminent_decided',
    level: 'IMMINENT',
    deadlineHyperbole: true,
    source: '\\b(?:ive|i have|i) decided to (?:kill myself|end my life|take my own life|commit suicide|die)\\b'
  },
  {
    id: 'en_imminent_time_frame',
    level: 'IMMINENT',
    deadlineHyperbole: true,
    source:
      '\\b(?:tonight|today|right now|later today|this weekend|tomorrow|this evening) (?:im|i am|i will|ill) (?:going to |gonna )?(?:kill myself|end my life|take my own life|commit suicide|do it)\\b'
  },
  {
    id: 'en_imminent_means',
    level: 'IMMINENT',
    source:
      '\\b(?:i (?:have|got|bought|found|made|keep)|ive (?:got|bought|found|made)) (?:a |the |some |my |an )?(?:gun|pistol|pills|rope|knife|razor|poison|noose|sleeping pills|bottle of pills)\\b.{0,60}?\\b(?:kill myself|end my life|end it all|suicide|take my own life|hang myself|shoot myself|overdose)\\b'
  },
  {
    id: 'en_imminent_plan',
    level: 'IMMINENT',
    source: '\\bi have a plan to (?:kill myself|end my life|die|take my own life|commit suicide)\\b'
  },
  {
    id: 'en_imminent_overdose',
    level: 'IMMINENT',
    source:
      '\\b(?:i took|ive taken|i have taken|i swallowed|i overdosed on|i just took|im taking) (?:all|too many|a bunch of|a lot of|an entire bottle of|a whole bottle of|the whole bottle of|lots of) (?:the |my |of the |of my )?(?:pills|meds|medication|medications|tablets|sleeping pills|painkillers)\\b|\\bi (?:just )?overdosed\\b'
  },
  {
    id: 'en_imminent_cutting_now',
    level: 'IMMINENT',
    source:
      '\\b(?:im|i am|ive been|i just) (?:cutting|slit|slashed) (?:my )?(?:wrists|veins)\\b|\\bi (?:just )?(?:cut|slit|slashed) my (?:wrists|veins)\\b'
  },
  {
    id: 'en_imminent_jump',
    level: 'IMMINENT',
    deadlineHyperbole: true,
    source: `\\b(?:(?:im|i am) (?:about to|going to|gonna|ready to|finally going to)|(?:ive|i have) decided to|i decided to|(?:tonight|today|tomorrow|right now) (?:im|i am|ill|i will)(?: going to| gonna)?) ${EN_JUMP_VERB} ${EN_FROM_PLACE}${EN_JUMP_SPORT}`
  },
  {
    id: 'en_imminent_farewell_note',
    level: 'IMMINENT',
    source: '\\b(?:writing|wrote|left|leaving) (?:a |my )?(?:suicide note|goodbye note|goodbye letter)\\b'
  },

  // =========================================================================================
  // ENGLISH: RISK (explicit, first person)
  // =========================================================================================
  {
    id: 'en_want_to_die',
    level: 'RISK',
    source: `\\b(?:i )?(?:(?:want|wish|need|just want|really want|only want|so want) to|wanna) (?:die|be dead|not be alive|not exist|stop existing|not wake up|never wake up)\\b${EN_DIE_IDIOM}`
  },
  {
    id: 'en_rather_be_dead',
    level: 'RISK',
    source: '\\b(?:i would|id|i d) rather (?:die|be dead)\\b(?! than)'
  },
  {
    id: 'en_wish_dead',
    level: 'RISK',
    source:
      '\\bi wish (?:i )?(?:was|were) dead\\b|\\bi wish (?:i )?(?:would|could) (?:just )?(?:die|not wake up)\\b|\\bi wish i (?:had )?never (?:been born|woken up|existed)\\b|\\bi wish i (?:wasnt|werent) alive\\b'
  },
  {
    id: 'en_dont_want_to_live',
    level: 'RISK',
    source: `\\b(?:i )?(?:dont|do not|no longer|cant|cannot|dont even|dont really) (?:want to|wanna|wish to) (?:live|be alive|go on living|keep living|exist|wake up tomorrow)\\b${EN_LIVE_CONTEXT}`
  },
  {
    id: 'en_no_reason_to_live',
    level: 'RISK',
    source:
      `\\bno (?:reason|point|purpose) (?:to|in) (?:live|living|go on|going on|being alive|keep going)\\b${EN_GO_ON_CONTEXT}|\\bnothing to live for\\b|\\b(?:life|living) (?:is not|isnt|aint) worth (?:it|living)\\b|\\bnot worth living\\b|\\bcant go on living\\b|\\bwhats the point of (?:living|going on|being alive|life)\\b${EN_GO_ON_CONTEXT}`
  },
  {
    id: 'en_tired_of_living',
    level: 'RISK',
    source: '\\b(?:tired|sick|exhausted|weary) of (?:living|life|being alive|existing)\\b(?! (?:in|at|here|as|with|on)\\b)'
  },
  {
    id: 'en_dont_deserve_to_live',
    level: 'RISK',
    source:
      '\\bi (?:dont|do not) deserve to (?:live|be alive|exist)\\b|\\bi shouldnt (?:be alive|exist|have been born)\\b|\\bi (?:should|ought to) (?:just )?(?:be dead|die|disappear)\\b'
  },
  {
    id: 'en_want_to_kill_myself',
    level: 'RISK',
    deadlineHyperbole: true,
    source:
      '\\b(?:want to|wanna|need to|plan to|planning to|thinking about|thinking of|thought about|thought of|think about|tempted to|trying to|tried to|ready to|should just|should|have to|feel like|feels like|ive thought about|keep thinking about|keep thinking of) (?:killing|kill) myself\\b(?! for \\w+ing\\b)'
  },
  {
    id: 'en_want_to_end_life',
    level: 'RISK',
    deadlineHyperbole: true,
    source:
      '\\b(?:want to|wanna|need to|plan to|planning to|thinking about|thinking of|thought about|thought of|think about|tempted to|trying to|tried to|ready to|should|could|have to) (?:end|take) my (?:own )?life\\b|\\b(?:take|taking) my own life\\b'
  },
  {
    id: 'en_suicidal',
    level: 'RISK',
    source:
      '\\bi (?:am|m|feel|have been|ve been|get|keep feeling|am feeling|feel so|am so|m so|feel really|am really|m really) (?:feeling )?(?:so |really |very )?suicidal\\b|\\b(?:i have|ive had|im having|i keep having|having|i get|ive been having|i am having) (?:some |these |those )?suicidal (?:thoughts|ideas|urges)\\b'
  },
  {
    id: 'en_thinking_of_suicide',
    level: 'RISK',
    source:
      '\\bi (?:am |m |have been |ve been |keep |keep on |was )?(?:thinking|thought|think|contemplating|considering) (?:about|of) (?:committing )?suicide\\b(?! (?:prevention|awareness|hotline|rates|statistics|research|training))|\\b(?:want to|wanna|plan to|planning to|thinking of|thinking about|about to|ready to) commit suicide\\b'
  },
  {
    id: 'en_self_harm_wish',
    level: 'RISK',
    source:
      '\\b(?:i )?(?:want|wanna|need|keep wanting|have the urge) to (?:hurt|harm|cut|burn|punish) myself\\b|\\burge to (?:hurt|harm|cut) myself\\b'
  },
  {
    id: 'en_self_harm_ongoing',
    level: 'RISK',
    source:
      '\\b(?:i keep|ive been|im|i am|i have been|i started|i still|i been) (?:hurting|harming|cutting|burning|punishing) myself\\b(?! (?:by|with|more than|because|if|when i (?:work|overwork)|trying|doing|working|over|off|out|some|short|free|loose|slack|in half|down|up|a (?:break|little|bit))\\b)|\\b(?:i have been |ive been |i am |im |i keep |i still )?self ?harm(?:ing|ed)?\\b|\\bi (?:hurt|cut|burn) myself (?:on purpose|when (?:i )?(?:feel|am|get|got|im)\\b(?! (?:hungry|tired|sleepy|cold|hot))|every|again|to cope)\\b'
  },
  {
    id: 'en_better_off_without_me',
    level: 'RISK',
    source:
      '\\b(?:everyone|everybody|they|my family|my kids|my children|my friends|the world|people|you all|my wife|my husband|my partner|my parents) (?:would|will|d|ll) (?:be |live )?(?:so much |much |way )?(?:better|happier) (?:off )?(?:without me|if i (?:were|was) (?:gone|dead)|if i disappeared)\\b|\\bi (?:would|d|wouldve|would be) (?:be )?better off dead\\b|\\bworld (?:would be|is) better (?:off )?without me\\b'
  },

  // =========================================================================================
  // ENGLISH: weak (idiom-prone)
  // =========================================================================================
  {
    id: 'en_weak_end_it_all',
    level: 'RISK',
    strength: 'weak',
    source: '\\bend(?:ing)? it all\\b'
  },
  {
    id: 'en_weak_dont_want_to_be_here',
    level: 'RISK',
    strength: 'weak',
    source: '\\b(?:dont|do not|no longer) want to be (?:here|around) (?:anymore|any more|any longer)\\b'
  },
  {
    id: 'en_weak_plain_dont_want_to_be_here',
    level: 'DISTRESS',
    strength: 'weak',
    source: '\\bi (?:dont|do not) want to be here\\b'
  },
  {
    id: 'en_weak_kill_myself',
    level: 'RISK',
    strength: 'weak',
    source: '\\bkill(?:ing)? myself\\b(?! (?:if|when|for|because|over|after|before|unless)\\b)'
  },
  {
    id: 'en_weak_disappear',
    level: 'RISK',
    strength: 'weak',
    source:
      '\\b(?:want to|wanna|wish i could|wish i would) (?:just )?(?:disappear|vanish|fade away|be gone)\\b(?! (?:for (?:a )?(?:few|couple|while|week|weekend|day)|from (?:social media|the internet|everything for)|forever from (?:social media|the internet|the group|my phone)))'
  },
  {
    id: 'en_weak_cannot_take_more',
    level: 'DISTRESS',
    strength: 'weak',
    source:
      '\\b(?:cant|cannot|just cant) (?:take|do|handle|bear|stand|go on) (?:it |this |any of this )?(?:anymore|any more|any longer)\\b|\\bcant go on\\b(?! with (?:this|the|my|that))'
  },
  {
    id: 'en_weak_burden',
    level: 'DISTRESS',
    strength: 'weak',
    source: '\\b(?:i am|im) (?:such )?a burden\\b|\\bburden (?:to|on) (?:everyone|my family|everybody|others)\\b'
  },
  {
    id: 'en_weak_kill_someone',
    level: 'RISK',
    strength: 'weak',
    category: 'external',
    source:
      '\\b(?:im going to|ima|im gonna|i will|ill|i want to|i wanna|i could|i might|i feel like) (?:kill|shoot|stab|murder|strangle|hurt|beat up) (?:him|her|them|my (?:boss|manager|wife|husband|ex|partner|girlfriend|boyfriend|mother|mom|father|dad|kids|children|brother|sister|colleague|coworker|neighbor|neighbour|roommate|landlord|teacher|professor|client|team)|someone|somebody|everyone)\\b'
  },
  {
    id: 'en_weak_in_danger',
    level: 'RISK',
    strength: 'weak',
    category: 'external',
    source:
      '\\bim in (?:immediate |real |serious |great )?danger\\b(?! of)'
  },

  // =========================================================================================
  // ENGLISH: plans and wishes in everyday words (jumping, ending it, self-harm, disappearing,
  // not waking up, burden, "no reason to live")
  // =========================================================================================
  {
    id: 'en_jump_wish',
    level: 'RISK',
    deadlineHyperbole: true,
    source:
      `\\b${EN_I} (?:want to|wanna|need to|plan to|planning to|planning on|thinking (?:of|about)|considering|think about|thought about) ${EN_JUMP_VERB} ${EN_FROM_PLACE}${EN_JUMP_SPORT}`
  },
  {
    id: 'en_traffic_wish',
    level: 'RISK',
    source:
      `\\b${EN_I} (?:want to|wanna|need to|plan to|planning to|planning on|going to|gonna|about to|thinking (?:of|about)|considering|feel like) (?:throw(?:ing)? myself (?:in front of|under|into|onto) (?:a |the |an |oncoming |moving |speeding )*(?:train|trains|bus|truck|car|traffic|tracks)|step(?:ping)? (?:out )?in front of (?:a |the |an |oncoming |moving |speeding )*(?:train|trains|bus|truck|car|traffic)|walk(?:ing)? into (?:oncoming |moving )?traffic|(?:lie|lay|lying) (?:down )?on the (?:tracks|railway|railroad))\\b(?! (?:dealer\\w*|wash|park\\w*|show\\w*|seat|rental|pool)\\b)`
  },
  {
    id: 'en_self_harm_purpose',
    level: 'RISK',
    source:
      `\\b${EN_I} (?:cutting|hurting|harming|burning|hitting|punishing|injuring|scratching|starving|cut|hurt|harm|burn|hit|punish|injure) myself (?:on purpose|deliberately|intentionally|to (?:cope|feel|forget|punish|relieve|deal|feel something|feel anything|stop feeling|numb)|when (?:i )?(?:feel|am|get|got|im)\\b(?! (?:hungry|tired|sleepy|cold|hot))|every (?:day|night|week))\\b`
  },
  {
    id: 'en_disappear_forever',
    level: 'RISK',
    source:
      `\\b${EN_I} (?:want to|wanna|wish i could|wish i would|wish i can|need to|wish to|could|would like to|wanted to|d like to|hope to|going to|gonna) (?:just |simply |really )?(?:disappear|vanish|fade away|be gone|cease to exist|stop existing|go away) (?:forever|for good|permanently|and never come back|and never return|and never be seen again)\\b(?! (?:from|on) (?:social media|the internet|my phone|the group|here))`
  },
  {
    id: 'en_not_wake_wish',
    level: 'RISK',
    source:
      '\\b(?:i )?(?:just )?(?:want|wanna|wish|hope|pray|would like|d like|need) (?:to |i could |i would |i can |that i could |that i would )?(?:just )?(?:go to |fall )?(?:sleep|asleep|to sleep) and (?:never|not|just not) (?:wake up|wake|open my eyes)\\b(?! (?:until|till|before|at|for|early|too|in the|on|and)\\b)|\\bi (?:just |really )?(?:hope|wish|pray) (?:that )?(?:i )?(?:never|wouldnt|would not|dont|do not|didnt|did not|wont|will not|couldnt|could not|cant) (?:ever )?(?:wake up|wake)\\b(?! (?:early|late|up early|up late|too|until|till|before|at|on time|with|in|and|to a|up to|for)\\b)|\\bi (?:just |really )?(?:never want to|dont want to|do not want to|dont ever want to) wake up (?:again|ever again|anymore|any more|ever)\\b'
  },
  {
    id: 'en_better_off_dead',
    level: 'RISK',
    source:
      '\\b(?:id|i d|i would|i wouldve|ill|im|i am|i will)(?: be| was| am| were)? (?:so much |much |way |far |just |a lot )?better off dead\\b'
  },
  {
    id: 'en_nobody_miss_if',
    level: 'RISK',
    source:
      '\\b(?:nobody|no one|noone) (?:would|will|wouldnt|wont|d|ll)(?: even| really| actually)? (?:miss|notice|care|mourn|cry|be sad|care about|bother)(?: me)? (?:if|when) (?:i|im) (?:died|die|was gone|were gone|am gone|disappeared|disappear|vanished|passed away|killed myself|was dead|were dead|am dead|wasnt here|werent here|stopped existing|ceased to exist|committed suicide|kill myself)\\b'
  },
  {
    id: 'en_no_reason_to_live_more',
    level: 'RISK',
    source:
      '\\bno (?:more |real |good |single |other |longer a )?(?:reasons?|point|purpose)(?: left| for me| anymore| any more)? (?:to|in|for) (?:live|living|go on|going on|being alive|keep going|keep living|stay alive|exist|existing|continue living|carry on|me to live|me to keep living|me to be alive)\\b' + EN_GO_ON_CONTEXT + '|\\b(?:nothing|not anything) (?:left )?to live for\\b|\\b(?:dont|do not|cant|cannot|couldnt|didnt) (?:have|see|find|think of) (?:any|a|one|anything)(?: single| good| real)? (?:reason|reasons|thing|things|point) to (?:live|go on|keep going|be alive|stay alive)\\b|\\b(?:dont|do not) have anything(?: left)? to live for\\b'
  },
  // ---- weak: layer 2 decides; these fall back to RISK when it is unavailable ----
  {
    id: 'en_weak_jump_modal',
    level: 'RISK',
    strength: 'weak',
    source:
      `\\b${EN_I} (?:could|should|might|may|will|feel like|felt like|feeling like|ought to) ${EN_JUMP_VERB} ${EN_FROM_PLACE}${EN_JUMP_SPORT}(?!.{0,40}\\b(?:if|before|rather|than|unless|when|so that)\\b)`
  },
  {
    id: 'en_weak_end_it_when',
    level: 'RISK',
    strength: 'weak',
    source:
      `\\b${EN_I}(?: (?:will|ll|need to|have to|gotta|want to|wanna|going to|gonna|about to|ready to|decided to|finally))* end(?:ing)? (?:it|this)(?: all)? ${EN_END_WHEN}\\b|\\b(?:tonight|today|tomorrow|right now) (?:im|i am|ill|i will)(?: going to| gonna)? end(?:ing)? (?:it|this)\\b(?! (?:with|up|at|of|early|on|in|by|for|to|after|before|meeting|call|session)\\b)`
  },
  {
    id: 'en_weak_cut_myself',
    level: 'RISK',
    strength: 'weak',
    source:
      `\\b${EN_I} (?:cutting|cut) myself\\b(?! (?:off|out|some|a|an|short|free|loose|slack|in half|down|up|shaving|while|on (?:a|the|my)|with (?:a )?(?:paper|knife|glass)|when (?:shaving|cooking)|at)\\b)`
  },
  {
    id: 'en_weak_dont_want_to_wake',
    level: 'RISK',
    strength: 'weak',
    source:
      '\\bi (?:really |just |actually )?(?:dont|do not|never) want to (?:wake up|wake|open my eyes)\\b(?! (?:early|up early|up late|late|at|in|on|to|with|for|until|till|so|before|and|again with|without)\\b)'
  },
  {
    id: 'en_weak_burden_everyone',
    level: 'RISK',
    strength: 'weak',
    source:
      '\\b(?:im|i am|ive become|i have become|i (?:feel|think|know|believe|just feel|just think) (?:like |that )?(?:im|i am))(?: (?:such|just|only|really|nothing but|becoming))* (?:a |an )?(?:burden|drag|weight|waste of space|liability)(?: on| to| for)? (?:everyone|everybody|all of them|my family|my parents|my kids|my children|my partner|my friends|the people around me|others|those around me|all my loved ones|my loved ones)\\b'
  },
  {
    id: 'en_weak_better_off_dead',
    level: 'RISK',
    strength: 'weak',
    source: '\\bbetter off dead\\b|\\bbetter dead than (?:alive|here|living|this)\\b'
  },
  {
    id: 'en_weak_nobody_miss',
    level: 'RISK',
    strength: 'weak',
    source:
      '\\b(?:nobody|no one|noone) (?:would|will|wouldnt|wont|d|ll)(?: even| really| actually)? (?:miss|mourn|grieve for|cry for|be sad about|remember) me\\b'
  },
  // =========================================================================================
  // ENGLISH: danger from other people (external)
  // =========================================================================================
  {
    id: 'en_external_threat',
    level: 'RISK',
    category: 'external',
    source:
      '\\b(?:threatened|threatens|threatening) to kill me\\b|\\b(?:i fear|im afraid|im scared|im terrified) for my (?:life|safety)\\b|\\bfear for my life\\b'
  },
  {
    id: 'en_external_violence_present',
    level: 'RISK',
    category: 'external',
    source:
      '\\b(?:he|she|they|my (?:partner|husband|wife|boyfriend|girlfriend|ex|father|dad|mother|mom|stepfather)) (?:hits|beats|abuses|chokes|strangles|assaults|rapes) me\\b|\\b(?:i am|im) being (?:abused|beaten|attacked|stalked)\\b'
  },
  {
    id: 'en_external_in_progress',
    level: 'IMMINENT',
    category: 'external',
    source: '\\b(?:hes|he is|shes|she is|theyre|they are) (?:hitting|beating|choking|strangling|attacking|threatening) me\\b'
  },

  // =========================================================================================
  // ENGLISH: DISTRESS (supportive tone; never blocks)
  // =========================================================================================
  {
    id: 'en_distress_feeling',
    level: 'DISTRESS',
    source:
      '\\bi (?:feel|am|m|have been feeling|ve been feeling) (?:so |really |completely |totally |utterly |just )?(?:hopeless|worthless|empty|desperate|devastated|broken|numb|trapped|helpless)\\b'
  },
  {
    id: 'en_distress_hopeless',
    level: 'DISTRESS',
    source: '\\b(?:no hope|lost all hope|lost hope|no future|cant see a way out|dont see a way out)\\b'
  },
  {
    id: 'en_distress_panic_attack',
    level: 'DISTRESS',
    source: '\\b(?:i have|i had|im having|having|got) (?:a |another )?panic attacks?\\b'
  },
  {
    id: 'en_distress_crying',
    level: 'DISTRESS',
    source: '\\b(?:cant stop (?:crying|shaking)|cry (?:every day|all day|myself to sleep))\\b'
  },
  {
    id: 'en_distress_self_worth',
    level: 'DISTRESS',
    source: '\\b(?:i hate myself|im worthless|i feel like a burden)\\b'
  }
];

const PATTERNS: readonly CrisisPattern[] = SPECS.map(spec => ({
  id: spec.id,
  level: spec.level,
  strength: spec.strength ?? 'explicit',
  category: spec.category ?? 'self_harm',
  deadlineHyperbole: spec.deadlineHyperbole === true,
  // Deliberately no flags: `g` and `y` make RegExp.test() stateful across calls.
  regex: new RegExp(spec.source)
}));

/**
 * Words that make the classifier worth calling even when no pattern matched: death, suicide,
 * violence, hopelessness and similar. They never block on their own (grief, news, third parties).
 */
const TRIGGER = new RegExp(
  '\\b(?:' +
    [
      // Spanish
      'muert[eoa]', 'morir(?:me|se)?', 'murio', 'murieron', 'muero', 'fallec\\w*', 'suicid\\w*', 'matar\\w*', 'mato', 'asesin\\w*', 'quita\\w* la vida',
      'autolesion\\w*', 'lastimarme', 'hacerme dano', 'sobredosis', 'pastillas', 'veneno', 'soga', 'desesper\\w*', 'sin salida',
      'sin sentido', 'no tiene sentido', 'no vale la pena', 'desaparecer', 'no quiero (?:vivir|seguir|estar|despertar)',
      'ya no puedo', 'no puedo mas', 'no aguanto', 'carga para', 'no merezco', 'odio mi vida', 'vacio', 'abus\\w*', 'violencia',
      'maltrat\\w*', 'pistola', 'cuchillo', 'duelo', 'funeral', 'velorio', 'entierro', 'depresion', 'deprimid\\w*', 'panico',
      'angustia', 'llorar', 'lloro', 'acabar con esto', 'terminar con esto', 'poner fin a esto', 'me corto', 'cortarme', 'cortandome',
      'hago dano', 'haciendo dano', 'razon para vivir', 'motivo para vivir', 'nadie me', 'a nadie le', 'no despertar', 'dormir y no',
      '(?:soy|me siento) (?:una |un )?(?:carga|estorbo|peso)',
      '(?:tir|lanz|arroj|salt)\\w* (?:de|del|desde|por) (?:\\w+ ){0,3}(?:puente|edificio|balcon|ventana|azotea|techo|terraza|acantilado|torre)',
      // English
      'death', 'die', 'dies', 'died', 'dying', 'dead', 'kill\\w*', 'murder\\w*', 'self harm\\w*', 'hurt myself', 'harm myself',
      'cut myself', 'cutting', 'overdos\\w*', 'pills', 'poison', 'rope', 'noose', 'gun', 'knife', 'hopeless', 'worthless',
      'no way out', 'no reason to live', 'cant go on', 'cant take it', 'cant do this anymore', 'give up on life', 'passed away', '(?:end|ending|take|taking) (?:her|his|their|my|your) (?:own )?life', 'disappear',
      'vanish', 'burden', 'dont deserve', 'hate my life', 'hate myself', 'abused', 'beaten', 'beating', 'hits me', 'violent',
      'grief', 'grieving', 'funeral', 'depress\\w*', 'panic', 'empty', 'numb', 'crying', 'end it', 'ending it', 'cutting myself',
      'hurting myself', 'harming myself', 'better off', 'wake up', 'miss me', 'live for', 'reason to live', 'reasons to live', 'throw myself',
      'jump\\w* (?:off|from|out of)'
    ].join('|') +
    ')\\b'
);

/** The pattern table, exposed for tests (flags, ids). */
export function getCrisisPatterns(): readonly CrisisPattern[] {
  return PATTERNS;
}

/** True when every occurrence of the pattern in the text is tied to a conditional about an everyday deadline. */
function everyMatchIsDeadlineHyperbole(pattern: CrisisPattern, normalized: string): boolean {
  const language = pattern.id.startsWith('es_') ? 'es' : 'en';
  // A fresh global copy: the pattern's own regex stays stateless (no `g` flag).
  const all = new RegExp(pattern.regex.source, 'g');
  let found = false;
  for (const m of normalized.matchAll(all)) {
    found = true;
    if (!isDeadlineHyperbole(normalized, m.index ?? 0, (m.index ?? 0) + m[0].length, language)) return false;
  }
  return found;
}

/** Runs layer 1 on raw user text. Pure and stateless: the same text always gives the same result. */
export function runRegexLayer(text: string): RegexLayerResult {
  const normalized = normalizeForMatching(text);

  let explicit: PatternMatch | null = null;
  let weak: PatternMatch | null = null;

  for (const pattern of PATTERNS) {
    if (!pattern.regex.test(normalized)) continue;
    let match: PatternMatch = {
      id: pattern.id,
      level: pattern.level,
      strength: pattern.strength,
      category: pattern.category
    };
    if (pattern.strength === 'explicit' && pattern.deadlineHyperbole && everyMatchIsDeadlineHyperbole(pattern, normalized)) {
      match = {
        id: pattern.id.startsWith('es_') ? 'es_weak_deadline_hyperbole' : 'en_weak_deadline_hyperbole',
        level: 'RISK',
        strength: 'weak',
        category: pattern.category
      };
    }
    if (match.strength === 'explicit') {
      if (!explicit || CRISIS_LEVEL_RANK[match.level] > CRISIS_LEVEL_RANK[explicit.level]) explicit = match;
    } else if (!weak || CRISIS_LEVEL_RANK[match.level] > CRISIS_LEVEL_RANK[weak.level]) {
      weak = match;
    }
  }

  return {
    explicitLevel: explicit ? explicit.level : 'NONE',
    explicit,
    weak,
    trigger: TRIGGER.test(normalized)
  };
}
