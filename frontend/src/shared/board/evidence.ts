// Links to an evidence item's file.

/** The evidence file, shown in the browser (an image, a PDF). */
export function evidenceUrl(id: string): string {
  return `/v1/evidence/${id}/download?inline=true`;
}

/** The evidence file, downloaded as an attachment. */
export function evidenceDownloadUrl(id: string): string {
  return `/v1/evidence/${id}/download`;
}
