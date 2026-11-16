import type { Build } from "./schema.ts";

export function required<T>(
  value: T | null | undefined,
  message = "Missing validated build data."
): T {
  if (value === undefined || value === null) {
    throw new Error(message);
  }
  return value;
}
export const approvedPlan = (build: Build) =>
  required(build.approvedPlan, "An approved plan is required.");
