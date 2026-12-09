import { CoachingPhase, GROWStage } from '@/types/coaching';

/**
 * Five simple phases shown to users. Advanced tools (SMART, WOOP, etc.) are
 * integrated into these phases rather than displayed as additional stages.
 */
export const COACHING_PHASES = {
  [CoachingPhase.FOCUS]: {
    nombre: 'Enfocar',
    nombreEn: 'Focus',
    descripcion: 'Crear conexión, revisar compromisos previos y definir el resultado de hoy',
    descripcionEn: 'Build rapport, review previous commitments, and define today’s useful outcome',
    prompts: [
      '¿Qué te gustaría conseguir con esta conversación?',
      '¿Qué resultado haría que esta sesión fuera útil para ti?',
      '¿Qué compromiso anterior te gustaría revisar?'
    ],
    promptsEn: [
      'What would you like to achieve in this conversation?',
      'What outcome would make this session useful for you?',
      'Which previous commitment would you like to review?'
    ],
    duracionEstimadaMinutos: 4
  },
  [CoachingPhase.EXPLORE]: {
    nombre: 'Explorar',
    nombreEn: 'Explore',
    descripcion: 'Comprender la realidad, los recursos, los obstáculos y nuevas perspectivas',
    descripcionEn: 'Understand current reality, resources, obstacles, and new perspectives',
    prompts: [
      '¿Qué está ocurriendo actualmente respecto a tu objetivo?',
      '¿Qué has intentado y qué has aprendido?',
      '¿Qué recursos u obstáculos deberíamos tener en cuenta?'
    ],
    promptsEn: [
      'What is happening right now in relation to your goal?',
      'What have you tried, and what have you learned?',
      'What resources or obstacles should we consider?'
    ],
    duracionEstimadaMinutos: 7
  },
  [CoachingPhase.OPTIONS]: {
    nombre: 'Elegir',
    nombreEn: 'Choose',
    descripcion: 'Explorar alternativas y seleccionar una dirección propia',
    descripcionEn: 'Explore alternatives and select a direction of your own',
    prompts: [
      '¿Qué opciones ves en este momento?',
      '¿Qué otra posibilidad todavía no has considerado?',
      '¿Cuál opción parece más útil y viable para ti?'
    ],
    promptsEn: [
      'What options can you see right now?',
      'What other possibility have you not considered yet?',
      'Which option seems most useful and feasible for you?'
    ],
    duracionEstimadaMinutos: 6
  },
  [CoachingPhase.ACTION]: {
    nombre: 'Actuar',
    nombreEn: 'Act',
    descripcion: 'Definir una acción concreta, una fecha y cómo responder a posibles obstáculos',
    descripcionEn: 'Define a concrete action, a date, and how to respond to possible obstacles',
    prompts: [
      '¿Cuál es el primer paso concreto que eliges dar?',
      '¿Cuándo lo harás y cómo sabrás que lo completaste?',
      '¿Qué podría interponerse y qué harás si ocurre?'
    ],
    promptsEn: [
      'What concrete first step do you choose to take?',
      'When will you do it, and how will you know it is complete?',
      'What might get in the way, and what will you do if it happens?'
    ],
    duracionEstimadaMinutos: 5
  },
  [CoachingPhase.REVIEW]: {
    nombre: 'Revisar',
    nombreEn: 'Review',
    descripcion: 'Reconocer avances, consolidar aprendizajes y acordar el siguiente paso',
    descripcionEn: 'Recognize progress, consolidate learning, and agree on the next step',
    prompts: [
      '¿Qué avance o aprendizaje te llevas?',
      '¿Qué harías diferente la próxima vez?',
      '¿Cuál debería ser tu siguiente paso?'
    ],
    promptsEn: [
      'What progress or learning are you taking away?',
      'What would you do differently next time?',
      'What should your next step be?'
    ],
    duracionEstimadaMinutos: 3
  }
} as const;

/**
 * Legacy database stage mapping. Retained for old rows and API compatibility;
 * new UI and prompts should use COACHING_PHASES.
 */
export const GROW_ETAPAS = {
  [GROWStage.GOAL]: COACHING_PHASES[CoachingPhase.FOCUS],
  [GROWStage.REALITY]: COACHING_PHASES[CoachingPhase.EXPLORE],
  [GROWStage.OPTIONS]: COACHING_PHASES[CoachingPhase.OPTIONS],
  [GROWStage.WILL]: COACHING_PHASES[CoachingPhase.ACTION],
  [GROWStage.ACTION_PLAN]: COACHING_PHASES[CoachingPhase.ACTION],
  [GROWStage.WRAP_UP]: COACHING_PHASES[CoachingPhase.REVIEW],
  [GROWStage.REFLECTION]: COACHING_PHASES[CoachingPhase.REVIEW]
};

export const INDICADORES_CRISIS = {
  CRISIS_ALTO: [
    'suicidio',
    'automutilación',
    'muerte',
    'depresión severa',
    'ansiedad extrema'
  ],
  CRISIS_MEDIO: [
    'crisis emocional',
    'angustia',
    'pánico',
    'ruptura familiar',
    'pérdida de empleo'
  ],
  CRISIS_BAJO: [
    'estrés',
    'preocupación',
    'incertidumbre',
    'duda',
    'confusión'
  ]
};

export const LIMITES_COSTO = {
  CLAUDE_HAIKU_INPUT: 0.00080,
  CLAUDE_HAIKU_OUTPUT: 0.0024,
  CLAUDE_SONNET_INPUT: 0.003,
  CLAUDE_SONNET_OUTPUT: 0.015,
  OPENAI_GPT_4_MINI_INPUT: 0.00015,
  OPENAI_GPT_4_MINI_OUTPUT: 0.0006
};

export const LIMITES_SESION = {
  DURACION_MAXIMA_MINUTOS: 60,
  MENSAJES_MAXIMOS: 50,
  TOKENS_MAXIMOS: 100000
};

export const IDIOMAS_SOPORTADOS = ['es', 'en', 'fr', 'de', 'pt', 'it', 'ja', 'zh'];

export const VALORES_DEFAULT = {
  MODELO_CLAUDE: 'claude-3-5-sonnet-20241022',
  MODELO_OPENAI: 'gpt-6-luna',
  IDIOMA_DEFAULT: 'es',
  TIMEOUT_SEGUNDOS: 30,
  REINTENTOS: 3
};
