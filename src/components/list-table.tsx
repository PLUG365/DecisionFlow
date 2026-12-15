import { useState } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import type { ComboboxOption } from "@/components/ui/combobox";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { FormModal } from "@/components/form-modal";
import { Search, ArrowUpDown, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export type TableColumn<T> = {
  key: keyof T | string;
  label: string;
  sortable?: boolean;
  render?: (item: T) => React.ReactNode;
  width?: string;
  align?: "left" | "center" | "right";
};

export type FilterConfig<T> = {
  key: keyof T;
  label: string;
  placeholder?: string;
  searchPlaceholder?: string;
  options: ComboboxOption[];
};

export type ListTableProps<T> = {
  data: T[];
  columns: TableColumn<T>[];
  title?: string;
  description?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  searchKeys?: (keyof T)[];
  filters?: FilterConfig<T>[];
  itemsPerPage?: number;
  emptyMessage?: string;
  className?: string;
  onRowClick?: (item: T) => void;
  renderForm?: (item: T | null, onClose: () => void) => React.ReactNode;
  formTitle?: string;
  formDescription?: string;
};

export function ListTable<T extends Record<string, unknown>>({
  data,
  columns,
  title,
  description,
  searchable = true,
  searchPlaceholder = "検索...",
  searchKeys = [],
  filters = [],
  itemsPerPage = 10,
  emptyMessage = "データがありません",
  className,
  onRowClick,
  renderForm,
  formTitle = "詳細",
  formDescription,
}: ListTableProps<T>) {
  const [searchQuery, setSearchQuery] = useState("");
  const [filterValues, setFilterValues] = useState<Record<string, string>>({});
  const [sortKey, setSortKey] = useState<keyof T | string | null>(null);
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedItem, setSelectedItem] = useState<T | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);

  // 検索フィルター
  const filteredBySearch = data.filter((item) => {
    if (!searchQuery) return true;
    const query = searchQuery.toLowerCase();

    if (searchKeys.length > 0) {
      return searchKeys.some((key) => {
        const value = item[key];
        return String(value).toLowerCase().includes(query);
      });
    }

    return Object.values(item).some((value) =>
      String(value).toLowerCase().includes(query),
    );
  });

  // 複数フィルター
  const filteredData = filteredBySearch.filter((item) => {
    if (filters.length === 0) return true;

    return filters.every((filter) => {
      const filterValue = filterValues[String(filter.key)];
      if (!filterValue || filterValue === "all") return true;
      return String(item[filter.key] ?? "") === filterValue;
    });
  });

  // ソート
  const sortedData = [...filteredData].sort((a, b) => {
    if (!sortKey) return 0;

    const aValue = a[sortKey as keyof T];
    const bValue = b[sortKey as keyof T];

    if (aValue === bValue) return 0;

    const comparison = aValue > bValue ? 1 : -1;
    return sortOrder === "asc" ? comparison : -comparison;
  });

  // ページネーション
  const totalPages = Math.ceil(sortedData.length / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = startIndex + itemsPerPage;
  const paginatedData = sortedData.slice(startIndex, endIndex);

  const handleSort = (key: keyof T | string) => {
    if (sortKey === key) {
      setSortOrder(sortOrder === "asc" ? "desc" : "asc");
    } else {
      setSortKey(key);
      setSortOrder("asc");
    }
  };

  const handlePageChange = (page: number) => {
    setCurrentPage(page);
  };

  const handleRowClick = (item: T) => {
    if (onRowClick) {
      onRowClick(item);
    }
    if (renderForm) {
      setSelectedItem(item);
      setIsFormOpen(true);
    }
  };

  const handleCloseForm = () => {
    setIsFormOpen(false);
    setSelectedItem(null);
  };

  return (
    <Card className={cn("@container w-full", className)}>
      {(title || description || searchable || filters.length > 0) && (
        <CardHeader className="pb-4">
          <div className="flex flex-col gap-3 @2xl:flex-row @2xl:items-center @2xl:justify-between">
            {(title || description) && (
              <div className="space-y-1 min-w-0">
                {title && (
                  <div className="flex items-center gap-2">
                    <CardTitle>{title}</CardTitle>
                    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">
                      {sortedData.length}
                    </span>
                  </div>
                )}
                {description && <CardDescription>{description}</CardDescription>}
              </div>
            )}
            {(searchable || filters.length > 0) && (
              <div className="flex flex-col sm:flex-row gap-2.5 @2xl:min-w-[360px] @2xl:max-w-[540px] @2xl:flex-1 @2xl:justify-end">
                {searchable && (
                  <div className="relative flex-1 min-w-0">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 h-4 w-4 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      placeholder={searchPlaceholder}
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setCurrentPage(1);
                      }}
                      className="pl-9"
                    />
                  </div>
                )}
                {filters.map((filter) => (
                  <div key={String(filter.key)} className="w-full sm:w-[180px] shrink-0">
                    <Combobox
                      options={[
                        { value: "all", label: "すべて" },
                        ...filter.options,
                      ]}
                      value={filterValues[String(filter.key)] || "all"}
                      onValueChange={(value) => {
                        setFilterValues((prev) => ({
                          ...prev,
                          [String(filter.key)]: value,
                        }));
                        setCurrentPage(1);
                      }}
                      placeholder={filter.placeholder || filter.label}
                      searchPlaceholder={filter.searchPlaceholder || "検索..."}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </CardHeader>
      )}
      <CardContent>
        {/* テーブル */}
        <div className="rounded-lg border overflow-hidden">
          <Table className="min-w-[640px]">
            <TableHeader className="bg-muted/50">
              <TableRow className="hover:bg-transparent">
                {columns.map((column) => (
                  <TableHead
                    key={String(column.key)}
                    style={{ width: column.width }}
                    className={cn(
                      "whitespace-nowrap text-xs font-medium text-muted-foreground",
                      column.align === "center" && "text-center",
                      column.align === "right" && "text-right",
                    )}
                  >
                    {column.sortable ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-1 -ml-1.5 font-medium text-inherit hover:bg-accent hover:text-accent-foreground focus-visible:outline-2 focus-visible:outline-offset-2"
                        onClick={() => handleSort(column.key)}
                      >
                        <span>{column.label}</span>
                        <ArrowUpDown className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden="true" />
                      </button>
                    ) : (
                      column.label
                    )}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {paginatedData.map((item, index) => (
                  <TableRow
                    key={index}
                    onClick={() => handleRowClick(item)}
                    className={cn(
                      (onRowClick || renderForm) &&
                        "cursor-pointer hover:bg-muted/50 transition-colors",
                    )}
                  >
                    {columns.map((column) => (
                      <TableCell
                        key={String(column.key)}
                        className={cn(
                          column.align === "center" && "text-center",
                          column.align === "right" && "text-right",
                        )}
                      >
                        {column.render
                          ? column.render(item)
                          : (() => {
                              const value = item[column.key as keyof T];
                              if (column.key === "id") {
                                console.log("ID column:", {
                                  key: column.key,
                                  value,
                                  item,
                                });
                              }
                              return String(value ?? "");
                            })()}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
            </TableBody>
          </Table>
          {paginatedData.length === 0 && (
            <p className="p-6 text-center text-muted-foreground" role="status">{emptyMessage}</p>
          )}
        </div>

        {/* ページネーション */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between mt-4">
            <div className="text-sm text-muted-foreground">
              {sortedData.length}件中 {startIndex + 1}-
              {Math.min(endIndex, sortedData.length)}件を表示
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => handlePageChange(currentPage - 1)}
                disabled={currentPage === 1}
              >
                <ChevronLeft className="h-4 w-4" />
                前へ
              </Button>
              <div className="flex items-center gap-1">
                {Array.from({ length: totalPages }, (_, i) => i + 1).map(
                  (page) => (
                    <Button
                      key={page}
                      variant={currentPage === page ? "default" : "outline"}
                      size="sm"
                      onClick={() => handlePageChange(page)}
                      className="w-8 h-8 p-0"
                    >
                      {page}
                    </Button>
                  ),
                )}
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => handlePageChange(currentPage + 1)}
                disabled={currentPage === totalPages}
              >
                次へ
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </CardContent>

      {/* フォームモーダル */}
      {renderForm && (
        <FormModal
          open={isFormOpen}
          onOpenChange={setIsFormOpen}
          title={formTitle}
          description={formDescription}
          onCancel={handleCloseForm}
          maxWidth="2xl"
        >
          {renderForm(selectedItem, handleCloseForm)}
        </FormModal>
      )}
    </Card>
  );
}
