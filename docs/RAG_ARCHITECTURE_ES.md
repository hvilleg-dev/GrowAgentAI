# Arquitectura RAG de GrowAgentAI

## Separación de responsabilidades

GrowAgentAI distingue tres elementos que no deben confundirse:

1. **Corpus fuente/referencial**: `.internal/base_conocimientos/{es,en}`. Contiene los documentos de coaching usados para conocer el dominio del sistema y como entrada de una eventual ingestión manual. No se monta como volumen en el backend y se excluye del contexto de build Docker mediante `.dockerignore`.
2. **Prompts de sistema runtime**: `backend/base_conocimientos/system_prompt_es.md` y `system_prompt_en.md`. Son instrucciones base pequeñas que `getSystemPrompt()` carga desde el filesystem de la aplicación (con fallback a prompts embebidos). No representan el índice vectorial.
3. **Índice RAG runtime**: tabla `knowledge_chunks` en PostgreSQL con extensión/tipo `vector` de pgvector. Aquí se almacenan los fragmentos y sus embeddings, y desde aquí se recupera el conocimiento durante las conversaciones. La tabla la crea la migración `AddKnowledgeChunks` (vacía); `seed:kb` solo la rellena y falla con un mensaje claro si la tabla no existe. Si la tabla está vacía, la búsqueda devuelve cero fragmentos y el coach responde sin contexto de conocimiento.

## Flujo de consulta en ejecución

1. `ChatController` recibe el mensaje del usuario. Si la persona está en malestar (`DISTRESS`) o la sesión tiene `safetyHold`, **no se consulta el corpus** (contiene preguntas de indagación que no corresponden a un turno de acompañamiento), y tampoco si `RAG_ENABLED` está apagado.
2. Construye la consulta con `buildRagQuery`: el mensaje, la meta de la sesión (hasta 200 caracteres) y el paso del proceso (por ejemplo «Paso del coaching: explorar»), con un máximo de 2000 caracteres.
3. `knowledgeSearch.ts` genera el embedding de la consulta con `text-embedding-3-small`. La caché de embeddings usa como clave el hash del texto completo y el modelo, y está acotada a 256 entradas (LRU).
4. Ejecuta una consulta contra `knowledge_chunks`, filtra por idioma y por la condición de fe (paso 4 bis), ordena por distancia coseno con el operador pgvector `<=>`, lee los candidatos más cercanos (hasta 4 veces `RAG_TOP_K`, máximo 32) y **elige** los que se muestran (paso 4 ter). Si ninguno cumple, no se añade nada al prompt.
4 ter. **Selección por tipo** (`selectChunks`). El tipo de cada fragmento se deduce del nombre de su archivo (`config/ragKinds.ts`): `<número>_metodo_…` (método de los cinco pasos), `<número>_patrones_…` (patrones de conversación), `<número>_alertas_…` (salvaguardas) y cualquier otro nombre es un tema o una situación de conversación. Reglas: cada tipo tiene su umbral (`RAG_MIN_SIMILARITY` 0,30 para método y patrones, `RAG_ALERT_MIN_SIMILARITY` 0,25 para alertas, `RAG_TOPIC_MIN_SIMILARITY` 0,35 para temas); **como máximo una alerta, y va primera**; **como máximo un fragmento de método, y solo del paso actual** (o uno que no pertenece a un paso concreto: su sección no empieza por «Enfocar:», «Explorar:»…), para que el método no ocupe todos los huecos; como máximo `RAG_MAX_PER_FILE` (2) del mismo archivo; **no se repite ningún fragmento mostrado en los últimos 6 turnos del coach** (se leen de `mensajes.ragChunks`); nunca más de `RAG_TOP_K` (4). Los tres umbrales son valores iniciales a calibrar con el corpus real.
4 bis. **Condición de fe.** Los fragmentos de los archivos con nombre `<número>_fe_…` (fe explícita) solo se recuperan si la persona ha hablado de fe, religión o espiritualidad en alguno de sus últimos 6 mensajes (`config/faithGate.ts`). El coach no abre ese tema ni da por hecho que la persona cree o no cree; el material neutral de sentido y propósito está siempre disponible. La condición se aplica en la consulta SQL, antes del límite, de modo que los huecos los ocupan otros fragmentos. Las palabras que abren la condición son deliberadamente específicas («creencia» no la abre: es también un término de coaching).
5. `formatKnowledgeContext` incorpora al contexto el texto de cada fragmento, **hasta `RAG_CHUNK_MAX_CHARS` caracteres (800)**, numerado, con una etiqueta del tipo (`[MÉTODO]`, `[PATRÓN]`, `[ALERTA: manda sobre lo demás]`, `[TEMA]`) y **sin nombre de archivo ni título de sección**, con la indicación de usarlo solo como inspiración: sin citarlo ni copiarlo, con una pregunta como máximo y manteniendo las reglas del coach.
6. La respuesta del coach guarda en `mensajes.ragChunks` qué fragmentos se mostraron al modelo (id, archivo, sección y similitud; nunca texto de la persona), para poder investigar una respuesta rara. Ese campo no se envía al cliente en el historial.

El umbral de 0,30 es un valor inicial: hay que calibrarlo con el corpus real (consultas de ejemplo y sus similitudes) antes de darlo por bueno.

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

- `RAG_ENABLED` (por defecto `true`): `false`, `0`, `off` o `no` apagan la recuperación; el chat sigue funcionando sin fragmentos. Sirve de interruptor sin tocar el código (basta reiniciar).
- `RAG_TOP_K` (4, de 1 a 8): cuántos fragmentos se recuperan por turno.
- `RAG_MIN_SIMILARITY` (0,30, de 0 a 1): similitud coseno mínima para usar un fragmento.
- `RAG_CHUNK_MAX_CHARS` (800, de 200 a 2000): cuánto de cada fragmento ve el modelo.
- `RAG_ALERT_MIN_SIMILARITY` (0,25) y `RAG_TOPIC_MIN_SIMILARITY` (0,35), de 0 a 1: umbrales de las alertas y de los temas.
- `RAG_MAX_PER_FILE` (2, de 1 a 8): máximo de fragmentos de un mismo archivo por turno.
- Un valor inválido o fuera de rango se ignora y se usa el valor por defecto.

- `GROW_PROMPTS_PATH`: ruta de los prompts de sistema runtime. En Docker normalmente `/app/base_conocimientos`.
- `GROW_KB_SOURCE_PATH`: ruta local del corpus fuente, leída únicamente por el script manual `seed:kb`.

No usar una variable única para ambas rutas. Tampoco añadir un bind mount de `.internal/base_conocimientos` al servicio backend por defecto.
