# Compliance Status and What Would Be Required

An honest description of where GrowAgentAI stands on data protection and compliance, what data it stores and where
that data goes, and what an operator would need to put in place before serving users in regulated jurisdictions.

> **GrowAgentAI is not certified, audited or declared compliant** with GDPR, UK GDPR, CCPA/CPRA, HIPAA, SOC 2,
> ISO 27001 or any other regulation or standard. This page is a technical status report derived from the code, not
> legal advice. Any certifications listed as "planned" in [SECURITY.md](../SECURITY.md) are intentions, not status.
> Anyone who runs GrowAgentAI for other people is responsible for their own compliance; take qualified legal advice.

## Status at a glance

| Regulation / standard | Status | Notes |
|---|---|---|
| GDPR / UK GDPR | **Not compliant yet** | Personal-data export and account deletion exist (`GET /api/auth/export`, `DELETE /api/auth/account`); no consent flow for the legal bases, no processing documentation. |
| CCPA / CPRA | **Not compliant yet** | Same gaps; no mechanism to receive and fulfil consumer requests. |
| HIPAA | **Not assessed** | No HIPAA-specific controls and no business-associate arrangements. Coaching conversations are free text and users can type anything, including health information. |
| SOC 2, ISO 27001 | **Not certified** | No audit has been done. |
| OWASP Top 10 | Partially addressed | See [Security notes](09_SECURITY.md) and [SECURITY.md](../SECURITY.md). |

## What data is stored

Derived from the entities in `backend/src/database/entities/` (PostgreSQL, TypeORM). Table names are in Spanish.

| Table | What it holds | Notes |
|---|---|---|
| `usuarios` | Name, email, scrypt password hash, age (declared, required at registration), when a person of 16 or 17 stated that their parents or guardians authorize the use (`consentimientoParentalEn`), gender, occupation and coaching style, language and theme preferences, an active flag, whether two-factor authentication is on and its setup data, creation and update timestamps | The table also has `avatar` and `telefonoCoach` columns; no current route fills them. The API cannot change a user's name or email after registration. |
| `sesiones` | Owner, linked goal, current stage, the session objective, status and timestamps, a 45-minute expiry, pause information, and a client-generated device id | Columns for reality, options, will, summary, reflection and action plan exist; the current code only fills the objective. |
| `mensajes` | **The full text of every user message and every coach reply**, the stage, the provider name, and estimated token counts and cost | This is the most sensitive table. The cost and token figures are rough estimates, not provider invoices. |
| `goals` | Goal, description, reality, options, will and status, per user | Free text written by the user. |
| `knowledge_chunks` | The coaching knowledge base (text and embeddings), loaded manually with `npm run seed:kb` | Not user data. |
| `alertas_crisis`, `incrustaciones`, `costes_por_proveedor`, `configuraciones_sistema` | Defined in the schema (crisis alerts, message embeddings, cost per provider, system settings) | The current code does not write to the first three; none of the four is a source of user data today. |

**In the browser.** The web client stores in `localStorage`: the session token, a copy of the user's profile object, a
temporary token during two-factor login, the theme, the language, a random device id and the current session id. Its
source does not set cookies and loads no analytics or advertising scripts. (Sentry, if configured, is described below.)

**In logs.** The backend writes application logs (`logs/`), and the reverse proxy and hosting providers keep their own
logs, which are outside this repository. See [Security notes](09_SECURITY.md#logging-and-monitoring).

**Retention and deletion.**

- There is **no retention schedule and no automatic deletion**. Sessions stop accepting messages after their 45-minute
  window, but the rows and messages remain.
- A signed-in user can delete **their own goals** (`DELETE /api/goals/:goalId`) and **their own closed sessions**
  (`DELETE /api/sessions/:sesionId`, which also deletes the session's messages and crisis alerts in one transaction; the AI cost rows, which hold tokens, model and cost but no text, are kept without the link to the session).
- A signed-in user can **delete their account** (`DELETE /api/auth/account`). The foreign keys do not cascade everywhere, so the endpoint deletes the dependent rows in order inside one transaction; the AI cost rows are kept without the link to the session.
- Backups and snapshots are taken outside the application (the deployment runbook asks for a Neon snapshot before
  migrations); how long they are kept is up to the operator and the database provider.

## Where the data goes

| Recipient | What it receives | When |
|---|---|---|
| **OpenAI** (chat) | The system prompt; the user's **name, age, gender, occupation, preferred coaching style and language**; the current stage and session objective; the text fields of the linked goal; up to the **20 previous messages** of the session; the new message; up to 3 knowledge-base snippets | Every coaching message, when OpenAI is the provider. OpenAI is the primary provider and the automatic fallback (two different OpenAI models by default). |
| **OpenAI** (embeddings) | The text of the user's message (model `text-embedding-3-small`) to search the knowledge base | Every coaching message whenever `OPENAI_API_KEY` is set, whichever provider answers the chat. |
| **Anthropic (Claude)** | The same content as the chat call above | Only if `ANTHROPIC_API_KEY` **and** `ANTHROPIC_MODEL` are both set; it is added last in the fallback order, so it is used when the OpenAI attempts fail (or as the only provider if no OpenAI key is set). |
| **Neon** (production database) | Everything stored in the tables above | Production runs on Neon PostgreSQL with pgvector. Region and contractual terms are not documented here. |
| **Sentry** (optional) | Backend and web-client error reports and performance traces; the text of messages sent through the feedback form together with the user id. The SDK's default request data may include request details and the user's id and email. | Only when `SENTRY_DSN` (backend) or `VITE_SENTRY_DSN` (web) is set. |
| **Hosting** | Network traffic and server logs | Backend on an Oracle Cloud VM behind Caddy, web client on Vercel (see [`deploy/README.md`](../deploy/README.md)). |

Not documented or controlled by this repository: the providers' own data-retention and model-training settings, where
each provider processes the data, and any data-processing agreements with them. These depend on the accounts and
agreements of whoever operates the deployment.

## What is not implemented

- **Right of access / portability.** `GET /api/auth/export` returns everything the service keeps about the caller as a JSON file. It does not include the password hash or the 2FA secret.
- **Erasure.** `DELETE /api/auth/account` (password, plus the 2FA code when 2FA is on) erases the account and its data in one transaction. Backups taken outside the application are not touched. Requests from third parties (for example the parent of a minor) are handled by hand and are not an endpoint.
- **Rectification.** Profile fields can be changed (age, gender, occupation, coaching style, language, theme) and the
  password can be changed, but not the name or email.
- **Restriction of or objection to processing, opt-out of AI processing.** No mechanism. Coaching cannot work without
  the AI provider.
- **Consent.** No consent flow and no cookie banner (the app sets no cookies). The only consent record is the statement of a person of 16 or 17 that their parents or guardians authorize the use (see Age verification below).
- **Legal documents.** No privacy policy, terms of service or cookie policy exist in this repository.
- **Governance records.** No records of processing activities, data-processing agreement templates, impact
  assessments or breach-notification procedure.
- **Retention.** No retention schedule or deletion jobs.
- **Audit logging.** No record of who accessed or changed what.
- **Encryption at rest in the application.** Not implemented; it relies on the database host.
- **Age verification.** The minimum age is 16 and a person of 16 or 17 must state that their parents or guardians authorize the use; both are **self-declared**, enforced by the server at registration and when the age is changed, and the moment of the statement is stored. There is no verification of the age or of the parents' authorization.
- **Personal-data requests handling.** No process or contact point for them. The email addresses shown in the
  repository (for example `security@growagentai.com` in SECURITY.md) are placeholders.

## Safety limits to be aware of

- GrowAgentAI is a coaching tool. It is not therapy, diagnosis, medical or legal advice, and it is not an emergency
  service (the coaching method itself says to keep these apart, see
  [COACHING_METHOD_5_STEPS.md](COACHING_METHOD_5_STEPS.md)).
- **Crisis detection is keyword based.** Before a message is stored or sent to the AI provider it is matched against a
  fixed list of **Spanish** keywords (`backend/src/constants/coaching.ts`); in production no AI model is used for this
  check. A match makes the API reject the message with HTTP 403 and code `CRISIS_DETECTED_ERROR`. It does not contact
  anyone and does not record an alert. It is not a clinical assessment and cannot recognise every expression of distress.

## What an operator would need before serving users in regulated jurisdictions

A neutral starting checklist. None of it is done in this repository, it is not exhaustive and it is not legal advice.

- [ ] Work out your role (controller, processor or both), your lawful basis for each processing purpose and which laws
  apply to your users (for example EU/EEA/UK, California, health or education settings).
- [ ] Publish a privacy notice that describes the data in
  [What data is stored](#what-data-is-stored) and the recipients in [Where the data goes](#where-the-data-goes),
  and tell users that an AI model, operated by a third party, produces the coach's replies.
- [ ] Put data-processing terms in place with every provider that receives personal data (AI provider, database host,
  hosting, error monitoring), review their retention and training settings, and assess international transfers.
- [ ] Decide how you will handle individuals' requests (access/export, rectification, deletion, restriction,
  objection). Today this means manual database work or new code.
- [ ] Decide whether the free text users type can include sensitive categories of data (health, beliefs and so on) and
  what legal basis or consent that requires.
- [ ] Define retention periods for messages, goals, backups and logs, and implement deletion to match.
- [ ] Assess the risks of the processing (for example with a data-protection impact assessment where required).
- [ ] Define how you will detect and handle a personal-data breach, including who notifies whom and within what time.
  Note that there is no audit log today.
- [ ] Confirm with a lawyer that the age rule (minimum 16, self-declared parental authorization at 16 and 17) meets the law of each country you serve, and decide whether a stronger verification is needed.
- [ ] Define a protocol for users in distress for your locale (emergency resources, human escalation), since the
  built-in keyword check does not provide one.
- [ ] Review the security measures against your own requirements ([Security notes](09_SECURITY.md)) and consider an
  independent security test.
- [ ] Replace the placeholder contact addresses with ones that you monitor, and name a contact for privacy requests.

## Resources

Background reading, not endorsements or legal guidance:

- [GDPR text (EUR-Lex)](https://eur-lex.europa.eu/eli/reg/2016/679/oj)
- [California Consumer Privacy Act (California Attorney General)](https://oag.ca.gov/privacy/ccpa)
- [European Data Protection Board](https://edpb.europa.eu/)
- [IAPP resources](https://iapp.org/)

---

[Back to Docs](00_START_HERE.md) | [Security notes](09_SECURITY.md) | [Security policy](../SECURITY.md)
