import { Pool } from 'pg';
import { AppDataSource, initializeDatabase, closeDatabase } from '@/database/db';
import { EMBEDDING_DIMENSIONS } from '@/config/embeddings';
import {
  chunkCorpus,
  seedChunks,
  type Chunk,
  type CorpusFile,
  type EmbeddingProvider,
  type SeedOptions
} from '@/services/knowledgeSeeder';
import { getTestDatabaseUrl } from '../setup/testDatabase';

/** Deterministic stand-in for the embedding API: no network, records every text it is asked to embed. */
class FakeEmbeddings implements EmbeddingProvider {
  texts: string[] = [];
  async embed(texts: string[]): Promise<number[][]> {
    this.texts.push(...texts);
    return texts.map(text => {
      const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
      vector[text.length % EMBEDDING_DIMENSIONS] = 1;
      return vector;
    });
  }
}

const doc = (idioma: string, archivo: string, contenido: string): CorpusFile => ({ idioma, archivo, contenido });

const CORPUS: CorpusFile[] = [
  doc('es', 'metodo.md', '# Enfocar\n\nTexto de enfocar.\n\n# Explorar\n\nTexto de explorar.\n\n# Decidir\n\nTexto de decidir.'),
  doc('es', 'etica.md', '# Limites\n\nTexto de limites.'),
  doc('en', 'method.md', '# Focus\n\nFocus text.\n\n# Explore\n\nExplore text.')
];

describe('Knowledge base seeder (fake embeddings, test database)', () => {
  let pool: Pool;
  let embeddings: FakeEmbeddings;

  const options = (overrides: Partial<SeedOptions> = {}): SeedOptions => ({ prune: false, dryRun: false, ...overrides });
  const seed = (chunks: Chunk[], overrides: Partial<SeedOptions> = {}) => seedChunks(pool, embeddings, chunks, options(overrides));
  const count = async (where = 'TRUE'): Promise<number> =>
    (await pool.query(`SELECT COUNT(*)::int AS n FROM knowledge_chunks WHERE ${where}`)).rows[0].n;

  beforeAll(async () => {
    await initializeDatabase();
    pool = new Pool({ connectionString: getTestDatabaseUrl() });
  });
  beforeEach(async () => {
    embeddings = new FakeEmbeddings();
    await pool.query('TRUNCATE knowledge_chunks');
  });
  afterAll(async () => {
    await pool.query('TRUNCATE knowledge_chunks');
    await pool.end();
    await closeDatabase();
  });

  it('indexes every chunk of the corpus with its content hash', async () => {
    const chunks = chunkCorpus(CORPUS);
    const report = await seed(chunks);

    expect(chunks).toHaveLength(6);
    expect(report).toMatchObject({ corpusChunks: 6, alreadyIndexed: 0, inserted: 6, pruned: 0, dryRun: false });
    expect(await count()).toBe(6);
    // The stored hash is exactly what PostgreSQL computes (the migration backfills with md5(contenido)).
    expect(await count('content_hash = md5(contenido)')).toBe(6);
    expect(await count("idioma = 'en'")).toBe(2);
  });

  it('running the seeder twice does not duplicate rows and does not embed anything the second time', async () => {
    const chunks = chunkCorpus(CORPUS);
    await seed(chunks);
    const embeddedAfterFirst = embeddings.texts.length;
    const idsAfterFirst = (await pool.query('SELECT id FROM knowledge_chunks ORDER BY id')).rows;

    const second = await seed(chunks);

    expect(second).toMatchObject({ alreadyIndexed: 6, inserted: 0, pruned: 0 });
    expect(await count()).toBe(6);
    expect(embeddings.texts).toHaveLength(embeddedAfterFirst);
    expect((await pool.query('SELECT id FROM knowledge_chunks ORDER BY id')).rows).toEqual(idsAfterFirst);
  });

  it('two seeders running at the same time still leave one row per chunk', async () => {
    const chunks = chunkCorpus(CORPUS);
    // Both seeders see an empty index, then are released together to write the same chunks.
    let waiting = 0;
    let release!: () => void;
    const bothReady = new Promise<void>(resolve => (release = resolve));
    const gated: EmbeddingProvider = {
      embed: async texts => {
        waiting += 1;
        if (waiting === 2) release();
        await bothReady;
        return embeddings.embed(texts);
      }
    };

    const reports = await Promise.all([
      seedChunks(pool, gated, chunks, options()),
      seedChunks(pool, gated, chunks, options())
    ]);

    expect(reports.map(report => report.inserted)).toEqual([6, 6]); // neither saw the other's rows
    expect(await count()).toBe(6);
  });

  it('a changed section adds the new chunk and keeps the old one until --prune', async () => {
    await seed(chunkCorpus(CORPUS));
    const edited = CORPUS.map(file => (file.archivo === 'etica.md' ? doc('es', 'etica.md', '# Limites\n\nTexto de limites revisado.') : file));

    const additive = await seed(chunkCorpus(edited));
    expect(additive).toMatchObject({ inserted: 1, alreadyIndexed: 5, pruned: 0 });
    expect(await count()).toBe(7);

    const pruning = await seed(chunkCorpus(edited), { prune: true });
    expect(pruning).toMatchObject({ inserted: 0, alreadyIndexed: 6, pruned: 1 });
    expect(await count()).toBe(6);
    expect(await count("contenido = 'Texto de limites.'")).toBe(0);
    expect(await count("contenido = 'Texto de limites revisado.'")).toBe(1);
  });

  it('--prune removes chunks of a file that left the corpus, and leaves the other chunks untouched', async () => {
    await seed(chunkCorpus(CORPUS));
    const before = (await pool.query("SELECT id FROM knowledge_chunks WHERE archivo = 'metodo.md' ORDER BY id")).rows;

    const withoutEthics = CORPUS.filter(file => file.archivo !== 'etica.md');
    const report = await seed(chunkCorpus(withoutEthics), { prune: true });

    expect(report.pruned).toBe(1);
    expect(await count("archivo = 'etica.md'")).toBe(0);
    expect((await pool.query("SELECT id FROM knowledge_chunks WHERE archivo = 'metodo.md' ORDER BY id")).rows).toEqual(before);
  });

  it('--prune only touches the languages present in the corpus', async () => {
    await seed(chunkCorpus(CORPUS));

    const spanishOnly = CORPUS.filter(file => file.idioma === 'es');
    const report = await seed(chunkCorpus(spanishOnly), { prune: true });

    expect(report.pruned).toBe(0);
    expect(await count("idioma = 'en'")).toBe(2);
  });

  it('refuses to prune when the corpus is empty, and removes nothing', async () => {
    await seed(chunkCorpus(CORPUS));
    await expect(seed([], { prune: true })).rejects.toThrow(/Refusing to prune/);
    expect(await count()).toBe(6);
  });

  it('without --prune nothing is ever removed', async () => {
    await seed(chunkCorpus(CORPUS));
    await seed(chunkCorpus(CORPUS.slice(0, 1)));
    expect(await count()).toBe(6);
  });

  it('--dry-run reports the changes but embeds and writes nothing', async () => {
    await seed(chunkCorpus(CORPUS.slice(0, 2)));
    const embeddedBefore = embeddings.texts.length;
    const rowsBefore = await count();

    const report = await seed(chunkCorpus(CORPUS), { dryRun: true, prune: true });

    expect(report).toMatchObject({ dryRun: true, inserted: 2, alreadyIndexed: 4, pruned: 0 });
    expect(embeddings.texts).toHaveLength(embeddedBefore);
    expect(await count()).toBe(rowsBefore);
  });

  it('is all or nothing: a failure while writing leaves the table as it was', async () => {
    const good = chunkCorpus(CORPUS.slice(0, 2));
    const broken: Chunk = { ...good[0], seccion: 'x'.repeat(600), contenido: 'too long a section name', contentHash: 'f'.repeat(32) };

    await expect(seed([...good, broken])).rejects.toThrow();

    expect(await count()).toBe(0);
  });

  it('an embedding provider that returns the wrong shape writes nothing', async () => {
    const wrongShape: EmbeddingProvider = { embed: async texts => texts.map(() => [1, 2, 3]) };
    await expect(seedChunks(pool, wrongShape, chunkCorpus(CORPUS), options())).rejects.toThrow(/1536 numbers/);
    expect(await count()).toBe(0);
  });

  it('the database itself refuses a duplicate of the same chunk', async () => {
    await seed(chunkCorpus(CORPUS.slice(0, 1)));
    const duplicate = () =>
      AppDataSource.query(
        `INSERT INTO knowledge_chunks (archivo, seccion, contenido, tokens, idioma, content_hash)
         SELECT archivo, seccion, contenido, tokens, idioma, content_hash FROM knowledge_chunks LIMIT 1`
      );
    await expect(duplicate()).rejects.toMatchObject({ driverError: { code: '23505' } });
  });

  it('refuses to run when the table does not exist', async () => {
    await pool.query('ALTER TABLE knowledge_chunks RENAME TO knowledge_chunks_off');
    try {
      await expect(seed(chunkCorpus(CORPUS))).rejects.toThrow(/does not exist/);
    } finally {
      await pool.query('ALTER TABLE knowledge_chunks_off RENAME TO knowledge_chunks');
    }
  });
});
