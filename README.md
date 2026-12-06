# RAYNER SYSTEM

A MERN membership portal with member and administrator roles. Members can see their own balance, recent account activity, rules and announcements. Administrators can manage members, review balances, record balance adjustments and publish announcements.

## Requirements

- Node.js 20 or newer and npm
- MongoDB running locally or a MongoDB connection string

## Setup

1. Copy `server/.env.example` to `server/.env` and set a long, unique `JWT_SECRET`. Configure `MONGODB_URI` if MongoDB is not running locally.
2. From this directory, install dependencies with `npm install`, `npm install --prefix server` and `npm install --prefix client`.
3. On an empty database, the first registered account becomes the administrator. On an existing database with members but no administrator, the earliest member is promoted when the API starts. Later registrations are regular members. To provision an administrator before opening registration, add `ADMIN_NAME`, `ADMIN_EMAIL` and `ADMIN_PASSWORD` (at least 12 characters) to `server/.env`, then run `npm run create-admin --prefix server`.
4. Start the API and React client with `npm run dev`. Open `http://127.0.0.1:5173/` in your browser.

## Privacy and roles

Only the first account is bootstrapped as an administrator; public registration cannot choose an administrator role. Session JWTs are stored in HTTP-only cookies. Member dashboard responses and workbook exports contain only the signed-in member's private financial records. The personal ledger endpoint verifies ownership, and member-list, member import, contribution management/import, and loan-management endpoints require an admin role. Members can download the generated live workbook; an administrator must enable member access before the original uploaded workbook can be viewed or downloaded. For a public deployment, provision the administrator with the setup script before allowing public registration.

`GROUP_BALANCE_VISIBILITY` defaults to `false`. Members can browse names and join dates in the directory, but balances and email addresses remain hidden. Setting it to `true` adds balances to that directory response. Administrators can always see all member balances and account emails. Never expose the database or JWT secret to the client.

## Registration and account settings

Registration collects name, phone, email, password, optional profile photo, and a human check. Password strength is rated in the form and weak passwords are rejected. Phone numbers are stored in international format. Members can update their profile, change their password, and choose a light or dark theme from Settings. Members who forget their password can request a single-use reset link sent to their account email; links expire after 15 minutes. Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, and `SMTP_FROM` in `server/.env` to enable password reset email. Set `CLIENT_ORIGIN` to the exact client URL members use so reset links return to Rayner. Without SMTP settings, self-service password reset is unavailable.

For local development without CAPTCHA keys, registration uses a short-lived, one-time arithmetic challenge. Before production, configure Cloudflare Turnstile by setting `VITE_TURNSTILE_SITE_KEY` in `client/.env` and `TURNSTILE_SECRET_KEY` in `server/.env`. Production registration fails closed without the server secret.

## API overview

- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`, `POST /api/auth/logout`, `GET /api/auth/me`
- `GET /api/dashboard`
- `GET /api/members`, `POST /api/members`, `POST /api/members/import`, `PATCH /api/members/:id/balance`, `DELETE /api/members/:id`
- `GET /api/members/:id/ledger`
- `GET /api/announcements`, `POST /api/announcements`, `PATCH /api/announcements/:id`, `DELETE /api/announcements/:id`
- `GET /api/regulations`, `POST /api/regulations`, `PATCH /api/regulations/:id`, `DELETE /api/regulations/:id`
- `GET /api/chat/identity`, `PUT /api/chat/identity`, `GET /api/chat/participants`, `GET /api/chat/messages`, `POST /api/chat/messages`
- `GET /api/contributions/settings`, `PUT /api/contributions/settings`, `GET /api/contributions/history/:year`, `GET /api/contributions/workbook`, `GET /api/contributions/workbook/ledger`, `GET /api/contributions/workbook/source/preview` (role-scoped read-only views), `POST /api/contributions/workbook/source`, `PATCH /api/contributions/workbook/source/access`, `DELETE /api/contributions/workbook/source`, `DELETE /api/contributions/workbook/onedrive`, `GET /api/contributions/workbook/file`, `GET /api/contributions/workbook/source/file`, `POST /api/contributions/import`, `POST /api/contributions/entries`, `GET /api/contributions/:YYYY-MM`, `PUT /api/contributions/:YYYY-MM/:memberId`
- `GET /api/loans`, `POST /api/loans`, `PATCH /api/loans/:id`, `POST /api/loans/:id/repayments`, `PATCH /api/loans/:id/repayments/:repaymentId`, `DELETE /api/loans/:id`

## Contributions and loans

The monthly contribution target defaults to KSh 150 and can be changed by an administrator. Contribution records are kept per member and month; administrators can edit amounts and notes, while each member can view only their own in-app record. The admin monthly-entry form adds a contribution to the existing member/month total and can record a repayment against that member's existing loan, split between principal and profit. Repayments are attributed to a month and bounded by the outstanding loan amount. Administrators can also import `.xlsx` contribution workbooks up to 5 MB, choose the worksheet and map its member identifier, amount, month, and optional note columns. Workbooks may contain multiple months. Imports match members by email, phone, or an unambiguous name; invalid, unmatched, ambiguous, or duplicate member/month rows reject the entire import. Only rows in the workbook are updated; other records remain unchanged.

The live system workbook is regenerated from the database for every download and contains Members, Monthly Contributions, Loans Issued, Loan Repayments, and Financial Summary worksheets. Its summary uses spreadsheet formulas; member downloads include the public member directory but only the requesting member's private contributions, loans, and repayments. Administrators can upload and replace a separate original `.xlsx` or `.xls` workbook; the original bytes are retained and never overwrite the live workbook. `.xlsx` uploads support an in-app preview, while `.xls` files can be downloaded and opened in Excel. Administrators can control whether members may view and download the uploaded workbook, and may delete it without affecting system records. The source preview shows up to 1,000 rows and 50 columns per worksheet. Administrators can also export the actual member list or a month's contributions as `.xlsx` files. No placeholder member records are seeded.

### OneDrive workbook sync

To keep an imported source workbook and its mapped monthly contributions in sync with OneDrive, register a Microsoft Entra application that supports organizational and personal Microsoft accounts. Add a **Single-page application (SPA)** redirect URI for each address used to open the client, such as `http://127.0.0.1:5173` and `http://localhost:5173`, and grant delegated Microsoft Graph `Files.Read` permission. The client uses MSAL with PKCE; do not create or expose a client secret.

Create `client/.env.local` with the public application ID and tenant authority:

```env
VITE_MICROSOFT_CLIENT_ID=your-application-client-id
VITE_MICROSOFT_TENANT_ID=common
```

Restart the client, sign in to OneDrive from the administrator's Contributions page, choose an `.xlsx` file, map its contribution columns, and import it. The administrator's browser checks the selected file on app login/refresh and offers a manual sync button. When its eTag changes, the app refreshes the stored source preview and updates only the matching member/month contribution rows; loan repayments are never changed by this sync. A local workbook import or replacement disconnects the OneDrive link. OneDrive access tokens remain in the browser's MSAL cache and are not sent to or stored by the Rayner API; members only see the read-only stored workbook preview.

Administrators can import up to 200 members at once from an `.xlsx` file using the downloaded template. Required columns are `Name`, `Email`, and `Temporary password`; `Opening balance (KSh)` is optional. Passwords must be at least 8 characters. Duplicate email addresses reject the entire import, and every imported account is created with the `member` role.

Loans track principal, agreed profit, issue and deadline dates, total returned, and remaining amount. Active, overdue, and completed status is calculated from the current balance and deadline. Administrators can issue loans, edit loan terms and dates, record dated month-based repayments split between principal and profit, edit repayment records, and delete loans only before any repayments are recorded. Members can view only their own loan terms and repayments. Repayments are atomically bounded by the outstanding amount and agreed principal/profit. The monthly register also includes an annual contribution summary; members see only their own yearly totals.

Administrators can create, edit, publish, and delete categorized regulations and announcements. Draft content is visible only to administrators. Published announcements remain available in the noticeboard, and important announcements are prioritized on member dashboards. Published regulations show their last-updated date.

## Group chat encryption

Group-chat encryption and decryption happen in the browser using libsodium. Each message gets a fresh random key and is authenticated-encrypted with `crypto_secretbox`; that key is separately wrapped for each chat-enabled account using sealed boxes. The sender signs the ciphertext. MongoDB stores ciphertext, nonces, signatures, recipient key wraps, sender identity and timestamps, but not plaintext or private chat keys. Private keys are encrypted with an Argon2id-derived key from the member's chat passphrase before the encrypted vault is stored.

Each member must set up chat keys to receive messages. The client wraps each new message key for all currently chat-enabled accounts; messages are not re-keyed or backfilled for accounts that enable chat later. The UI shows accounts that have not enabled chat.

Keep the downloaded encrypted recovery file and its passphrase separately. There is no server-side passphrase reset; losing both means losing access to that device identity and its message history. Signing-key fingerprints use trust-on-first-use, so compare a member's fingerprint through another channel before relying on first-contact messages. A later key change is reported rather than silently trusted. The server still sees sender, recipient and timing metadata, and this application-level protocol has not received an independent security audit.

The admin dashboard figures are live aggregates from MongoDB, not seeded illustrative records.
