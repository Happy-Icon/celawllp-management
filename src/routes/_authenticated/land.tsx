import { createFileRoute } from "@tanstack/react-router";
import { MattersPage } from "@/components/app/matters-page";
import { filterSearch } from "@/lib/queries";

export const Route = createFileRoute("/_authenticated/land")({
  validateSearch: filterSearch,
  head: () => ({ meta: [{ title: "Land Transactions — C&E Law Firm Management System" }, { name: "description", content: "Manage C&E conveyancing, land transactions and property services." }, { property: "og:title", content: "Land Transactions — C&E" }, { property: "og:description", content: "Conveyancing matters, property services and land transaction records." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: LandPage,
});

function LandPage() {
  const { filter } = Route.useSearch();
  return <MattersPage kind="land" filter={filter} />;
}
