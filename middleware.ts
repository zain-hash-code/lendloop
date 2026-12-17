import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

// The dashboard needs a session. Convex functions check identity again on the server,
// so this is a convenience redirect, not the security boundary.
const isProtected = createRouteMatcher(["/dashboard(.*)"]);

export default clerkMiddleware(async (auth, req) => {
  if (isProtected(req)) await auth.protect();
});

export const config = {
  matcher: ["/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico)).*)", "/(api|trpc)(.*)"],
};
