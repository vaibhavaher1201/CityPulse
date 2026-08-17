import { cookies } from "next/headers";
import { createHash, randomBytes } from "node:crypto";
import type { Role } from "@prisma/client";
import { prisma } from "@/server/db";
import { env } from "@/lib/env";
import { signAccessToken, verifyAccessToken, type AccessClaims } from "./jwt";

export const ACCESS_COOKIE = "cp_access";
export const REFRESH_COOKIE = "cp_refresh";

const REFRESH_DAYS = 30;

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export async function issueSession(user: { id: string; role: Role; name: string | null }) {
  const accessToken = await signAccessToken({ sub: user.id, role: user.role, name: user.name });

  const refreshToken = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + REFRESH_DAYS * 86_400_000);
  await prisma.refreshToken.create({
    data: { userId: user.id, tokenHash: sha256(refreshToken), expiresAt },
  });

  const jar = await cookies();
  const secure = process.env.NODE_ENV === "production";
  jar.set(ACCESS_COOKIE, accessToken, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 60 * 60,
  });
  jar.set(REFRESH_COOKIE, refreshToken, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: REFRESH_DAYS * 86_400,
  });

  return { accessToken, refreshToken, expiresAt };
}

export async function clearSession() {
  const jar = await cookies();
  const refresh = jar.get(REFRESH_COOKIE)?.value;
  if (refresh) {
    await prisma.refreshToken.updateMany({
      where: { tokenHash: sha256(refresh), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
  jar.delete(ACCESS_COOKIE);
  jar.delete(REFRESH_COOKIE);
}

/**
 * Resolve the caller from either the session cookie (web) or an
 * `Authorization: Bearer` header (the Android app will use the same endpoints).
 */
export async function getClaims(req?: Request): Promise<AccessClaims | null> {
  const bearer = req?.headers.get("authorization");
  if (bearer?.startsWith("Bearer ")) {
    return verifyAccessToken(bearer.slice(7));
  }
  const jar = await cookies();
  const token = jar.get(ACCESS_COOKIE)?.value;
  return token ? verifyAccessToken(token) : null;
}

export async function getCurrentUser(req?: Request) {
  const claims = await getClaims(req);
  if (!claims) return null;
  const user = await prisma.user.findUnique({
    where: { id: claims.sub },
    select: {
      id: true,
      name: true,
      phone: true,
      email: true,
      role: true,
      isBlocked: true,
      departmentId: true,
      wardId: true,
    },
  });
  if (!user || user.isBlocked) return null;
  return user;
}

export async function redeemRefreshToken(rawToken: string) {
  const record = await prisma.refreshToken.findUnique({
    where: { tokenHash: sha256(rawToken) },
    include: { user: true },
  });
  if (!record || record.revokedAt || record.expiresAt < new Date()) return null;
  if (record.user.isBlocked) return null;

  // Rotate: a refresh token is single-use.
  await prisma.refreshToken.update({
    where: { id: record.id },
    data: { revokedAt: new Date() },
  });
  return issueSession(record.user);
}

export function isStaff(role: Role) {
  return role === "STAFF" || role === "DEPT_HEAD" || role === "ADMIN";
}

export const OTP_TTL = () => env().OTP_TTL_SECONDS;
