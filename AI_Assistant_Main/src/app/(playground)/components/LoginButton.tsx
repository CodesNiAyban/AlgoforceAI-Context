// components/LoginButton.tsx
"use client";

import { Button } from "@/components/ui/button";
import { SignInButton, useAuth, UserButton } from "@clerk/nextjs";
import { LogIn, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";

export default function LoginButton() {
  const { isLoaded, isSignedIn } = useAuth();
  const { theme, setTheme, systemTheme } = useTheme();

  // Prevent SSR/CSR mismatches for both Clerk and theme
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  if (!mounted || !isLoaded) return null;

  const resolvedTheme = theme === "system" ? systemTheme : theme;
  const isDark = resolvedTheme === "dark";
  return (
    <div className="flex items-center gap-2">
      {isSignedIn ? (
        <UserButton
          appearance={{
            elements: { avatarBox: { width: "2rem", height: "2rem" } },
          }}
        >
          <UserButton.MenuItems>
            <UserButton.Action
              label={isDark ? "Light Mode" : "Dark Mode"}
              labelIcon={
                isDark ? (
                  <Sun className="h-4 w-4" />
                ) : (
                  <Moon className="h-4 w-4" />
                )
              }
              onClick={() => setTheme(isDark ? "light" : "dark")}
            />
          </UserButton.MenuItems>
        </UserButton>
      ) : (
        <SignInButton>
          <Button
            variant="outline"
            size="icon"
            title="Sign in"
            aria-label="Sign in"
          >
            <LogIn className="h-5 w-5" />
          </Button>
        </SignInButton>
      )}
    </div>
  );
}
