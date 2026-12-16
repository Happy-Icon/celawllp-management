import { useMemo, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { EmptyState } from "./states";

export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  className?: string;
  /** Hide in mobile card view */
  hideOnMobile?: boolean;
}

interface Props<T> {
  rows: T[];
  columns: Column<T>[];
  searchText: (row: T) => string;
  getId: (row: T) => string;
  placeholder?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  hideSearch?: boolean;
  onRowClick?: (row: T) => void;
}

export function DataTable<T>({
  rows,
  columns,
  searchText,
  getId,
  placeholder = "Search…",
  emptyTitle = "No records yet",
  emptyDescription,
  emptyAction,
  hideSearch = false,
  onRowClick,
}: Props<T>) {
  const [q, setQ] = useState("");
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? rows.filter((r) => searchText(r).toLowerCase().includes(s)) : rows;
  }, [rows, q, searchText]);

  return (
    <div className="space-y-3">
      {!hideSearch && (
        <div className="relative max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={placeholder}
            className="pl-9 bg-card"
          />
        </div>
      )}
      {filtered.length === 0 ? (
        <EmptyState
          title={q ? "No matches" : emptyTitle}
          description={q ? "Try a different search term." : emptyDescription}
          action={q ? undefined : emptyAction}
        />
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-lg border bg-card shadow-card md:block">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  {columns.map((c) => (
                    <th key={c.key} className={`px-4 py-3 font-medium ${c.className ?? ""}`}>
                      {c.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {filtered.map((r) => (
                  <tr
                    key={getId(r)}
                    onClick={onRowClick ? () => onRowClick(r) : undefined}
                    className={`transition-colors hover:bg-muted/40 ${onRowClick ? "cursor-pointer" : ""}`}
                  >
                    {columns.map((c) => (
                      <td key={c.key} className={`px-4 py-3 ${c.className ?? ""}`}>
                        {c.cell(r)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="space-y-2 md:hidden">
            {filtered.map((r) => (
              <div
                key={getId(r)}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                className="rounded-lg border bg-card p-4 shadow-card"
              >
                {columns
                  .filter((c) => !c.hideOnMobile)
                  .map((c) => (
                    <div key={c.key} className="flex justify-between gap-3 py-1 text-sm">
                      <span className="text-muted-foreground">{c.header}</span>
                      <span className="text-right">{c.cell(r)}</span>
                    </div>
                  ))}
              </div>
            ))}
          </div>
        </>
      )}
      <p className="text-xs text-muted-foreground">
        {filtered.length} of {rows.length} records
      </p>
    </div>
  );
}
