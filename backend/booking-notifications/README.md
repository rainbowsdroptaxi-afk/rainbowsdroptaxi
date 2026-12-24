# Rainbows Drop Taxi — independent booking backend

This is an isolated backend scaffold. It does not alter the current website or its existing booking endpoint.

## Current server-side design
- Callable Cloud Function `submitBooking` requires Firebase App Check.
- Customers do **not** need an account or mandatory SMS OTP to submit an enquiry.
- The server validates required fields, accepts Indian mobile numbers in 10-digit or +91 format, and validates an optional email address.
- Transactional daily rate limits are applied per phone number (5 enquiries/day) and per observed IP address (20/day). App Check is also required. These are baseline controls, not a guarantee against all abuse; monitor traffic and tune limits after testing.
- The submitted phone number is explicitly marked `customerPhoneVerified: false`. It must never be treated as an OTP-verified identity.
- The function writes a private booking record and notification job in one Firestore transaction.
- New records are marked `new_enquiry`, not `confirmed`.
- A Firestore-triggered worker sends the owner email and uses a short lease to reduce concurrent duplicate sends. SMTP delivery is at-least-once; a provider timeout after acceptance can still cause a duplicate on retry.
- Firestore rules deny direct client access to booking, notification and rate-limit collections.
- The client must generate and reuse a stable random booking ID across retries.

## Required Firebase project setup
1. In Firebase Console, select project `rainbows-dispatch` and verify the project ID.
2. Confirm billing/Blaze eligibility for Cloud Functions and the project's region availability. Do not upgrade billing until expected costs and limits have been reviewed.
3. Confirm the default Firestore database in `asia-south1`. Review the rules in this folder before applying them; do not overwrite unrelated rules or existing collections.
4. Register the actual website domain in Firebase App Check and configure the supported web provider. Test in debug mode first, then enforce only after validation.
5. Set Firebase Functions secrets: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `OWNER_EMAIL`. Verify sender-domain authentication (SPF, DKIM and DMARC) with the SMTP provider.
6. Deploy to an isolated test environment first. Never point the live website at this backend during setup.

## Website integration still required
The repository currently contains compiled website assets rather than the original editable application source. This PR does **not** connect the production booking form.

The original frontend source is required to:
- initialize Firebase App Check for the registered web app;
- preserve the existing fare calculation and booking fields;
- generate a stable booking ID and call `submitBooking`;
- wait for backend acceptance before showing a success state;
- display clear validation, rate-limit and retry messages without losing entered form data.

Do not retrofit minified/compiled production assets. Recover the original Angular/source project first. The frontend must not contain SMTP credentials or Firebase Admin credentials.

## Test and cutover gates
- Test missing/invalid fields, invalid Indian phone numbers and invalid email addresses.
- Test App Check rejection and rate limits.
- Confirm a valid enquiry creates exactly one private booking and notification job.
- Test repeated submissions with the same booking ID.
- Confirm email delivery to the business Inbox, not only provider acceptance.
- Confirm enquiry records are never labelled as confirmed bookings.
- Review data retention, privacy notice, access controls and applicable data-protection requirements.
- Keep the current production endpoint unchanged until all tests pass and a separate production cutover is explicitly approved.

## Security
Never commit SMTP passwords, service-account keys, reCAPTCHA secrets or other credentials. Do not place admin credentials in browser code. Keep booking records and rate-limit counters server-only.
