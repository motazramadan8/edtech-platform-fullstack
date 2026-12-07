/**
 * The library list's row actions (delete with its usage check, duplicate) and their error line. Shared by the
 * current and the redesigned library screens; moved here unchanged from LibraryPage.tsx.
 */
import { useState } from "react";
import {
  apiErrorMessage, useDeleteLibraryItemMutation, useDuplicateLibraryItemMutation, useLazyGetReferencesQuery,
} from "@/services/libraryApi";
import type { Kind, LibraryItem } from "@/types/library";
import { useConfirm } from "@/lib/confirm";
import { UsageList } from "@/components/lib/ConfirmDialog";
import { t } from "@/i18n";

const KIND_NOUN: Record<Kind, string> = { module: "module", lecture: "lecture", document: "document", assessment: "assessment" };

export function useLibraryActions(kind: Kind) {
  const [error, setError] = useState<string | null>(null);
  const [del] = useDeleteLibraryItemMutation();
  const [dup] = useDuplicateLibraryItemMutation();
  const [loadRefs] = useLazyGetReferencesQuery();
  const confirm = useConfirm();

  async function onDelete(item: LibraryItem) {
    setError(null);
    let refs: { courses: { id: number; title: string }[]; modules?: string[] } = { courses: [], modules: [] };
    try { refs = await loadRefs({ kind, id: item.id }).unwrap(); } catch { /* fall back to the server's 409 */ }
    const courses = refs.courses.map((c) => c.title ?? `Course #${c.id}`);
    const modules = refs.modules ?? [];
    const used = courses.length + modules.length > 0;
    const usage = (
      <div style={{ display: "grid", gap: 8 }}>
        <UsageList label={t("library.usedInCourses")} items={courses} />
        <UsageList label={t("library.usedInsideModules")} items={modules} />
      </div>
    );
    const ok = await confirm(used ? {
      title: `“${item.title}” can't be deleted yet`,
      message: usage,
      blockedReason: `Remove this ${KIND_NOUN[kind]} from the places above first, or deactivate it to hide it everywhere.`,
    } : {
      title: `Delete “${item.title}” permanently?`,
      message: t("library.itIsnTUsedIn"),
      confirmLabel: t("library.delete"),
      tone: "danger",
    });
    if (!ok) return;
    try { await del({ kind, id: item.id }).unwrap(); }
    catch (e) {
      // The server message already names the courses/modules that use this item.
      setError(apiErrorMessage(e));
    }
  }

  async function onDuplicate(item: LibraryItem) {
    if (await confirm({ title: `Duplicate “${item.title}”?`, message: t("library.anIndependentCopyIsAdded"), confirmLabel: t("library.duplicate") }))
      dup({ kind, id: item.id }).unwrap().catch((e) => setError(apiErrorMessage(e)));
  }

  return { error, setError, onDelete, onDuplicate };
}
