const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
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

exports.submitBooking = onCall(
  { enforceAppCheck: true, region: "asia-south1" },
  async (request) => {
    if (!request.app) throw new HttpsError("failed-precondition", "App Check required.");
    const b = request.data && request.data.booking;
    if (!b || typeof b !== "object") throw new HttpsError("invalid-argument", "Booking details are required.");

    const bookingId = clean(request.data.bookingId, 80);
    const origin = clean(b.origin, 120);
    const destination = clean(b.destination, 120);
    const travelDate = clean(b.travelDate, 40);
    const customerName = clean(b.customerName, 120);
    const customerPhone = clean(b.customerPhone, 30);
    if (!bookingId || !origin || !destination || !travelDate || !customerName || !customerPhone) {
      throw new HttpsError("invalid-argument", "Missing required booking fields.");
    }

    const bookingRef = db.collection("privateBookings").doc(bookingId);
    const jobRef = db.collection("bookingNotificationJobs").doc(bookingId);
    await db.runTransaction(async (tx) => {
      const existing = await tx.get(bookingRef);
      if (existing.exists) return; // idempotent retry; never create duplicate booking
      tx.create(bookingRef, {
        bookingId, origin, destination, travelDate, customerName, customerPhone,
        customerEmail: clean(b.customerEmail, 254),
        passengers: clean(String(b.passengers ?? ""), 20),
        vehicle: clean(b.vehicle, 80),
        fare: clean(String(b.fare ?? ""), 40),
        notes: clean(b.notes, 1000),
        status: "confirmed",
        createdAt: FieldValue.serverTimestamp()
      });
      tx.create(jobRef, {
        bookingId, status: "queued", attempts: 0,
        createdAt: FieldValue.serverTimestamp()
      });
    });
    return { ok: true, bookingId };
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
    const job = event.data.data();
    if (job.status === "sent") return;
    const bookingSnap = await db.collection("privateBookings").doc(event.params.bookingId).get();
    if (!bookingSnap.exists) throw new Error("Booking record missing.");
    const b = bookingSnap.data();

    const transporter = nodemailer.createTransport({
      host: SMTP_HOST.value(),
      port: Number(SMTP_PORT.value() || 587),
      secure: Number(SMTP_PORT.value()) === 465,
      auth: { user: SMTP_USER.value(), pass: SMTP_PASS.value() }
    });
    await transporter.sendMail({
      from: SMTP_USER.value(),
      to: OWNER_EMAIL.value(),
      subject: `New confirmed booking — ${b.origin} to ${b.destination}`,
      text: [
        `Booking ID: ${b.bookingId}`,
        `Customer: ${b.customerName}`,
        `Phone: ${b.customerPhone}`,
        `Email: ${b.customerEmail || "Not provided"}`,
        `Route: ${b.origin} to ${b.destination}`,
        `Date: ${b.travelDate}`,
        `Passengers: ${b.passengers || "Not provided"}`,
        `Vehicle: ${b.vehicle || "Not provided"}`,
        `Fare: ${b.fare || "Not provided"}`,
        `Notes: ${b.notes || "None"}`
      ].join("\n")
    });
    await jobRef.update({ status: "sent", sentAt: FieldValue.serverTimestamp(), attempts: FieldValue.increment(1) });
  }
);