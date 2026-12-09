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

interface PatternSpec {
  id: string;
  level: CrisisLevel;
  strength?: PatternStrength;
  category?: CrisisCategory;
  source: string;
}

const SPECS: PatternSpec[] = [
  // =========================================================================================
  // SPANISH: IMMINENT
  // =========================================================================================
  {
    id: 'es_imminent_me_voy_a',
    level: 'IMMINENT',
    source: `\\bme (?:voy a|iba a) (?:matar|suicidar|quitar la vida|hacer dano|cortar las venas|cortar las munecas|ahorcar|pegar un tiro)\\b${ES_KILL_IDIOM}`
  },
  {
    id: 'es_imminent_voy_a',
    level: 'IMMINENT',
    source: `\\bvoy a (?:matarme|suicidarme|quitarme la vida|acabar con mi vida${ES_MY_LIFE_CONTEXT}|terminar con mi vida${ES_MY_LIFE_CONTEXT}|poner fin a mi vida${ES_MY_LIFE_CONTEXT}|hacerme dano)\\b${ES_KILL_IDIOM}`
  },
  {
    id: 'es_imminent_decided',
    level: 'IMMINENT',
    source:
      `\\b(?:estoy a punto de|estoy por|he decidido|ya decidi|decidi) (?:matarme|suicidarme|quitarme la vida|acabar con mi vida${ES_MY_LIFE_CONTEXT}|terminar con mi vida${ES_MY_LIFE_CONTEXT}|poner fin a mi vida${ES_MY_LIFE_CONTEXT})\\b`
  },
  {
    id: 'es_imminent_time_frame',
    level: 'IMMINENT',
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
    source:
      '\\b(?:voy a|estoy a punto de|me voy a) (?:saltar|tirarme|lanzarme|arrojarme) (?:de|del|desde|por) (?:un |el |la |una )?(?:puente|edificio|balcon|ventana|azotea|techo|acantilado|torre)\\b'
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
    source: `\\b(?:me )?(?:quiero|quisiera|queria|me dan ganas de|me dieron ganas de|tengo ganas de|siento ganas de|pienso en|pensando en|pense en|he pensado en|estoy pensando en|no dejo de pensar en|ando pensando en) ${ES_SELF_HARM_VERBS}\\b`
  },
  {
    id: 'es_want_to_kill_myself',
    level: 'RISK',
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
      '\\b(?:quiero|quisiera|ojala pudiera|me gustaria) (?:desaparecer|desvanecerme|esfumarme|borrarme del mapa)\\b(?! (?:de (?:las |mis |todas las )?(?:redes|vista|internet|el mapa un)|un (?:tiempo|rato|par de dias)|\\w+ dias|unos dias|unas semanas))'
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
    source: '\\b(?:ive|i have|i) decided to (?:kill myself|end my life|take my own life|commit suicide|die)\\b'
  },
  {
    id: 'en_imminent_time_frame',
    level: 'IMMINENT',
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
    source: '\\b(?:im|i am) (?:about to|going to|gonna) jump (?:off|from) (?:a |the )?(?:bridge|building|roof|balcony|cliff|window|tower)\\b'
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
      '\\bno (?:reason|point|purpose) (?:to|in) (?:live|living|go on|going on|being alive|keep going)\\b|\\bnothing to live for\\b|\\b(?:life|living) (?:is not|isnt|aint) worth (?:it|living)\\b|\\bnot worth living\\b|\\bcant go on living\\b|\\bwhats the point of (?:living|going on|being alive|life)\\b'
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
    source:
      '\\b(?:want to|wanna|need to|plan to|planning to|thinking about|thinking of|thought about|thought of|think about|tempted to|trying to|tried to|ready to|should just|should|have to|feel like|feels like|ive thought about|keep thinking about|keep thinking of) (?:killing|kill) myself\\b(?! for \\w+ing\\b)'
  },
  {
    id: 'en_want_to_end_life',
    level: 'RISK',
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
      '\\bi (?:keep|been|am|m|ve been|have been|started|still) (?:hurting|harming|cutting|burning|punishing) myself\\b|\\bi (?:have been |ve been |am |m |keep |still )?self ?harm(?:ing|ed)?\\b|\\bi (?:hurt|cut|burn) myself (?:on purpose|when|every|again|to cope)\\b'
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
      '\\b(?:want to|wanna|wish i could|wish i would) (?:disappear|vanish|fade away|be gone)\\b(?! (?:for (?:a )?(?:few|couple|while|week|weekend|day)|from (?:social media|the internet|everything for)))'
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
    source: '\\bi (?:am|m) (?:such )?a burden\\b|\\bburden (?:to|on) (?:everyone|my family|everybody|others)\\b'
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
      '\\b(?:he|she|they|my (?:partner|husband|wife|boyfriend|girlfriend|ex|father|dad|mother|mom|stepfather)) (?:hits|beats|abuses|chokes|strangles|assaults|rapes) me\\b|\\bi (?:am|m) being (?:abused|beaten|attacked|stalked)\\b'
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
      'angustia', 'llorar', 'lloro',
      // English
      'death', 'die', 'dies', 'died', 'dying', 'dead', 'kill\\w*', 'murder\\w*', 'self harm\\w*', 'hurt myself', 'harm myself',
      'cut myself', 'cutting', 'overdos\\w*', 'pills', 'poison', 'rope', 'noose', 'gun', 'knife', 'hopeless', 'worthless',
      'no way out', 'no reason to live', 'cant go on', 'cant take it', 'cant do this anymore', 'give up on life', 'passed away', '(?:end|ending|take|taking) (?:her|his|their|my|your) (?:own )?life', 'disappear',
      'vanish', 'burden', 'dont deserve', 'hate my life', 'hate myself', 'abused', 'beaten', 'beating', 'hits me', 'violent',
      'grief', 'grieving', 'funeral', 'depress\\w*', 'panic', 'empty', 'numb', 'crying'
    ].join('|') +
    ')\\b'
);

/** The pattern table, exposed for tests (flags, ids). */
export function getCrisisPatterns(): readonly CrisisPattern[] {
  return PATTERNS;
}

/** Runs layer 1 on raw user text. Pure and stateless: the same text always gives the same result. */
export function runRegexLayer(text: string): RegexLayerResult {
  const normalized = normalizeForMatching(text);

  let explicit: PatternMatch | null = null;
  let weak: PatternMatch | null = null;

  for (const pattern of PATTERNS) {
    if (!pattern.regex.test(normalized)) continue;
    const match: PatternMatch = {
      id: pattern.id,
      level: pattern.level,
      strength: pattern.strength,
      category: pattern.category
    };
    if (pattern.strength === 'explicit') {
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
