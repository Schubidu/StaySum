import { createMiddleware, createStart } from "@tanstack/react-start";
import { unavailable } from "./request-boundary.mjs";

// Handle route failures before Start's generic HTTP error handler. D1 and
// request parsing errors must only produce the existing generic response.
const adminErrors = createMiddleware().server(async ({ next }) => {
  try {
    return await next();
  } catch {
    return unavailable();
  }
});

export const startInstance = createStart(() => ({ requestMiddleware: [adminErrors] }));
