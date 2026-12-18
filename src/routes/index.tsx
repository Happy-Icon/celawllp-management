import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "C&E — Law Firm Management System" },
      { name: "description", content: "Practice management for C&E advocates." },
      { property: "og:title", content: "C&E — Law Firm Management System" },
      { property: "og:description", content: "Practice management for C&E advocates." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  beforeLoad: () => {
    const targetRoute =
      import.meta.env.VITE_MANAGEMENT_MEDIATED_WORKSPACE === "true" ? "/workspace" : "/dashboard";
    throw redirect({ to: targetRoute });
  },
});
