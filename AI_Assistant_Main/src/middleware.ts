import {
  clerkMiddleware,
  createRouteMatcher
} from "@clerk/nextjs/server";

const isPublicRoute = createRouteMatcher([
  "/sign-in(.*)",
  "/sign-up(.*)",
  "/watchdog(.*)",
  "/api/watchdog(.*)",
  "/api/accounts/public(.*)",
  "/api/health(.*)",
  
]);

export default clerkMiddleware(
  async (auth, req) => {
    // If this is *not* one of our public routes, enforce auth
    if (!isPublicRoute(req)) {
      await auth.protect();
    }
  }
);

export const config = {
  matcher: [
    // everything except static assets
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // include both protected & unprotected API routes
    "/(api|trpc)(.*)",
  ],
};
