/** What NSE takes for each signed form (v1.9.8, detailed FAQ) — safe in the browser. */
export type UploadKind = "mandate" | "fatca" | "aof" | "cheque";

export const UPLOAD_RULES: Record<UploadKind, { ext: string[]; maxMb: number; text: string }> = {
  mandate: { ext: ["jpg", "jpeg", "png", "pdf", "tif", "tiff"], maxMb: 5, text: "a JPG, PNG, TIFF or PDF" },
  fatca: { ext: ["tif", "tiff", "jpg", "jpeg", "pdf"], maxMb: 3, text: "a JPG, TIFF or PDF (not PNG)" },
  aof: { ext: ["tif", "tiff", "jpg", "jpeg", "pdf"], maxMb: 2, text: "a JPG, TIFF or PDF (not PNG)" },
  cheque: { ext: ["jpg", "jpeg", "png"], maxMb: 2, text: "a JPG or PNG photo (not PDF)" },
};

/** The largest of them: what the upload route accepts before the form is known. */
export const UPLOAD_MAX_BYTES = 5 * 1024 * 1024;

export const uploadAccept = (k: UploadKind) => UPLOAD_RULES[k].ext.map((e) => `.${e}`).join(",");
