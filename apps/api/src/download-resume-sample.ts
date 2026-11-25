import { mkdir, open, rename, stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { inbox, talentRoot } from "./resume-index.js";

const revision = "3ecd09129f65955e743aacf67f2785fcee10d461";
const base =
  "https://raw.githubusercontent.com/jijunhao/SyntheticResumeData/" + revision;
const limit = 3 * 1024 * 1024;

async function download(url: string, destination: string) {
  if (
    await stat(destination).then(
      (s) => s.isFile() && s.size > 0,
      () => false,
    )
  )
    return;
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok || !response.body)
    throw new Error("Download failed: HTTP " + response.status);
  const temporary = destination + ".part";
  const file = await open(temporary, "w");
  let received = 0;
  try {
    await pipeline(
      Readable.fromWeb(response.body as any),
      async function* (source) {
        for await (const chunk of source) {
          received += chunk.length;
          if (received > limit)
            throw new Error("Download exceeded size limit.");
          yield chunk;
        }
      },
      file.createWriteStream(),
    );
  } finally {
    await file.close();
  }
  await rename(temporary, destination);
}

await mkdir(inbox, { recursive: true });
await download(
  base + "/LICENSE",
  path.join(talentRoot, "SynthResume-LICENSE.txt"),
);
const sampleSize = 102; // Two reserves for PDFs without an extractable text layer.
for (let start = 1; start <= sampleSize; start += 5) {
  await Promise.all(
    Array.from({ length: Math.min(5, sampleSize - start + 1) }, (_, i) => {
      const id = start + i;
      return download(
        base + "/resume_list_pdf/" + id + ".pdf",
        path.join(inbox, "synthresume-" + id + ".pdf"),
      );
    }),
  );
}
console.log("SynthResume PDFs ready: " + sampleSize);
