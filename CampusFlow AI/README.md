# College Task Autopilot

React, Tailwind CSS, Express, MongoDB, and Groq power a private campus task assistant. The current end-to-end workflow turns a natural-language request into a validated plan and creates tasks or events for the signed-in user. Email actions remain pending until Gmail OAuth and explicit approval are configured.

## Requirements

- Node.js 20+
- MongoDB Atlas connection string
- Groq API key for AI task automation

## Configure

```powershell
Copy-Item backend\.env.example backend\.env
```

Set `MONGODB_URI`, a strong `JWT_SECRET`, and `GROQ_API_KEY` in `backend\.env`. Keep this file private; credentials are only read by the backend. The Groq endpoint and model are configured with `GROQ_API_URL` and `GROQ_MODEL`.

For Gmail sending, create a Google OAuth web application, enable the Gmail API, and add `http://localhost:8000/api/integrations/gmail/callback` as an authorized redirect URI. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and a long random `GMAIL_TOKEN_ENCRYPTION_KEY` in `backend\.env`. Users can connect Gmail from the Email Automation page; email delivery requires their explicit approval.

## Run

Open two terminals from the project directory.

```powershell
cd backend
npm install
npm run dev
```

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. The API listens on `http://localhost:8000`.

## Included workflows

- Sign up and sign in with user-scoped MongoDB records.
- Submit natural-language task requests to Groq AI for JSON planning. Plans are schema-validated before task or event writes.
- Create tasks manually, view deadlines and events, and mark tasks complete.
- Review automation history and estimated time saved. The estimate uses five minutes per completed automation.
- External email actions are not sent; they are marked pending approval until Gmail OAuth is implemented.

The file organizer is not enabled yet. The Settings page reports backend, MongoDB, and Groq AI configuration status. No sample dashboard data is seeded.
