# Auditoría y cambios GrowAgentAI — diciembre de 2026

## Alcance de la revisión

Se revisó el código fuente del ZIP entregado, la base privada `.internal/base_conocimientos`, los prompts ES/EN, entidades y controladores de sesiones/metas, componentes React, Dockerfiles y Compose. El directorio `.git` incluido apunta a `main` en `60e7bb7`. Las diferencias iniciales de los archivos rastreados eran únicamente de finales de línea; se normalizó el árbol de trabajo desde el commit para conservar cambios funcionales limpios antes de editar.

El árbol `GrowAgentAI/` anidado contiene documentación antigua duplicada y no se utiliza como código fuente activo. Se dejó intacto.

## Hallazgos

| Área | Hallazgo | Estado |
|---|---|---|
| Método | Prompt privado describía siete etiquetas; código mantenía cuatro etapas GROW más tres auxiliares. | Corregido a cinco fases visibles |
| Estado de sesión | El backend no actualizaba de forma fiable la fase durante el chat. | Se añadió marcador privado parseado y persistencia en enum existente |
| Formulario | Crear una meta exigía realidad antes de que el coach la explorase. | Simplificado a descripción + resultado deseado |
| RAG / base de conocimiento | La recuperación en runtime consulta `knowledge_chunks` en PostgreSQL mediante pgvector. `.internal/base_conocimientos` es corpus de referencia/entrada para ingestión manual, no un volumen runtime. | Separación documentada entre corpus de ingestión, prompts de sistema y almacenamiento vectorial |
| Docker | Las imágenes no copiaban prompts runtime ni base de conocimiento. | Se copian prompts mínimos rastreados (`GROW_PROMPTS_PATH`); la base privada solo se lee en la ingestión manual (`GROW_KB_SOURCE_PATH`) |
| Progreso | No existe ledger completo de hitos/compromisos/eventos/snapshots. | Especificado como siguiente fase, no presentado como implementado |
| Metodología | SMART/MARTE, WOOP y ejercicios existentes podían parecer etapas adicionales. | Reubicados como herramientas internas dentro de los cinco pasos |

## Archivos principales modificados

- `backend/src/types/coaching.ts`
- `backend/src/services/CoachingStateParser.ts`
- `backend/src/controllers/ChatController.ts`
- `backend/src/controllers/GoalController.ts`
- `backend/src/utils/knowledgeBase.ts` (carga solo prompts de sistema del bundle runtime)
- `backend/src/scripts/seedKnowledgeBase.ts` (ingestión manual mediante `GROW_KB_SOURCE_PATH`)
- `backend/src/constants/system-prompts.ts`
- `backend/base_conocimientos/system_prompt_es.md`
- `backend/base_conocimientos/system_prompt_en.md`
- `frontend/packages/web/src/components/goals/GoalForm.tsx`
- `frontend/packages/web/src/pages/GoalsPage.tsx`
- `frontend/packages/web/src/pages/ChatPage.tsx`
- `frontend/packages/web/src/hooks/useChat.ts`
- `frontend/packages/web/src/store/slices/sessionsSlice.ts`
- `frontend/packages/web/src/utils/coachingPhase.ts`
- `frontend/packages/web/src/locales/es/translation.json`
- `frontend/packages/web/src/locales/en/translation.json`
- Dockerfiles, Compose y documentación asociada.

## Funcionalidades que todavía no están implementadas

El sistema no dispone aún de un ledger completo de hitos, compromisos, eventos de acción ni snapshots históricos. El dashboard actual muestra el objetivo y sus campos GROW, pero no debe presentarse como una analítica conductual o un porcentaje verificable de avance. La propuesta está separada en `docs/PROGRESS_ENGINE_SPEC.md`.

## Compatibilidad

No se cambiaron los valores del enum PostgreSQL de `etapaActual`; los cinco pasos se mapean a valores existentes. Por ello, no se requiere una migración de enum para esta simplificación.

La creación de metas sigue aceptando los campos antiguos `reality`, `options` y `will`, pero ya no los exige; cuando no se proporcionan, se guardan valores vacíos compatibles con el esquema actual.

## Validación pendiente

El ZIP no incluye `node_modules`; por tanto, no se ejecutaron compilación TypeScript, Jest, Vitest, E2E ni build Docker en este entorno. Deben ejecutarse localmente antes del despliegue. Además, el marcador privado depende de que el proveedor de IA siga las instrucciones; cuando falta o es inválido, se conserva la fase anterior sin romper el mensaje.
