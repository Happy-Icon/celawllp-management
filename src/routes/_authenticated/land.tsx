import { createFileRoute } from "@tanstack/react-router";
import { MattersPage } from "@/components/app/matters-page";
import { filterSearch } from "@/lib/queries";

export const Route = createFileRoute("/_authenticated/land")({
  validateSearch: filterSearch,
  head: () => ({ meta: [{ title: "Land Transactions — C&E" }, { name: "description", content: "Conveyancing matters." }] }),
  component: LandPage,
});

function LandPage() {
  const { filter } = Route.useSearch();
  return <MattersPage kind="land" filter={filter} />;
}
