import { ok, parseBody, unauthorized } from "@/lib/api";
import { staffLoginSchema } from "@/lib/schemas";
import { prisma } from "@/server/db";
import { verifyPassword } from "@/server/auth/password";
import { issueSession, isStaff } from "@/server/auth/session";

export async function POST(req: Request) {
  const parsed = await parseBody(req, staffLoginSchema);
  if (!parsed.ok) return parsed.response;

  const user = await prisma.user.findUnique({
    where: { email: parsed.data.email.toLowerCase() },
  });

  // Same response for unknown email and wrong password — don't leak which staff
  // accounts exist.
  const generic = unauthorized("Incorrect email or password.");
  if (!user?.password || user.isBlocked || !isStaff(user.role)) return generic;

  const valid = await verifyPassword(parsed.data.password, user.password);
  if (!valid) return generic;

  const session = await issueSession(user);

  return ok({
    user: { id: user.id, email: user.email, name: user.name, role: user.role, departmentId: user.departmentId },
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
  });
}
