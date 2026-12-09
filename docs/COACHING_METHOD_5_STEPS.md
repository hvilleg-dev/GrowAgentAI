# GrowAgentAI — Five-step coaching method

## Product decision

The user-facing journey is **Focus → Explore → Choose → Act → Review**. It is a product adaptation based on the GROW framework and the existing private coaching knowledge base. It is not described as an official five-step version of GROW.

| User-facing step | What it does | Existing content integrated |
|---|---|---|
| Focus | Build rapport, review prior commitments, choose the outcome for today | Connect + Goal; lightweight SMART clarification |
| Explore | Understand reality, resources, obstacles, and new perspectives | Reality + Expand/Awareness |
| Choose | Generate and evaluate options; choose a direction | Options |
| Act | Create a specific, dated commitment and plan for obstacles | Will + Concrete + Action Plan; SMART/MARTE and WOOP tools |
| Review | Review progress, learning, and next steps; close the session | Milestones + Reflection + Closure |

## Conversation rules

- Ask one main question at a time.
- Do not force all five steps into a short check-in.
- Review previous commitments at the beginning of a follow-up session.
- Revisit earlier steps when new information changes the goal or understanding.
- Preserve user autonomy. Suggestions and information must not be presented as decisions made on the user's behalf.
- Do not equate message volume, time in the app, or self-reported confidence with verified goal progress.
- Separate coaching from therapy, diagnosis, medical advice, legal advice, and investment advice.

## Technical compatibility

The database enum retains the existing values (`GOAL`, `REALITY`, `OPTIONS`, `WILL`, `ACTION_PLAN`, `REFLECTION`, `WRAP_UP`) to avoid a destructive migration. The backend maps them to five public phases:

- `GOAL` → `FOCUS`
- `REALITY` → `EXPLORE`
- `OPTIONS` → `OPTIONS`
- `WILL` / `ACTION_PLAN` → `ACTION`
- `REFLECTION` / `WRAP_UP` → `REVIEW`

The assistant may return a private `<GROW_STATE>` metadata block. The backend strips it before saving or displaying the coach message and persists the phase using an existing enum value. If a provider omits or malforms the marker, the previous phase is retained.

## Scope and known limitations

This release tracks the current conversational phase. It does not yet provide a complete longitudinal behavior-change measurement system, goal milestone ledger, or verified outcome engine. Those require dedicated goal-milestone and action-event persistence, user confirmation, and historical snapshots; see `PROGRESS_ENGINE_SPEC.md`.
