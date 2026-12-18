import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Layers, Plus, Save, Scale, Tags, Wallet } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentUser } from "@/hooks/use-current-user";
import {
  listCategoryStages,
  listMatterCategories,
  upsertCategoryStage,
  upsertMatterCategory,
} from "@/server/modules/file-register.functions";
import {
  listPaymentPurposeCategories,
  upsertPaymentPurposeCategory,
} from "@/server/modules/finance.functions";
import { errMsg } from "@/lib/queries";
import { Field, selectClass } from "@/components/app/form-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export function FirmWorkflowsSection() {
  const qc = useQueryClient();
  const { data: me } = useCurrentUser();
  const mediatedWorkspace = import.meta.env.VITE_MANAGEMENT_MEDIATED_WORKSPACE === "true";

  const settingsQ = useQuery({
    queryKey: ["app-settings"],
    enabled: Boolean(me?.isAdmin),
    queryFn: async () => {
      const { data, error } = await supabase.from("app_settings").select("key, value");
      if (error) throw error;
      const map: Record<string, unknown> = {};
      for (const row of data) map[row.key] = row.value;
      return map;
    },
  });

  const [vatRate, setVatRate] = useState("16");
  const [maxSeats, setMaxSeats] = useState("15");

  useEffect(() => {
    if (!settingsQ.data) return;
    if (settingsQ.data.default_vat_rate != null) {
      setVatRate(String(settingsQ.data.default_vat_rate));
    }
    if (settingsQ.data.max_active_users != null) {
      setMaxSeats(String(settingsQ.data.max_active_users));
    }
  }, [settingsQ.data]);

  const saveFirmSettings = useMutation({
    mutationFn: async () => {
      const vat = Number(vatRate);
      const seats = Number(maxSeats);
      if (Number.isNaN(vat) || vat < 0 || vat > 100) {
        throw new Error("VAT rate must be between 0 and 100.");
      }
      if (!Number.isInteger(seats) || seats < 1 || seats > 100) {
        throw new Error("Active seats must be between 1 and 100.");
      }

      const { error } = await supabase.from("app_settings").upsert([
        { key: "default_vat_rate", value: vat },
        { key: "max_active_users", value: seats },
      ]);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Firm settings updated");
      qc.invalidateQueries({ queryKey: ["app-settings"] });
      qc.invalidateQueries({ queryKey: ["users"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  return (
    <div className="space-y-6">
      <Card className="shadow-card">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Building2 className="h-4 w-4 text-primary" /> Firm Billing &amp; Capacity Policy
          </CardTitle>
          <CardDescription>
            Control statutory VAT defaults for fee billing and the active staff seat cap across the
            firm.
          </CardDescription>
        </CardHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveFirmSettings.mutate();
          }}
        >
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field label="Default Kenya VAT rate (%)">
              <Input
                type="number"
                step="0.5"
                min="0"
                max="100"
                value={vatRate}
                onChange={(e) => setVatRate(e.target.value)}
              />
            </Field>
            <Field label="Active staff seat limit">
              <Input
                type="number"
                min="1"
                max="100"
                value={maxSeats}
                onChange={(e) => setMaxSeats(e.target.value)}
              />
            </Field>
          </CardContent>
          <CardFooter className="flex justify-end border-t bg-muted/20 px-6 py-3.5">
            <Button type="submit" size="sm" loading={saveFirmSettings.isPending}>
              {!saveFirmSettings.isPending && <Save className="h-3.5 w-3.5" />}
              {saveFirmSettings.isPending ? "Saving…" : "Save firm configuration"}
            </Button>
          </CardFooter>
        </form>
      </Card>

      {mediatedWorkspace && <PracticeWorkflowsCard />}
    </div>
  );
}

function PracticeWorkflowsCard() {
  const qc = useQueryClient();

  const [catCode, setCatCode] = useState("");
  const [catLabel, setCatLabel] = useState("");
  const [catPrefix, setCatPrefix] = useState("");
  const [catBaseType, setCatBaseType] = useState<
    "land" | "litigation" | "family" | "immigration" | "compliance" | "advisory"
  >("advisory");
  const [catCourtGoing, setCatCourtGoing] = useState(false);
  const [catEnabled, setCatEnabled] = useState(true);
  const [catOrder, setCatOrder] = useState("20");

  const [selectedCat, setSelectedCat] = useState("civil_litigation");
  const [stageCode, setStageCode] = useState("");
  const [stageLabel, setStageLabel] = useState("");
  const [stageOrder, setStageOrder] = useState("20");
  const [stageEnabled, setStageEnabled] = useState(true);

  const [purposeGroup, setPurposeGroup] = useState<
    "civil_litigation" | "criminal_litigation" | "conveyancing" | "general"
  >("civil_litigation");
  const [purposeLabel, setPurposeLabel] = useState("");
  const [purposeOrder, setPurposeOrder] = useState("20");
  const [purposeEnabled, setPurposeEnabled] = useState(true);

  const categoriesQuery = useQuery({
    queryKey: ["workspace-matter-categories"],
    queryFn: () => listMatterCategories(),
  });

  const stagesQuery = useQuery({
    queryKey: ["workspace-matter-stages", selectedCat],
    queryFn: () => listCategoryStages({ data: { categoryCode: selectedCat } }),
  });

  const purposesQuery = useQuery({
    queryKey: ["workspace-payment-purposes", purposeGroup],
    queryFn: () => listPaymentPurposeCategories({ data: { practiceGroup: purposeGroup } }),
  });

  const saveCategoryMut = useMutation({
    mutationFn: upsertMatterCategory,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["workspace-matter-categories"] });
      setCatCode("");
      setCatLabel("");
      setCatPrefix("");
      setCatOrder("20");
      setCatCourtGoing(false);
      setCatEnabled(true);
      toast.success("Practice category saved.");
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const saveStageMut = useMutation({
    mutationFn: upsertCategoryStage,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["workspace-matter-stages", selectedCat] });
      setStageCode("");
      setStageLabel("");
      setStageOrder("20");
      setStageEnabled(true);
      toast.success("Stage template updated.");
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const savePurposeMut = useMutation({
    mutationFn: upsertPaymentPurposeCategory,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["workspace-payment-purposes", purposeGroup] });
      setPurposeLabel("");
      setPurposeOrder("20");
      setPurposeEnabled(true);
      toast.success("Payment purpose category saved.");
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  return (
    <Card className="shadow-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Scale className="h-4 w-4 text-primary" /> Practice Categories, Stage Workflows &amp;
          Payment Purposes
        </CardTitle>
        <CardDescription>
          Click any existing item on the left to edit it, or create a new entry on the right without
          altering core code.
        </CardDescription>
      </CardHeader>

      <CardContent>
        <Tabs defaultValue="categories" className="space-y-4">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="categories" className="gap-1.5">
              <Tags className="h-3.5 w-3.5" /> Practice Areas ({categoriesQuery.data?.length ?? 0})
            </TabsTrigger>
            <TabsTrigger value="stages" className="gap-1.5">
              <Layers className="h-3.5 w-3.5" /> Stage Workflows ({stagesQuery.data?.length ?? 0})
            </TabsTrigger>
            <TabsTrigger value="purposes" className="gap-1.5">
              <Wallet className="h-3.5 w-3.5" /> Payment Purposes ({purposesQuery.data?.length ?? 0}
              )
            </TabsTrigger>
          </TabsList>

          <TabsContent value="categories" className="pt-1">
            <div className="grid gap-5 lg:grid-cols-[1.15fr_1fr]">
              <div className="space-y-2">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Configured Practice Categories
                </p>
                <div className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
                  {(categoriesQuery.data ?? []).map((cat) => (
                    <button
                      key={cat.code}
                      type="button"
                      onClick={() => {
                        setCatCode(cat.code);
                        setCatLabel(cat.label);
                        setCatPrefix(cat.file_prefix);
                        setCatBaseType(cat.base_matter_type as typeof catBaseType);
                        setCatCourtGoing(cat.is_court_going);
                        setCatEnabled(cat.is_enabled);
                        setCatOrder(String(cat.display_order));
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:bg-muted/40 ${
                        catCode === cat.code ? "border-primary bg-primary/5" : "bg-background"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-foreground">{cat.label}</p>
                        <p className="truncate font-mono text-[11px] text-muted-foreground">
                          {cat.code} · {cat.base_matter_type}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {cat.is_court_going && (
                          <Badge variant="outline" className="text-[10px]">
                            Court
                          </Badge>
                        )}
                        <Badge variant="secondary" className="font-mono text-[11px]">
                          {cat.file_prefix}
                        </Badge>
                      </div>
                    </button>
                  ))}
                  {categoriesQuery.data?.length === 0 && (
                    <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                      No practice categories configured yet.
                    </p>
                  )}
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  saveCategoryMut.mutate({
                    data: {
                      code: catCode,
                      label: catLabel,
                      filePrefix: catPrefix.toUpperCase(),
                      baseMatterType: catBaseType,
                      isCourtGoing: catCourtGoing,
                      isEnabled: catEnabled,
                      displayOrder: Number(catOrder) || 20,
                    },
                  });
                }}
                className="space-y-3 rounded-lg border bg-muted/20 p-4"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Add or Update Category</h3>
                  {catCode && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => {
                        setCatCode("");
                        setCatLabel("");
                        setCatPrefix("");
                        setCatCourtGoing(false);
                        setCatEnabled(true);
                        setCatOrder("20");
                      }}
                    >
                      <Plus className="h-3 w-3" /> New
                    </Button>
                  )}
                </div>

                <Field label="Category code">
                  <Input
                    required
                    value={catCode}
                    onChange={(e) => setCatCode(e.target.value)}
                    placeholder="e.g. intellectual_property"
                  />
                </Field>
                <Field label="Display label">
                  <Input
                    required
                    value={catLabel}
                    onChange={(e) => setCatLabel(e.target.value)}
                    placeholder="e.g. Intellectual Property"
                  />
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="File prefix">
                    <Input
                      required
                      maxLength={8}
                      value={catPrefix}
                      onChange={(e) => setCatPrefix(e.target.value.toUpperCase())}
                      placeholder="e.g. IP"
                    />
                  </Field>
                  <Field label="Display order">
                    <Input
                      type="number"
                      min="1"
                      value={catOrder}
                      onChange={(e) => setCatOrder(e.target.value)}
                    />
                  </Field>
                </div>
                <Field label="Base matter type">
                  <select
                    aria-label="Base matter type"
                    className={selectClass}
                    value={catBaseType}
                    onChange={(e) => setCatBaseType(e.target.value as typeof catBaseType)}
                  >
                    <option value="litigation">Litigation Base</option>
                    <option value="land">Conveyancing / Land Base</option>
                    <option value="family">Family Base</option>
                    <option value="immigration">Immigration Base</option>
                    <option value="compliance">Compliance Base</option>
                    <option value="advisory">Advisory / Commercial Base</option>
                  </select>
                </Field>
                <label className="flex items-center gap-2 pt-1 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={catCourtGoing}
                    onChange={(e) => setCatCourtGoing(e.target.checked)}
                  />
                  Court-going category (allows external court case no.)
                </label>
                <label className="flex items-center gap-2 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={catEnabled}
                    onChange={(e) => setCatEnabled(e.target.checked)}
                  />
                  Enabled for new matters
                </label>
                <Button
                  type="submit"
                  size="sm"
                  className="w-full"
                  loading={saveCategoryMut.isPending}
                >
                  {saveCategoryMut.isPending ? "Saving…" : "Save Practice Category"}
                </Button>
              </form>
            </div>
          </TabsContent>

          <TabsContent value="stages" className="pt-1">
            <div className="grid gap-5 lg:grid-cols-[1.15fr_1fr]">
              <div className="space-y-3">
                <Field label="Selected workflow category">
                  <select
                    aria-label="Workflow category"
                    className={selectClass}
                    value={selectedCat}
                    onChange={(e) => setSelectedCat(e.target.value)}
                  >
                    {(categoriesQuery.data ?? []).map((cat) => (
                      <option key={cat.code} value={cat.code}>
                        {cat.label} ({cat.file_prefix})
                      </option>
                    ))}
                  </select>
                </Field>

                <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                  {(stagesQuery.data ?? []).map((st) => (
                    <button
                      key={st.stage_code}
                      type="button"
                      onClick={() => {
                        setStageCode(st.stage_code);
                        setStageLabel(st.label);
                        setStageOrder(String(st.display_order));
                        setStageEnabled(st.is_enabled);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:bg-muted/40 ${
                        stageCode === st.stage_code
                          ? "border-primary bg-primary/5"
                          : "bg-background"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-foreground">{st.label}</p>
                        <p className="truncate font-mono text-[11px] text-muted-foreground">
                          {st.stage_code}
                        </p>
                      </div>
                      <Badge variant="secondary" className="font-mono text-[11px]">
                        #{st.display_order}
                      </Badge>
                    </button>
                  ))}
                  {stagesQuery.data?.length === 0 && (
                    <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                      No stages configured for this category.
                    </p>
                  )}
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  saveStageMut.mutate({
                    data: {
                      categoryCode: selectedCat,
                      stageCode,
                      displayOrder: Number(stageOrder) || 20,
                      label: stageLabel,
                      isEnabled: stageEnabled,
                    },
                  });
                }}
                className="space-y-3 rounded-lg border bg-muted/20 p-4"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Add or Update Stage Step</h3>
                  {stageCode && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => {
                        setStageCode("");
                        setStageLabel("");
                        setStageOrder("20");
                        setStageEnabled(true);
                      }}
                    >
                      <Plus className="h-3 w-3" /> New
                    </Button>
                  )}
                </div>
                <Field label="Stage code">
                  <Input
                    required
                    value={stageCode}
                    onChange={(e) => setStageCode(e.target.value)}
                    placeholder="e.g. mediation_review"
                  />
                </Field>
                <Field label="Stage label">
                  <Input
                    required
                    value={stageLabel}
                    onChange={(e) => setStageLabel(e.target.value)}
                    placeholder="e.g. Mediation review"
                  />
                </Field>
                <Field label="Step order">
                  <Input
                    type="number"
                    min="1"
                    value={stageOrder}
                    onChange={(e) => setStageOrder(e.target.value)}
                    placeholder="Order (e.g. 19)"
                  />
                </Field>
                <label className="flex items-center gap-2 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={stageEnabled}
                    onChange={(e) => setStageEnabled(e.target.checked)}
                  />
                  Stage enabled
                </label>
                <Button type="submit" size="sm" className="w-full" loading={saveStageMut.isPending}>
                  {saveStageMut.isPending ? "Saving…" : "Save Stage Step"}
                </Button>
              </form>
            </div>
          </TabsContent>

          <TabsContent value="purposes" className="pt-1">
            <div className="grid gap-5 lg:grid-cols-[1.15fr_1fr]">
              <div className="space-y-3">
                <Field label="Practice payment group">
                  <select
                    aria-label="Purpose practice group"
                    className={selectClass}
                    value={purposeGroup}
                    onChange={(e) => setPurposeGroup(e.target.value as typeof purposeGroup)}
                  >
                    <option value="civil_litigation">Civil Litigation</option>
                    <option value="criminal_litigation">Criminal Litigation</option>
                    <option value="conveyancing">Conveyancing</option>
                    <option value="general">General / Other Matters</option>
                  </select>
                </Field>

                <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                  {(purposesQuery.data ?? []).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setPurposeLabel(p.label);
                        setPurposeOrder(String(p.display_order));
                        setPurposeEnabled(p.is_enabled);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:bg-muted/40 ${
                        purposeLabel === p.label ? "border-primary bg-primary/5" : "bg-background"
                      }`}
                    >
                      <span className="truncate font-medium text-foreground">{p.label}</span>
                      <Badge variant="secondary" className="font-mono text-[11px]">
                        #{p.display_order}
                      </Badge>
                    </button>
                  ))}
                  {purposesQuery.data?.length === 0 && (
                    <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                      No payment purpose options listed for this group.
                    </p>
                  )}
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  savePurposeMut.mutate({
                    data: {
                      practiceGroup: purposeGroup,
                      label: purposeLabel,
                      isEnabled: purposeEnabled,
                      displayOrder: Number(purposeOrder) || 20,
                    },
                  });
                }}
                className="space-y-3 rounded-lg border bg-muted/20 p-4"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Add Payment Purpose</h3>
                  {purposeLabel && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => {
                        setPurposeLabel("");
                        setPurposeOrder("20");
                        setPurposeEnabled(true);
                      }}
                    >
                      <Plus className="h-3 w-3" /> New
                    </Button>
                  )}
                </div>
                <Field label="Purpose label">
                  <Input
                    required
                    value={purposeLabel}
                    onChange={(e) => setPurposeLabel(e.target.value)}
                    placeholder="e.g. Valuation Tribunal Fee"
                  />
                </Field>
                <Field label="Display order">
                  <Input
                    type="number"
                    min="1"
                    value={purposeOrder}
                    onChange={(e) => setPurposeOrder(e.target.value)}
                    placeholder="Display order"
                  />
                </Field>
                <label className="flex items-center gap-2 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={purposeEnabled}
                    onChange={(e) => setPurposeEnabled(e.target.checked)}
                  />
                  Purpose enabled
                </label>
                <Button
                  type="submit"
                  size="sm"
                  className="w-full"
                  loading={savePurposeMut.isPending}
                >
                  {savePurposeMut.isPending ? "Saving…" : "Save Payment Purpose"}
                </Button>
              </form>
            </div>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
