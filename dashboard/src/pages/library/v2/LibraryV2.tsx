/**
 * The redesigned content library (docs/design/redesign.md §3.2), shown for staff_ui_v2 = 'v2' only (LibraryPage
 * picks it). Presentation only, with the current page's rules:
 * - a kind tab only when the staff member may view that kind (`courses.view_*`), lectures first when allowed;
 * - "New", edit, duplicate and delete under the same `courses.add_* / change_* / delete_*` checks, edit and delete
 *   disabled when the item is not editable by this person (`can_edit`);
 * - the studio entry points inside the same `FeatureGate feature="lecture_studio"`;
 * - the same list call (kind, search, page), the same delete / duplicate flow (useLibraryActions) and the same
 *   create / edit dialog with its uploads (EditDialog, unchanged), so every request is the current page's.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight, Clapperboard, Copy, Library, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { FeatureGate } from "@/components/FeatureGate";
import { StaffSurface } from "@/components/StaffSurface";
import { btnClass } from "@/components/kit/styles";
import { Alert, Btn, Chip, Input, StaffTopBar, Table, Tabs, type Column } from "@/components/kit/ui";
import { t } from "@/i18n";
import { PAGE_SIZE } from "@/lib/pagination";
import { usePermissions } from "@/lib/permissions";
import { useListLibraryQuery } from "@/services/libraryApi";
import type { Kind, LibraryAssessment, LibraryItem, LibraryLecture } from "@/types/library";
import { EditDialog } from "../LibraryPage";
import { useLibraryActions } from "../useLibraryActions";

const TABS: { kind: Kind; label: () => string }[] = [
  { kind: "module", label: () => t("library.modules") }, { kind: "lecture", label: () => t("library.lectures") },
  { kind: "document", label: () => t("library.documents") }, { kind: "assessment", label: () => t("library.assessments") },
];

/** Django model behind each library kind (for permission codenames), as on the current page. */
const KIND_MODEL: Record<Kind, string> = { module: "coursemodule", lecture: "lecture", document: "document", assessment: "assessment" };

export function LibraryV2() {
  const { can } = usePermissions();
  const tabs = TABS.filter((tab) => can(`courses.view_${KIND_MODEL[tab.kind]}`));
  const [kind, setKind] = useState<Kind>(() => (tabs.find((tab) => tab.kind === "lecture") ?? tabs[0])?.kind ?? "lecture");
  const perm = (action: "add" | "change" | "delete") => can(`courses.${action}_${KIND_MODEL[kind]}`);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<LibraryItem | "new" | null>(null);
  const { data, isLoading, isError } = useListLibraryQuery({ kind, search, page });
  const { error, onDelete, onDuplicate } = useLibraryActions(kind);

  const columns: Column<LibraryItem>[] = [
    {
      key: "title", header: t("library.title"),
      cell: (item) => (
        <span className="flex flex-wrap items-center gap-2">
          {kind === "assessment"
            ? <Link to={`/assessments/${item.id}`} dir="auto" className="font-semibold text-ui-ink hover:text-ui-primary-ink hover:underline">{item.title}</Link>
            : <span dir="auto" className={item.is_active ? "font-semibold" : "font-semibold text-ui-ink-muted"}>{item.title}</span>}
          {!item.is_active && <Chip tone="neutral">{t("library.inactive")}</Chip>}
        </span>
      ),
    },
    ...(kind === "lecture" ? [{
      key: "video", header: t("library.videoSource"),
      cell: (item: LibraryItem) => {
        const l = item as LibraryLecture;
        return <Chip tone="primary">{l.video_source}{l.video_provider ? ` · ${l.video_provider}` : ""}</Chip>;
      },
    }] : []),
    ...(kind === "assessment" ? [{
      key: "marks", header: t("library.marks"), align: "end" as const,
      cell: (item: LibraryItem) => <Chip tone="accent">{(item as LibraryAssessment).total_marks} {t("library.marks")}</Chip>,
    }] : []),
    {
      key: "usage", header: t("library.usedIn"), align: "end",
      cell: (item) => <span className="text-ui-ink-soft">{item.usage_count}</span>,
    },
    {
      key: "actions", header: <span className="sr-only">{t("courseBuilderV2.actions")}</span>, align: "end",
      cell: (item) => (
        <span className="inline-flex items-center justify-end gap-1.5">
          {kind === "lecture" && (
            <FeatureGate feature="lecture_studio">
              <Link to={`/studio/lectures/${item.id}`} className={btnClass("quiet", "icon")} title={t("studio.openInStudio")} aria-label={t("studio.openInStudio")}>
                <Clapperboard size={15} />
              </Link>
            </FeatureGate>
          )}
          {perm("change") && (
            <Btn size="icon" disabled={!item.can_edit} aria-label={t("courseBuilderV2.editItem")}
              title={item.can_edit ? t("courseBuilderV2.editItem") : "Only the author or a content manager can edit"} onClick={() => setEditing(item)}>
              <Pencil size={15} />
            </Btn>
          )}
          {perm("add") && (
            <Btn size="icon" title={t("library.duplicateIndependentCopy")} aria-label={t("library.duplicate")} onClick={() => onDuplicate(item)}>
              <Copy size={15} />
            </Btn>
          )}
          {perm("delete") && (
            <Btn size="icon" tone="danger" disabled={!item.can_edit} aria-label={t("library.delete")} onClick={() => onDelete(item)}>
              <Trash2 size={15} />
            </Btn>
          )}
        </span>
      ),
    },
  ];

  const total = data?.count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <StaffSurface className="flex flex-col" >
      <div data-screen="library-v2" className="contents">
        <StaffTopBar title={t("library.contentLibrary")} eyebrow={t("library.createOnceReuseInMany")}
          actions={<>
            {perm("add") && <Btn tone="primary" onClick={() => setEditing("new")}><Plus size={15} /> {t("library.new")}</Btn>}
            {kind === "lecture" && perm("add") && (
              <FeatureGate feature="lecture_studio">
                <Link to="/studio/lectures/new" className={btnClass("accent")}><Clapperboard size={15} /> {t("studio.newInStudio")}</Link>
              </FeatureGate>
            )}
          </>} />

        <div className="flex flex-col gap-4 p-6">
          <div className="flex flex-wrap items-center gap-3">
            {tabs.length > 0 && (
              <Tabs label={t("library.contentLibrary")} value={kind}
                tabs={tabs.map((tab) => ({ id: tab.kind, label: tab.label() }))}
                onChange={(k) => { setKind(k); setPage(1); }} />
            )}
            <Link to="/question-bank" className={btnClass("quiet", "sm")}><Library size={14} /> {t("library.questionBank")}</Link>
            <label className="relative ms-auto w-full sm:w-72">
              <span className="sr-only">{t("library.search")}</span>
              <Search aria-hidden="true" size={15} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ui-ink-muted" />
              <Input type="search" className="ps-9" placeholder={t("library.search")} value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
            </label>
          </div>

          <Alert message={error} />
          {isError && <Alert message={t("library.couldNotLoadTheLibrary")} />}

          {isLoading ? (
            <div aria-busy="true" className="rounded-2xl border border-ui-line bg-ui-card px-4 py-10 text-center text-[13px] text-ui-ink-muted">
              {t("library.loading")}
            </div>
          ) : !isError && (
            <Table stickyHeader caption={t("library.contentLibrary")} columns={columns} rows={data?.results ?? []}
              rowKey={(item) => item.id} empty={t("library.nothingHereYet")} />
          )}

          {data && pages > 1 && (
            <nav aria-label={t("pagination.pagination")} className="flex flex-wrap items-center justify-between gap-3 text-[13px] text-ui-ink-muted">
              <span>
                {t("pagination.showing")} {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} {t("pagination.of")} {total} {t("library.items")}
              </span>
              <span className="flex items-center gap-2">
                <Btn size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label={t("pagination.previousPage")}>
                  <ChevronRight size={14} className="ltr:rotate-180" />
                </Btn>
                <span className="tabular-nums text-ui-ink">{page} / {pages}</span>
                <Btn size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label={t("pagination.nextPage")}>
                  <ChevronLeft size={14} className="ltr:rotate-180" />
                </Btn>
              </span>
            </nav>
          )}
        </div>
      </div>
      {editing && <EditDialog kind={kind} item={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </StaffSurface>
  );
}
