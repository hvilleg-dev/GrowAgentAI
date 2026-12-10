import { getRagConfig, RAG_DEFAULTS } from '@/config/rag';
import { ragKindOf } from '@/config/ragKinds';
import { LruCache } from '@/utils/lruCache';
import {
  buildRagQuery,
  embeddingCacheKey,
  formatKnowledgeContext,
  selectChunks,
  truncateAtWord,
  type KnowledgeChunk
} from '@/utils/knowledgeSearch';

const chunk = (contenido: string, overrides: Partial<KnowledgeChunk> = {}): KnowledgeChunk => ({
  id: 'id-1',
  archivo: '01_marco_agente_coach_es.md',
  seccion: 'Etapa 6 — CONCRETAR Y COMPROMETER',
  contenido,
  similarity: 0.6,
  ...overrides
});

describe('getRagConfig', () => {
  it('has the defaults: on, 4 fragments, similarity 0.30 (0.25 safeguards, 0.35 topics), 800 characters, 2 per file', () => {
    const expected = { enabled: true, topK: 4, minSimilarity: 0.3, chunkMaxChars: 800, alertMinSimilarity: 0.25, topicMinSimilarity: 0.35, maxPerFile: 2 };
    expect(getRagConfig({})).toEqual(expected);
    expect(RAG_DEFAULTS).toEqual(expected);
  });

  it('reads the environment', () => {
    expect(
      getRagConfig({
        RAG_TOP_K: '6',
        RAG_MIN_SIMILARITY: '0.45',
        RAG_CHUNK_MAX_CHARS: '1200',
        RAG_ALERT_MIN_SIMILARITY: '0.2',
        RAG_TOPIC_MIN_SIMILARITY: '0.5',
        RAG_MAX_PER_FILE: '1'
      })
    ).toEqual({ enabled: true, topK: 6, minSimilarity: 0.45, chunkMaxChars: 1200, alertMinSimilarity: 0.2, topicMinSimilarity: 0.5, maxPerFile: 1 });
  });

  it.each(['false', 'FALSE', '0', 'off', 'no'])('RAG_ENABLED=%s turns it off', value => {
    expect(getRagConfig({ RAG_ENABLED: value }).enabled).toBe(false);
  });

  it.each([
    ['RAG_TOP_K', '0'],
    ['RAG_TOP_K', '9'],
    ['RAG_TOP_K', 'many'],
    ['RAG_MIN_SIMILARITY', '1.5'],
    ['RAG_MIN_SIMILARITY', '-0.1'],
    ['RAG_MIN_SIMILARITY', 'x'],
    ['RAG_CHUNK_MAX_CHARS', '50'],
    ['RAG_CHUNK_MAX_CHARS', '999999'],
    ['RAG_ALERT_MIN_SIMILARITY', '2'],
    ['RAG_TOPIC_MIN_SIMILARITY', 'x'],
    ['RAG_MAX_PER_FILE', '0'],
    ['RAG_MAX_PER_FILE', '9']
  ])('%s=%s is out of range or not a number: the default is used', (name, value) => {
    expect(getRagConfig({ [name]: value })).toEqual(RAG_DEFAULTS);
  });

  it('truncates a fractional top-k and accepts 0 as a similarity', () => {
    expect(getRagConfig({ RAG_TOP_K: '3.9' }).topK).toBe(3);
    expect(getRagConfig({ RAG_MIN_SIMILARITY: '0' }).minSimilarity).toBe(0);
  });
});

describe('LruCache', () => {
  it('never holds more than its size, dropping the least recently used', () => {
    const cache = new LruCache<number>(2);
    cache.set('a', 1);
    cache.set('b', 2);
    expect(cache.get('a')).toBe(1); // a is now the most recent
    cache.set('c', 3); // evicts b
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe(1);
    expect(cache.get('c')).toBe(3);
    expect(cache.size).toBe(2);
  });

  it('overwriting a key does not grow it', () => {
    const cache = new LruCache<number>(2);
    cache.set('a', 1);
    cache.set('a', 2);
    expect(cache.size).toBe(1);
    expect(cache.get('a')).toBe(2);
  });

  it('refuses a size that is not a positive integer', () => {
    expect(() => new LruCache(0)).toThrow();
    expect(() => new LruCache(1.5)).toThrow();
  });
});

describe('embeddingCacheKey', () => {
  it('differs for two texts that only differ after the first 100 characters (the old key collided)', () => {
    const prefix = 'x'.repeat(120);
    expect(embeddingCacheKey(`${prefix} quiero cambiar de trabajo`)).not.toBe(embeddingCacheKey(`${prefix} quiero mejorar mi salud`));
  });

  it('is the same for the same text and model, and depends on the model', () => {
    expect(embeddingCacheKey('hola', 'm1')).toBe(embeddingCacheKey('hola', 'm1'));
    expect(embeddingCacheKey('hola', 'm1')).not.toBe(embeddingCacheKey('hola', 'm2'));
  });
});

describe('buildRagQuery', () => {
  it('is the message, followed by the goal and the step of the process', () => {
    expect(buildRagQuery({ message: ' no sé por dónde empezar ', goal: 'Cambiar de trabajo', phase: 'EXPLORE', idioma: 'es' })).toBe(
      'no sé por dónde empezar\nMeta: Cambiar de trabajo\nPaso del coaching: explorar'
    );
    expect(buildRagQuery({ message: 'I do not know where to start', goal: 'Change jobs', phase: 'ACTION', idioma: 'en' })).toBe(
      'I do not know where to start\nGoal: Change jobs\nCoaching step: act'
    );
  });

  it('is just the message when there is no goal and the phase is unknown', () => {
    expect(buildRagQuery({ message: 'hola' })).toBe('hola');
    expect(buildRagQuery({ message: 'hola', goal: '  ', phase: 'NOPE' })).toBe('hola');
  });

  it('limits the goal to 200 characters and the whole query to 2000', () => {
    expect(buildRagQuery({ message: 'a', goal: 'g'.repeat(500) }).length).toBe('a\nMeta: '.length + 200);
    expect(buildRagQuery({ message: 'm'.repeat(5000) }).length).toBe(2000);
  });
});

describe('truncateAtWord', () => {
  it('leaves a short text alone', () => {
    expect(truncateAtWord('  texto corto ', 50)).toBe('texto corto');
  });

  it('cuts at a word, not in the middle of one, and marks the cut', () => {
    const out = truncateAtWord('uno dos tres cuatro cinco seis siete', 20);
    expect(out).toBe('uno dos tres cuatro…');
    expect(out.length).toBeLessThanOrEqual(21);
  });

  it('cuts hard when there is no space to cut at', () => {
    expect(truncateAtWord('a'.repeat(100), 10)).toBe(`${'a'.repeat(10)}…`);
  });
});

describe('formatKnowledgeContext', () => {
  it('is empty when nothing was retrieved', () => {
    expect(formatKnowledgeContext([], 'es', 800)).toBe('');
  });

  it('shows the text of each fragment, numbered, without file names or section titles', () => {
    const out = formatKnowledgeContext([chunk('Primer texto.'), chunk('Segundo texto.', { id: 'id-2' })], 'es', 800);
    expect(out).toContain('1) [TEMA] Primer texto.');
    expect(out).toContain('2) [TEMA] Segundo texto.');
    expect(out).not.toContain('01_marco_agente_coach_es.md');
    expect(out).not.toContain('Etapa 6');
    expect(out).not.toContain('CONCRETAR');
  });

  it('tells the model to use it as inspiration, with one question at most, and keeps the coach rules', () => {
    const es = formatKnowledgeContext([chunk('x')], 'es', 800);
    expect(es).toContain('APOYO DE LA BASE DE CONOCIMIENTO');
    expect(es).toContain('no lo cites ni lo copies');
    expect(es).toContain('UNA pregunta');
    const en = formatKnowledgeContext([chunk('x')], 'en', 800);
    expect(en).toContain('KNOWLEDGE BASE SUPPORT');
    expect(en).toContain('do not quote it');
    expect(en).toContain('ONE question');
  });

  it('gives each fragment up to the limit, not the 200 characters it used to', () => {
    const long = `${'palabra '.repeat(200)}fin`;
    const out = formatKnowledgeContext([chunk(long)], 'es', 800);
    const shown = out.split('\n').find(line => line.startsWith('1) ')) as string;
    expect(shown.length).toBeGreaterThan(600);
    expect(shown.length).toBeLessThanOrEqual('1) [TEMA] '.length + 801);
    expect(shown.endsWith('…')).toBe(true);
  });

  it('labels each fragment with its kind, and says that an alert takes precedence', () => {
    const out = formatKnowledgeContext(
      [
        chunk('Aviso.', { archivo: '08_alertas_es.md' }),
        chunk('Paso.', { id: 'a', archivo: '01_metodo_es.md' }),
        chunk('Situación.', { id: 'b', archivo: '02_patrones_es.md' })
      ],
      'es',
      800
    );
    expect(out).toContain('1) [ALERTA: manda sobre lo demás] Aviso.');
    expect(out).toContain('2) [MÉTODO] Paso.');
    expect(out).toContain('3) [PATRÓN] Situación.');
    expect(out).toContain('una ALERTA manda sobre lo demás');
    expect(out).not.toContain('08_alertas_es.md');
    const en = formatKnowledgeContext([chunk('Notice.', { archivo: '08_alertas_en.md' })], 'en', 800);
    expect(en).toContain('1) [ALERT: takes precedence] Notice.');
  });

  it('defaults to Spanish for any language other than English', () => {
    expect(formatKnowledgeContext([chunk('x')], null, 800)).toContain('APOYO DE LA BASE');
    expect(formatKnowledgeContext([chunk('x')], 'fr', 800)).toContain('APOYO DE LA BASE');
  });
});

describe('ragKindOf', () => {
  it('tells the kind by the file name', () => {
    expect(ragKindOf('01_metodo_es.md')).toBe('metodo');
    expect(ragKindOf('02_patrones_en.md')).toBe('patron');
    expect(ragKindOf('08_alertas_es.md')).toBe('alerta');
    expect(ragKindOf('04_temas_es.md')).toBe('tema');
    expect(ragKindOf('13_fe_explicita_es.md')).toBe('tema');
    expect(ragKindOf('01_marco_agente_coach_es.md')).toBe('tema');
  });
});

describe('selectChunks', () => {
  const base = { topK: 4, minSimilarity: 0.3, alertMinSimilarity: 0.25, topicMinSimilarity: 0.35, maxPerFile: 2, phase: 'FOCUS', idioma: 'es' };
  const c = (id: string, archivo: string, similarity: number, seccion = 'general'): KnowledgeChunk => ({ id, archivo, seccion, contenido: id, similarity });
  const ids = (chunks: KnowledgeChunk[]) => chunks.map(x => x.id);

  it('gives a method fragment of the current step at most one slot, so the method does not take every one', () => {
    const out = selectChunks(
      [
        c('m1', '01_metodo_es.md', 0.9, 'Enfocar: el resultado de hoy'),
        c('m2', '01_metodo_es.md', 0.85, 'Enfocar: meta de fondo'),
        c('m3', '01_metodo_es.md', 0.8, 'Enfocar: retomar'),
        c('p1', '02_patrones_es.md', 0.6),
        c('p2', '02_patrones_es.md', 0.5)
      ],
      base
    );
    expect(ids(out)).toEqual(['m1', 'p1', 'p2']);
  });

  it('only uses a method fragment of the current step, or one that belongs to no particular step', () => {
    const candidates = [
      c('other', '01_metodo_es.md', 0.9, 'Revisar: mirar lo vivido'),
      c('current', '01_metodo_es.md', 0.8, 'Enfocar: el resultado de hoy'),
      c('general', '01_metodo_es.md', 0.7, 'Cuándo avanzar, quedarse o volver atrás')
    ];
    expect(ids(selectChunks(candidates, base))).toEqual(['current']);
    expect(ids(selectChunks(candidates.slice(0, 1), base))).toEqual([]);
    expect(ids(selectChunks([candidates[0], candidates[2]], base))).toEqual(['general']);
    expect(ids(selectChunks(candidates, { ...base, phase: 'REVIEW' }))).toEqual(['other']);
  });

  it('works in English and with an unknown step', () => {
    const en = [c('a', '01_metodo_en.md', 0.9, 'Review: looking at what happened'), c('b', '01_metodo_en.md', 0.8, 'Focus: the result for today')];
    expect(ids(selectChunks(en, { ...base, idioma: 'en', phase: 'FOCUS' }))).toEqual(['b']);
    expect(ids(selectChunks(en, { ...base, idioma: 'en', phase: null }))).toEqual(['a']);
  });

  it('puts one safeguard first, whatever its similarity, and never more than one', () => {
    const out = selectChunks(
      [c('t1', '04_temas_es.md', 0.9), c('al1', '08_alertas_es.md', 0.4), c('al2', '08_alertas_es.md', 0.39), c('t2', '04_temas_es.md', 0.5)],
      base
    );
    expect(ids(out)).toEqual(['al1', 't1', 't2']);
  });

  it('uses a lower threshold for safeguards and a higher one for topics', () => {
    const out = selectChunks([c('al', '08_alertas_es.md', 0.27), c('top', '04_temas_es.md', 0.33), c('pat', '02_patrones_es.md', 0.31)], base);
    expect(ids(out)).toEqual(['al', 'pat']);
    expect(ids(selectChunks([c('al', '08_alertas_es.md', 0.24)], base))).toEqual([]);
    expect(ids(selectChunks([c('top', '04_temas_es.md', 0.34)], base))).toEqual([]);
    expect(ids(selectChunks([c('pat', '02_patrones_es.md', 0.29)], base))).toEqual([]);
  });

  it('takes at most maxPerFile from the same file', () => {
    const out = selectChunks([c('a', '04_temas_es.md', 0.9), c('b', '04_temas_es.md', 0.8), c('c', '04_temas_es.md', 0.7), c('d', '05_sentido_es.md', 0.6)], base);
    expect(ids(out)).toEqual(['a', 'b', 'd']);
    expect(ids(selectChunks([c('a', '04_temas_es.md', 0.9), c('b', '04_temas_es.md', 0.8)], { ...base, maxPerFile: 1 }))).toEqual(['a']);
  });

  it('does not repeat what was shown in the last turns', () => {
    const out = selectChunks([c('a', '04_temas_es.md', 0.9), c('b', '05_sentido_es.md', 0.8)], { ...base, excludeIds: ['a'] });
    expect(ids(out)).toEqual(['b']);
  });

  it('never returns more than topK, ordered by similarity after the safeguard', () => {
    const out = selectChunks(
      [c('a', '04_temas_es.md', 0.9), c('b', '05_sentido_es.md', 0.8), c('c', '06_x_es.md', 0.7), c('d', '07_y_es.md', 0.6), c('e', '09_z_es.md', 0.5)],
      { ...base, topK: 3 }
    );
    expect(ids(out)).toEqual(['a', 'b', 'c']);
  });
});
