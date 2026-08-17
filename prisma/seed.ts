/**
 * Seed Nashik: city, wards (with polygons), departments, categories, routing rules,
 * demo staff, and a handful of demo issues including one deliberately duplicated
 * pothole so the Phase 3 dedupe work has something to collapse.
 *
 * Safe to re-run: everything is upserted, demo issues are cleared first.
 */
import { PrismaClient, Role, Severity, IssueStatus } from "@prisma/client";
import { hashPassword } from "../src/server/auth/password";
import { CITY, DIVISIONS, DEPARTMENTS, CATEGORIES, LANDMARKS, buildWards } from "./nashik";

const prisma = new PrismaClient();

async function main() {
  console.log(`Seeding ${CITY.name}...`);

  // ------------------------------------------------------------------ city
  const existingCity = await prisma.city.findFirst({ where: { name: CITY.name } });
  const city = existingCity
    ? await prisma.city.update({ where: { id: existingCity.id }, data: CITY })
    : await prisma.city.create({ data: CITY });
  console.log(`  city: ${city.name} (${city.id})`);

  // ------------------------------------------------------------------ departments
  const departments = new Map<string, string>();
  for (const d of DEPARTMENTS) {
    const dept = await prisma.department.upsert({
      where: { cityId_slug: { cityId: city.id, slug: d.slug } },
      update: { name: d.name, contactEmail: d.contactEmail, contactPhone: d.contactPhone },
      create: { cityId: city.id, ...d },
    });
    departments.set(d.slug, dept.id);
  }
  console.log(`  departments: ${departments.size}`);

  // ------------------------------------------------------------------ categories
  const categories = new Map<string, string>();
  for (const c of CATEGORIES) {
    const { department, siblingSlugs, ...rest } = c;
    const cat = await prisma.category.upsert({
      where: { slug: c.slug },
      update: {
        ...rest,
        siblingSlugs: [...siblingSlugs],
        defaultDepartmentId: departments.get(department)!,
      },
      create: {
        ...rest,
        siblingSlugs: [...siblingSlugs],
        defaultDepartmentId: departments.get(department)!,
      },
    });
    categories.set(c.slug, cat.id);
  }
  console.log(`  categories: ${categories.size}`);

  // ------------------------------------------------------------------ wards
  // Prisma cannot write geometry columns, so the boundary goes in via raw SQL.
  const wardSeeds = buildWards();
  const wardIds = new Map<number, string>();

  for (const w of wardSeeds) {
    const ward = await prisma.ward.upsert({
      where: { cityId_number: { cityId: city.id, number: w.number } },
      update: { name: w.name, division: w.division, population: w.population },
      create: {
        cityId: city.id,
        number: w.number,
        name: w.name,
        division: w.division,
        population: w.population,
      },
    });
    wardIds.set(w.number, ward.id);

    const geojson = JSON.stringify({ type: "MultiPolygon", coordinates: w.polygons });
    await prisma.$executeRaw`
      UPDATE "Ward"
      SET boundary = ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(${geojson}), 4326))
      WHERE id = ${ward.id}
    `;
  }
  console.log(`  wards: ${wardSeeds.length} across ${DIVISIONS.length} divisions`);

  // ------------------------------------------------------------------ routing rules
  // Default: every ward routes a category to that category's default department.
  // A real deployment overrides individual (category, ward) pairs here.
  let ruleCount = 0;
  for (const c of CATEGORIES) {
    for (const w of wardSeeds) {
      await prisma.routingRule.upsert({
        where: {
          categoryId_wardId: {
            categoryId: categories.get(c.slug)!,
            wardId: wardIds.get(w.number)!,
          },
        },
        update: { departmentId: departments.get(c.department)! },
        create: {
          categoryId: categories.get(c.slug)!,
          wardId: wardIds.get(w.number)!,
          departmentId: departments.get(c.department)!,
        },
      });
      ruleCount++;
    }
  }
  console.log(`  routing rules: ${ruleCount}`);

  // ------------------------------------------------------------------ staff
  const staffPassword = await hashPassword("citypulse123");

  await prisma.user.upsert({
    where: { email: "admin@nmc.gov.in" },
    update: { password: staffPassword, role: Role.ADMIN },
    create: {
      email: "admin@nmc.gov.in",
      name: "NMC Administrator",
      password: staffPassword,
      role: Role.ADMIN,
    },
  });

  for (const d of DEPARTMENTS) {
    await prisma.user.upsert({
      where: { email: `${d.slug}@nmc.gov.in` },
      update: { password: staffPassword, role: Role.DEPT_HEAD, departmentId: departments.get(d.slug)! },
      create: {
        email: `${d.slug}@nmc.gov.in`,
        name: `${d.name} Head`,
        password: staffPassword,
        role: Role.DEPT_HEAD,
        departmentId: departments.get(d.slug)!,
      },
    });
  }
  console.log(`  staff: 1 admin + ${DEPARTMENTS.length} department heads (password: citypulse123)`);

  // ------------------------------------------------------------------ demo citizens
  const citizens: Awaited<ReturnType<typeof prisma.user.upsert>>[] = [];
  for (let i = 1; i <= 12; i++) {
    const phone = `+9198${String(90000000 + i).slice(0, 8)}`;
    citizens.push(
      await prisma.user.upsert({
        where: { phone },
        update: {},
        create: { phone, name: `Citizen ${i}`, role: Role.CITIZEN },
      }),
    );
  }
  console.log(`  citizens: ${citizens.length}`);

  // ------------------------------------------------------------------ demo issues
  await prisma.issue.deleteMany({ where: { cityId: city.id } });

  const slugs = CATEGORIES.map((c) => c.slug);
  let created = 0;

  async function makeIssue(opts: {
    slug: string;
    lat: number;
    lng: number;
    title: string;
    reporters: number;
    status?: IssueStatus;
    daysAgo?: number;
  }) {
    const cat = CATEGORIES.find((c) => c.slug === opts.slug)!;
    const categoryId = categories.get(opts.slug)!;
    const firstReportedAt = new Date(Date.now() - (opts.daysAgo ?? 2) * 86_400_000);

    const wardId = await resolveWard(city.id, opts.lat, opts.lng);
    const publicId = await nextPublicId();

    const issue = await prisma.issue.create({
      data: {
        publicId,
        cityId: city.id,
        categoryId,
        wardId,
        departmentId: departments.get(cat.department)!,
        lat: opts.lat,
        lng: opts.lng,
        title: opts.title,
        status: opts.status ?? IssueStatus.OPEN,
        severity: opts.reporters > 20 ? Severity.CRITICAL : opts.reporters > 5 ? Severity.HIGH : Severity.MEDIUM,
        severityScore: Math.min(100, 20 + opts.reporters * 2),
        reportCount: opts.reporters,
        firstReportedAt,
        slaDueAt: new Date(firstReportedAt.getTime() + cat.defaultSlaHours * 3_600_000),
      },
    });

    // Scatter member reports around the issue, as real GPS would.
    for (let i = 0; i < opts.reporters; i++) {
      const jitter = cat.dedupeRadiusM / 111_320; // metres -> degrees, roughly
      await prisma.report.create({
        data: {
          issueId: issue.id,
          reporterId: citizens[i % citizens.length].id,
          lat: opts.lat + (Math.random() - 0.5) * jitter,
          lng: opts.lng + (Math.random() - 0.5) * jitter,
          accuracyM: 8 + Math.random() * 25,
          categoryId,
          description: i === 0 ? opts.title : `Same problem — reported again (#${i + 1})`,
          dedupeMethod: i === 0 ? "NONE" : "AUTO",
          dedupeScore: i === 0 ? null : 0.86 + Math.random() * 0.13,
          createdAt: new Date(firstReportedAt.getTime() + i * 3_600_000),
        },
      });
    }

    await prisma.issueEvent.create({
      data: { issueId: issue.id, type: "CREATED", createdAt: firstReportedAt },
    });

    created++;
    return issue;
  }

  // The headline case from the brief: one pothole, fifty reports, one ticket.
  await makeIssue({
    slug: "pothole",
    lat: 19.9975,
    lng: 73.7898,
    title: "Large pothole at CBS Chowk causing two-wheeler skids",
    reporters: 50,
    daysAgo: 6,
  });

  // A spread of ordinary issues at real landmarks.
  const statuses: IssueStatus[] = [
    IssueStatus.OPEN,
    IssueStatus.ACKNOWLEDGED,
    IssueStatus.ASSIGNED,
    IssueStatus.IN_PROGRESS,
    IssueStatus.RESOLVED,
  ];

  for (const [i, place] of LANDMARKS.entries()) {
    const slug = slugs[i % slugs.length];
    const cat = CATEGORIES.find((c) => c.slug === slug)!;
    await makeIssue({
      slug,
      lat: place.lat + (Math.random() - 0.5) * 0.004,
      lng: place.lng + (Math.random() - 0.5) * 0.004,
      title: `${cat.name} near ${place.name}`,
      reporters: 1 + Math.floor(Math.random() * 9),
      status: statuses[i % statuses.length],
      daysAgo: 1 + Math.floor(Math.random() * 25),
    });
  }

  console.log(`  demo issues: ${created}`);

  const reportTotal = await prisma.report.count();
  console.log(`  demo reports: ${reportTotal}`);
  console.log("Seed complete.");
}

/** Point-in-polygon ward lookup, the same call the API uses. */
async function resolveWard(cityId: string, lat: number, lng: number): Promise<string | null> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Ward"
    WHERE "cityId" = ${cityId}
      AND boundary IS NOT NULL
      AND ST_Contains(boundary, ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326))
    LIMIT 1
  `;
  return rows[0]?.id ?? null;
}

async function nextPublicId(): Promise<string> {
  const year = new Date().getFullYear();
  const key = `issue:${year}`;
  const rows = await prisma.$queryRaw<{ value: number }[]>`
    INSERT INTO "Counter" (key, value) VALUES (${key}, 1)
    ON CONFLICT (key) DO UPDATE SET value = "Counter".value + 1
    RETURNING value
  `;
  return `CP-${year}-${String(rows[0].value).padStart(4, "0")}`;
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
