import { ok } from "@/lib/api";
import { prisma } from "@/server/db";

export const revalidate = 300;

export async function GET() {
  const categories = await prisma.category.findMany({
    orderBy: { name: "asc" },
    select: {
      id: true,
      slug: true,
      name: true,
      icon: true,
      colour: true,
      defaultSlaHours: true,
      defaultDepartment: { select: { name: true } },
    },
  });
  return ok({ categories });
}
