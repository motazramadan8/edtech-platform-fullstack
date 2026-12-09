/**
 * The redesigned content library (docs/design/redesign.md §3.2), shown for staff_ui_v2 = 'v2' only (LibraryPage
 * picks it). Presentation only, with the current page's rules:
 * - a kind tab only when the staff member may view that kind (`courses.view_*`), lectures first when allowed;
 * - "New", edit, duplicate and delete under the same `courses.add_* / change_* / delete_*` checks, edit and delete
 *   disabled when the item is not editable by this person (`can_edit`);
 * - the studio entry points inside the same `FeatureGate feature="lecture_studio"`;
 * - the same list call (kind, search, page), the same delete / duplicate flow (useLibraryActions) and the same
 *   create / edit dialog with its uploads (EditDialog, unchanged), so every request is the current page's.
 * - "used in N" opens where the item is used, with open and remove-from-here (UsedIn.tsx); v2 only.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { Clapperboard, Copy, Library, Pencil, Plus, Trash2 } from "lucide-react";
import { FeatureGate } from "@/components/FeatureGate";
import { StaffSurface } from "@/components/StaffSurface";
import { btnClass } from "@/components/kit/styles";
import { Alert, Btn, Chip, SearchInput, StaffTopBar, Table, TablePager, Tabs, type Column } from "@/components/kit/ui";
import { t } from "@/i18n";
import { pageSizeParam, usePage, usePageSize } from "@/lib/pagination";
import { usePermissions } from "@/lib/permissions";
import { useListLibraryQuery } from "@/services/libraryApi";
import type { Kind, LibraryAssessment, LibraryItem, LibraryLecture } from "@/types/library";
import { EditDialog } from "../LibraryPage";
import { useLibraryActions } from "../useLibraryActions";
import { UsedInButton } from "./UsedIn";
import { WriteAction } from "@/components/WriteAction";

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
  const [pageSize, setPageSize] = usePageSize();
  const [page, setPage] = usePage(`${kind}|${search}|${pageSize}`);
  const [editing, setEditing] = useState<LibraryItem | "new" | null>(null);
  const { data, isLoading, isFetching, isError } = useListLibraryQuery({ kind, search, page, page_size: pageSizeParam(pageSize) });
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
        return <Chip tone="primary">{t(`courseBuilderV2.videoSource.${l.video_source}`, { defaultValue: l.video_source })}{l.video_provider ? ` · ${l.video_provider}` : ""}</Chip>;
      },
    }] : []),
    ...(kind === "assessment" ? [{
      key: "marks", header: t("library.marks"), align: "end" as const,
      cell: (item: LibraryItem) => <Chip tone="accent">{(item as LibraryAssessment).total_marks} {t("library.marks")}</Chip>,
    }] : []),
    {
      key: "usage", header: t("library.usedIn"), align: "end",
      // a button: where it is used, with open and remove-from-here (UsedIn.tsx)
      cell: (item) => <UsedInButton target={{ kind, id: item.id, title: item.title }} count={item.usage_count} />,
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
            <WriteAction><Btn size="icon" disabled={!item.can_edit} aria-label={t("courseBuilderV2.editItem")}
              title={item.can_edit ? t("courseBuilderV2.editItem") : t("library.onlyAuthorCanEdit")} onClick={() => setEditing(item)}>
              <Pencil size={15} />
            </Btn></WriteAction>
          )}
          {perm("add") && (
            <WriteAction><Btn size="icon" title={t("library.duplicateIndependentCopy")} aria-label={t("library.duplicate")} onClick={() => onDuplicate(item)}>
              <Copy size={15} />
            </Btn></WriteAction>
          )}
          {perm("delete") && (
            <WriteAction><Btn size="icon" tone="danger" disabled={!item.can_edit} aria-label={t("library.delete")} onClick={() => onDelete(item)}>
              <Trash2 size={15} />
            </Btn></WriteAction>
          )}
        </span>
      ),
    },
  ];

  return (
    <StaffSurface className="flex flex-col" >
      <div data-screen="library-v2" className="contents">
        <StaffTopBar title={t("library.contentLibrary")} eyebrow={t("library.createOnceReuseInMany")}
          actions={<>
            {perm("add") && <WriteAction><Btn tone="primary" data-library-new onClick={() => setEditing("new")}><Plus size={15} /> {t("library.new")}</Btn></WriteAction>}
            {kind === "lecture" && perm("add") && (
              <FeatureGate feature="lecture_studio">
                <WriteAction><Link to="/studio/lectures/new" className={btnClass("accent")}><Clapperboard size={15} /> {t("studio.newInStudio")}</Link></WriteAction>
              </FeatureGate>
            )}
          </>} />

        <div className="flex flex-col gap-4 p-6">
          <div className="flex flex-wrap items-center gap-3">
            {tabs.length > 0 && (
              <Tabs label={t("library.contentLibrary")} value={kind}
                tabs={tabs.map((tab) => ({ id: tab.kind, label: tab.label() }))}
                onChange={setKind} />
            )}
            <Link to="/question-bank" className={btnClass("quiet", "sm")}><Library size={14} /> {t("library.questionBank")}</Link>
            <SearchInput label={t("library.search")} className="ms-auto w-full sm:w-72" value={search}
              onChange={(e) => setSearch(e.target.value)} />
          </div>

          <Alert message={error} />
          {isError && <Alert message={t("library.couldNotLoadTheLibrary")} />}

          {isLoading ? (
            <div aria-busy="true" className="rounded-2xl border border-ui-line bg-ui-card px-4 py-10 text-center text-[13px] text-ui-ink-muted">
              {t("library.loading")}
            </div>
          ) : (!isError || data) && (
            <Table stickyHeader caption={t("library.contentLibrary")} columns={columns} rows={data?.results ?? []}
              rowKey={(item) => item.id} empty={t("library.nothingHereYet")} />
          )}

          {data && <TablePager page={data.page ?? page} total={data.count} onChange={setPage} busy={isFetching}
            pageSize={pageSize} onPageSizeChange={setPageSize} />}
        </div>
      </div>
      {editing && <EditDialog kind={kind} item={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </StaffSurface>
  );
}
