import { badRequest, ok, parseBody, tooManyRequests } from "@/lib/api";
import { otpRequestSchema } from "@/lib/schemas";
import { normalisePhone, requestOtp } from "@/server/auth/otp";

export async function POST(req: Request) {
  const parsed = await parseBody(req, otpRequestSchema);
  if (!parsed.ok) return parsed.response;

  const phone = normalisePhone(parsed.data.phone);
  if (!phone) return badRequest("That does not look like a valid phone number.");

  const result = await requestOtp(phone);
  if (!result.ok) {
    return tooManyRequests(
      `Please wait ${result.retryAfterSeconds}s before requesting another code.`,
      result.retryAfterSeconds,
    );
  }

  return ok({
    phone,
    expiresInSeconds: result.expiresInSeconds,
    // Only present in dev mode — lets you sign in without an SMS provider.
    devCode: result.devCode,
  });
}
