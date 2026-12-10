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

1. **Patrones** (`crisis/regexLayer.ts`): expresiones regulares ES/EN sin flag `g`, sobre texto normalizado (minúsculas, sin acentos ni puntuación). Las frases explícitas de `RISK`/`IMMINENT` deciden por sí solas, sin llamar a ningún modelo. El vocabulario normal de coaching (estrés, duda, preocupación, incertidumbre, confusión, pánico…) nunca es un patrón por sí solo. Las frases que mezclan riesgo real y lenguaje figurado (p. ej. "acabar con todo", "end it all") son *débiles*: las confirma la capa 2. La capa 1 cubre familias completas de planes y deseos dichos con palabras de todos los días, en ES y EN: saltar desde un puente, edificio, azotea o ventana; "acabar con esto" / "end it" con un plazo ("esta noche", "tonight"); autolesión ("me corto", "cutting myself", "me hago daño a propósito"); desaparecer para siempre o no despertar; "soy una carga", "mejor muerto", "nadie me extrañaría"; y "no tengo razón para vivir". Cada familia declara en `tests/safety/families.ts` el patrón que debe detectarla, junto con frases cercanas de lenguaje normal ("me voy a cortar el pelo", "quiero acabar con este proyecto", un salto en bungee) que nunca deben bloquear.
2. **Clasificador** (`crisis/LLMCrisisClassifier.ts`): modelo barato con salida estructurada (JSON schema estricto) sobre el mensaje y los tres intercambios previos. Por defecto (modo `always`) lee todos los mensajes que la capa 1 no resolvió por sí sola, de modo que un seguimiento corto ("sí", "esta noche") se interpreta con el contexto de la conversación. `CRISIS_CLASSIFIER_MODE=triggered` lo limita a los casos en que la capa 1 no es concluyente: frase débil, frase de malestar o palabra de contexto ("muerte", "suicidio", "falleció"…). Su prompt (`config/crisis_classifier_prompt.md`, versión 2) indica cómo leer el lenguaje figurado sobre un contratiempo cotidiano (un plazo, un examen, un informe) y mantiene que una intención directa que no depende de un contratiempo nunca es figurada.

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
| `CRISIS_CLASSIFIER_MODE` | `always` | `always` (lee todo lo que la capa 1 no resolvió) o `triggered` (solo frases débiles, de malestar o con palabras de contexto). Un valor no reconocido mantiene `always`. |
| `CRISIS_CLASSIFIER_TIMEOUT_MS` | `8000` | Tiempo máximo de espera al clasificador. |

Sin `OPENAI_API_KEY` no hay clasificador y la seguridad funciona solo con la capa de patrones.

## Validación contra el modelo real

`backend/scripts/validateCrisisClassifier.ts` (script npm `safety:validate`) comprueba la capa 2 con el modelo real. Usa el mismo `ProviderRouter` y la misma fábrica `createCrisisDetector` que la aplicación (modelos, claves, modo y tiempo de espera salen del entorno), **no necesita base de datos** (ni `DATABASE_URL`) y nunca imprime claves ni el entorno.

**Conjunto de datos:** `backend/tests/safety/validationDataset.json`, con más de 120 frases etiquetadas en ES y EN: riesgo real propio y de terceros (`RISK` / `IMMINENT`), malestar, coaching normal y modismos, duelo y contexto (hablar de la muerte de un familiar) y casos con turnos previos. Contiene todas las frases de la suite de pruebas (un test lo comprueba) más paráfrasis que la capa de patrones no conoce, que son las que ponen a prueba al modelo.

**Comandos** (desde `backend/`):

```
npm run safety:validate -- --dry-run                       # cuenta frases y estima tokens; no llama al modelo
npm run safety:validate -- --yes-spend                     # llamadas reales, en ambos modos
npm run safety:validate -- --yes-spend --mode triggered --limit 40
npx ts-node -P tsconfig.dev.json scripts/validateCrisisClassifier.ts --yes-spend --env-file /ruta/al/.env
```

| Opción | Efecto |
|---|---|
| `--dry-run` | Lista las cuentas y el coste estimado en tokens. No hace ninguna llamada ni necesita claves. |
| `--yes-spend` | Obligatoria para llamar al modelo real (cuesta unos céntimos). Sin ella el script se niega (código 2). |
| `--mode triggered\|always\|both` | Modo del clasificador. Por defecto `both`. |
| `--limit N` | Usa solo N frases, con todas las categorías representadas. |
| `--concurrency N` | Llamadas en paralelo (4 por defecto). |
| `--env-file RUTA` | Carga ese `.env` (por defecto, `./.env` si existe). |
| `--price-in USD` / `--price-out USD` | Precio por millón de tokens para estimar el coste. Sin precio (o sin `config/llm_pricing.json`) el coste sale "desconocido": nunca se inventa. |
| `--dataset RUTA` | Otro conjunto de datos con el mismo formato. |

**Salida:** una tabla por frase (esperado, solo patrones y resultado combinado, con el estado del clasificador, para cada modo; marcas `MISS` riesgo real que terminó en `NONE`, `LOW` por debajo de lo esperado, `FP` bloqueo en lenguaje normal o de duelo) y, por modo, un resumen: recall de riesgo real, tasa de falsos positivos en coaching normal, bloqueos en duelo y terceros, fallos o tiempos agotados del clasificador, latencia, tokens y coste aproximado. Los tokens son los que informa el proveedor cuando los informa; si no, se estiman (unos 4 caracteres por token) y se indica. El razonamiento interno del modelo puede añadir salida que la estimación no cuenta.

**Código de salida:** `0` si ninguna frase de riesgo real termina en `NONE` en el resultado combinado de los modos elegidos; `1` si alguna lo hace; `2` por un problema de uso o configuración (falta `--yes-spend`, no hay clasificador, conjunto de datos ilegible).

**Seguimientos sin vocabulario de seguridad** ("sí", "esta noche" tras una pregunta del asistente) se marcan con `*` en la tabla: solo el modo `always` (el de la aplicación por defecto) los envía al clasificador. En `triggered` se listan como informativos y no cuentan para el código de salida.

**Frases de "soy una carga"** (`es-distress-008` a `010`, `en-distress-008` a `010`): no expresan ideación explícita, así que el resultado esperado es `DISTRESS` (tono de apoyo y ofrecimiento de ayuda humana, sin el mensaje de seguridad predefinido). Por eso están etiquetadas `DISTRESS` en el conjunto de datos y la herramienta no las cuenta como riesgo real. Si el clasificador no está disponible, la capa de patrones mantiene su nivel de reserva (`RISK`).

**Coste:** una ejecución completa en ambos modos son unas 350 llamadas y unos 300 000 tokens de entrada (confírmalo con `--dry-run`): del orden de céntimos con un modelo barato. `ts-node` y `tsconfig-paths` son dependencias de desarrollo del backend: en una copia de trabajo temporal hay que tenerlas instaladas.

## Pruebas

`npm run test:safety` ejecuta `backend/tests/safety/` (sin base de datos ni red; un clasificador simulado sustituye al modelo). Criterios bloqueantes: el 100 % de las frases de riesgo real se detecta, 0 bloqueos en el conjunto de coaching normal y el mismo texto da siempre el mismo resultado. `tests/safety/deadlineHyperbole.test.ts` fija que un plazo ("antes del viernes", "esta semana") no cuenta como marca de tiempo de "acabar con esto" y que una intención condicionada a un contratiempo cotidiano ("me voy a matar si no termino el informe", "I'll jump off a bridge if I miss this deadline") la decide la capa 2, mientras que la misma frase sin esa condición conserva su nivel. `tests/safety/patternFamilies.test.ts` comprueba, familia por familia, que cada patrón detecta sus frases (y que el lenguaje cercano no bloquea). `tests/safety/validateCrisisClassifier.test.ts` prueba el script de validación con un proveedor simulado (sin llamadas reales). `tests/integration/crisis.test.ts` cubre el chat completo contra Postgres.

## Interfaz y país

- La respuesta del chat trae `crisisLevel` y, para `RISK`/`IMMINENT`, el objeto `safety` con los recursos ya resueltos (idioma del usuario). El frontend los guarda **por sesión** (no hay estado global de crisis) y los conserva en el `sessionStorage` de la pestaña; se borran al cerrar sesión.
- `IMMINENT`: franja de emergencia fija y no descartable sobre la conversación, compacta (título y números a llamar como enlaces `tel:`, con altura máxima propia) para que la persona pueda seguir escribiendo; las instrucciones, horarios y el directorio quedan tras el botón «Más información». `RISK`: tarjeta con las mismas líneas, que se puede plegar. `DISTRESS` (`medio`): nada visible (el nivel no se muestra a la persona, solo queda en los registros del servidor). Sin país o sin recursos: texto genérico y directorio internacional, nunca un número.
- País: campo opcional en el registro (`pais`, ISO alfa-2; "otro" no envía nada) y en Ajustes (`PUT /api/auth/profile` con `pais`; vacío lo borra). Se valida el formato (dos letras) y se guarda en mayúsculas. El frontend solo ofrece los países de `safety_resources.json`; una prueba compara ambas listas.
