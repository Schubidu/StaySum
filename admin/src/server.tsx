import { createStartHandler, StartServer } from "@tanstack/react-start/server";
import { renderToReadableStream } from "react-dom/server";
import { createAdminWorker, reply, unavailable, type AdminActions } from "./request-boundary.mjs";

declare module "@tanstack/react-router" {
  interface Register {
    server: { requestContext: { admin: AdminActions } };
  }
}

// Native links and forms require no hydration. Render only the routed HTML;
// Start's serialization and bootstrap scripts must stay out of private pages.
const start = createStartHandler(async ({ request, router }) => {
  if (router.state.matches.some(match => match.status !== "success")) return unavailable();
  let failed = false;
  const stream = await renderToReadableStream(<StartServer router={router} />, {
    signal: request.signal,
    onError: () => { failed = true; },
  });
  // Wait for all Suspense boundaries before reading; React needs no scripts
  // to reveal content that has already finished rendering.
  await stream.allReady;
  if (failed) {
    await stream.cancel();
    return unavailable();
  }
  const html = await new Response(stream).text();
  const isReview = new URL(request.url).pathname === "/";
  return reply(html, 200, {
    "Content-Type": "text/html; charset=utf-8",
    ...(isReview ? { "Referrer-Policy": "same-origin" } : {}),
  });
});

export default createAdminWorker((request, admin) => {
  const path = new URL(request.url).pathname;
  if (path === "/" || path === "/signed-out") {
    // These pages always return HTML, as they did before Start negotiated Accept.
    const headers = new Headers(request.headers);
    headers.set("Accept", "text/html");
    request = new Request(request, { headers });
  }
  return start(request, { context: { admin } });
});
