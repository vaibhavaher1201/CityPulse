import { z } from "zod";

export const phoneSchema = z
  .string()
  .min(10, "Enter a valid phone number")
  .max(16, "Enter a valid phone number");

export const otpRequestSchema = z.object({ phone: phoneSchema });

export const otpVerifySchema = z.object({
  phone: phoneSchema,
  code: z.string().regex(/^\d{6}$/, "The code is 6 digits"),
});

export const staffLoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

export const coordinateSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const createReportSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyM: z.number().min(0).max(5000).default(30),
  categorySlug: z.string().min(1),
  description: z.string().max(2000).optional(),
  photoKeys: z.array(z.string().min(1)).max(5).default([]),
  /** Set when the citizen confirmed "yes, this is the same problem". */
  attachToIssueId: z.string().optional(),
  /** Set when the citizen was shown candidates and said "no, this is different". */
  forceNew: z.boolean().default(false),
  deviceInfo: z.string().max(300).optional(),
});

export type CreateReportInput = z.infer<typeof createReportSchema>;

export const precheckSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyM: z.number().min(0).max(5000).default(30),
  categorySlug: z.string().min(1),
  description: z.string().max(2000).optional(),
  /** Storage keys from /uploads. The server looks up the trusted pHash for each. */
  photoKeys: z.array(z.string().min(1)).max(5).default([]),
});

export type PrecheckInput = z.infer<typeof precheckSchema>;
