import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/calendar-feed")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const token = url.searchParams.get("token")?.trim();
        if (!token) {
          return new Response("Missing calendar feed token.", { status: 401 });
        }

        const { renderCalendarFeedByToken } = await import("@/server/calendar-feed.server");
        const ics = await renderCalendarFeedByToken(token, url.origin);
        if (!ics) {
          return new Response("Invalid or expired calendar feed token.", { status: 401 });
        }

        return new Response(ics, {
          status: 200,
          headers: {
            "Content-Type": "text/calendar; charset=utf-8",
            "Content-Disposition": 'inline; filename="ce-law-diary.ics"',
            "Cache-Control": "private, max-age=300",
          },
        });
      },
    },
  },
});
