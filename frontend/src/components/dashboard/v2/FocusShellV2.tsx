/**
 * The redesign's focus layout (Course board): no app navigation, only the page's own bar on top, so a lecture gets
 * the full width. The same rules as ShellV2 keep the watermark intact (docs/design/redesign.md §4.1): no
 * `transform`, `filter`, `backdrop-filter` or `contain` on any ancestor of <main>.
 */
export function FocusShellV2({ bar, children }: { bar: React.ReactNode; children: React.ReactNode }) {
  return (
    <div data-ui="v2" data-shell="focus" className="min-h-screen bg-ui-page font-ui-body text-ui-ink">
      <div className="mx-auto flex max-w-[1600px] flex-col gap-6 p-4 lg:p-6">
        {bar}
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  )
}
