/**
 * Clerk's request hook: reads the session cookie on each matched request so
 * ``auth()`` works in route handlers (the ``/api/rag`` proxy asks it for the
 * session token it forwards to FastAPI). It blocks nothing itself; the API
 * decides which routes need a signed-in user. Next.js 16 calls this file
 * ``proxy.ts`` (``middleware.ts`` before).
 */

import { clerkMiddleware } from "@clerk/nextjs/server";

export default clerkMiddleware();

export const config = {
  matcher: [
    // Every page, skipping Next.js internals and static files.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // Always the API routes, where the session token is read.
    "/(api|trpc)(.*)",
    // Clerk's own frontend API routes.
    "/__clerk/(.*)",
  ],
};
