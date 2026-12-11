# Rainbows Drop Taxi — independent booking notifications

This is an isolated backend scaffold. It does not alter the current website or its existing email endpoint.

## Design
- Callable Cloud Function `submitBooking` requires Firebase App Check.
- The function validates required fields and writes a private booking record plus a notification job in one Firestore transaction.
- A Firestore-triggered worker sends an owner email. Failed invocations are configured for retry.
- Firestore rules deny all direct client access to booking and notification collections.
- Booking IDs must be stable across client retries to make submission idempotent.

## Required before deployment
1. Confirm the Firebase project selected for deployment is `rainbowdroptaxi-in`.
2. Confirm Firestore exists in that project and review the rules before applying them.
3. Configure Firebase App Check for the website's actual production domain and initialize the matching web SDK in the application source.
4. Configure SMTP secrets using Firebase Secret Manager: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `OWNER_EMAIL` (set to the business mailbox).
5. Test with a non-production booking and verify both the Firestore record and delivered email.
6. Only after a verified test, integrate the callable function into the website's original application source and deploy through a controlled release with rollback.

## Important limitations
- The repository currently contains compiled website assets rather than the original editable application source. This scaffold therefore does not include a live website integration.
- The existing site uses a different Firebase project. Do not switch or remove its current endpoint until the replacement has passed end-to-end tests.
- SMTP provider and sender identity must be selected and verified before deployment.
- Review retention, access, privacy notice, and applicable data-protection requirements before storing customer contact details.
- Never put SMTP passwords, service-account keys, or other secrets in source control or browser code.
