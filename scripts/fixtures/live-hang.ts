// A child that never sends readiness, to exercise bounded startup cleanup.
process.on("message", () => undefined);
