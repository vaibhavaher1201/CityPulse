"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

interface Category {
  id: string;
  slug: string;
  name: string;
  colour: string;
}

interface UploadedPhoto {
  key: string;
  thumbUrl: string;
  exif: { lat: number | null; lng: number | null };
}

type Position = { lat: number; lng: number; accuracyM: number; source: "gps" | "manual" | "exif" };

interface DuplicateCandidate {
  issueId: string;
  publicId: string;
  title: string;
  categoryName: string;
  distanceM: number;
  reportCount: number;
  score: number;
  thumbUrl: string | null;
}

export default function ReportForm({
  categories,
  initialCategory,
  cityCenter,
}: {
  categories: Category[];
  initialCategory?: string;
  cityCenter: { lat: number; lng: number };
}) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);

  const [photos, setPhotos] = useState<UploadedPhoto[]>([]);
  const [position, setPosition] = useState<Position | null>(null);
  const [geoState, setGeoState] = useState<"idle" | "locating" | "denied" | "unavailable">("idle");
  const [categorySlug, setCategorySlug] = useState(initialCategory ?? "");
  const [description, setDescription] = useState("");
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<DuplicateCandidate[] | null>(null);

  useEffect(() => {
    locate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function locate() {
    if (!("geolocation" in navigator)) {
      setGeoState("unavailable");
      return;
    }
    setGeoState("locating");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPosition({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyM: pos.coords.accuracy ?? 30,
          source: "gps",
        });
        setGeoState("idle");
      },
      (err) => {
        setGeoState(err.code === err.PERMISSION_DENIED ? "denied" : "unavailable");
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 },
    );
  }

  async function handleFiles(files: FileList | null) {
    if (!files?.length) return;
    setError(null);
    setUploading(true);
    try {
      for (const file of Array.from(files).slice(0, 5 - photos.length)) {
        const form = new FormData();
        form.append("file", file);
        const res = await fetch("/api/v1/uploads", { method: "POST", body: form });
        const data = await res.json();
        if (!res.ok) {
          if (res.status === 401) {
            router.push("/signin?next=/report");
            return;
          }
          throw new Error(data.detail ?? "Upload failed.");
        }
        setPhotos((p) => [...p, { key: data.key, thumbUrl: data.thumbUrl, exif: data.exif }]);

        // If the browser refused geolocation, fall back to the photo's own GPS tag.
        if (!position && typeof data.exif?.lat === "number" && typeof data.exif?.lng === "number") {
          setPosition({ lat: data.exif.lat, lng: data.exif.lng, accuracyM: 40, source: "exif" });
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function send(extra: { attachToIssueId?: string; forceNew?: boolean } = {}) {
    if (!position || !categorySlug) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/reports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          lat: position.lat,
          lng: position.lng,
          accuracyM: position.accuracyM,
          categorySlug,
          description: description.trim() || undefined,
          photoKeys: photos.map((p) => p.key),
          deviceInfo: navigator.userAgent.slice(0, 200),
          ...extra,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401) {
          router.push("/signin?next=/report");
          return;
        }
        throw new Error(data.detail ?? "Could not submit that report.");
      }

      // The server found close matches but is not confident enough to merge
      // silently. Ask rather than guess.
      if (data.needsConfirmation) {
        setCandidates(data.candidates);
        return;
      }

      router.push(`/issues/${data.issue.publicId}?submitted=1`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit that report.");
    } finally {
      setSubmitting(false);
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    void send();
  }

  const canSubmit = Boolean(position && categorySlug) && !submitting && !uploading;

  // ---- duplicate confirmation step -----------------------------------------
  if (candidates) {
    return (
      <div className="space-y-4">
        <div className="card">
          <h2 className="text-lg font-semibold">Is this the same problem?</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {candidates.length === 1 ? "Someone has" : "Others have"} reported something very close by. If
            it is the same thing, add your report to theirs — it carries more weight than a separate
            ticket.
          </p>
        </div>

        {candidates.map((c) => (
          <div key={c.issueId} className="card flex gap-4">
            {c.thumbUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={c.thumbUrl} alt="" className="h-24 w-24 shrink-0 rounded-lg object-cover" />
            ) : (
              <div className="grid h-24 w-24 shrink-0 place-items-center rounded-lg bg-slate-100 text-xs text-slate-400 dark:bg-slate-800">
                no photo
              </div>
            )}

            <div className="min-w-0 flex-1">
              <div className="font-mono text-xs text-slate-500">{c.publicId}</div>
              <div className="mt-0.5 font-medium">{c.title}</div>
              <div className="hint mt-1">
                {c.categoryName} · {c.distanceM} m away · {c.reportCount}{" "}
                {c.reportCount === 1 ? "report" : "reports"} · {Math.round(c.score * 100)}% match
              </div>
              <button
                type="button"
                className="btn-primary mt-3"
                disabled={submitting}
                onClick={() => void send({ attachToIssueId: c.issueId })}
              >
                Yes, add my report to this
              </button>
            </div>
          </div>
        ))}

        <div className="card">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            None of these match what you are reporting?
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-secondary"
              disabled={submitting}
              onClick={() => void send({ forceNew: true })}
            >
              No, mine is a different problem
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={submitting}
              onClick={() => setCandidates(null)}
            >
              Go back and edit
            </button>
          </div>
        </div>

        {error && (
          <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      {/* 1 — photo */}
      <section className="card">
        <h2 className="font-semibold">1. Add a photo</h2>
        <p className="hint mt-1">
          A photo is the strongest evidence, and it helps us tell your report apart from a different
          problem nearby. Up to 5.
        </p>

        <div className="mt-4 flex flex-wrap gap-3">
          {photos.map((p) => (
            <div key={p.key} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.thumbUrl} alt="" className="h-24 w-24 rounded-lg object-cover" />
              <button
                type="button"
                onClick={() => setPhotos((prev) => prev.filter((x) => x.key !== p.key))}
                className="absolute -right-2 -top-2 grid h-6 w-6 place-items-center rounded-full bg-slate-800 text-xs text-white"
                aria-label="Remove photo"
              >
                x
              </button>
            </div>
          ))}
          {photos.length < 5 && (
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              disabled={uploading}
              className="grid h-24 w-24 place-items-center rounded-lg border-2 border-dashed border-slate-300 text-sm text-slate-500 hover:border-brand-400 dark:border-slate-700"
            >
              {uploading ? "..." : "+ Photo"}
            </button>
          )}
        </div>

        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          capture="environment"
          multiple
          hidden
          onChange={(e) => handleFiles(e.target.files)}
        />
      </section>

      {/* 2 — location */}
      <section className="card">
        <h2 className="font-semibold">2. Confirm the location</h2>

        {position ? (
          <div className="mt-3 space-y-3">
            <div className="rounded-lg bg-slate-50 px-3 py-2.5 text-sm dark:bg-slate-800">
              <div className="font-mono">
                {position.lat.toFixed(6)}, {position.lng.toFixed(6)}
              </div>
              <div className="hint mt-0.5">
                {position.source === "gps" && `GPS accuracy ±${Math.round(position.accuracyM)} m`}
                {position.source === "exif" && "Taken from the photo's location tag"}
                {position.source === "manual" && "Entered manually"}
              </div>
            </div>
            <button type="button" onClick={locate} className="btn-secondary">
              Re-detect my location
            </button>
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            {geoState === "locating" && <p className="text-sm">Finding your location...</p>}
            {geoState === "denied" && (
              <p className="text-sm text-amber-700 dark:text-amber-300">
                Location permission was denied. Allow it in your browser, or enter coordinates below.
              </p>
            )}
            {geoState === "unavailable" && (
              <p className="text-sm text-amber-700 dark:text-amber-300">
                Could not read your location. Enter it manually below.
              </p>
            )}
            <div className="flex gap-2">
              <button type="button" onClick={locate} className="btn-secondary">
                Try again
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() =>
                  setPosition({ ...cityCenter, accuracyM: 500, source: "manual" })
                }
              >
                Use city centre
              </button>
            </div>
          </div>
        )}

        <p className="hint mt-3">
          An interactive map with a draggable pin lands in Phase 2 — until then the GPS reading is used
          as-is.
        </p>
      </section>

      {/* 3 — category */}
      <section className="card">
        <h2 className="font-semibold">3. What is the problem?</h2>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {categories.map((c) => (
            <label
              key={c.id}
              className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition ${
                categorySlug === c.slug
                  ? "border-brand-500 bg-brand-50 dark:bg-brand-900/20"
                  : "border-slate-200 hover:border-slate-300 dark:border-slate-700"
              }`}
            >
              <input
                type="radio"
                name="category"
                value={c.slug}
                checked={categorySlug === c.slug}
                onChange={() => setCategorySlug(c.slug)}
                className="sr-only"
              />
              <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: c.colour }} />
              {c.name}
            </label>
          ))}
        </div>
      </section>

      {/* 4 — description */}
      <section className="card">
        <h2 className="font-semibold">4. Describe it (optional)</h2>
        <textarea
          className="input mt-3 min-h-[100px]"
          maxLength={2000}
          placeholder="Which side of the road? How long has it been like this? Anything that helps the crew find it."
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </section>

      {error && (
        <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
          {error}
        </p>
      )}

      <div className="flex items-center gap-3">
        <button className="btn-primary" disabled={!canSubmit}>
          {submitting ? "Submitting..." : "Submit report"}
        </button>
        {!position && <span className="hint">Waiting for a location</span>}
        {position && !categorySlug && <span className="hint">Pick a category</span>}
      </div>
    </form>
  );
}
