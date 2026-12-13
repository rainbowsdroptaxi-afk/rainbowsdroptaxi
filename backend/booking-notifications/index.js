const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue, Timestamp } = require("firebase-admin/firestore");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { defineSecret } = require("firebase-functions/params");
const nodemailer = require("nodemailer");

initializeApp();
const db = getFirestore();

const SMTP_HOST = defineSecret("SMTP_HOST");
const SMTP_PORT = defineSecret("SMTP_PORT");
const SMTP_USER = defineSecret("SMTP_USER");
const SMTP_PASS = defineSecret("SMTP_PASS");
const OWNER_EMAIL = defineSecret("OWNER_EMAIL");

function clean(value, max = 300) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function normalizeE164(value) {
  const phone = clean(value, 16);
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : "";
}

exports.submitBooking = onCall(
  { enforceAppCheck: true, region: "asia-south1" },
  async (request) => {
    if (!request.app) {
      throw new HttpsError("failed-precondition", "App Check required.");
    }

    // Firebase callable automatically verifies the signed-in user's ID token.
    // Phone number is trusted only when it is present in that verified token
    // and the sign-in provider is Firebase Phone Authentication.
    const auth = request.auth;
    const verifiedPhone = normalizeE164(auth?.token?.phone_number);
    const provider = auth?.token?.firebase?.sign_in_provider;
    if (!auth?.uid || !verifiedPhone || provider !== "phone") {
      throw new HttpsError(
        "unauthenticated",
        "Please verify your mobile number using SMS OTP before submitting."
      );
    }

    const b = request.data && request.data.booking;
    if (!b || typeof b !== "object" || Array.isArray(b)) {
      throw new HttpsError("invalid-argument", "Booking details are required.");
    }

    const bookingId = clean(request.data.bookingId, 80);
    const origin = clean(b.origin, 120);
    const destination = clean(b.destination, 120);
    const travelDate = clean(b.travelDate, 40);
    const customerName = clean(b.customerName, 120);
    const submittedPhone = normalizeE164(b.customerPhone);

    if (!/^[A-Za-z0-9_-]{16,80}$/.test(bookingId) ||
        !origin || !destination || !travelDate || !customerName) {
      throw new HttpsError("invalid-argument", "Missing or invalid booking fields.");
    }
    if (!submittedPhone || submittedPhone !== verifiedPhone) {
      throw new HttpsError(
        "permission-denied",
        "The booking mobile number must match the SMS-verified account."
      );
    }

    const bookingRef = db.collection("privateBookings").doc(bookingId);
    const jobRef = db.collection("bookingNotificationJobs").doc(bookingId);
    await db.runTransaction(async (tx) => {
      const existing = await tx.get(bookingRef);
      if (existing.exists) {
        // A stable booking ID makes client retries safe. Do not create another
        // notification job for an already accepted enquiry.
        return;
      }
      tx.create(bookingRef, {
        bookingId,
        origin,
        destination,
        travelDate,
        customerName,
        customerPhone: verifiedPhone,
        customerEmail: clean(b.customerEmail, 254),
        passengers: clean(String(b.passengers ?? ""), 20),
        vehicle: clean(b.vehicle, 80),
        fare: clean(String(b.fare ?? ""), 40),
        notes: clean(b.notes, 1000),
        status: "new_enquiry",
        authUid: auth.uid,
        createdAt: FieldValue.serverTimestamp()
      });
      tx.create(jobRef, {
        bookingId,
        status: "queued",
        attempts: 0,
        createdAt: FieldValue.serverTimestamp()
      });
    });

    return { ok: true, bookingId, status: "new_enquiry" };
  }
);

exports.sendBookingNotification = onDocumentCreated(
  {
    document: "bookingNotificationJobs/{bookingId}",
    region: "asia-south1",
    retry: true,
    secrets: [SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, OWNER_EMAIL]
  },
  async (event) => {
    const jobRef = event.data.ref;
    const now = Date.now();

    // A short lease prevents concurrent trigger deliveries from sending the
    // same email simultaneously. SMTP delivery remains at-least-once: if the
    // provider accepts a message but the acknowledgement is lost, a retry
    // can still result in a duplicate.
    const claimed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(jobRef);
      if (!snap.exists) return false;
      const job = snap.data();
      if (job.status === "sent") return false;
      const leaseUntil = job.leaseUntil?.toMillis?.() || 0;
      if (job.status === "sending" && leaseUntil > now) {\n        // Keep the event retryable while another worker holds the lease.\n        throw new Error("Notification worker lease is active; retry shortly.");\n      }
      tx.update(jobRef, {
        status: "sending",
        attempts: FieldValue.increment(1),
        leaseUntil: Timestamp.fromMillis(now + 5 * 60 * 1000)
      });
      return true;
    });
    if (!claimed) return;

    try {
      const bookingSnap = await db.collection("privateBookings")
        .doc(event.params.bookingId).get();
      if (!bookingSnap.exists) throw new Error("Booking record missing.");
      const b = bookingSnap.data();

      const port = Number(SMTP_PORT.value() || 587);
      const transporter = nodemailer.createTransport({
        host: SMTP_HOST.value(),
        port,
        secure: port === 465,
        auth: { user: SMTP_USER.value(), pass: SMTP_PASS.value() }
      });

      await transporter.sendMail({
        from: SMTP_USER.value(),
        to: OWNER_EMAIL.value(),
        messageId: `<booking-${b.bookingId}@rainbowsdroptaxi.com>`,
        subject: `New booking enquiry — ${b.origin} to ${b.destination}`,
        text: [
          `Booking ID: ${b.bookingId}`,
          `Customer: ${b.customerName}`,
          `Verified phone: ${b.customerPhone}`,
          `Email: ${b.customerEmail || "Not provided"}`,
          `Route: ${b.origin} to ${b.destination}`,
          `Date: ${b.travelDate}`,
          `Passengers: ${b.passengers || "Not provided"}`,
          `Vehicle: ${b.vehicle || "Not provided"}`,
          `Fare: ${b.fare || "Not provided"}`,
          `Notes: ${b.notes || "None"}`
        ].join("\n")
      });

      await jobRef.update({
        status: "sent",
        sentAt: FieldValue.serverTimestamp(),
        leaseUntil: FieldValue.delete()
      });
    } catch (error) {
      await jobRef.update({
        status: "queued",
        lastError: clean(error?.message || "Email delivery failed.", 500),
        leaseUntil: FieldValue.delete()
      });
      throw error;
    }
  }
);
