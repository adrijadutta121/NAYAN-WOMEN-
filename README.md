
# Nyaya Sakhi

Nyaya Sakhi is a bilingual women's safety and legal-information portal. It combines the existing static interface with optional server APIs for Neon PostgreSQL, Gemini AI and secure account sessions.

## Run locally

1. Install Node.js 20+.
2. Run `npm install`.
3. Copy `.env.example` to `.env.local` and fill only the services you use.
4. Run `npm run dev`.
5. Open the local Netlify URL shown in the terminal, normally `http://localhost:8888`.

Without database or AI configuration, server-backed workflows return explicit configuration errors. Complaint descriptions and profile data are not saved as browser-local drafts; confirmed submissions require PostgreSQL.

## Neon setup

1. Create a free Neon PostgreSQL project.
2. Copy the connection string into `DATABASE_URL`.
3. Apply all SQL files in `migrations/` in filename order, including `003_sensitive_fields.sql`, using the Neon SQL editor or `npm run migrate`.
4. Never expose `DATABASE_URL` to browser code.

The migration creates users, complaints, complaint status history, trusted contacts, chat sessions and chat messages.

## Gemini setup

1. Create a Gemini API key in Google AI Studio.
2. Set `GEMINI_API_KEY`.
3. Set `GEMINI_MODEL` to a model available to your API key. The server uses Google's official `@google/genai` SDK.
4. Keep the key only in Netlify or local server environment variables.

Free-tier quotas and model availability can change. The server returns explicit configuration and timeout/error responses when Gemini is unavailable.

## API routes

### `POST /api/chat`

Requires an authenticated session. Messages and replies are stored in the user's private chat history.

```json
{ "message": "How do I preserve digital evidence?", "language": "en", "sessionId": "optional-existing-session-uuid" }
```

Emergency language is answered locally with an immediate 112 prompt. Other requests use Gemini when configured. The AI complaint assistant uses `POST /api/complaint-draft`, requires a signed-in session and explicit consent before sending details to Gemini, and does not save the request or draft in the application database. Draft editing and printing are client-side; "Print / Save as PDF" uses the browser's print-to-PDF workflow.
`GET /api/chat?sessionId=...` loads a session, and `DELETE /api/chat?sessionId=...` clears it.

Voice input is browser-native speech recognition when supported. Transcripts remain editable and are not submitted until the user presses Send or Generate. Assistant replies include browser-native play, pause, resume, stop and replay controls; playback prefers an available Indian-language voice, removes Markdown formatting, and stops when the user navigates away from the assistant.

### `POST /api/complaints`

Requires explicit confirmation and secure-storage consent. An authenticated complaint is linked to its account; a guest complaint can be accessed only with its private access token.

```json
{
  "incidentType": "Cyberstalking",
  "description": "Description of the incident",
  "incidentDate": "2026-12-02",
  "location": "City or withheld",
  "explicitConfirmation": true,
  "consentPreferences": { "secureStorage": true },
  "evidenceChecklist": []
}
```

Returns a tracking ID and high-entropy private access token. The server stores only a hash of the token.

The report form can also provide immediate-danger and ongoing flags, safe-contact preferences, and the optional account-name exclusion preference. A Nyaya Sakhi tracking ID is not a police or government complaint number.

### `GET /api/complaints?trackingId=...`

Returns complaint details and status history only to its authenticated owner or a guest presenting the private token in the `x-ns-access-token` header.

### Evidence and profile

Evidence metadata is recorded through `POST /api/evidence` and authorized uploads use `POST /api/evidence-upload`. Supported files are PDF, JPEG and PNG up to 10 MB. Listing and short-lived signed downloads require complaint authorization. Profile details use authenticated `GET` and `PUT /api/profile`; profile photos are preview-only and are not persisted.

### `POST /api/auth?action=register`

Creates a Neon-backed account with an scrypt password hash.

### `POST /api/auth?action=login`

Creates an HttpOnly, Secure, SameSite cookie session. Set `JWT_SECRET` before using authentication.

### `POST /api/auth?action=logout`

Clears the session cookie.

## Netlify deployment

1. Push the project to GitHub.
2. Import it into Netlify.
3. Set `DATABASE_URL`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `JWT_SECRET`, `APP_BASE_URL`, and any private evidence-storage variables.
4. Run `npm run migrate` locally or use the Neon SQL editor to apply migrations in filename order.
5. Deploy and test `/api/chat`, `/api/auth`, `/api/complaints`, and `/api/evidence`.

## Security and limitations

- Treat incident information as highly sensitive.
- Use HTTPS in production.
- Guest tracking requires a private access token; tracking IDs alone do not reveal complaints.
- The static interface's local storage is not encrypted. It should not be used for highly sensitive evidence on a shared device.
- AI assistance is informational, can make mistakes and is not a substitute for a lawyer.
- A Nyaya Sakhi reference number is not an FIR or official government complaint number.
- Neon, Gemini and Netlify free tiers have quotas and availability limits.
=======
# WOMEN_SAFETY_PROJECT
>>>>>>> b7e8b1134b007b1f719a7f7f6523adc78eb8dd53
