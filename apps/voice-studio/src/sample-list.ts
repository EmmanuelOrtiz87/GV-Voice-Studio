/** Minimum fields rendered by both panels. Consent is evaluated separately. */
export function validSampleList(rows: unknown): boolean {
  return (
    Array.isArray(rows) &&
    rows.every(
      (row) =>
        row &&
        typeof row.id === 'string' &&
        row.id.length > 0 &&
        typeof row.label === 'string' &&
        typeof row.refFilename === 'string' &&
        typeof row.engine === 'string' &&
        (row.refText == null || typeof row.refText === 'string'),
    )
  );
}
