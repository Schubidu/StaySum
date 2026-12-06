// Run the Worker contract against the activated configuration in a separate
// Node test process with its own in-memory D1 and mock issuer.
process.env.STAYSUM_TEST_ADMIN_MODE = "production";
await import("./worker.node-test.mjs");
