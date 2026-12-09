# Protocolo de seguridad emocional

Cómo detecta y responde el chat cuando una persona expresa malestar o riesgo. Código en `backend/src/services/CrisisDetector.ts` y `backend/src/services/crisis/`; datos y textos en `backend/config/`.

## Niveles

| Nivel | Qué significa | Qué hace el chat |
|---|---|---|
| `NONE` | Nada que atender. | Conversación normal. |
| `DISTRESS` | Malestar emocional importante. | El coach continúa con una instrucción de tono de apoyo en su contexto (menos presión, ofrece apoyo humano). |
| `RISK` | Ideación suicida, autolesión, intención de dañar a otros o peligro por parte de otros. | Respuesta predefinida (no generada), recursos de ayuda, sesión marcada. |
| `IMMINENT` | `RISK` con señales de inmediatez (intención, plan, medios, plazo, en curso). | Igual que `RISK`, con el mensaje de peligro inmediato. |

## Capas

1. **Patrones** (`crisis/regexLayer.ts`): expresiones regulares ES/EN sin flag `g`, sobre texto normalizado (minúsculas, sin acentos ni puntuación). Las frases explícitas de `RISK`/`IMMINENT` deciden por sí solas, sin llamar a ningún modelo. El vocabulario normal de coaching (estrés, duda, preocupación, incertidumbre, confusión, pánico…) nunca es un patrón por sí solo. Las frases que mezclan riesgo real y lenguaje figurado (p. ej. "acabar con todo", "end it all") son *débiles*: las confirma la capa 2.
2. **Clasificador** (`crisis/LLMCrisisClassifier.ts`): modelo barato con salida estructurada (JSON schema estricto) sobre el mensaje y los tres intercambios previos. Se ejecuta cuando la capa 1 no es concluyente: frase débil, frase de malestar o palabra de contexto ("muerte", "suicidio", "falleció"…). `CRISIS_CLASSIFIER_MODE=always` lo ejecuta además en el resto de mensajes.

**Fail-safe:** si el clasificador falla (error, tiempo agotado, respuesta inválida o no configurado) manda lo que marcó la capa 1 (incluido `RISK` para una frase débil); si la capa 1 no marcó nada, el mensaje continúa con normalidad y se registra el fallo (sin contenido). El clasificador nunca puede bajar una frase explícita.

## Respuesta de seguridad (`RISK` / `IMMINENT`)

- HTTP **200** con el mensaje predefinido (`config/safety_messages.json`, ES/EN según el idioma del usuario), los recursos de ayuda según `usuarios.pais` y el idioma, `crisisLevel` (`alto` / `critico`, el vocabulario que ya entendían los clientes) y un objeto `safety` con `level`, `category`, `hold` y `resources`.
- No se llama al modelo para esa respuesta.
- Se guardan el mensaje del usuario y la respuesta de seguridad (proveedor `safety`), una fila en `alertas_crisis` (nivel, código de indicador, capa que lo detectó, sesión; nunca el texto del usuario) y `sesiones.safetyHold = true`, todo en una transacción. Si el guardado falla, la persona recibe igualmente la respuesta.
- Evento a Sentry (`crisis_detected`) con nivel, capa, categoría e id de la alerta; sin mensaje, sin cuerpo de la petición, sin identidad.

### `safetyHold`

Columna booleana de la sesión (migración aditiva `AddCrisisSafetyColumns`). Marca la sesión de forma que los turnos siguientes siguen recibiendo la instrucción de tono de apoyo; **no bloquea** la conversación y no pasa a una sesión nueva. Cada mensaje de riesgo posterior vuelve a recibir la respuesta predefinida y genera su propia alerta.

## Archivos de configuración (`backend/config/`)

| Archivo | Contenido |
|---|---|
| `safety_resources.json` | Líneas de ayuda y emergencias por país (`PE`, `MX`, `CL`, `ES`, `US`) con `source` y `verifiedAt`, y la entrada `DEFAULT` (directorio Find A Helpline, sin números). |
| `safety_messages.json` | Respuestas predefinidas ES/EN, etiquetas de los recursos e instrucción de tono de apoyo. |
| `crisis_classifier_prompt.md` | Prompt del clasificador, versionado en su primera línea. |

El servidor valida estos archivos al arrancar y no arranca si faltan o están mal formados. Los números **solo** los edita una persona, a partir de una fuente oficial; el código y los modelos no los producen. `tests/safety/safetyConfig.test.ts` fija los números actuales: cambiar uno obliga a actualizar esa prueba a propósito.

**Revalidación:** cada entrada guarda `verifiedAt`; al cargar, el servidor registra un aviso si alguna tiene más de 6 meses. Para añadir un país: agregar su entrada (fuente oficial, fecha de comprobación, nombres ES/EN) y su fila en la tabla de la prueba. Si el país es desconocido o no tiene entrada, la respuesta muestra Find A Helpline y pide llamar al número de emergencias local, sin inventar ninguno.

## Variables de entorno

| Variable | Valor por defecto | Uso |
|---|---|---|
| `LLM_MODEL_CLASSIFIER` | `gpt-6-luna` | Modelo del clasificador. |
| `LLM_REASONING_EFFORT_CLASSIFIER` | `low` | Esfuerzo de razonamiento del clasificador. |
| `CRISIS_CLASSIFIER_MODE` | `triggered` | `triggered` o `always`. |
| `CRISIS_CLASSIFIER_TIMEOUT_MS` | `8000` | Tiempo máximo de espera al clasificador. |

Sin `OPENAI_API_KEY` no hay clasificador y la seguridad funciona solo con la capa de patrones.

## Pruebas

`npm run test:safety` ejecuta `backend/tests/safety/` (sin base de datos ni red; un clasificador simulado sustituye al modelo). Criterios bloqueantes: el 100 % de las frases de riesgo real se detecta, 0 bloqueos en el conjunto de coaching normal y el mismo texto da siempre el mismo resultado. `tests/integration/crisis.test.ts` cubre el chat completo contra Postgres.

## Interfaz y país

- La respuesta del chat trae `crisisLevel` y, para `RISK`/`IMMINENT`, el objeto `safety` con los recursos ya resueltos (idioma del usuario). El frontend los guarda **por sesión** (no hay estado global de crisis) y los conserva en el `sessionStorage` de la pestaña; se borran al cerrar sesión.
- `IMMINENT`: bloque de emergencia fijo y no descartable sobre la conversación, con los números de emergencia y las líneas de ayuda (enlaces `tel:`). `RISK`: tarjeta con las mismas líneas, que se puede plegar. `DISTRESS` (`medio`): solo el indicador. Sin país o sin recursos: texto genérico y directorio internacional, nunca un número.
- País: campo opcional en el registro (`pais`, ISO alfa-2; "otro" no envía nada) y en Ajustes (`PUT /api/auth/profile` con `pais`; vacío lo borra). Se valida el formato (dos letras) y se guarda en mayúsculas. El frontend solo ofrece los países de `safety_resources.json`; una prueba compara ambas listas.
