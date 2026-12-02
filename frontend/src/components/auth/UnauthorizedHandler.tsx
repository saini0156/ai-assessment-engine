"use client";

import { useEffect } from "react";
import { setUnauthorizedHandler } from "@/lib/api";
import { clearSession } from "@/lib/session";

// Pages where a 401 should not trigger a redirect (already on an auth page)
const AUTH_PAGES = ["/login", "/signup"];

export function UnauthorizedHandler() {
  useEffect(() => {
    let handling = false;

    setUnauthorizedHandler(() => {
      if (handling) return; // several requests can fail with 401 at once
      handling = true;

      clearSession();

      const { pathname, search } = window.location;

      if (AUTH_PAGES.some((p) => pathname.startsWith(p))) {
        handling = false;
        return;
      }

      const redirect = encodeURIComponent(pathname + search);

      // Full navigation (not router.push) so the Navbar and any other
      // component that cached the session re-reads the cleared state.
      window.location.replace(`/login?redirect=${redirect}`);
    });

    return () => setUnauthorizedHandler(null);
  }, []);

  return null;
}