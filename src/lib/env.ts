import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(16, "JWT_SECRET must be at least 16 characters"),
  JWT_ACCESS_TTL: z.string().default("15m"),
  JWT_REFRESH_TTL: z.string().default("30d"),
  OTP_DEV_MODE: z
    .string()
    .default("true")
    .transform((v) => v === "true"),
  OTP_TTL_SECONDS: z.coerce.number().default(300),
  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  STORAGE_LOCAL_DIR: z.string().default("./storage"),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().optional(),
  S3_ENDPOINT: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_PUBLIC_BASE_URL: z.string().optional(),
}).superRefine((cfg, ctx) => {
  // Fail at startup rather than on the first photo upload in production.
  if (cfg.STORAGE_DRIVER !== "s3") return;
  for (const key of ["S3_BUCKET", "S3_ENDPOINT", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const) {
    if (!cfg[key]) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [key],
        message: `required when STORAGE_DRIVER="s3"`,
      });
    }
  }
});

let cached: z.infer<typeof schema> | null = null;

/** Validated server-side env. Called lazily so `next build` doesn't need a database. */
export function env() {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}\n\nCopy .env.example to .env and fill it in.`);
  }
  cached = parsed.data;
  return cached;
}

export const CITY_CONFIG = {
  name: process.env.NEXT_PUBLIC_CITY_NAME ?? "Nashik",
  lat: Number(process.env.NEXT_PUBLIC_CITY_LAT ?? 19.9975),
  lng: Number(process.env.NEXT_PUBLIC_CITY_LNG ?? 73.7898),
  mapStyle:
    process.env.NEXT_PUBLIC_MAP_STYLE ??
    "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
};
