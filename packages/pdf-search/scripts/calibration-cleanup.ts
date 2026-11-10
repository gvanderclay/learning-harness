import { rm } from "node:fs/promises";

/** Finalize only the manual calibration's fresh private directory. */
export async function cleanupCalibration(
  root: string,
  dispose: () => Promise<void>
): Promise<void> {
  let disposalFailure: { error: unknown } | undefined;
  let removalFailure: { error: unknown } | undefined;
  try {
    await dispose();
  } catch (error) {
    disposalFailure = { error };
  } finally {
    // Private book artifacts must not outlive the run merely because native
    // disposal failed. Removal is independent; report errors after both attempts.
    try {
      await rm(root, { force: true, recursive: true });
    } catch (error) {
      removalFailure = { error };
    }
  }
  if (disposalFailure && removalFailure) {
    throw new AggregateError(
      [disposalFailure.error, removalFailure.error],
      "Calibration disposal and private-directory removal both failed",
      { cause: disposalFailure.error }
    );
  }
  if (disposalFailure) {
    throw disposalFailure.error;
  }
  if (removalFailure) {
    throw removalFailure.error;
  }
}
