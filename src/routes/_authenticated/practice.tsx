import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { PageHeader } from "@/components/app/states";
import { MattersPage } from "@/components/app/matters-page";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { filterSearch } from "@/lib/queries";
import type { MatterType } from "@/lib/charge-categories";

export const Route = createFileRoute("/_authenticated/practice")({
  validateSearch: filterSearch,
  head: () => ({
    meta: [
      { title: "Practice Matters — C & E Law LLP" },
      { name: "description", content: "Family Law, Immigration, Regulatory Compliance, and Legal Advisory matters." },
    ],
  }),
  component: PracticeMattersRoute,
});

const OTHER_AREAS: { value: MatterType; label: string }[] = [
  { value: "family", label: "Family Law" },
  { value: "immigration", label: "Immigration" },
  { value: "compliance", label: "Regulatory Compliance" },
  { value: "advisory", label: "Legal Advisory" },
];

function PracticeMattersRoute() {
  const { filter } = Route.useSearch();
  const [tab, setTab] = useState<MatterType>("family");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Other Practice Areas"
        description="Family Law, Immigration, Government Regulatory Compliance, and General Advisory instructions."
      />
      <Tabs value={tab} onValueChange={(v) => setTab(v as MatterType)}>
        <TabsList className="flex-wrap h-auto">
          {OTHER_AREAS.map((area) => (
            <TabsTrigger key={area.value} value={area.value}>
              {area.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {OTHER_AREAS.map((area) => (
          <TabsContent key={area.value} value={area.value} className="mt-4">
            <MattersPage kind={area.value} filter={filter} embedded />
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
