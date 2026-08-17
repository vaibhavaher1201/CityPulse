import { getObject } from "@/server/storage";

/** Serve locally-stored report photos in development. In production these are served from a CDN. */
export async function GET(_req: Request, ctx: { params: Promise<{ key: string[] }> }) {
  const { key } = await ctx.params;
  const path = key.join("/");

  if (path.includes("..")) {
    return new Response("Not found", { status: 404 });
  }

  const body = await getObject(path);
  if (!body) return new Response("Not found", { status: 404 });

  return new Response(new Uint8Array(body), {
    headers: {
      "content-type": "image/jpeg",
      "cache-control": "public, max-age=31536000, immutable",
    },
  });
}
