import { createHash } from 'crypto';
import { AppDataSource } from '@/database/db';
import { searchKnowledge } from '@/utils/knowledgeSearch';
import { buildTestApp, closeTestApp } from '../helpers/testApp';

/** A vector of the embeddings size with a 1 at `index` (unit length). */
const unit = (index: number): number[] => Array.from({ length: 1536 }, (_, i) => (i === index ? 1 : 0));
/** A unit vector whose cosine similarity with unit(base) is exactly `similarity`. */
const withSimilarity = (base: number, other: number, similarity: number): number[] =>
  Array.from({ length: 1536 }, (_, i) => (i === base ? similarity : i === other ? Math.sqrt(1 - similarity * similarity) : 0));

/** Retrieval against the real database (pgvector); the embeddings call is replaced by a fixed vector. */
describe('searchKnowledge', () => {
  beforeAll(async () => {
    await buildTestApp();
  });
  afterAll(async () => {
    await AppDataSource.query('TRUNCATE knowledge_chunks');
    await closeTestApp();
  });
  beforeEach(async () => {
    await AppDataSource.query('TRUNCATE knowledge_chunks');
  });

  const insert = async (archivo: string, vector: number[], idioma = 'es'): Promise<string> =>
    (
      await AppDataSource.query(
        `INSERT INTO knowledge_chunks (archivo, seccion, contenido, tokens, vector, idioma, content_hash)
         VALUES ($1, 's', $2, 10, $3::vector, $4, $5) RETURNING id`,
        [archivo, `texto de ${archivo}`, JSON.stringify(vector), idioma, createHash('md5').update(`${archivo}|${idioma}`).digest('hex')]
      )
    )[0].id as string;
  const embedAs = (vector: number[]) => async () => vector;

  it('returns the nearest fragments first, with their id and similarity', async () => {
    const nearId = await insert('near.md', withSimilarity(0, 1, 0.9));
    await insert('middle.md', withSimilarity(0, 2, 0.5));
    await insert('exact.md', unit(0));

    const found = await searchKnowledge('q', 'es', { embed: embedAs(unit(0)), minSimilarity: 0 });

    expect(found.map(chunk => chunk.archivo)).toEqual(['exact.md', 'near.md', 'middle.md']);
    expect(found[0].similarity).toBeCloseTo(1, 5);
    expect(found[1].similarity).toBeCloseTo(0.9, 5);
    expect(found[1].id).toBe(nearId);
    expect(found[1].contenido).toBe('texto de near.md');
  });

  it('keeps only fragments in the same language', async () => {
    await insert('es.md', unit(0), 'es');
    await insert('en.md', unit(0), 'en');

    expect((await searchKnowledge('q', 'es', { embed: embedAs(unit(0)) })).map(c => c.archivo)).toEqual(['es.md']);
    expect((await searchKnowledge('q', 'en', { embed: embedAs(unit(0)) })).map(c => c.archivo)).toEqual(['en.md']);
  });

  it('drops fragments below the similarity threshold, so unrelated text is not returned', async () => {
    await insert('close.md', withSimilarity(0, 1, 0.8));
    await insert('far.md', withSimilarity(0, 2, 0.2));
    await insert('unrelated.md', unit(500));

    const found = await searchKnowledge('q', 'es', { embed: embedAs(unit(0)), minSimilarity: 0.5 });
    expect(found.map(chunk => chunk.archivo)).toEqual(['close.md']);

    expect(await searchKnowledge('q', 'es', { embed: embedAs(unit(900)), minSimilarity: 0.5 })).toEqual([]);
  });

  it('leaves faith-gated fragments out unless they are allowed, and fills the slots with other fragments', async () => {
    await insert('13_fe_explicita_es.md', unit(0));
    await insert('09_guias_por_tema_de_vida_es.md', withSimilarity(0, 1, 0.8));

    const closed = await searchKnowledge('q', 'es', { embed: embedAs(unit(0)), minSimilarity: 0 });
    expect(closed.map(chunk => chunk.archivo)).toEqual(['09_guias_por_tema_de_vida_es.md']);
    expect((await searchKnowledge('q', 'es', { embed: embedAs(unit(0)), minSimilarity: 0, allowFaith: false })).map(c => c.archivo)).toEqual([
      '09_guias_por_tema_de_vida_es.md'
    ]);

    const open = await searchKnowledge('q', 'es', { embed: embedAs(unit(0)), minSimilarity: 0, allowFaith: true });
    expect(open.map(chunk => chunk.archivo)).toEqual(['13_fe_explicita_es.md', '09_guias_por_tema_de_vida_es.md']);
  });

  it('chooses by kind against the database: one safeguard first, one method fragment of the step, two per file, nothing repeated', async () => {
    const insertAs = async (archivo: string, seccion: string, vector: number[]): Promise<string> =>
      (
        await AppDataSource.query(
          `INSERT INTO knowledge_chunks (archivo, seccion, contenido, tokens, vector, idioma, content_hash)
           VALUES ($1, $2, $3, 10, $4::vector, 'es', $5) RETURNING id`,
          [archivo, seccion, `texto ${seccion}`, JSON.stringify(vector), createHash('md5').update(`${archivo}|${seccion}`).digest('hex')]
        )
      )[0].id as string;
    await insertAs('01_metodo_es.md', 'Revisar: mirar lo vivido', withSimilarity(0, 1, 0.95));
    await insertAs('01_metodo_es.md', 'Enfocar: el resultado de hoy', withSimilarity(0, 2, 0.9));
    await insertAs('01_metodo_es.md', 'Enfocar: retomar', withSimilarity(0, 3, 0.85));
    const alertId = await insertAs('08_alertas_es.md', 'Acoso laboral', withSimilarity(0, 4, 0.5));
    await insertAs('08_alertas_es.md', 'Estafas', withSimilarity(0, 5, 0.49));
    await insertAs('04_temas_es.md', 'Estudios', withSimilarity(0, 6, 0.8));
    const second = await insertAs('04_temas_es.md', 'Dinero', withSimilarity(0, 7, 0.7));
    await insertAs('04_temas_es.md', 'Tiempo', withSimilarity(0, 8, 0.6));

    const found = await searchKnowledge('q', 'es', { embed: embedAs(unit(0)), phase: 'FOCUS' });
    expect(found.map(c => c.seccion)).toEqual(['Acoso laboral', 'Enfocar: el resultado de hoy', 'Estudios', 'Dinero']);
    expect(found.map(c => c.kind)).toEqual(['alerta', 'metodo', 'tema', 'tema']);
    expect(found[0].id).toBe(alertId);

    const next = await searchKnowledge('q', 'es', { embed: embedAs(unit(0)), phase: 'FOCUS', excludeIds: found.map(c => c.id) });
    expect(next.map(c => c.seccion)).toEqual(['Estafas', 'Enfocar: retomar', 'Tiempo']);
    expect(next.map(c => c.id)).not.toContain(second);
  });

  it('limits the result to topK', async () => {
    for (let i = 0; i < 6; i += 1) await insert(`f${i}.md`, withSimilarity(0, i + 1, 0.9 - i * 0.05));

    const found = await searchKnowledge('q', 'es', { embed: embedAs(unit(0)), topK: 2, minSimilarity: 0 });
    expect(found.map(chunk => chunk.archivo)).toEqual(['f0.md', 'f1.md']);
  });

  it('uses 4 fragments and a similarity of 0.30 when nothing is given', async () => {
    for (let i = 0; i < 6; i += 1) await insert(`f${i}.md`, withSimilarity(0, i + 1, 0.9 - i * 0.1)); // 0.9 … 0.4
    await insert('weak.md', withSimilarity(0, 20, 0.25));

    const found = await searchKnowledge('q', 'es', { embed: embedAs(unit(0)) });
    expect(found).toHaveLength(4);
    expect(found.map(chunk => chunk.archivo)).toEqual(['f0.md', 'f1.md', 'f2.md', 'f3.md']);
  });

  it('is empty when the corpus is not loaded', async () => {
    expect(await searchKnowledge('q', 'es', { embed: embedAs(unit(0)) })).toEqual([]);
  });

  it('is empty, and does not throw, when the embeddings call fails', async () => {
    await insert('a.md', unit(0));
    const failing = async (): Promise<number[]> => {
      throw new Error('embeddings down');
    };
    expect(await searchKnowledge('q', 'es', { embed: failing })).toEqual([]);
  });
});
