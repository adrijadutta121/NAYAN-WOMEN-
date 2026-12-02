# Nyaya Sakhi — Implementation Guide (Production Update)

Prepared 2 December 2026. This copy documents the existing application and its verified production deployment; the original guide is preserved.

## 1. Application overview

Nyaya Sakhi retains its existing single-page interface and uses a Netlify Functions backend. Neon PostgreSQL stores account, complaint, status-history, profile, chat, and evidence-metadata records. Evidence file contents are stored in the private DBByte bucket; PostgreSQL stores only metadata and storage references. The backend uses Google's official `@google/genai` SDK for consent-gated AI chat and complaint drafts. Browser-native speech recognition provides editable input where supported, and browser speech synthesis provides response playback controls.

The application is a private preparation and information tool. It does not submit complaints to police or government authorities, retrieve official case status, dispatch emergency help, or replace a lawyer. Nyaya Sakhi reference numbers and status history are internal application records only.

## 2. Run the existing project

1. Use Node.js 20 or later.
2. Run `npm install`.
3. Copy `.env.example` to `.env.local` and configure the server-side values listed below.
4. Apply migrations `001` through `004` to the intended Neon database.
5. Run `npm run dev` and use the local URL printed by Netlify CLI for development only.
6. Run `npm test` with the database environment loaded; the database CRUD check inserts synthetic rows inside a transaction and rolls them back.
7. Run `npm run build`.

Do not use real complaint or evidence data for development tests. Do not copy secret values into reports, browser code, screenshots, or commits.

## 3. Server environment

Configure these values in local server configuration and the Netlify site environment:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Neon connection string used by server-side application functions. |
| `DIRECT_DATABASE_URL` | Optional direct connection string for migration tooling, if required by the database setup. |
| `GEMINI_API_KEY` | Backend-only Google Gemini credential. |
| `GEMINI_MODEL` | Model identifier available to the configured key. |
| `JWT_SECRET` | Random server-side signing secret for sessions and guest access tokens. |
| `APP_BASE_URL` | Canonical HTTPS application origin used for production configuration. |
| `DBBYTE_API_BASE_URL` | DBByte API endpoint configured for the account. |
| `DBBYTE_API_KEY` | Backend-only DBByte access key. |
| `DBBYTE_BUCKET` | Private bucket slug, `women-safety-project`. |

Never put these values in HTML, browser JavaScript, or public documentation. The API key is restricted to the private evidence bucket and does not have object-delete permission. Do not change the bucket to public or switch storage providers without explicit approval.

## 4. Database and storage

Apply the SQL migrations in filename order:

- `migrations/001_init.sql`
- `migrations/002_complete_schema.sql`
- `migrations/003_sensitive_fields.sql`
- `migrations/004_evidence_upload_state.sql`

Neon holds structured records and file metadata, not uploaded file bytes. DBByte holds evidence objects in a private bucket. The evidence API checks complaint ownership or a guest access token before listing or downloading. Signed download URLs are short-lived. Supported uploads are PDF, JPEG, and PNG, subject to the configured size limit.

No police, court, or government database integration exists. Complaint status history reflects Nyaya Sakhi actions only.

## 5. Main API workflows

| Route | Behavior |
| --- | --- |
| `POST /api/auth?action=register` | Creates an account with a server-side password hash. |
| `POST /api/auth?action=login` | Creates an authenticated session cookie. |
| `POST /api/auth?action=logout` | Clears the session cookie. |
| `POST /api/complaints` | Requires explicit confirmation and secure-storage consent; stores the record and initial status in Neon. |
| `GET /api/complaints?trackingId=...` | Returns a complaint and status history only to its owner or a guest with the private access token. |
| `GET /api/complaints?history=true` | Lists complaints for the signed-in account. |
| `POST /api/evidence` | Creates evidence metadata associated with an authorized complaint. |
| `POST /api/evidence-upload` | Validates and uploads file content to the private DBByte bucket. |
| `GET /api/evidence?complaintId=...` | Lists authorized evidence and supports short-lived signed downloads. |
| `GET` / `PUT /api/profile` | Reads or updates the signed-in user's profile. Profile image selection is preview-only. |
| `POST /api/chat` | Sends a consented, non-emergency question to Gemini and stores the exchange in the account's chat history. Recognized emergency wording receives a local 112 reminder. |
| `GET` / `DELETE /api/chat?sessionId=...` | Loads or clears a session owned by the signed-in user. |
| `POST /api/complaint-draft` | Requires authentication and separate consent; sends bounded details to Gemini and returns an editable draft without saving the request in Nyaya Sakhi. |

An application reference is not an official police complaint number. Users must contact the appropriate official channel themselves.

## 6. AI and browser voice features

- Gemini credentials and requests stay on the backend.
- The assistant requires consent before sending a non-emergency question to Google Gemini. Chat history is stored in Neon under the signed-in account until the user clears it.
- The complaint generator has a separate consent checkbox. Its draft is editable, is not legal advice, and is not saved by Nyaya Sakhi. Google processes the request under its service terms.
- Emergency-pattern chat responses prioritize calling 112 and do not wait for an AI response.
- Speech-to-text uses browser-native speech recognition when supported. Microphone input is available in the assistant, complaint registration, and complaint generator. Transcription remains editable and never submits a complaint automatically.
- Assistant replies provide Play, Pause, Resume, Stop, and Replay controls using browser-native speech synthesis. The UI prefers an available Hindi/Indian English voice, removes Markdown formatting, and stops playback when leaving the assistant.
- Browser speech recognition requires browser support and microphone permission. It was not exercised in this release check. The browser test environment exposed no available speech voices, so actual audible output was not verified.

Gemini provider outages and quota limits are surfaced as service errors; an upstream HTTP 503 is not reported as missing configuration.

## 7. Privacy and security boundaries

- Complaint/profile/chat data and evidence metadata are protected by authenticated backend APIs and ownership checks.
- Guest tracking uses a high-entropy private token; only its hash is stored.
- Passwords are hashed server-side; production sessions use an HttpOnly, Secure, SameSite cookie.
- DBByte credentials and Gemini credentials remain server-side.
- File content is validated before upload and never stored in PostgreSQL.
- AI complaint drafts are not persisted by Nyaya Sakhi. Chat is persisted after consent.
- Use HTTPS for production. Do not claim encryption, forensic chain of custody, official filing, or agency status beyond what the service actually implements.

## 8. Verification record and production release status

Verified on 2 December 2026:

- `npm test`: 6 tests passed, including a Neon CRUD transaction with synthetic rows rolled back.
- `npm run build`, inline JavaScript syntax parsing, and the Netlify production build passed.
- Authenticated complaint-draft UI test: consent was required; a synthetic draft request returned HTTP 200 and rendered an editable draft. The request was not stored by Nyaya Sakhi.
- Chat UI consent test: an unchecked consent box blocked the request and sent no `POST /api/chat`.
- A synthetic Gemini chat-handler request returned HTTP 200 with database writes mocked; no chat rows were persisted.
- Browser checks verified TTS control transitions using a speech API test double, cancellation on navigation, and the late evidence-list response guard. Actual speech output and microphone recognition were not verified.
- The production homepage and assistant UI loaded at the public URL. Read-only unauthenticated checks returned HTTP 401 for chat and complaint history and HTTP 403 for evidence.
- The production deploy completed successfully; Netlify ran the build and packaged all eight functions. Production URL: [https://singular-cupcake-7898ad.netlify.app](https://singular-cupcake-7898ad.netlify.app). Deploy ID: `6b103137211d8512bed459f9`.
- A real DBByte upload/download round-trip was not performed in this release check; no new DBByte objects were created.

## 9. Remaining checks

1. Verify one synthetic evidence upload/download round-trip before using real evidence. The configured storage key cannot delete objects, so arrange safe removal or retention for any test object first.
2. Confirm microphone permission and speech recognition in a supported browser, and audible speech output with an installed Indian English or Hindi voice.
3. Keep supplied screenshots labeled as historical where they show the earlier prototype.
4. Continue reviewing Indian legal, emergency, scheme, and service information against official sources.
