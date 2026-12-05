import { createFileRoute, redirect } from "@tanstack/react-router";

// Passwordless email-code authentication is enabled; legacy reset-password URLs redirect cleanly to /auth.
export const Route = createFileRoute("/reset-password")({
  beforeLoad: () => {
    throw redirect({ to: "/auth", replace: true });
  },
  component: () => null,
});
