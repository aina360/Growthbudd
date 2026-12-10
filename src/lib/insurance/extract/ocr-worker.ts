/**
 * The one way this app starts a tesseract.js OCR worker.
 *
 * - The English model downloads once and is cached in the temp folder (the app
 *   directory is not writable for the app user in the container).
 * - tesseract.js handles a failed start badly. Without an `errorHandler` it re-throws
 *   the failure (e.g. the model download refused) on its own tick, outside any
 *   try/catch, and the whole Node process exits. With one, `createWorker` swallows the
 *   failure and its promise NEVER settles. So the handler rejects a promise of ours,
 *   and a time limit covers anything else: the caller always gets an answer, and the
 *   policy upload then keeps the document on our server (pipeline.ts) instead of
 *   hanging or taking the server down.
 * - A worker that failed to start cannot be terminated (tesseract never hands it
 *   back), so after a failure OCR is not tried again for a while — one stuck thread,
 *   not one per upload.
 * - A job that fails AFTER the worker started rejects its own promise (recognize).
 */
import { tmpdir } from "node:os";
import type { Worker } from "tesseract.js";

const START_LIMIT_MS = 45_000;
const COOL_DOWN_MS = 10 * 60_000;
let unavailableUntil = 0;

export class OcrUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OcrUnavailableError";
  }
}

export async function createOcrWorker(): Promise<Worker> {
  if (Date.now() < unavailableUntil) throw new OcrUnavailableError("OCR failed to start recently; not retrying yet");
  const { createWorker } = await import("tesseract.js");

  let fail: (e: Error) => void = () => {};
  const failed = new Promise<never>((_, reject) => {
    fail = reject;
  });
  // A job that fails after the worker started also calls the handler; nobody is
  // waiting on `failed` by then, and an unhandled rejection would exit the process.
  failed.catch(() => {});
  const timer = setTimeout(() => fail(new OcrUnavailableError("OCR did not start in time")), START_LIMIT_MS);
  timer.unref?.();
  const starting = createWorker("eng", 1, {
    cachePath: tmpdir(),
    errorHandler: (e: unknown) => {
      console.error("[ocr] tesseract job failed", e);
      fail(new OcrUnavailableError(`OCR failed: ${String(e).slice(0, 200)}`));
    },
  });
  try {
    return await Promise.race([starting, failed]);
  } catch (e) {
    unavailableUntil = Date.now() + COOL_DOWN_MS;
    // Should it start after all, do not leave it running.
    starting.then((w) => w.terminate()).catch(() => {});
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
