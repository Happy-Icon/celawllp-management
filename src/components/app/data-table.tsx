import { useMemo, useState, type ReactNode } from "react";
import { Search, X } from "lucide-react";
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
  hideFooter?: boolean;
  searchValue?: string;
  onSearchChange?: (q: string) => void;
  toolbarActions?: ReactNode;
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
  hideFooter = false,
  searchValue,
  onSearchChange,
  toolbarActions,
  onRowClick,
}: Props<T>) {
  const [internalQ, setInternalQ] = useState("");
  const q = searchValue !== undefined ? searchValue : internalQ;
  const setQ = (next: string) => {
    if (onSearchChange) {
      onSearchChange(next);
    } else {
      setInternalQ(next);
    }
  };
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? rows.filter((r) => searchText(r).toLowerCase().includes(s)) : rows;
  }, [rows, q, searchText]);

  return (
    <div className="space-y-3">
      {(!hideSearch || toolbarActions) && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          {!hideSearch ? (
            <div className="relative w-full sm:max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={placeholder}
                className="bg-card pr-8 pl-9"
              />
              {q && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setQ("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ) : (
            <div />
          )}
          {toolbarActions && (
            <div className="flex flex-wrap items-center gap-2">{toolbarActions}</div>
          )}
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
                role={onRowClick ? "button" : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                onKeyDown={
                  onRowClick
                    ? (e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onRowClick(r);
                        }
                      }
                    : undefined
                }
                className={`rounded-lg border bg-card p-4 shadow-card ${
                  onRowClick ? "cursor-pointer transition-colors hover:bg-muted/30" : ""
                }`}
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
      {!hideFooter && (
        <p className="text-xs text-muted-foreground tabular-nums">
          {filtered.length} of {rows.length} records
        </p>
      )}
    </div>
  );
}
