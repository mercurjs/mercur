// JSON.stringify leaves "<" as-is, so a value containing "</script>" would end the
// <script type="application/ld+json"> block. The \u escapes are still valid JSON.
export const serializeJsonLd = (data: Record<string, unknown>) =>
  JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
