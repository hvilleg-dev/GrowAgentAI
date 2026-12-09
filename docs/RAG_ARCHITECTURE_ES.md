# Arquitectura RAG de GrowAgentAI

## Separación de responsabilidades

GrowAgentAI distingue tres elementos que no deben confundirse:

1. **Corpus fuente/referencial**: `.internal/base_conocimientos/{es,en}`. Contiene los documentos de coaching usados para conocer el dominio del sistema y como entrada de una eventual ingestión manual. No se monta como volumen en el backend y se excluye del contexto de build Docker mediante `.dockerignore`.
2. **Prompts de sistema runtime**: `backend/base_conocimientos/system_prompt_es.md` y `system_prompt_en.md`. Son instrucciones base pequeñas que `getSystemPrompt()` carga desde el filesystem de la aplicación (con fallback a prompts embebidos). No representan el índice vectorial.
3. **Índice RAG runtime**: tabla `knowledge_chunks` en PostgreSQL con extensión/tipo `vector` de pgvector. Aquí se almacenan los fragmentos y sus embeddings, y desde aquí se recupera el conocimiento durante las conversaciones. La tabla la crea la migración `AddKnowledgeChunks` (vacía); `seed:kb` solo la rellena y falla con un mensaje claro si la tabla no existe. Si la tabla está vacía, la búsqueda devuelve cero fragmentos y el coach responde sin contexto de conocimiento.

## Flujo de consulta en ejecución

1. `ChatController` recibe el mensaje del usuario.
2. Llama a `searchKnowledge(message, idioma, 3)`.
3. `knowledgeSearch.ts` genera el embedding de la consulta con `text-embedding-3-small`.
4. Ejecuta una consulta contra `knowledge_chunks`, filtra por idioma y ordena por distancia coseno usando el operador pgvector `<=>`.
5. Los fragmentos recuperados se incorporan al contexto del agente.

La consulta no lee los documentos de `.internal` ni necesita que esa carpeta exista dentro del contenedor.

## Flujo de ingestión (mantenimiento explícito)

`backend/src/scripts/seedKnowledgeBase.ts` es una tarea de mantenimiento independiente. Solo debe ejecutarse cuando se decida crear o actualizar deliberadamente el índice vectorial. Requiere `GROW_KB_SOURCE_PATH` apuntando a un directorio que contenga las subcarpetas `es/` y `en/`, además de `OPENAI_API_KEY` y `DATABASE_URL`.

Ejemplo desde la raíz del repositorio:

```bash
cd backend
GROW_KB_SOURCE_PATH=../.internal/base_conocimientos npm run seed:kb
```

El seeder es **idempotente**: cada fragmento se identifica por `(idioma, archivo, seccion, content_hash)` (`content_hash` = md5 del texto, columna creada por la migración `AddKnowledgeChunkContentHash`). Ejecutarlo dos veces sobre el mismo corpus no duplica filas ni vuelve a llamar a la API de embeddings para lo que ya está indexado. Opciones (se pasan tras `--`):

- `--dry-run`: muestra qué se añadiría y qué se eliminaría; no escribe nada y no necesita `OPENAI_API_KEY`.
- `--prune`: elimina los fragmentos indexados que ya no están en el corpus (solo de los idiomas presentes en el corpus; se niega a actuar si el corpus no produce ningún fragmento).
- `--confirm-remote`: el seeder imprime la base de datos de destino (`host:puerto/base`, sin credenciales) y **se niega a escribir en una base que no sea local** salvo que se pase este flag. Hacer una copia de seguridad antes de usarlo.

```bash
cd backend
DATABASE_URL=postgresql://... GROW_KB_SOURCE_PATH=../.internal/base_conocimientos npm run seed:kb -- --dry-run
```

La escritura (altas y `--prune`) se hace en una sola transacción. La indexación del corpus real en producción es una decisión del propietario y no se ejecuta como parte del despliegue.

Si la búsqueda en `knowledge_chunks` falla (tabla ausente u otro error), el chat sigue respondiendo sin contexto RAG, pero se registra un log de nivel `error` y se envía un evento a Sentry (sin el texto del mensaje del usuario).

## Variables de entorno

- `GROW_PROMPTS_PATH`: ruta de los prompts de sistema runtime. En Docker normalmente `/app/base_conocimientos`.
- `GROW_KB_SOURCE_PATH`: ruta local del corpus fuente, leída únicamente por el script manual `seed:kb`.

No usar una variable única para ambas rutas. Tampoco añadir un bind mount de `.internal/base_conocimientos` al servicio backend por defecto.
