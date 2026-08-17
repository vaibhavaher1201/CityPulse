import { cookies } from "next/headers";
import { z } from "zod";
import { ok, unauthorized } from "@/lib/api";
import { REFRESH_COOKIE, redeemRefreshToken } from "@/server/auth/session";

const bodySchema = z.object({ refreshToken: z.string().optional() });

export async function POST(req: Request) {
  let bodyToken: string | undefined;
  try {
    bodyToken = bodySchema.parse(await req.json()).refreshToken;
  } catch {
    // No body is fine — the web client relies on the cookie.
  }

  const jar = await cookies();
  const token = bodyToken ?? jar.get(REFRESH_COOKIE)?.value;
  if (!token) return unauthorized("No refresh token supplied.");

  const session = await redeemRefreshToken(token);
  if (!session) return unauthorized("That session has expired. Sign in again.");

  return ok({ accessToken: session.accessToken, refreshToken: session.refreshToken });
}
