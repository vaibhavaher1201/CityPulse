import { ok, unauthorized } from "@/lib/api";
import { clearSession, getCurrentUser } from "@/server/auth/session";

export async function GET(req: Request) {
  const user = await getCurrentUser(req);
  if (!user) return unauthorized();
  return ok({ user });
}

/** Sign out. */
export async function DELETE() {
  await clearSession();
  return ok({ signedOut: true });
}
