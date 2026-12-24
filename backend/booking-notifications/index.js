const crypto = require("node:crypto");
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

function normalizeIndianPhone(value) {
  const raw = clean(value, 24).replace(/[\\s()-]/g, "");
  const digits = raw.startsWith("+") ? raw.slice(1) : raw;
  const normalized = digits.length === 10 ? `91${digits}` : digits;
  return /^91[6-9]\\d{9}$/.test(normalized) ? `+${normalized}` : "";
}

function safeId(value) {
  return typeof value === "string" &&
    /^[A-Za-z0-9_-]{16,80}$/.test(value);
}

function digest(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

exports.submitBooking = onCall(
  { enforceAppCheck: true, region: "asia-south1", maxInstances: 10 },
  async (request) => {
    if (!request.app) {
      throw new HttpsError("failed-precondition", "App verification required. Please refresh and try again.");
    }

    // No customer account or SMS OTP is required. App Check plus server-side
    // validation and transactional rate limits provide baseline abuse control.
    const b = request.data && request.data.booking;
    if (!b || typeof b !== "object" || Array.isArray(b)) {
      throw new HttpsError("invalid-argument", "Booking details are required.");
    }

    const bookingId = clean(request.data.bookingId, 80);
    const origin = clean(b.origin, 120);
    const destination = clean(b.destination, 120);
    const travelDate = clean(b.travelDate, 40);
    const customerName = clean(b.customerName, 120);
    const customerPhone = normalizeIndianPhone(b.customerPhone);
    const customerEmail = clean(b.customerEmail, 254);
    const passengers = clean(String(b.passengers ?? ""), 20);
    const vehicle = clean(b.vehicle, 80);
    const fare = clean(String(b.fare ?? ""), 40);
    const notes = clean(b.notes, 1000);

    if (!safeId(bookingId) || !origin || !destination || !travelDate || !customerName || !customerPhone) {
      throw new HttpsError("invalid-argument", "Please enter your name, valid Indian mobile number, route and travel date.");
    }
    if (customerEmail && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(customerEmail)) {
      throw new HttpsError("invalid-argument", "Please enter a valid email address.");
    }

    const bookingRef = db.collection("privateBookings").doc(bookingId);
    const jobRef = db.collection("bookingNotificationJobs").doc(bookingId);
    const day = new Date().toISOString().slice(0, 10);
    const phoneLimitRef = db.collection("privateRateLimits").doc(`phone_${digest(customerPhone)}_${day}`);
    const ip = clean(request.rawRequest?.ip, 64);
    const ipLimitRef = ip
      ? db.collection("privateRateLimits").doc(`ip_${digest(ip)}_${day}`)
      : null;

    await db.runTransaction(async (tx) => {
      const existing = await tx.get(bookingRef);
      if (existing.exists) return; // Idempotent retry: do not create another job.

      const phoneLimit = await tx.get(phoneLimitRef);
      const ipLimit = ipLimitRef ? await tx.get(ipLimitRef) : null;
      if ((phoneLimit.exists && Number(phoneLimit.data().count || 0) >= 5) ||
          (ipLimit?.exists && Number(ipLimit.data().count || 0) >= 20)) {
        throw new HttpsError("resource-exhausted", "Too many enquiries today. Please call our booking team.");
      }

      tx.create(bookingRef, {
        bookingId,
        origin,
        destination,
        travelDate,
        customerName,
        customerPhone,
        customerPhoneVerified: false,
        customerEmail,
        passengers,
        vehicle,
        fare,
        notes,
        status: "new_enquiry",
        createdAt: FieldValue.serverTimestamp()
      });
      tx.create(jobRef, {
        bookingId,
        status: "queued",
        attempts: 0,
        createdAt: FieldValue.serverTimestamp()
      });
      tx.set(phoneLimitRef, {
        count: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
      if (ipLimitRef) {
        tx.set(ipLimitRef, {
          count: FieldValue.increment(1),
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });
      }
    });

    return { ok: true, bookingId, status: "new_enquiry", phoneVerified: false };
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

    const claimed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(jobRef);
      if (!snap.exists) return false;
      const job = snap.data();
      if (job.status === "sent") return false;
      const leaseUntil = job.leaseUntil?.toMillis?.() || 0;
      if (job.status === "sending" && leaseUntil > now) {
        throw new Error("Notification worker lease is active; retry shortly.");
      }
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
          `Mobile (not OTP-verified): ${b.customerPhone}`,
          `Email: ${b.customerEmail || "Not provided"}`,
          `Route: ${b.origin} to ${b.destination}`,
          `Date: ${b.travelDate}`,
          `Passengers: ${b.passengers || "Not provided"}`,
          `Vehicle: ${b.vehicle || "Not provided"}`,
          `Fare: ${b.fare || "Not provided"}`,
          `Notes: ${b.notes || "None"}`,
          "Status: New enquiry — not a confirmed booking."
        ].join("\\n")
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
