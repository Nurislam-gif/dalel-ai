// Статус части и проверки (docs/PROMPTS-and-SCHEMAS.md §11). Решает код, статус от ИИ не используется.
export type PartState = "found" | "partial" | "not_found" | "not_checked" | "ambiguous";
export type CheckState = "found" | "partial" | "not_found" | "ambiguous" | "conflict" | "not_checked" | "not_applicable";

export function aggregate(parts: PartState[], conflict = false): CheckState {
  if (conflict) return "conflict";
  if (parts.includes("ambiguous")) return "ambiguous";
  const hasPartialOrMissing = parts.some((p) => p === "partial" || p === "not_found");
  if (parts.includes("not_checked") && !hasPartialOrMissing) return "not_checked";
  if (parts.length > 0 && parts.every((p) => p === "found")) return "found";
  if (!parts.some((p) => p === "found" || p === "partial")) return "not_found";
  return "partial";
}
