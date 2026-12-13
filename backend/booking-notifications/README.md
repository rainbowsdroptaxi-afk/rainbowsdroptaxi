# Rainbows Drop Taxi — independent booking backend

This is an isolated backend scaffold. It does not alter the current website or its existing booking endpoint.

## Current server-side design
- Callable Cloud Function `submitBooking` requires Firebase App Check.
- It also requires a Firebase Authentication ID token whose verified claims contain a phone number and `firebase.sign_in_provider === "phone"`.
- The submitted booking phone must be E.164 and exactly match the phone number in the verified token. Client-supplied phone text alone is never trusted.
- The function writes a private booking record and notification job in one Firestore transaction.
- New records are marked `new_enquiry`, not `confirmed`.
- A Firestore-triggered worker sends the owner email and uses a short lease to reduce concurrent duplicate sends. SMTP delivery is at-least-once; a provider timeout after acceptance can still cause a duplicate on retry.
- Firestore rules deny direct client access to booking and notification collections.
- The client must generate and reuse a stable random booking ID across retries.

## Required Firebase project setup
1. In Firebase Console, explicitly select project `rainbowdroptaxi-in` and verify its project ID before doing anything.
2. Confirm billing/Blaze eligibility for Cloud Functions and the project's region availability.
3. Create or confirm the default Firestore database. Review the rules in this folder before applying them; do not overwrite unrelated rules or existing collections.
4. Enable Firebase Authentication and the Phone provider.
5. Configure SMS region policy to allow only the countries the business intends to serve. Apply abuse controls and quotas; monitor SMS spend.
6. Register the real website domains in Authentication authorized domains.
7. Configure Firebase App Check for the actual web app and production domain. Use reCAPTCHA Enterprise or the supported web provider, test in debug mode first, then enforce only after validation.
8. Set Firebase Functions secrets: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `OWNER_EMAIL`. Verify sender-domain authentication (SPF, DKIM and DMARC) with the SMTP provider.
9. Deploy to a non-production test project or isolated test environment first. Never point the live website at this backend during setup.

## Website integration still required
The repository currently contains compiled website assets rather than the original editable application source. This PR therefore does **not** implement the visible SMS OTP flow or connect the production booking form.

The original frontend source is required to:
- initialize Firebase Web Auth and App Check for the correct web app;
- render the phone number, send-code, OTP-entry and verify states;
- sign in with Firebase Phone Authentication;
- preserve the existing fare calculation and booking fields;
- submit through the callable function only after phone verification;
- show clear errors, resend cooldowns and accessible success states.

Do not attempt to retrofit minified/compiled production assets. Recover the original Angular/source project first.

## Test and cutover gates
- Unit/integration test invalid, expired, unverified and wrong-phone authentication.
- Test valid OTP verification and a successful test enquiry.
- Confirm the Firestore booking record and one owner notification.
- Test repeated submissions with the same booking ID.
- Test App Check rejection and rate/abuse controls.
- Confirm email delivery to the business Inbox, not only provider acceptance.
- Review data retention, privacy notice, access controls and applicable data-protection requirements.
- Keep the current production endpoint unchanged until all tests pass and a separate production cutover is explicitly approved.

## Security
Never commit SMTP passwords, service-account keys, reCAPTCHA secrets or other credentials. Do not place admin credentials in browser code. Keep booking records server-only.
