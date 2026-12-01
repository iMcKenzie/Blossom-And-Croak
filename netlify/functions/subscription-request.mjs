const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const PLANS = {
  peony: "Peony Subscription (June)",
  summer: "Summer Bouquet Subscription (July & August)",
};
const PRICES = {
  peony: { pickup: "$110 (farm pickup)", delivery: "$140 (delivery)" },
  summer: { pickup: "$140 (farm pickup)", delivery: "$180 (delivery)" },
};
const HEARD_FROM = ["Instagram", "Facebook", "Friend or family", "Google search", "Other"];

export default async (req) => {
  if (req.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }

  // Honeypot: real visitors never see or fill this field.
  if (body.website) return Response.json({ ok: true });

  const clean = (v, max) => String(v || "").trim().slice(0, max);
  const r = {
    plan: clean(body.plan, 20),
    name: clean(body.name, 100),
    email: clean(body.email, 200),
    phone: clean(body.phone, 40),
    isGift: body.isGift === true,
    recipientName: clean(body.recipientName, 100),
    recipientContact: clean(body.recipientContact, 200),
    giftCard: body.giftCard === true,
    method: clean(body.method, 20),
    address: clean(body.address, 300),
    instructions: clean(body.instructions, 500),
    heardFrom: clean(body.heardFrom, 40),
    notes: clean(body.notes, 1000),
    agreed: body.agreed === true,
    at: new Date().toISOString(),
  };

  if (!PLANS[r.plan]) return bad("Please choose a subscription.");
  if (!r.name || !EMAIL_RE.test(r.email) || !r.phone) {
    return bad("Please provide your name, a valid email and a phone number.");
  }
  if (r.isGift && (!r.recipientName || !r.recipientContact)) {
    return bad("Please add the gift recipient's name and contact details.");
  }
  if (!PRICES[r.plan][r.method]) return bad("Please choose pickup or delivery.");
  if (r.method === "delivery" && !r.address) return bad("Please add the delivery address.");
  if (r.heardFrom && !HEARD_FROM.includes(r.heardFrom)) r.heardFrom = "Other";
  if (!r.agreed) return bad("Please confirm you agree to the fine print.");

  let emailSent = false;
  try {
    emailSent = await notifyEmma(r);
  } catch {
    emailSent = false;
  }
  if (!emailSent) {
    return Response.json(
      {
        error:
          "Sorry, we couldn't send your request just now. Please try again, or email us at blossomandcroak@gmail.com.",
      },
      { status: 502 }
    );
  }

  try {
    await confirmCustomer(r);
  } catch {
    // Non-fatal: Emma already has the request.
  }

  return Response.json({ ok: true });
};

function bad(error) {
  return Response.json({ error }, { status: 400 });
}

function sendWithResend({ to, replyTo, subject, text }) {
  return fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: process.env.RESEND_FROM || "Blossom & Croak <onboarding@resend.dev>",
      to: [to],
      reply_to: replyTo,
      subject,
      text,
    }),
  });
}

async function notifyEmma(r) {
  const subject = `Subscription request: ${r.name} (${r.plan === "peony" ? "Peony" : "Summer"}, ${r.method})`;
  const text = [
    `New bouquet subscription request!`,
    ``,
    `Subscription: ${PLANS[r.plan]}`,
    `Pickup or delivery: ${PRICES[r.plan][r.method]}`,
    r.method === "delivery" ? `Delivery address: ${r.address}` : null,
    r.method === "delivery" && r.instructions ? `Delivery instructions: ${r.instructions}` : null,
    ``,
    `Name: ${r.name}`,
    `Email: ${r.email}`,
    `Phone: ${r.phone}`,
    ``,
    r.isGift ? `GIFT: yes` : `Gift: no`,
    r.isGift ? `Recipient: ${r.recipientName}` : null,
    r.isGift ? `Recipient contact: ${r.recipientContact}` : null,
    r.isGift ? `Printable gift card: ${r.giftCard ? "yes, please email one" : "no"}` : null,
    ``,
    `Heard about us: ${r.heardFrom || "(not answered)"}`,
    r.notes ? `Notes: ${r.notes}` : null,
    `Agreed to fine print: yes`,
    ``,
    `Next step: confirm the delivery area (if delivery) and reply with e-transfer instructions.`,
    `Hitting Reply on this email goes straight to ${r.name}.`,
    ``,
    `Submitted at: ${r.at}`,
  ]
    .filter((line) => line !== null)
    .join("\n");

  if (process.env.RESEND_API_KEY) {
    const res = await sendWithResend({
      to: process.env.NOTIFY_EMAIL || "blossomandcroak@gmail.com",
      replyTo: r.email,
      subject,
      text,
    });
    if (res.ok) return true;
  }

  // Fallback: Formspree, so Emma still gets the request if Resend is unavailable.
  const endpoint = process.env.FORMSPREE_ENDPOINT || "https://formspree.io/f/xeeejydq";
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ _subject: subject, name: r.name, email: r.email, message: text }),
  });
  return res.ok;
}

async function confirmCustomer(r) {
  if (!process.env.RESEND_API_KEY) return false;
  const text = [
    `Hi ${r.name},`,
    ``,
    `Thank you for your bouquet subscription request! We're so happy you'd like`,
    `to join us this season.`,
    ``,
    `Your request:`,
    `  - ${PLANS[r.plan]}`,
    `  - ${PRICES[r.plan][r.method]}`,
    r.isGift ? `  - A gift for ${r.recipientName}` : null,
    r.method === "pickup" ? `  - Pickup is at our farmstand, close to Codrington, on Fridays between 3pm and 6pm` : null,
    ``,
    `What happens next: Emma will review your request${r.method === "delivery" ? ", confirm that the address is within our delivery area," : ""}`,
    `and email you e-transfer payment instructions. Your spot is confirmed once`,
    `payment is received.`,
    ``,
    `Questions? Just reply to this email.`,
    ``,
    `Blossom & Croak Flower Farm`,
    `Codrington, Ontario`,
    `blossomandcroak@gmail.com · www.blossomandcroak.ca`,
  ]
    .filter((line) => line !== null)
    .join("\n");

  const res = await sendWithResend({
    to: r.email,
    replyTo: process.env.NOTIFY_EMAIL || "blossomandcroak@gmail.com",
    subject: "We've received your bouquet subscription request",
    text,
  });
  return res.ok;
}

export const config = { path: "/api/subscription-request" };
