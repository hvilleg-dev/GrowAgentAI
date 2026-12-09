# GrowAgentAI — Progress engine specification

## Current audit finding

The current schema stores goals (`goal`, `reality`, `options`, `will`, `status`) and sessions/messages. This supports basic context and session history, but it is not enough to claim measured behavioral progress. There is no complete goal-milestone ledger, action completion history, baseline/periodic assessment model, or immutable progress snapshot in the current entities.

## Recommended next data model

| Entity | Purpose | Key fields |
|---|---|---|
| `goal_milestones` | Break a goal into verifiable milestones | `id`, `goalId`, `title`, `description`, `weight`, `dueAt`, `status`, `completedAt` |
| `commitments` | Store actions chosen during coaching | `id`, `goalId`, `sessionId`, `description`, `dueAt`, `completionCriteria`, `status` |
| `action_events` | Preserve what happened to each commitment | `id`, `commitmentId`, `eventType`, `notes`, `occurredAt`, `evidenceType` |
| `goal_assessments` | Store user-reported baseline and check-ins | `id`, `goalId`, `dimension`, `score`, `scaleMin`, `scaleMax`, `recordedAt`, `source` |
| `progress_snapshots` | Preserve historical summaries | `id`, `goalId`, `completionPercent`, `completedMilestones`, `totalMilestones`, `snapshotAt`, `calculationVersion` |
| `session_insights` | Store user-confirmed learnings | `id`, `sessionId`, `insight`, `confirmedByUser`, `createdAt` |

## Measurement rules

1. Calculate completion percentage from milestone weights, not message count or model sentiment.
2. Default to equal milestone weights; allow explicit weights only when the user or program defines them and validate that totals are normalized.
3. Mark a commitment complete only after explicit user confirmation or an explicitly supported evidence workflow.
4. Keep self-reported measures separate from externally verifiable outcomes.
5. Store assessment scale, question, timestamp, and source so scores remain interpretable over time.
6. Never infer a psychological trait or diagnosis from conversation text.
7. Preserve historical snapshots; do not silently rewrite old progress after a goal changes.
8. Give the user edit, correction, export, and deletion controls.

## Suggested dashboard

- Active goal and next milestone.
- Five-step current coaching phase (session progress, not goal completion).
- Commitments due and completed.
- Goal milestone completion percentage with a visible calculation method.
- User-reported assessment trends, clearly labeled as self-reported.
- Session learnings confirmed by the user.
- Cycle summary and next review date.

## Acceptance criteria for a future implementation

- A goal can be created with only a title/description and a desired outcome.
- The coach can propose a commitment, but it is not saved as accepted until the user confirms it.
- Users can mark a commitment complete, partial, skipped, or rescheduled and add a note.
- Milestone percentage is deterministic and reproducible from persisted milestone weights/statuses.
- Progress snapshots can be reconstructed and compared across dates.
- UI labels self-reported, recorded, and verified information distinctly.
- API tests cover ownership, validation, duplicate events, and deletion/export behavior.
