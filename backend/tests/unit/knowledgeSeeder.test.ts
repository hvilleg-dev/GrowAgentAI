import { createHash } from 'crypto';
import {
  assertSeedTargetAllowed,
  chunkCorpus,
  contentHash,
  describeTarget,
  parseSeedArgs,
  type CorpusFile
} from '@/services/knowledgeSeeder';

const doc = (idioma: string, archivo: string, contenido: string): CorpusFile => ({ idioma, archivo, contenido });

describe('chunkCorpus', () => {
  const corpus = [
    doc('es', 'a.md', '# Uno\n\nprimer parrafo\n\nsegundo parrafo\n\n## Dos\n\notro texto'),
    doc('en', 'a.md', '# One\n\nfirst paragraph')
  ];

  it('splits by heading and keeps language, file and section on every chunk', () => {
    const chunks = chunkCorpus(corpus);
    expect(chunks.map(c => [c.idioma, c.archivo, c.seccion])).toEqual([
      ['es', 'a.md', 'Uno'],
      ['es', 'a.md', 'Dos'],
      ['en', 'a.md', 'One']
    ]);
  });

  it('is deterministic: the same corpus gives the same chunks and hashes', () => {
    expect(chunkCorpus(corpus)).toEqual(chunkCorpus(corpus));
  });

  it('hashes the chunk text with md5, the same value PostgreSQL md5() gives for the backfill', () => {
    const [chunk] = chunkCorpus(corpus);
    expect(chunk.contentHash).toBe(createHash('md5').update(chunk.contenido, 'utf8').digest('hex'));
    expect(contentHash('acentuación ñ')).toBe(createHash('md5').update('acentuación ñ', 'utf8').digest('hex'));
  });

  it('keeps an identical chunk repeated in the same file and section only once', () => {
    const repeated = doc('es', 'r.md', '# S\n\nmismo texto\n\n# S\n\nmismo texto');
    expect(chunkCorpus([repeated])).toHaveLength(1);
  });

  it('gives a different hash to a changed text', () => {
    const [before] = chunkCorpus([doc('es', 'a.md', '# S\n\ntexto')]);
    const [after] = chunkCorpus([doc('es', 'a.md', '# S\n\ntexto editado')]);
    expect(after.contentHash).not.toBe(before.contentHash);
  });

  it('puts text before the first heading in a "general" section', () => {
    expect(chunkCorpus([doc('es', 'g.md', 'sin titulo')])[0].seccion).toBe('general');
  });
});

describe('seed target guard', () => {
  it.each([
    'postgresql://u:p@localhost:5432/db',
    'postgresql://u:p@127.0.0.1:55432/db_test',
    'postgresql://u:p@[::1]:5432/db'
  ])('allows the local database %s without a flag', url => {
    expect(() => assertSeedTargetAllowed(url, false)).not.toThrow();
  });

  it.each([
    'postgresql://u:p@ep-cool-123.eu-central-1.aws.neon.tech/neondb?sslmode=require',
    'postgresql://u:p@10.0.0.5:5432/db',
    'postgresql://u:p@postgres:5432/db',
    'postgresql://u:p@localhost/db?host=db.example.com'
  ])('refuses the non-local database %s unless --confirm-remote is given', url => {
    expect(() => assertSeedTargetAllowed(url, false)).toThrow(/--confirm-remote/);
    expect(() => assertSeedTargetAllowed(url, true)).not.toThrow();
  });

  it('rejects a URL that cannot be parsed, without echoing it', () => {
    expect(() => assertSeedTargetAllowed('not a url with secret-token', false)).toThrow(/not a valid connection URL/);
    expect(() => assertSeedTargetAllowed('not a url with secret-token', false)).not.toThrow(/secret-token/);
  });

  it('describes the target as host:port/database and never shows the credentials', () => {
    const url = 'postgresql://app_user:s3cr3t-pw@ep-x.neon.tech:6543/neondb?sslmode=require';
    expect(describeTarget(url)).toBe('ep-x.neon.tech:6543/neondb');
    expect(describeTarget('postgresql://u:p@localhost/db')).toBe('localhost:5432/db');
    const refusal = (() => {
      try {
        assertSeedTargetAllowed(url, false);
      } catch (error) {
        return (error as Error).message;
      }
      return '';
    })();
    expect(refusal).toContain('ep-x.neon.tech:6543/neondb');
    expect(refusal).not.toContain('s3cr3t-pw');
    expect(refusal).not.toContain('app_user');
  });
});

describe('parseSeedArgs', () => {
  it('defaults to a plain additive run', () => {
    expect(parseSeedArgs([])).toEqual({ prune: false, dryRun: false, confirmRemote: false, help: false });
  });

  it('reads every flag', () => {
    expect(parseSeedArgs(['--prune', '--dry-run', '--confirm-remote'])).toMatchObject({ prune: true, dryRun: true, confirmRemote: true });
    expect(parseSeedArgs(['--help']).help).toBe(true);
  });

  it('rejects an unknown option instead of ignoring a typo', () => {
    expect(() => parseSeedArgs(['--pune'])).toThrow(/Unknown option: --pune/);
  });
});
