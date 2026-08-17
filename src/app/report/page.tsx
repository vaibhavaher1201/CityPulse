import { redirect } from "next/navigation";
import ReportForm from "@/components/report/ReportForm";
import { getCurrentUser } from "@/server/auth/session";
import { prisma } from "@/server/db";
import { CITY_CONFIG } from "@/lib/env";

export const dynamic = "force-dynamic";

export default async function ReportPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/signin?next=/report");

  const { category } = await searchParams;
  const categories = await prisma.category.findMany({
    orderBy: { name: "asc" },
    select: { id: true, slug: true, name: true, colour: true },
  });

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-2xl font-bold">Report a problem</h1>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
        Four short steps. If others have already reported the same thing, your report is added to theirs
        rather than creating a duplicate ticket.
      </p>
      <div className="mt-6">
        <ReportForm
          categories={categories}
          initialCategory={category}
          cityCenter={{ lat: CITY_CONFIG.lat, lng: CITY_CONFIG.lng }}
        />
      </div>
    </div>
  );
}
