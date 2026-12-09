import * as fs from 'fs';
import * as path from 'path';
import logger from './logger';
import { SYSTEM_PROMPTS } from '@/constants/system-prompts';

const cache: Record<string, string> = {};

/**
 * Resolve only the small runtime prompt bundle.
 * The RAG document corpus is not loaded from the filesystem at runtime;
 * retrieval is performed against PostgreSQL/pgvector in knowledgeSearch.ts.
 */
export function resolveRuntimePromptsDir(): string | null {
  const candidates = [
    process.env.GROW_PROMPTS_PATH,
    path.resolve(process.cwd(), 'base_conocimientos'),
    path.resolve(process.cwd(), 'backend/base_conocimientos'),
    path.resolve(__dirname, '../../base_conocimientos')
  ].filter((candidate): candidate is string => Boolean(candidate));

  return candidates.find(candidate =>
    fs.existsSync(path.join(candidate, 'system_prompt_es.md')) ||
    fs.existsSync(path.join(candidate, 'system_prompt_en.md'))
  ) || null;
}

function loadFile(filePath: string): string {
  if (cache[filePath]) return cache[filePath];
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    cache[filePath] = content;
    return content;
  } catch {
    logger.warn(`Runtime prompt file not found: ${filePath}`);
    return '';
  }
}

export function getSystemPrompt(idioma: string): string {
  const lang = idioma === 'en' ? 'en' : 'es';
  const promptsDir = resolveRuntimePromptsDir();
  const filePath = promptsDir ? path.join(promptsDir, `system_prompt_${lang}.md`) : '';
  const loadedPrompt = filePath ? loadFile(filePath) : '';

  if (loadedPrompt.trim()) return loadedPrompt;

  logger.warn(`Using embedded ${lang} coaching system prompt; runtime prompt file is unavailable.`);
  return lang === 'en' ? SYSTEM_PROMPTS.COACH_BASE_EN : SYSTEM_PROMPTS.COACH_BASE_ES;
}
