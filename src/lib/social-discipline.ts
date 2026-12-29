import { disciplineLabel } from "@/lib/i18n/taxonomy";

export function socialDiscipline(ids: readonly string[] = [], locale = "cs") {
  const values = new Set(ids.map((id) => (id === "road_race" ? "road" : id)));
  if (values.has("mtb") && values.has("gravel")) values.delete("xcm");
  if (values.size > 1) values.delete("other");
  return [...values].map((id) => disciplineLabel(id, locale)).join(" / ");
}
