import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

const maxBytes = 3 * 1024 * 1024;
const driveEntry = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{10,128}$/),
  name: z.string().min(1).max(255),
  mimeType: z.enum(["text/plain", "application/pdf"]),
  bytes: z.number().int().positive().max(maxBytes),
});

export function localResumeName(filename: string) {
  return filename.replace(/^drive-[a-f0-9]{16}--/, "");
}

async function download(entry: z.infer<typeof driveEntry>) {
  let url = new URL("https://drive.google.com/uc");
  url.search = new URLSearchParams({ export: "download", id: entry.id }).toString();
  const signal = AbortSignal.timeout(12000);
  for (let redirects = 0; redirects < 3; redirects++) {
    const res = await fetch(url, { redirect: "manual", signal });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      await res.body?.cancel();
      if (!location) throw Error("Drive response had no download location.");
      url = new URL(location, url);
      if (url.username || url.password || ![
        "https://drive.google.com", "https://drive.usercontent.google.com",
      ].includes(url.origin)) throw Error("Drive redirected outside its download hosts.");
      continue;
    }
    if (!res.ok || !res.body || /text\/html/i.test(res.headers.get("content-type") ?? "")) {
      await res.body?.cancel();
      throw Error("Drive did not return a resume file.");
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      received += part.value.byteLength;
      if (received > entry.bytes) {
        await reader.cancel();
        throw Error("Drive file exceeded its listed size.");
      }
      chunks.push(part.value);
    }
    if (received !== entry.bytes) throw Error("Drive file size has changed.");
    const bytes = Buffer.concat(chunks);
    if (entry.mimeType === "application/pdf" && bytes.subarray(0, 5).toString() !== "%PDF-")
      throw Error("Drive file is not a PDF.");
    return bytes;
  }
  throw Error("Drive download exceeded the redirect limit.");
}

const IntakeState = Annotation.Root({
  downloaded: Annotation<number>(),
  unavailable: Annotation<number>(),
  pending: Annotation<number>(),
  total: Annotation<number | undefined>(),
});

export function createDriveResumeIntake(directory: string, indexBatch: () => Promise<void>) {
  let offset = 0;
  let snapshot: { version: string; entries: z.infer<typeof driveEntry>[] } | undefined;
  const manifest = path.join(directory, "manifest.ndjson");
  const graph = new StateGraph(IntakeState)
    .addNode("download_drive_resumes", async () => {
      let downloaded = 0;
      let unavailable = 0;
      try {
        const stat = await lstat(manifest);
        const version = [stat.size, stat.mtimeMs, stat.ino].join(":");
        if (snapshot?.version !== version) {
          const entries: z.infer<typeof driveEntry>[] = [];
          for (const row of (await readFile(manifest, "utf8")).split(/\r?\n/)) {
            if (!row.trim()) continue;
            const entry = driveEntry.safeParse(JSON.parse(row));
            if (entry.success) entries.push(entry.data);
          }
          snapshot = { version, entries };
          offset = 0;
        }
        const rows = snapshot.entries;
        const batch = [];
        for (let checked = 0; checked < rows.length && batch.length < 12; checked++) {
          const entry = rows[offset];
          offset = (offset + 1) % rows.length;
          const prefix = createHash("sha256").update(entry.id).digest("hex").slice(0, 16);
          const extension = entry.mimeType === "application/pdf" ? ".pdf" : ".txt";
          const name = entry.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/\.(pdf|txt)$/i, "").slice(0, 120);
          const file = path.join(directory, `drive-${prefix}--${name}${extension}`);
          const stat = await lstat(file).catch(() => null);
          if (stat?.isFile() && stat.size === entry.bytes) continue;
          batch.push({ entry, file });
        }
        for (let start = 0; start < batch.length; start += 4) {
          await Promise.all(batch.slice(start, start + 4).map(async ({ entry, file }) => {
            const temp = file + "." + randomUUID() + ".partial";
            try {
              await writeFile(temp, await download(entry), { flag: "wx" });
              await rename(temp, file);
              downloaded++;
            } catch {
              unavailable++;
              await unlink(temp).catch(() => {});
            }
          }));
        }
        return { downloaded, unavailable, pending: batch.length, total: rows.length };
      } catch {
        return { downloaded, unavailable: unavailable + 1, pending: 0 };
      }
    })
    .addNode("index_resumes_locally", async () => {
      await indexBatch();
      return {};
    })
    .addEdge(START, "download_drive_resumes")
    .addEdge("download_drive_resumes", "index_resumes_locally")
    .addEdge("index_resumes_locally", END)
    .compile();
  return () => graph.invoke({});
}
