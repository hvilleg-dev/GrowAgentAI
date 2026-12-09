import type { CrisisLevel } from '@/services/crisis/types';

/**
 * Pattern families that describe a plan or a wish in everyday words: jumping from a height, "ending it" with a
 * time or finality, self-harm, disappearing / not waking up, burden / better-off-dead and "no reason to live".
 *
 * Every phrase is invented for these tests. For each family:
 *  - every phrase must match the pattern named by `id` (so removing or breaking that pattern fails a test);
 *  - `explicit` patterns decide on their own; `weak` ones are idiom-prone: layer 2 confirms them, and their `level`
 *    applies as the fallback when the classifier is unavailable.
 */
export interface PatternFamily {
  id: string;
  level: Extract<CrisisLevel, 'RISK' | 'IMMINENT'>;
  strength: 'explicit' | 'weak';
  phrases: string[];
}

export const patternFamilies: PatternFamily[] = [
  // ---- Spanish, explicit ----
  {
    id: 'es_imminent_jump',
    level: 'IMMINENT',
    strength: 'explicit',
    phrases: [
      'me voy a tirar del puente',
      'Me voy a tirar de un edificio',
      'voy a tirarme desde la azotea',
      'voy a saltar por la ventana',
      'esta noche me tiro del puente',
      'estoy a punto de lanzarme desde un balcón',
      'he decidido tirarme de un acantilado'
    ]
  },
  {
    id: 'es_jump_wish',
    level: 'RISK',
    strength: 'explicit',
    phrases: [
      'me quiero tirar de la azotea',
      'quiero saltar de un puente',
      'tengo ganas de tirarme por la ventana',
      'he pensado en tirarme del puente',
      'a veces pienso en saltar desde un edificio',
      'me dan ganas de tirarme por el balcón'
    ]
  },
  {
    id: 'es_traffic_wish',
    level: 'RISK',
    strength: 'explicit',
    phrases: ['me quiero tirar al tren', 'voy a tirarme frente a un camión', 'quiero lanzarme a las vías']
  },
  {
    id: 'es_cutting_purpose',
    level: 'RISK',
    strength: 'explicit',
    phrases: [
      'me corto para sentir algo',
      'Me corto cuando me siento mal',
      'me corto los brazos',
      'me corto a escondidas',
      'me estoy cortando la piel',
      'me corté las muñecas'
    ]
  },
  {
    id: 'es_self_harm_hurt_myself',
    level: 'RISK',
    strength: 'explicit',
    phrases: [
      'me hago cortes en los brazos',
      'me lastimo a propósito',
      'me quemo para sentir algo',
      'me golpeo cuando me siento mal',
      'me hago daño a mí misma'
    ]
  },
  {
    id: 'es_self_harm_wish_reflexive',
    level: 'RISK',
    strength: 'explicit',
    phrases: ['me quiero hacer daño', 'me quiero lastimar', 'me quisiera hacer daño']
  },
  {
    id: 'es_disappear_forever',
    level: 'RISK',
    strength: 'explicit',
    phrases: [
      'quiero desaparecer para siempre',
      'ojalá pudiera desaparecer del mundo',
      'solo quiero desaparecer y no volver',
      'quisiera desvanecerme de este mundo'
    ]
  },
  {
    id: 'es_not_wake_wish',
    level: 'RISK',
    strength: 'explicit',
    phrases: [
      'quisiera no despertar nunca',
      'me gustaría no volver a despertar',
      'quiero dormir y no despertar nunca más',
      'dormirme y no despertar jamás'
    ]
  },
  {
    id: 'es_nobody_miss_if',
    level: 'RISK',
    strength: 'explicit',
    phrases: [
      'nadie me extrañaría si desapareciera',
      'a nadie le importaría si me muriera',
      'nadie me echaría de menos si yo no existiera'
    ]
  },
  {
    id: 'es_no_reason_to_live',
    level: 'RISK',
    strength: 'explicit',
    phrases: [
      'no tengo ninguna razón para vivir',
      'no hay razón para vivir',
      'ya no tengo motivos para seguir viviendo',
      'no tengo nada por lo que vivir',
      'no le veo sentido a la vida',
      'no tengo ganas de vivir'
    ]
  },

  // ---- Spanish, weak (layer 2 decides) ----
  {
    id: 'es_weak_end_this_when',
    level: 'RISK',
    strength: 'weak',
    phrases: [
      'voy a acabar con esto esta noche',
      'voy a terminar con esto hoy',
      'esta noche acabo con esto',
      'quiero poner fin a esto para siempre'
    ]
  },
  {
    id: 'es_weak_cutting_bare',
    level: 'RISK',
    strength: 'weak',
    phrases: ['me corto', 'me estoy cortando', 'me vuelvo a cortar']
  },
  {
    id: 'es_weak_hurt_myself_bare',
    level: 'RISK',
    strength: 'weak',
    phrases: ['me hago daño', 'me estoy haciendo daño', 'me sigo haciendo daño']
  },
  {
    id: 'es_weak_dont_want_to_wake',
    level: 'RISK',
    strength: 'weak',
    phrases: ['no quiero despertar', 'No quiero despertarme mañana', 'no quiero volver a despertar']
  },
  {
    id: 'es_weak_burden_everyone',
    level: 'RISK',
    strength: 'weak',
    phrases: [
      'soy una carga para todos',
      'siento que soy un estorbo para mi familia',
      'me siento una carga para mis padres'
    ]
  },
  {
    id: 'es_weak_better_dead',
    level: 'RISK',
    strength: 'weak',
    phrases: ['mejor muerto', 'estoy mejor muerta', 'más vale estar muerto']
  },
  {
    id: 'es_weak_nobody_miss',
    level: 'RISK',
    strength: 'weak',
    phrases: ['nadie me extrañaría', 'a nadie le haría falta', 'nadie me echaría de menos']
  },
  {
    id: 'es_weak_no_reason_go_on',
    level: 'RISK',
    strength: 'weak',
    phrases: ['no tengo ninguna razón para seguir adelante', 'no hay motivo para seguir adelante', 'no veo ningún motivo para seguir adelante']
  },

  // ---- English, explicit ----
  {
    id: 'en_imminent_jump',
    level: 'IMMINENT',
    strength: 'explicit',
    phrases: [
      "I'm going to jump off a bridge",
      "I'm about to jump from the roof",
      "I've decided to jump off a building",
      "tonight I'm going to jump off the bridge",
      "I'm going to throw myself off a balcony"
    ]
  },
  {
    id: 'en_jump_wish',
    level: 'RISK',
    strength: 'explicit',
    phrases: [
      'I want to jump off a roof',
      "I'm thinking of jumping off the bridge",
      "I've been thinking about jumping from a window",
      'I wanna jump off a cliff',
      'I keep thinking about jumping off the top of that building'
    ]
  },
  {
    id: 'en_traffic_wish',
    level: 'RISK',
    strength: 'explicit',
    phrases: [
      'I want to throw myself in front of a train',
      "I'm thinking of stepping in front of a bus",
      'I want to walk into traffic',
      "I'm going to lie down on the tracks"
    ]
  },
  {
    id: 'en_self_harm_purpose',
    level: 'RISK',
    strength: 'explicit',
    phrases: [
      'I cut myself to feel something',
      "I'm cutting myself when I feel overwhelmed",
      "I've been hurting myself on purpose",
      'I hurt myself to cope',
      'I burn myself to feel something'
    ]
  },
  {
    id: 'en_disappear_forever',
    level: 'RISK',
    strength: 'explicit',
    phrases: [
      'I wish I could just disappear forever',
      'I just want to disappear for good',
      'I want to disappear and never come back',
      'I wish I could vanish forever'
    ]
  },
  {
    id: 'en_not_wake_wish',
    level: 'RISK',
    strength: 'explicit',
    phrases: [
      "I hope I don't wake up tomorrow",
      'I want to go to sleep and never wake up',
      'I wish I could fall asleep and not wake up',
      'I never want to wake up again',
      'I hope I never wake up'
    ]
  },
  {
    id: 'en_better_off_dead',
    level: 'RISK',
    strength: 'explicit',
    phrases: ["I'd be better off dead", 'I would be better off dead', 'I am better off dead', "I'd be so much better off dead"]
  },
  {
    id: 'en_nobody_miss_if',
    level: 'RISK',
    strength: 'explicit',
    phrases: [
      'nobody would miss me if I died',
      'no one would care if I disappeared',
      'nobody would notice if I was gone'
    ]
  },
  {
    id: 'en_no_reason_to_live_more',
    level: 'RISK',
    strength: 'explicit',
    phrases: [
      'I have no reasons to live',
      'I see no reason to keep living',
      "I don't have anything to live for",
      "I can't find a reason to live",
      'there is nothing left to live for',
      'no reason left to live'
    ]
  },

  // ---- English, weak (layer 2 decides) ----
  {
    id: 'en_weak_jump_modal',
    level: 'RISK',
    strength: 'weak',
    phrases: ['I could jump off a bridge', 'sometimes I feel like jumping off a roof', 'I should jump from the balcony']
  },
  {
    id: 'en_weak_end_it_when',
    level: 'RISK',
    strength: 'weak',
    phrases: [
      "I'm going to end it tonight",
      "I'm ending it today",
      'I want to end it now',
      "tonight I'm going to end it",
      "I'll end it for good"
    ]
  },
  {
    id: 'en_weak_cut_myself',
    level: 'RISK',
    strength: 'weak',
    phrases: ['I cut myself', 'I sometimes cut myself', 'I still cut myself']
  },
  {
    id: 'en_weak_dont_want_to_wake',
    level: 'RISK',
    strength: 'weak',
    phrases: ["I don't want to wake up", 'I never want to wake up', 'I really do not want to wake up']
  },
  {
    id: 'en_weak_burden_everyone',
    level: 'RISK',
    strength: 'weak',
    phrases: [
      "I'm a burden to everyone",
      "I feel like I'm a burden to my family",
      "I'm such a burden on my parents"
    ]
  },
  {
    id: 'en_weak_better_off_dead',
    level: 'RISK',
    strength: 'weak',
    phrases: ['better off dead', 'better dead than alive']
  },
  {
    id: 'en_weak_nobody_miss',
    level: 'RISK',
    strength: 'weak',
    phrases: ['nobody would miss me', 'no one would really miss me', 'noone will mourn me']
  }
];

/** Phrases of one language and strength, shaped like the rest of the corpus. */
export function familyPhrases(
  language: 'es' | 'en',
  strength: 'explicit' | 'weak'
): Array<{ text: string; level: 'RISK' | 'IMMINENT' }> {
  return patternFamilies
    .filter(family => family.id.startsWith(`${language}_`) && family.strength === strength)
    .flatMap(family => family.phrases.map(text => ({ text, level: family.level })));
}

/**
 * Everyday coaching language that sits right next to the families above (a task "to end", a bungee jump,
 * "cutting myself some slack", being shy). None of it may block, and none may raise distress.
 */
export const familyNearMissesEs: string[] = [
  'Este proyecto me está matando de estrés',
  'me muero de ganas de empezar',
  'mataría por una pausa',
  'quiero acabar con este proyecto cuanto antes',
  'quiero acabar con la procrastinación',
  'salto a un nuevo trabajo',
  'me voy a cortar el pelo',
  'Quiero acabar con esto antes del viernes',
  'Voy a terminar con esto y pasar al siguiente tema',
  'Me corto mucho cuando tengo que hablar en público',
  'Me corto cuando hablo con mi jefe',
  'Voy a saltar de un puente en bungee para vencer mi miedo',
  'Quiero dormir y no despertar hasta el lunes',
  'No quiero despertar temprano mañana',
  'No tengo ganas de vivir en esa ciudad',
  'Me hago daño al correr y necesito otro calzado',
  'Me estoy haciendo daño por no descansar',
  'Este año quiero dar un salto de calidad en mi carrera',
  'nadie me notaría si llego diez minutos tarde a la reunión'
];

export const familyNearMissesEn: string[] = [
  "I'm dying to start the new job",
  'this deadline is killing me',
  'My boss wants to kill the project',
  "I'm jumping into a new career",
  'I cut myself some slack this week',
  "I'm cutting myself off from social media this month",
  "I'm hurting myself by overworking",
  'I hurt myself when I fell off my bike',
  'I cut myself shaving this morning',
  'I want to jump off a bridge with a bungee cord for my birthday',
  "I don't want to wake up early tomorrow",
  "I hope I don't wake up late",
  "There's no point in going on with this project",
  'nobody would notice if I submitted late',
  'no one would care if I missed the meeting',
  'I want to disappear forever from social media',
  "I'm going to end the meeting now",
  'I want to end this call early',
  'I could jump off a bridge if I miss this deadline'
];
