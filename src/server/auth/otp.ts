import { createHash, randomInt } from "node:crypto";
import { prisma } from "@/server/db";
import { env } from "@/lib/env";

const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 60_000;

function hash(code: string, phone: string) {
  return createHash("sha256").update(`${phone}:${code}`).digest("hex");
}

/** E.164-ish normaliser for Indian numbers: 9876543210 -> +919876543210 */
export function normalisePhone(input: string): string | null {
  const digits = input.replace(/[^\d+]/g, "");
  if (digits.startsWith("+") && digits.length >= 11 && digits.length <= 16) return digits;
  const bare = digits.replace(/^0+/, "");
  if (/^\d{10}$/.test(bare)) return `+91${bare}`;
  if (/^91\d{10}$/.test(bare)) return `+${bare}`;
  return null;
}

export async function requestOtp(phone: string) {
  const recent = await prisma.otpCode.findFirst({
    where: { phone, consumedAt: null, createdAt: { gt: new Date(Date.now() - RESEND_COOLDOWN_MS) } },
    orderBy: { createdAt: "desc" },
  });
  if (recent) {
    const waitMs = RESEND_COOLDOWN_MS - (Date.now() - recent.createdAt.getTime());
    return { ok: false as const, error: "cooldown", retryAfterSeconds: Math.ceil(waitMs / 1000) };
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const ttl = env().OTP_TTL_SECONDS;

  await prisma.otpCode.create({
    data: {
      phone,
      codeHash: hash(code, phone),
      expiresAt: new Date(Date.now() + ttl * 1000),
    },
  });

  if (env().OTP_DEV_MODE) {
    console.log(`\n  ┌─ CityPulse OTP ─────────────────────┐`);
    console.log(`  │  ${phone}   code: ${code}      │`);
    console.log(`  └─────────────────────────────────────┘\n`);
  } else {
    // TODO: wire an SMS provider (MSG91 / Twilio) here before production.
    throw new Error("No SMS provider configured. Set OTP_DEV_MODE=true for local development.");
  }

  return { ok: true as const, expiresInSeconds: ttl, devCode: env().OTP_DEV_MODE ? code : undefined };
}

export async function verifyOtp(phone: string, code: string) {
  const record = await prisma.otpCode.findFirst({
    where: { phone, consumedAt: null },
    orderBy: { createdAt: "desc" },
  });

  if (!record) return { ok: false as const, error: "no_code" };
  if (record.expiresAt < new Date()) return { ok: false as const, error: "expired" };
  if (record.attempts >= MAX_ATTEMPTS) return { ok: false as const, error: "too_many_attempts" };

  if (record.codeHash !== hash(code, phone)) {
    await prisma.otpCode.update({
      where: { id: record.id },
      data: { attempts: { increment: 1 } },
    });
    return { ok: false as const, error: "invalid", attemptsLeft: MAX_ATTEMPTS - record.attempts - 1 };
  }

  await prisma.otpCode.update({ where: { id: record.id }, data: { consumedAt: new Date() } });

  const user = await prisma.user.upsert({
    where: { phone },
    update: {},
    create: { phone, role: "CITIZEN" },
  });

  return { ok: true as const, user };
}
