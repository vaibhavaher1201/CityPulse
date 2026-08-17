import { badRequest, ok, parseBody, problem } from "@/lib/api";
import { otpVerifySchema } from "@/lib/schemas";
import { normalisePhone, verifyOtp } from "@/server/auth/otp";
import { issueSession } from "@/server/auth/session";

const MESSAGES: Record<string, string> = {
  no_code: "Request a code first.",
  expired: "That code has expired. Request a new one.",
  too_many_attempts: "Too many incorrect attempts. Request a new code.",
  invalid: "That code is not correct.",
};

export async function POST(req: Request) {
  const parsed = await parseBody(req, otpVerifySchema);
  if (!parsed.ok) return parsed.response;

  const phone = normalisePhone(parsed.data.phone);
  if (!phone) return badRequest("That does not look like a valid phone number.");

  const result = await verifyOtp(phone, parsed.data.code);
  if (!result.ok) {
    const detail = MESSAGES[result.error] ?? "Could not verify that code.";
    return problem(result.error === "too_many_attempts" ? 429 : 401, "Verification failed", detail, {
      code: result.error,
      ...("attemptsLeft" in result ? { attemptsLeft: result.attemptsLeft } : {}),
    });
  }

  const session = await issueSession(result.user);

  return ok({
    user: {
      id: result.user.id,
      phone: result.user.phone,
      name: result.user.name,
      role: result.user.role,
    },
    // Returned in the body so the Android app can store them; the web client
    // uses the httpOnly cookies set alongside.
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
  });
}
