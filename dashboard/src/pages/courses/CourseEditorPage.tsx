import { useState, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  ArrowLeft, Plus, Trash2, ChevronRight, ChevronDown, Save,
  FolderOpen, Video, FileText, HelpCircle, Upload, Link, Eye, EyeOff,
  GripVertical, Pencil, Check, X, Clock, AlertCircle, Image,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Separator } from "@/components/ui/separator";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  useGetCourseQuery, useUpdateCourseMutation, useUploadCourseThumbnailMutation,
  useGetCourseModulesQuery, useCreateModuleMutation, useUpdateModuleMutation, useDeleteModuleMutation, useUploadModuleImageMutation,
  useGetModuleLecturesQuery, useCreateLectureMutation, useUploadLectureMutation, useUpdateLectureMutation, useDeleteLectureMutation,
  useGetModuleDocumentsQuery, useCreateDocumentMutation, useDeleteDocumentMutation,
  useGetModuleAssessmentsQuery, useCreateAssessmentMutation, useUpdateAssessmentMutation, useDeleteAssessmentMutation,
  useGetAssessmentQuestionsQuery, useCreateQuestionMutation, useUpdateQuestionMutation, useUploadQuestionImageMutation, useDeleteQuestionMutation,
  useCreateChoiceMutation, useUpdateChoiceMutation, useDeleteChoiceMutation,
} from "@/services/coursesApi";
import { useGetEducationSystemsQuery } from "@/services/settingsApi";
import type { CourseModule, Lecture, Document, Assessment, Question, QuestionChoice } from "@/types";
import { cn } from "@/lib/utils";
import { useConfirm } from "@/lib/confirm";
import { currencyLabel } from "@/lib/money";
import { t } from "@/i18n";
import { formatDate } from "@/lib/dates";
import { ErrorBox } from "@/components/lib/ui";
import { apiErrorMessage } from "@/services/libraryApi";
import { LegacySurface } from "@/components/LegacySurface";
import { WriteAction } from "@/components/WriteAction";
import { useReadOnly } from "@/lib/suspension";
import { QuestionPhoto } from "@/components/lib/QuestionPhoto";
import { useLegacyText, useLegacyTitleFont } from "./legacyText";

/* ─── Helpers ──────────────────────────────────────────────────────────── */

type TreeNode = Omit<CourseModule, "children"> & { children: TreeNode[] };

function buildTree(modules: CourseModule[]): TreeNode[] {
  const map = new Map<number, TreeNode>();
  const roots: TreeNode[] = [];
  modules.forEach((m) => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { children: _c, ...rest } = m;
    map.set(m.id, { ...rest, children: [] });
  });
  modules.forEach((m) => {
    const node = map.get(m.id)!;
    if (m.parent === null) roots.push(node);
    else map.get(m.parent)?.children.push(node);
  });
  return roots;
}

/* ─── Inline editable text ─────────────────────────────────────────────── */

function InlineEdit({
  value,
  onSave,
  placeholder,
  className,
  inputClassName,
}: {
  value: string;
  onSave: (v: string) => void;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
}) {
  const readOnly = useReadOnly();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  function save() {
    // paused: leaving the field (blur) or Enter closes the edit and saves nothing
    if (readOnly) { setEditing(false); return; }
    if (draft.trim() !== value) onSave(draft.trim());
    setEditing(false);
  }

  if (editing) {
    return (
      <input
        autoFocus
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => { if (e.key === "Enter" && !readOnly) save(); if (e.key === "Escape") setEditing(false); }}
        className={cn(
          "bg-[#111F38] border border-[#2270CC] rounded-lg px-2 py-1 text-sm text-[#E8EEF8]",
          "focus:outline-none focus:ring-2 focus:ring-[#1D5CA8]/60 w-full",
          "placeholder:text-[#2E5080]",
          inputClassName
        )}
      />
    );
  }

  return (
    <WriteAction><button
      onClick={() => { setDraft(value); setEditing(true); }}
      className={cn("text-start hover:text-[#3A8DE8] transition-colors cursor-text group/edit flex items-center gap-1.5", className)}
    >
      {value || (placeholder && <span className="text-[#2E5080] italic">{placeholder}</span>)}
      <Pencil className="w-3 h-3 opacity-0 group-hover/edit:opacity-50 shrink-0" />
    </button></WriteAction>
  );
}

/* ─── Module tree node ─────────────────────────────────────────────────── */

function ModuleNode({
  node, depth, selectedId, onSelect, onAdd, onDelete, onUpdate,
  courseId, addingParentId, onDoneAdding,
}: {
  node: TreeNode;
  depth: number;
  selectedId: number | null;
  onSelect: (id: number) => void;
  onAdd: (parentId: number) => void;
  onDelete: (id: number) => void;
  onUpdate: (id: number, data: Partial<CourseModule>) => void;
  courseId: number;
  addingParentId: number | null | undefined;
  onDoneAdding: () => void;
}) {
  const isAddingHere = addingParentId === node.id;
  const [open, setOpen] = useState(depth < 1 || isAddingHere);
  const hasChildren = node.children.length > 0 || isAddingHere;
  const isSelected = node.id === selectedId;

  // Starting to add a child here opens the node (adjusted while rendering, not in an effect).
  const [wasAddingHere, setWasAddingHere] = useState(isAddingHere);
  if (isAddingHere !== wasAddingHere) {
    setWasAddingHere(isAddingHere);
    if (isAddingHere) setOpen(true);
  }

  return (
    <div style={{ marginInlineStart: depth * 16 }}>
      <div
        className={cn(
          "group flex items-center gap-1.5 rounded-lg px-2 py-1.5 cursor-pointer transition-all",
          isSelected
            ? "bg-[#1A5FA0]/20 border border-[#1A5FA0]/30 text-[#E8EEF8]"
            : "text-[#7A90B5] hover:bg-[#111F38] hover:text-[#E8EEF8]"
        )}
        onClick={() => onSelect(node.id)}
      >
        {/* Expand toggle */}
        <button
          className="w-4 h-4 flex items-center justify-center shrink-0"
          onClick={(e) => { e.stopPropagation(); setOpen(!open); }}
        >
          {hasChildren
            ? (open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />)
            : <div className="w-1 h-1 rounded-full bg-current opacity-40" />
          }
        </button>

        <FolderOpen className={cn("w-3.5 h-3.5 shrink-0", depth === 0 ? "text-[#3A8DE8]" : "text-[#C99020]")} />

        <span className="flex-1 text-xs font-medium truncate">{node.title}</span>

        {!node.is_active && (
          <EyeOff className="w-3 h-3 opacity-50 shrink-0" />
        )}

        {/* Hover actions */}
        <div className="flex gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" onClick={(e) => e.stopPropagation()}>
          <WriteAction><button
            title={t("courseEditor.addSubModule")}
            onClick={() => onAdd(node.id)}
            className="w-5 h-5 rounded flex items-center justify-center hover:bg-[#1A5FA0]/30 text-[#3A8DE8]"
          >
            <Plus className="w-3 h-3" />
          </button></WriteAction>
          <WriteAction><button
            title={t("courseEditor.deleteModule")}
            onClick={() => onDelete(node.id)}
            className="w-5 h-5 rounded flex items-center justify-center hover:bg-red-500/20 text-red-400"
          >
            <Trash2 className="w-3 h-3" />
          </button></WriteAction>
        </div>
      </div>

      {open && (
        <>
          {node.children.map((child) => (
            <ModuleNode
              key={child.id}
              node={child}
              depth={depth + 1}
              selectedId={selectedId}
              onSelect={onSelect}
              onAdd={onAdd}
              onDelete={onDelete}
              onUpdate={onUpdate}
              courseId={courseId}
              addingParentId={addingParentId}
              onDoneAdding={onDoneAdding}
            />
          ))}
          {isAddingHere && (
            <div style={{ marginInlineStart: 12 }}>
              <AddModuleForm courseId={courseId} parentId={node.id} onDone={onDoneAdding} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ─── Add module form ──────────────────────────────────────────────────── */

function AddModuleForm({
  courseId, parentId, onDone,
}: {
  courseId: number;
  parentId: number | null;
  onDone: () => void;
}) {
  const readOnly = useReadOnly();
  const [createModule] = useCreateModuleMutation();
  const [title, setTitle] = useState("");

  async function submit() {
    if (!title.trim()) return;
    await createModule({ course: courseId, parent: parentId, title, order: 0, is_active: true, description: "" });
    setTitle("");
    onDone();
  }

  return (
    <div className="flex gap-2 mt-1 px-1">
      <input
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !readOnly) submit(); if (e.key === "Escape") onDone(); }}
        placeholder={parentId ? "Sub-module title..." : "Module title..."}
        className="flex-1 rounded-lg bg-[#111F38] border border-[#2270CC] px-2.5 py-1.5 text-xs text-[#E8EEF8] placeholder:text-[#445A7A] focus:outline-none focus:ring-1 focus:ring-[#2270CC]"
      />
      <WriteAction><button onClick={submit} className="w-7 h-7 rounded-lg bg-[#1D5CA8] hover:bg-[#2270CC] flex items-center justify-center transition-colors">
        <Check className="w-3.5 h-3.5 text-white" />
      </button></WriteAction>
      <button onClick={onDone} className="w-7 h-7 rounded-lg bg-[#1C2E4A] hover:bg-[#253040] flex items-center justify-center transition-colors">
        <X className="w-3.5 h-3.5 text-[#7A90B5]" />
      </button>
    </div>
  );
}

/* ─── Lecture upload form ──────────────────────────────────────────────── */

function AddLectureForm({ moduleId, order, onDone }: { moduleId: number; order: number; onDone: () => void }) {
  const [createLecture] = useCreateLectureMutation();
  const [uploadLecture] = useUploadLectureMutation();
  const [mode, setMode] = useState<"url" | "file">("url");
  const [form, setForm] = useState({ title: "", description: "", video_url: "", duration: "" });
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function submit() {
    if (!form.title.trim()) return;
    setSubmitting(true);
    try {
      if (mode === "file" && file) {
        const fd = new FormData();
        fd.append("module", String(moduleId));
        fd.append("title", form.title);
        fd.append("description", form.description);
        fd.append("video_file", file);
        fd.append("order", String(order));
        fd.append("is_active", "true");
        if (form.duration) fd.append("duration", form.duration);
        await uploadLecture(fd);
      } else {
        await createLecture({
          module: moduleId,
          title: form.title,
          description: form.description,
          video_url: form.video_url,
          duration: form.duration ? parseInt(form.duration) : null,
          order,
          is_active: true,
        });
      }
      onDone();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="rounded-xl border border-[#1A5FA0]/30 bg-[#0A1422] p-4 space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-[#3A8DE8]">{t("courseEditor.newLecture")}</span>
        {/* Mode toggle */}
        <div className="flex rounded-lg border border-[#1C2E4A] overflow-hidden text-xs">
          <button
            onClick={() => setMode("url")}
            className={cn("px-3 py-1 flex items-center gap-1.5 font-medium transition-colors", mode === "url" ? "bg-[#162540] text-[#E8EEF8]" : "text-[#445A7A] hover:text-[#7A90B5]")}
          >
            <Link className="w-3 h-3" /> URL
          </button>
          <button
            onClick={() => setMode("file")}
            className={cn("px-3 py-1 flex items-center gap-1.5 font-medium transition-colors", mode === "file" ? "bg-[#162540] text-[#E8EEF8]" : "text-[#445A7A] hover:text-[#7A90B5]")}
          >
            <Upload className="w-3 h-3" /> {t("courseEditor.upload")}
          </button>
        </div>
      </div>

      <Input
        label={t("courseEditor.title")}
        placeholder={t("courseEditor.lectureTitle")}
        value={form.title}
        onChange={(e) => setForm({ ...form, title: e.target.value })}
        autoFocus
      />

      <Textarea
        label={t("courseEditor.descriptionOptional")}
        placeholder={t("courseEditor.whatDoesThisLectureCover")}
        value={form.description}
        onChange={(e) => setForm({ ...form, description: e.target.value })}
        rows={2}
      />

      {mode === "url" ? (
        <Input
          label={t("courseEditor.videoUrl")}
          placeholder="https://youtube.com/watch?v=... or direct link"
          value={form.video_url}
          onChange={(e) => setForm({ ...form, video_url: e.target.value })}
        />
      ) : (
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-[#7A90B5] uppercase tracking-wide">{t("courseEditor.videoFile")}</label>
          <div
            onClick={() => fileRef.current?.click()}
            className={cn(
              "border-2 border-dashed rounded-lg p-4 text-center cursor-pointer transition-colors",
              file ? "border-[#1A5FA0]/50 bg-[#1A5FA0]/5" : "border-[#1C2E4A] hover:border-[#2A4570]"
            )}
          >
            {file ? (
              <div className="flex items-center justify-center gap-2 text-xs text-[#7A90B5]">
                <Video className="w-4 h-4 text-[#3A8DE8]" />
                <span className="text-[#E8EEF8] truncate max-w-48">{file.name}</span>
                <button onClick={(e) => { e.stopPropagation(); setFile(null); }} className="text-red-400 hover:text-red-300">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="text-xs text-[#445A7A] space-y-1">
                <Upload className="w-6 h-6 mx-auto text-[#2E5080] mb-1" />
                <p>{t("courseEditor.clickToBrowseOrDrag")}</p>
                <p className="text-[#2E5080]">{t("courseEditor.mp4WebmMovSupported")}</p>
              </div>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="video/*"
            className="hidden"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Input
          label={t("courseEditor.durationSeconds")}
          type="number"
          min="1"
          placeholder={t("courseEditor.optional")}
          value={form.duration}
          onChange={(e) => setForm({ ...form, duration: e.target.value })}
        />
        <div className="flex items-end gap-2">
          <WriteAction><Button className="flex-1" size="sm" onClick={submit} loading={submitting} disabled={!form.title.trim()}>
            {t("courseEditor.addLecture")}
          </Button></WriteAction>
          <Button variant="ghost" size="sm" onClick={onDone}>{t("courseEditor.cancel")}</Button>
        </div>
      </div>
    </div>
  );
}

/* ─── Lecture row ───────────────────────────────────────────────────────── */

function LectureRow({ lecture, onUpdate, onDelete }: {
  lecture: Lecture;
  onUpdate: (data: Partial<Lecture>) => void;
  onDelete: () => void;
}) {
  const lt = useLegacyText();
  const durMin = lecture.duration ? Math.round(lecture.duration / 60) : null;

  return (
    <div className="group flex items-center gap-3 py-2.5 px-3 rounded-lg hover:bg-[#0F1E34] transition-colors">
      <GripVertical className="w-3.5 h-3.5 text-[#2E5080] shrink-0 opacity-0 group-hover:opacity-100 cursor-grab" />
      <div className="w-8 h-8 rounded-lg bg-[#1A5FA0]/12 border border-[#1A5FA0]/20 flex items-center justify-center shrink-0">
        <Video className="w-3.5 h-3.5 text-[#3A8DE8]" />
      </div>
      <div className="flex-1 min-w-0">
        <InlineEdit
          value={lecture.title}
          onSave={(v) => onUpdate({ title: v })}
          className="text-sm font-medium text-[#E8EEF8]"
        />
        <InlineEdit
          value={lecture.description || ""}
          onSave={(v) => onUpdate({ description: v })}
          placeholder={t("courseEditor.addDescription")}
          className="text-xs text-[#445A7A] mt-0.5"
          inputClassName="text-xs"
        />
        {lecture.video_url && (
          <p className="text-xs text-[#2E5080] truncate mt-0.5">{lecture.video_url}</p>
        )}
      </div>
      {durMin && (
        <span className="text-xs text-[#445A7A] flex items-center gap-1 shrink-0">
          <Clock className="w-3 h-3" /> {durMin}m
        </span>
      )}
      <Badge variant={lecture.is_active ? "success" : "outline"} className="text-[10px] shrink-0">
        {lecture.is_active ? lt("legacyLive", "Live") : lt("legacyHidden", "Hidden")}
      </Badge>
      <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
        <WriteAction><Button
          variant="ghost" size="icon"
          onClick={() => onUpdate({ is_active: !lecture.is_active })}
          title={lecture.is_active ? "Hide" : "Show"}
        >
          {lecture.is_active ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
        </Button></WriteAction>
        <WriteAction><Button
          variant="ghost" size="icon"
          className="hover:text-red-400 hover:bg-red-500/10"
          onClick={onDelete}
        >
          <Trash2 className="w-3.5 h-3.5" />
        </Button></WriteAction>
      </div>
    </div>
  );
}

/* ─── Inline choice editor ─────────────────────────────────────────────── */

function ChoiceItem({ choice, onUpdate, onDelete }: {
  choice: QuestionChoice;
  onUpdate: (data: Partial<QuestionChoice>) => void;
  onDelete: () => void;
}) {
  const readOnly = useReadOnly();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(choice.text);

  function save() {
    // paused: leaving the field (blur) or Enter closes the edit and saves nothing
    if (readOnly) { setEditing(false); return; }
    if (text.trim() && text !== choice.text) onUpdate({ text });
    setEditing(false);
  }

  return (
    <div className={cn(
      "group flex items-center gap-2 px-2.5 py-1.5 rounded-lg",
      choice.is_correct ? "bg-emerald-500/8 border border-emerald-500/20" : "bg-[#111F38]/40 border border-[#1C2E4A]"
    )}>
      <WriteAction><button
        onClick={() => onUpdate({ is_correct: !choice.is_correct })}
        className={cn(
          "w-4 h-4 rounded flex items-center justify-center shrink-0 transition-colors",
          choice.is_correct ? "bg-emerald-500" : "bg-[#1C2E4A] hover:bg-[#2A4570]"
        )}
      >
        {choice.is_correct && <Check className="w-2.5 h-2.5 text-white" />}
      </button></WriteAction>
      {editing ? (
        <input
          autoFocus value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => { if (e.key === "Enter" && !readOnly) save(); if (e.key === "Escape") setEditing(false); }}
          className="flex-1 bg-transparent text-xs text-[#E8EEF8] outline-none border-b border-[#2270CC]"
        />
      ) : (
        <span
          onClick={() => { setEditing(true); setText(choice.text); }}
          className={cn("flex-1 text-xs cursor-text", choice.is_correct ? "text-emerald-300" : "text-[#7A90B5]")}
        >{choice.text}</span>
      )}
      <WriteAction><button onClick={onDelete} className="opacity-0 group-hover:opacity-100 text-red-400/60 hover:text-red-400 transition-all">
        <X className="w-3 h-3" />
      </button></WriteAction>
    </div>
  );
}

/* ─── Inline question item ─────────────────────────────────────────────── */

const Q_TYPE_META: Record<string, { label: string; color: string }> = {
  MCQ: { label: "MCQ", color: "#3A8DE8" },
  MULTI_SELECT: { label: t("courseEditor.multi"), color: "#A78BFA" },
  TRUE_FALSE: { label: "T/F", color: "#10B981" },
  SHORT_ANSWER: { label: t("courseEditor.short"), color: "#C99020" },
};

export function QuestionItem({ question, index, total, onUpdate, onDelete, onMoveUp, onMoveDown, renewPhoto }: {
  /** a fresh link for the question's photo: the one in the list may have ended */
  renewPhoto?: () => Promise<string | null | undefined>;
  question: Question;
  index: number;
  total: number;
  onUpdate: (data: Partial<Question>) => { unwrap: () => Promise<unknown> };
  onDelete: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
}) {
  const lt = useLegacyText();
  const readOnly = useReadOnly();
  const [expanded, setExpanded] = useState(false);
  const [addText, setAddText] = useState("");
  const imgRef = useRef<HTMLInputElement>(null);
  const [createChoice] = useCreateChoiceMutation();
  const [updateChoice] = useUpdateChoiceMutation();
  const [deleteChoice] = useDeleteChoiceMutation();
  const [uploadImage] = useUploadQuestionImageMutation();
  // A refused change (e.g. the server's answer-key lock once students answered) shows the server's message,
  // the same way the exams page does; the next successful change clears it.
  const [saveError, setSaveError] = useState<string | null>(null);
  const run = (req: { unwrap: () => Promise<unknown> }) =>
    req.unwrap().then(() => { setSaveError(null); return true; }, (e) => { setSaveError(apiErrorMessage(e)); return false; });

  const meta = Q_TYPE_META[question.question_type] ?? { label: question.question_type, color: "#8FA8CC" };
  const hasChoices = question.question_type !== "SHORT_ANSWER";

  async function addChoice() {
    if (!addText.trim()) return;
    if (await run(createChoice({ question: question.id, text: addText, is_correct: false, order: question.choices?.length ?? 0 }))) setAddText("");
  }

  async function handleImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("image", file);
    await uploadImage({ id: question.id, formData: fd });
  }

  return (
    <div className="rounded-lg border border-[#1C2E4A] bg-[#0A1422] overflow-hidden">
      <div
        className="flex items-start gap-2.5 px-3 py-2.5 cursor-pointer hover:bg-[#0F1E34] transition-colors"
        onClick={() => setExpanded(!expanded)}
      >
        {/* Order buttons */}
        <div className="flex flex-col gap-0.5 shrink-0 mt-0.5" onClick={(e) => e.stopPropagation()}>
          <WriteAction><button
            disabled={index === 0}
            onClick={onMoveUp}
            className="w-4 h-4 rounded flex items-center justify-center text-[#2E5080] hover:text-[#3A8DE8] hover:bg-[#1A5FA0]/15 disabled:opacity-20 disabled:cursor-not-allowed transition-colors"
          >
            <ChevronRight className="w-2.5 h-2.5 -rotate-90" />
          </button></WriteAction>
          <WriteAction><button
            disabled={index === total - 1}
            onClick={onMoveDown}
            className="w-4 h-4 rounded flex items-center justify-center text-[#2E5080] hover:text-[#3A8DE8] hover:bg-[#1A5FA0]/15 disabled:opacity-20 disabled:cursor-not-allowed transition-colors"
          >
            <ChevronRight className="w-2.5 h-2.5 rotate-90" />
          </button></WriteAction>
        </div>

        <span className="w-5 h-5 rounded bg-[#1A5FA0]/15 flex items-center justify-center text-[10px] font-bold text-[#3A8DE8] shrink-0 mt-0.5">
          {index + 1}
        </span>
        <div className="flex-1 min-w-0">
          <span className="text-xs text-[#E8EEF8] leading-relaxed">{question.text}</span>
          {question.image && (
            <QuestionPhoto src={question.image} alt={question.image_alt || t("questionImage.alt")} className="mt-1.5 max-h-14 rounded-lg border border-[#1C2E4A] object-contain" renew={renewPhoto} />
          )}
        </div>
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0"
          style={{ background: `${meta.color}18`, color: meta.color, border: `1px solid ${meta.color}30` }}>
          {meta.label}
        </span>
        <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
          <WriteAction><button onClick={onDelete} className="text-red-400/40 hover:text-red-400 transition-colors p-0.5">
            <Trash2 className="w-3 h-3" />
          </button></WriteAction>
          {expanded ? <ChevronDown className="w-3 h-3 text-[#445A7A]" /> : <ChevronRight className="w-3 h-3 text-[#445A7A]" />}
        </div>
      </div>

      {expanded && (
        <div className="px-3 pb-3 border-t border-[#1C2E4A] pt-2 space-y-2">
          {/* Image upload row */}
          <div className="flex items-center gap-2">
            <WriteAction><button
              onClick={() => imgRef.current?.click()}
              className="flex items-center gap-1.5 text-[10px] text-[#445A7A] hover:text-[#3A8DE8] transition-colors px-2 py-1 rounded border border-[#1C2E4A] hover:border-[#2270CC]"
            >
              <Upload className="w-3 h-3" /> {question.image ? lt("legacyReplaceImage", "Replace image") : lt("legacyAddImage", "Add image")}
            </button></WriteAction>
            {question.image && (
              <WriteAction><button
                onClick={() => run(onUpdate({ image: null }))}
                className="text-[10px] text-red-400/60 hover:text-red-400 transition-colors"
              >
                {t("courseEditor.remove")}
              </button></WriteAction>
            )}
            <input ref={imgRef} type="file" accept="image/*" className="hidden" onChange={handleImageUpload} />
          </div>

          {/* max_selections for MULTI_SELECT */}
          {question.question_type === "MULTI_SELECT" && (
            <div className="flex items-center gap-2">
              <span className="text-[10px] text-[#445A7A] shrink-0">{t("courseEditor.maxSelections")}</span>
              <input
                type="number"
                min="2"
                value={question.max_selections ?? ""}
                disabled={readOnly}
                onChange={(e) => run(onUpdate({ max_selections: e.target.value ? parseInt(e.target.value) : null }))}
                placeholder={t("courseEditor.noLimit")}
                className="w-20 rounded bg-[#111F38] border border-[#1C2E4A] px-2 py-0.5 text-xs text-[#E8EEF8] focus:outline-none focus:border-[#2270CC]"
              />
            </div>
          )}

          {/* Choices */}
          {hasChoices && (
            <div className="space-y-1">
              {(question.choices ?? []).map((c) => (
                <ChoiceItem
                  key={c.id}
                  choice={c}
                  onUpdate={(data) => run(updateChoice({ id: c.id, ...data }))}
                  onDelete={() => run(deleteChoice(c.id))}
                />
              ))}
              {question.question_type === "TRUE_FALSE" && (question.choices?.length ?? 0) === 0 ? (
                <WriteAction><Button size="sm" variant="ghost" className="text-xs h-7 mt-1" onClick={async () => {
                  if (await run(createChoice({ question: question.id, text: t("courseEditor.true"), is_correct: true, order: 0 })))
                    await run(createChoice({ question: question.id, text: t("courseEditor.false"), is_correct: false, order: 1 }));
                }}>
                  <Plus className="w-3 h-3" /> {t("courseEditor.autoAddTrueFalse")}
                </Button></WriteAction>
              ) : (
                <div className="flex gap-1.5 mt-1.5">
                  <input
                    value={addText}
                    onChange={(e) => setAddText(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && !readOnly && addChoice()}
                    placeholder={t("courseEditor.addChoice")}
                    className="flex-1 rounded bg-[#111F38] border border-[#1C2E4A] px-2 py-1 text-xs text-[#E8EEF8] placeholder:text-[#2E5080] focus:outline-none focus:border-[#2270CC]"
                  />
                  <WriteAction><button onClick={addChoice} className="px-2 rounded bg-[#1D5CA8]/25 hover:bg-[#1D5CA8]/45 text-[#3A8DE8] transition-colors">
                    <Plus className="w-3 h-3" />
                  </button></WriteAction>
                </div>
              )}
            </div>
          )}
          {!hasChoices && (
            <p className="text-xs text-[#445A7A]">{t("courseEditor.studentsTypeAFreeText")}</p>
          )}
          <ErrorBox message={saveError} />
        </div>
      )}
    </div>
  );
}

/* ─── Assessment questions editor (embedded in course editor) ───────────── */

function AssessmentQuestionsEditor({ assessment, onBack }: {
  assessment: Assessment;
  onBack: () => void;
}) {
  const { data: questions = [], isLoading, refetch } = useGetAssessmentQuestionsQuery(assessment.id);
  const [createQuestion] = useCreateQuestionMutation();
  const [updateQuestion] = useUpdateQuestionMutation();
  const [deleteQuestion] = useDeleteQuestionMutation();

  const [showAdd, setShowAdd] = useState(false);
  const confirm = useConfirm();
  const [qForm, setQForm] = useState({
    text: "",
    question_type: "MCQ" as Question["question_type"],
    max_selections: "",
  });

  async function handleAdd() {
    if (!qForm.text.trim()) return;
    await createQuestion({
      assessment: assessment.id,
      text: qForm.text,
      question_type: qForm.question_type,
      order: questions.length,
      max_selections: qForm.max_selections ? parseInt(qForm.max_selections) : null,
    });
    setQForm({ text: "", question_type: "MCQ", max_selections: "" });
    setShowAdd(false);
  }

  async function moveQuestion(fromIdx: number, toIdx: number) {
    const a = questions[fromIdx];
    const b = questions[toIdx];
    await updateQuestion({ id: a.id, order: b.order });
    await updateQuestion({ id: b.id, order: a.order });
  }

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-3 px-6 py-4 border-b border-[#1C2E4A] shrink-0">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ChevronRight className="w-3.5 h-3.5 rotate-180" /> {t("courseEditor.back")}
        </Button>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-0.5">
            <Badge variant={assessment.assessment_type === "EXAM" ? "danger" : "default"} className="text-[10px]">
              {assessment.assessment_type === "EXAM" ? t("courseEditor.exam") : t("courseEditor.quiz")}
            </Badge>
            {assessment.time_limit && (
              <span className="text-xs text-[#445A7A] flex items-center gap-1">
                <Clock className="w-3 h-3" /> {assessment.time_limit}m
              </span>
            )}
            <span className="text-xs text-[#445A7A]">{questions.length} {t("courseEditor.questions")}</span>
          </div>
          <p className="text-sm font-semibold text-[#E8EEF8] truncate">{assessment.title}</p>
        </div>
        <WriteAction><Button size="sm" onClick={() => setShowAdd(true)}>
          <Plus className="w-3.5 h-3.5" /> {t("courseEditor.addQuestion")}
        </Button></WriteAction>
      </div>

      <ScrollArea className="flex-1 px-6 py-4">
        <div className="space-y-2">
          {showAdd && (
            <div className="rounded-xl border border-[#1A5FA0]/30 bg-[#1A5FA0]/5 p-4 space-y-3 mb-3">
              <span className="text-xs font-semibold text-[#3A8DE8]">{t("courseEditor.newQuestion")}</span>
              <Textarea
                label={t("courseEditor.questionText")}
                placeholder={t("courseEditor.enterTheQuestion")}
                value={qForm.text}
                onChange={(e) => setQForm({ ...qForm, text: e.target.value })}
                rows={2}
                autoFocus
              />
              <div className="flex gap-2 items-end flex-wrap">
                <Select
                  label={t("courseEditor.type")}
                  value={qForm.question_type}
                  onChange={(e) => setQForm({ ...qForm, question_type: e.target.value as Question["question_type"] })}
                >
                  <option value="MCQ">{t("courseEditor.multipleChoiceMcq")}</option>
                  <option value="MULTI_SELECT">{t("courseEditor.multiSelect")}</option>
                  <option value="TRUE_FALSE">{t("courseEditor.trueFalse")}</option>
                  <option value="SHORT_ANSWER">{t("courseEditor.shortAnswer")}</option>
                </Select>
                {qForm.question_type === "MULTI_SELECT" && (
                  <Input
                    label={t("courseEditor.maxSelections2")}
                    type="number"
                    min="2"
                    placeholder={t("courseEditor.noLimit")}
                    value={qForm.max_selections}
                    onChange={(e) => setQForm({ ...qForm, max_selections: e.target.value })}
                    className="w-28"
                  />
                )}
                <WriteAction><Button size="sm" onClick={handleAdd} disabled={!qForm.text.trim()}>{t("courseEditor.add")}</Button></WriteAction>
                <Button size="sm" variant="ghost" onClick={() => setShowAdd(false)}>{t("courseEditor.cancel")}</Button>
              </div>
            </div>
          )}

          {isLoading ? (
            <div className="text-center py-8 text-xs text-[#445A7A]">{t("courseEditor.loadingQuestions")}</div>
          ) : questions.length === 0 && !showAdd ? (
            <div
              className="flex flex-col items-center justify-center py-14 rounded-xl border-2 border-dashed border-[#1C2E4A] cursor-pointer hover:border-[#2A4570] transition-colors"
              onClick={() => setShowAdd(true)}
            >
              <HelpCircle className="w-8 h-8 text-[#2E5080] mb-3" />
              <p className="text-sm font-medium text-[#445A7A]">{t("courseEditor.noQuestionsYet")}</p>
              <p className="text-xs text-[#2E5080] mt-1">{t("courseEditor.clickToAddTheFirst")}</p>
            </div>
          ) : questions.map((q, i) => (
            <QuestionItem
              renewPhoto={async () => (await refetch().unwrap()).find((x) => x.id === q.id)?.image}
              key={q.id}
              question={q}
              index={i}
              total={questions.length}
              onUpdate={(data) => updateQuestion({ id: q.id, ...data })}
              onDelete={async () => { if (await confirm({ title: t("courseEditor.deleteThisQuestionAndAll"), tone: "danger", confirmLabel: t("courseEditor.delete") })) deleteQuestion(q.id); }}
              onMoveUp={() => moveQuestion(i, i - 1)}
              onMoveDown={() => moveQuestion(i, i + 1)}
            />
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}

/* ─── Module content panel ─────────────────────────────────────────────── */

function ModuleContentPanel({ moduleId, courseId }: { moduleId: number; courseId: number }) {
  const readOnly = useReadOnly();
  const { data: modules = [] } = useGetCourseModulesQuery(courseId);
  const module = modules.find((m) => m.id === moduleId);

  const [updateModule] = useUpdateModuleMutation();
  const [uploadModuleImage] = useUploadModuleImageMutation();
  const [deleteModule] = useDeleteModuleMutation();
  const moduleImgRef = useRef<HTMLInputElement>(null);

  async function handleModuleImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("image", file);
    await uploadModuleImage({ id: moduleId, formData: fd });
    e.target.value = "";
  }

  const { data: lectures = [] } = useGetModuleLecturesQuery(moduleId);
  const [updateLecture] = useUpdateLectureMutation();
  const [deleteLecture] = useDeleteLectureMutation();
  const [showAddLecture, setShowAddLecture] = useState(false);

  const { data: documents = [] } = useGetModuleDocumentsQuery(moduleId);
  const [createDocument] = useCreateDocumentMutation();
  const [deleteDocument] = useDeleteDocumentMutation();
  const docFileRef = useRef<HTMLInputElement>(null);
  const [docDescription, setDocDescription] = useState("");

  const { data: assessments = [] } = useGetModuleAssessmentsQuery(moduleId);
  const [createAssessment] = useCreateAssessmentMutation();
  const [deleteAssessment] = useDeleteAssessmentMutation();
  const [showAddAssessment, setShowAddAssessment] = useState(false);
  const [assessmentForm, setAssessmentForm] = useState({ title: "", description: "", assessment_type: "QUIZ" as "QUIZ" | "EXAM", time_limit: "" });
  const [updateAssessment] = useUpdateAssessmentMutation();
  const [questionAssessment, setQuestionAssessment] = useState<Assessment | null>(null);
  const confirm = useConfirm();

  if (!module) return null;

  if (questionAssessment) {
    return <AssessmentQuestionsEditor assessment={questionAssessment} onBack={() => setQuestionAssessment(null)} />;
  }

  async function handleDocUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("module", String(moduleId));
    fd.append("title", file.name.replace(/\.[^.]+$/, ""));
    fd.append("description", docDescription);
    fd.append("file", file);
    fd.append("order", String(documents.length));
    await createDocument(fd);
    setDocDescription("");
    e.target.value = "";
  }

  async function handleAddAssessment() {
    if (!assessmentForm.title.trim()) return;
    await createAssessment({
      module: moduleId,
      title: assessmentForm.title,
      description: assessmentForm.description,
      assessment_type: assessmentForm.assessment_type,
      time_limit: assessmentForm.time_limit ? parseInt(assessmentForm.time_limit) : null,
      order: assessments.length,
      is_active: true,
    });
    setAssessmentForm({ title: "", description: "", assessment_type: "QUIZ", time_limit: "" });
    setShowAddAssessment(false);
  }

  return (
    <div className="flex flex-col h-full">
      {/* Module header */}
      <div className="flex items-start gap-3 px-6 py-4 border-b border-[#1C2E4A] shrink-0">
        {/* Module image thumbnail / upload */}
        <div
          className="w-16 h-16 rounded-lg border border-[#1C2E4A] overflow-hidden flex-shrink-0 cursor-pointer group/img relative"
          onClick={() => moduleImgRef.current?.click()}
          title={t("courseEditor.clickToUploadModuleImage")}
        >
          {module.image ? (
            <img src={module.image} alt="" className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full bg-[#1A5FA0]/10 flex items-center justify-center">
              <Image className="w-5 h-5 text-[#2E5080]" />
            </div>
          )}
          <div className="absolute inset-0 bg-black/50 opacity-0 group-hover/img:opacity-100 transition-opacity flex items-center justify-center">
            <Upload className="w-4 h-4 text-white" />
          </div>
        </div>
        <input ref={moduleImgRef} type="file" accept="image/*" className="hidden" onChange={handleModuleImageUpload} />

        <div className="flex-1 min-w-0">
          <InlineEdit
            value={module.title}
            onSave={(v) => updateModule({ id: moduleId, title: v })}
            className="text-sm font-semibold text-[#E8EEF8]"
          />
          <InlineEdit
            value={module.description || ""}
            onSave={(v) => updateModule({ id: moduleId, description: v })}
            placeholder={t("courseEditor.addModuleDescription")}
            className="text-xs text-[#445A7A] mt-0.5"
            inputClassName="text-xs"
          />
          <p className="text-[10px] text-[#2E5080] mt-1">
            {lectures.length} {t("courseEditor.lectures")}{" "}{documents.length} {t("courseEditor.docs")}{" "}{assessments.length} {t("courseEditor.assessments")}
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <Switch
              checked={module.is_active}
              disabled={readOnly}
              onCheckedChange={(v) => updateModule({ id: moduleId, is_active: v })}
            />
            <Label className="text-[10px] normal-case tracking-normal text-[#445A7A]">
              {module.is_active ? "Visible" : "Hidden"}
            </Label>
          </div>
          <WriteAction><Button
            variant="ghost" size="icon"
            className="hover:text-red-400 hover:bg-red-500/10"
            onClick={async () => { if (await confirm({ title: t("courseEditor.deleteThisModuleAndAll"), tone: "danger", confirmLabel: t("courseEditor.delete") })) deleteModule(moduleId); }}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </Button></WriteAction>
        </div>
      </div>

      {/* Content tabs */}
      <div className="flex-1 overflow-hidden flex flex-col">
        <Tabs defaultValue="lectures" className="flex flex-col h-full">
          <div className="px-6 pt-4 shrink-0">
            <TabsList>
              <TabsTrigger value="lectures">
                <Video className="w-3 h-3" />
                {t("courseEditor.lectures2")}
                {lectures.length > 0 && (
                  <span className="ms-1 bg-[#1A5FA0]/30 text-[#3A8DE8] rounded-full px-1.5 py-px text-[10px] font-bold">
                    {lectures.length}
                  </span>
                )}
              </TabsTrigger>
              <TabsTrigger value="documents">
                <FileText className="w-3 h-3" />
                {t("courseEditor.documents")}
                {documents.length > 0 && (
                  <span className="ms-1 bg-[#C99020]/20 text-[#E8BB38] rounded-full px-1.5 py-px text-[10px] font-bold">
                    {documents.length}
                  </span>
                )}
              </TabsTrigger>
              <TabsTrigger value="assessments">
                <HelpCircle className="w-3 h-3" />
                {t("courseEditor.assessments2")}
                {assessments.length > 0 && (
                  <span className="ms-1 bg-emerald-500/15 text-emerald-400 rounded-full px-1.5 py-px text-[10px] font-bold">
                    {assessments.length}
                  </span>
                )}
              </TabsTrigger>
            </TabsList>
          </div>

          {/* ── Lectures ── */}
          <TabsContent value="lectures" className="flex-1 overflow-hidden flex flex-col px-6 pb-6">
            <div className="flex items-center justify-between py-3 shrink-0">
              <span className="text-xs text-[#445A7A]">
                {lectures.length > 0 ? `${lectures.length} lecture${lectures.length !== 1 ? "s" : ""}` : "No lectures yet"}
              </span>
              {!showAddLecture && (
                <WriteAction><Button size="sm" onClick={() => setShowAddLecture(true)}>
                  <Plus className="w-3.5 h-3.5" /> {t("courseEditor.addLecture")}
                </Button></WriteAction>
              )}
            </div>

            <ScrollArea className="flex-1">
              <div className="space-y-1.5 pe-2">
                {showAddLecture && (
                  <AddLectureForm
                    moduleId={moduleId}
                    order={lectures.length}
                    onDone={() => setShowAddLecture(false)}
                  />
                )}
                {lectures.length === 0 && !showAddLecture ? (
                  <div
                    onClick={() => setShowAddLecture(true)}
                    className="flex flex-col items-center justify-center py-14 rounded-xl border-2 border-dashed border-[#1C2E4A] hover:border-[#2A4570] cursor-pointer transition-colors group"
                  >
                    <Video className="w-8 h-8 text-[#2E5080] mb-3 group-hover:text-[#3A8DE8] transition-colors" />
                    <p className="text-sm font-medium text-[#445A7A]">{t("courseEditor.noLecturesYet")}</p>
                    <p className="text-xs text-[#2E5080] mt-1">{t("courseEditor.clickToAddTheFirst2")}</p>
                  </div>
                ) : lectures.map((l) => (
                  <LectureRow
                    key={l.id}
                    lecture={l}
                    onUpdate={(data) => updateLecture({ id: l.id, ...data })}
                    onDelete={() => deleteLecture(l.id)}
                  />
                ))}
              </div>
            </ScrollArea>
          </TabsContent>

          {/* ── Documents ── */}
          <TabsContent value="documents" className="flex-1 overflow-hidden flex flex-col px-6 pb-6">
            <div className="flex flex-col gap-2 py-3 shrink-0">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[#445A7A]">
                  {documents.length > 0 ? `${documents.length} document${documents.length !== 1 ? "s" : ""}` : "No documents yet"}
                </span>
                <WriteAction><Button size="sm" onClick={() => docFileRef.current?.click()}>
                  <Upload className="w-3.5 h-3.5" /> {t("courseEditor.uploadPdf")}
                </Button></WriteAction>
                <input
                  ref={docFileRef}
                  type="file"
                  accept=".pdf,.doc,.docx,.ppt,.pptx"
                  className="hidden"
                  onChange={handleDocUpload}
                />
              </div>
              <input
                value={docDescription}
                onChange={(e) => setDocDescription(e.target.value)}
                placeholder={t("courseEditor.descriptionForNextUploadOptional")}
                className="w-full rounded-lg bg-[#111F38] border border-[#1C2E4A] px-2.5 py-1.5 text-xs text-[#E8EEF8] placeholder:text-[#445A7A] focus:outline-none focus:ring-1 focus:ring-[#2270CC]"
              />
            </div>

            <ScrollArea className="flex-1">
              <div className="space-y-1.5 pe-2">
                {documents.length === 0 ? (
                  <div
                    onClick={() => docFileRef.current?.click()}
                    className="flex flex-col items-center justify-center py-14 rounded-xl border-2 border-dashed border-[#1C2E4A] hover:border-[#2A4570] cursor-pointer transition-colors group"
                  >
                    <FileText className="w-8 h-8 text-[#2E5080] mb-3 group-hover:text-[#C99020] transition-colors" />
                    <p className="text-sm font-medium text-[#445A7A]">{t("courseEditor.noDocumentsYet")}</p>
                    <p className="text-xs text-[#2E5080] mt-1">{t("courseEditor.clickToUploadPdfWord")}</p>
                  </div>
                ) : documents.map((doc: Document) => (
                  <div key={doc.id} className="group flex items-center gap-3 py-2.5 px-3 rounded-lg hover:bg-[#0F1E34] transition-colors">
                    <div className="w-8 h-8 rounded-lg bg-[#C99020]/10 border border-[#C99020]/20 flex items-center justify-center shrink-0">
                      <FileText className="w-3.5 h-3.5 text-[#E8BB38]" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-[#E8EEF8] truncate">{doc.title}</p>
                      {doc.description && (
                        <p className="text-xs text-[#445A7A] truncate mt-0.5">{doc.description}</p>
                      )}
                      {doc.file && (
                        <a href={doc.file} target="_blank" rel="noopener noreferrer" className="text-xs text-[#3A8DE8] hover:underline mt-0.5 block">
                          {t("courseEditor.openFile")}
                        </a>
                      )}
                    </div>
                    <WriteAction><Button
                      variant="ghost" size="icon"
                      className="opacity-0 group-hover:opacity-100 transition-opacity hover:text-red-400 hover:bg-red-500/10"
                      onClick={() => deleteDocument(doc.id)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button></WriteAction>
                  </div>
                ))}
              </div>
            </ScrollArea>
          </TabsContent>

          {/* ── Assessments ── */}
          <TabsContent value="assessments" className="flex-1 overflow-hidden flex flex-col px-6 pb-6">
            <div className="flex items-center justify-between py-3 shrink-0">
              <span className="text-xs text-[#445A7A]">
                {assessments.length > 0 ? `${assessments.length} assessment${assessments.length !== 1 ? "s" : ""}` : "No assessments yet"}
              </span>
              <WriteAction><Button size="sm" onClick={() => setShowAddAssessment(true)}>
                <Plus className="w-3.5 h-3.5" /> {t("courseEditor.addAssessment")}
              </Button></WriteAction>
            </div>

            <ScrollArea className="flex-1">
              <div className="space-y-1.5 pe-2">
                {showAddAssessment && (
                  <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4 space-y-3 mb-2">
                    <span className="text-xs font-semibold text-emerald-400">{t("courseEditor.newAssessment")}</span>
                    <Input
                      label={t("courseEditor.title")}
                      placeholder={t("courseEditor.assessmentTitle")}
                      value={assessmentForm.title}
                      onChange={(e) => setAssessmentForm({ ...assessmentForm, title: e.target.value })}
                      autoFocus
                    />
                    <Textarea
                      label={t("courseEditor.descriptionOptional")}
                      placeholder={t("courseEditor.instructionsOrOverviewForStudents")}
                      value={assessmentForm.description}
                      onChange={(e) => setAssessmentForm({ ...assessmentForm, description: e.target.value })}
                      rows={2}
                    />
                    <div className="grid grid-cols-2 gap-3">
                      <Select
                        label={t("courseEditor.type")}
                        value={assessmentForm.assessment_type}
                        onChange={(e) => setAssessmentForm({ ...assessmentForm, assessment_type: e.target.value as "QUIZ" | "EXAM" })}
                      >
                        <option value="QUIZ">{t("courseEditor.quiz")}</option>
                        <option value="EXAM">{t("courseEditor.exam")}</option>
                      </Select>
                      <Input
                        label={t("courseEditor.timeLimitMin")}
                        type="number"
                        min="1"
                        placeholder={t("courseEditor.noLimit")}
                        value={assessmentForm.time_limit}
                        onChange={(e) => setAssessmentForm({ ...assessmentForm, time_limit: e.target.value })}
                      />
                    </div>
                    <div className="flex gap-2">
                      <WriteAction><Button size="sm" onClick={handleAddAssessment} disabled={!assessmentForm.title.trim()}>
                        {t("courseEditor.create")}
                      </Button></WriteAction>
                      <Button variant="ghost" size="sm" onClick={() => setShowAddAssessment(false)}>{t("courseEditor.cancel")}</Button>
                    </div>
                  </div>
                )}

                {assessments.length === 0 && !showAddAssessment ? (
                  <div className="flex flex-col items-center justify-center py-14 rounded-xl border-2 border-dashed border-[#1C2E4A] hover:border-[#2A4570] transition-colors">
                    <HelpCircle className="w-8 h-8 text-[#2E5080] mb-3" />
                    <p className="text-sm font-medium text-[#445A7A]">{t("courseEditor.noAssessmentsYet")}</p>
                    <p className="text-xs text-[#2E5080] mt-1">{t("courseEditor.addQuizzesAndExamsTo")}</p>
                  </div>
                ) : assessments.map((a: Assessment) => (
                  <div key={a.id} className="group flex items-start gap-3 py-2.5 px-3 rounded-lg hover:bg-[#0F1E34] transition-colors">
                    <div className={cn(
                      "w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5",
                      a.assessment_type === "EXAM"
                        ? "bg-red-500/10 border border-red-500/20"
                        : "bg-[#1A5FA0]/12 border border-[#1A5FA0]/20"
                    )}>
                      <HelpCircle className={cn("w-3.5 h-3.5", a.assessment_type === "EXAM" ? "text-red-400" : "text-[#3A8DE8]")} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <InlineEdit
                        value={a.title}
                        onSave={(v) => updateAssessment({ id: a.id, title: v })}
                        className="text-sm font-medium text-[#E8EEF8]"
                      />
                      <InlineEdit
                        value={a.description || ""}
                        onSave={(v) => updateAssessment({ id: a.id, description: v })}
                        placeholder={t("courseEditor.addDescription")}
                        className="text-xs text-[#445A7A] mt-0.5"
                        inputClassName="text-xs"
                      />
                      <div className="flex items-center gap-2 mt-0.5">
                        <Badge variant={a.assessment_type === "EXAM" ? "danger" : "default"} className="text-[10px]">
                          {a.assessment_type}
                        </Badge>
                        {a.time_limit && (
                          <span className="text-[10px] text-[#445A7A] flex items-center gap-0.5">
                            <Clock className="w-2.5 h-2.5" /> {a.time_limit}m
                          </span>
                        )}
                        <span className="text-[10px] text-[#445A7A]">{a.question_count ?? 0} {t("courseEditor.questions")}</span>
                      </div>
                    </div>
                    <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <WriteAction><Button
                        variant="ghost" size="sm"
                        className="text-xs"
                        onClick={() => setQuestionAssessment(a)}
                      >
                        {t("courseEditor.editQuestions")}
                      </Button></WriteAction>
                      <WriteAction><Button
                        variant="ghost" size="icon"
                        className="hover:text-red-400 hover:bg-red-500/10"
                        onClick={async () => { if (await confirm({ title: `Delete “${a.title}”?`, tone: "danger", confirmLabel: t("courseEditor.delete") })) deleteAssessment(a.id); }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button></WriteAction>
                    </div>
                  </div>
                ))}
              </div>
            </ScrollArea>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}

/* ─── Course info panel (shown when no module selected) ─────────────────── */

function CourseInfoPanel({ courseId }: { courseId: number }) {
  const lt = useLegacyText();
  const readOnly = useReadOnly();
  const { data: course } = useGetCourseQuery(courseId);
  const { data: eduSystems = [] } = useGetEducationSystemsQuery();
  const [updateCourse] = useUpdateCourseMutation();
  const [uploadCourseThumbnail] = useUploadCourseThumbnailMutation();
  const [description, setDescription] = useState(course?.description ?? "");
  const [price, setPrice] = useState<string>(course ? String(course.price ?? "0") : "0");
  const [priceSaved, setPriceSaved] = useState(false);
  const [saved, setSaved] = useState(false);
  const thumbRef = useRef<HTMLInputElement>(null);

  // Follow the server price when it loads or changes (adjusted while rendering, not in an effect).
  const [syncedPrice, setSyncedPrice] = useState(course?.price);
  if (course && course.price !== syncedPrice) {
    setSyncedPrice(course.price);
    setPrice(String(course.price ?? "0"));
  }

  if (!course) return null;

  async function saveDescription() {
    await updateCourse({ id: courseId, description });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  async function savePrice() {
    const normalized = Math.max(0, Number(price) || 0);
    await updateCourse({ id: courseId, price: String(normalized) });
    setPrice(String(normalized));
    setPriceSaved(true);
    setTimeout(() => setPriceSaved(false), 2000);
  }

  function toggleEduSystem(id: number) {
    const current = course?.education_systems ?? [];
    const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
    updateCourse({ id: courseId, education_systems: next });
  }

  async function handleThumbnailUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("thumbnail", file);
    await uploadCourseThumbnail({ id: courseId, formData: fd });
    e.target.value = "";
  }

  const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:8000";
  const thumbSrc = course.thumbnail
    ? (course.thumbnail.startsWith("http") ? course.thumbnail : `${API_URL}${course.thumbnail}`)
    : null;

  return (
    <div className="p-8 max-w-2xl">
      <h2 className="text-base font-semibold text-[#E8EEF8] mb-1">{t("courseEditor.courseOverview")}</h2>
      <p className="text-xs text-[#445A7A] mb-6">{t("courseEditor.editTheCourseDetailsSelect")}</p>

      <div className="space-y-5">
        {/* Thumbnail */}
        <div>
          <p className="text-xs font-semibold text-[#7A90B5] uppercase tracking-wide mb-2">{t("courseEditor.courseThumbnail")}</p>
          <div className="flex items-start gap-4">
            <div
              className="w-32 h-20 rounded-xl border border-[#1C2E4A] overflow-hidden cursor-pointer group/thumb relative flex-shrink-0"
              onClick={() => thumbRef.current?.click()}
            >
              {thumbSrc ? (
                <img src={thumbSrc} alt="" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full bg-[#1A5FA0]/10 flex flex-col items-center justify-center gap-1">
                  <Image className="w-6 h-6 text-[#2E5080]" />
                  <span className="text-[10px] text-[#2E5080]">{t("courseEditor.noImage")}</span>
                </div>
              )}
              <div className="absolute inset-0 bg-black/50 opacity-0 group-hover/thumb:opacity-100 transition-opacity flex items-center justify-center">
                <Upload className="w-5 h-5 text-white" />
              </div>
            </div>
            <div className="text-xs text-[#445A7A] space-y-1 pt-1">
              <p>{t("courseEditor.clickTheThumbnailToUpload")}</p>
              <p className="text-[#2E5080]">{t("courseEditor.recommended169AtLeast")}</p>
              <WriteAction><Button size="sm" variant="outline" onClick={() => thumbRef.current?.click()}>
                <Upload className="w-3 h-3" /> {thumbSrc ? lt("legacyReplace", "Replace") : lt("legacyUpload", "Upload")}
              </Button></WriteAction>
            </div>
          </div>
          <input ref={thumbRef} type="file" accept="image/*" className="hidden" onChange={handleThumbnailUpload} />
        </div>

        <Separator />

        <Textarea
          label={t("courseEditor.description")}
          placeholder={t("courseEditor.whatWillStudentsLearnIn")}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={5}
        />

        <div className="flex items-center gap-3">
          <WriteAction><Button size="sm" onClick={saveDescription} disabled={description === course.description}>
            {saved ? <><Check className="w-3.5 h-3.5" /> {t("courseEditor.saved")}</> : <><Save className="w-3.5 h-3.5" /> {t("courseEditor.saveChanges")}</>}
          </Button></WriteAction>
        </div>

        <Separator />

        {/* Pricing */}
        <div>
          <p className="text-xs font-semibold text-[#7A90B5] uppercase tracking-wide mb-2">{t("courseEditor.pricing")}</p>
          <div className="flex items-end gap-3">
            <div className="w-48">
              <Label className="text-xs text-[#7A90B5] mb-1 block">{t("common.priceLabel", { currency: currencyLabel() })}</Label>
              <div className="relative">
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="0.00"
                />
              </div>
            </div>
            <WriteAction><Button
              size="sm"
              onClick={savePrice}
              disabled={String(Math.max(0, Number(price) || 0)) === String(course.price ?? "0")}
            >
              {priceSaved ? <><Check className="w-3.5 h-3.5" /> {t("courseEditor.saved")}</> : <><Save className="w-3.5 h-3.5" /> {t("courseEditor.savePrice")}</>}
            </Button></WriteAction>
            <Badge variant={Number(price) > 0 ? "success" : "outline"} className="mb-1.5">
              {Number(price) > 0 ? lt("legacyPaid", "Paid course") : lt("legacyFree", "Free — open to all")}
            </Badge>
          </div>
          <p className="text-[11px] text-[#445A7A] mt-2">
            {t("courseEditor.setTo")}{" "}<span className="text-[#7A90B5]">0</span> {t("courseEditor.toMakeTheCourseFree")}
          </p>
        </div>

        <Separator />

        {/* Availability / target audience */}
        <div>
          <p className="text-xs font-semibold text-[#7A90B5] uppercase tracking-wide mb-2">{t("courseEditor.availability")}</p>

          <div className="flex items-center justify-between rounded-xl border border-[#1C2E4A] bg-[#0A1422] px-4 py-3">
            <div>
              <p className="text-sm text-[#E8EEF8] font-medium">{t("courseEditor.availableToAllEducationSystems")}</p>
              <p className="text-xs text-[#445A7A] mt-0.5">{t("courseEditor.showThisCourseToEvery")}</p>
            </div>
            <Switch
              checked={course.is_for_all_systems}
              disabled={readOnly}
              onCheckedChange={(v) => updateCourse({ id: courseId, is_for_all_systems: v })}
            />
          </div>

          {!course.is_for_all_systems && (
            <div className="mt-3">
              <p className="text-xs text-[#7A90B5] mb-2">{t("courseEditor.orPickWhichEducationSystems")}</p>
              <div className="flex flex-wrap gap-2">
                {eduSystems.map((es) => {
                  const on = (course.education_systems ?? []).includes(es.id);
                  return (
                    <WriteAction key={es.id}><button
                      onClick={() => toggleEduSystem(es.id)}
                      className={cn(
                        "px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors",
                        on
                          ? "bg-[#1A5FA0] border-[#1A5FA0] text-white"
                          : "bg-transparent border-[#1C2E4A] text-[#7A90B5] hover:border-[#2A4570]"
                      )}
                    >
                      {es.name_ar || es.name_en}
                    </button></WriteAction>
                  );
                })}
              </div>
              {(course.education_systems ?? []).length === 0 && (
                <p className="text-[11px] text-amber-400 mt-2">
                  {t("courseEditor.thisCourseIsNotVisible")}
                </p>
              )}
            </div>
          )}
        </div>

        <Separator />

        <div className="rounded-xl border border-[#1C2E4A] bg-[#0A1422] p-4">
          <p className="text-xs font-semibold text-[#7A90B5] uppercase tracking-wide mb-3">{t("courseEditor.courseStats")}</p>
          <div className="grid grid-cols-3 gap-4">
            {[
              { label: t("courseEditor.modules"), value: course.module_count ?? 0 },
              { label: t("courseEditor.status"), value: course.is_active ? lt("legacyActive", "Active") : lt("legacyHidden", "Hidden") },
              { label: t("courseEditor.created"), value: formatDate(course.created_at) },
            ].map(({ label, value }) => (
              <div key={label}>
                <p className="text-[10px] text-[#445A7A] uppercase tracking-wide mb-1">{label}</p>
                <p className="text-sm font-semibold text-[#E8EEF8]">{value}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-amber-500/15 bg-amber-500/5 p-4 flex gap-3">
          <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <p className="text-xs font-semibold text-amber-400 mb-1">{t("courseEditor.gettingStarted")}</p>
            <p className="text-xs text-[#7A90B5] leading-relaxed">
              {t("courseEditor.addModulesFromTheLeft")}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Main page ─────────────────────────────────────────────────────────── */

/** Not redesigned yet: inside the v2 shell it keeps its dark page (LegacySurface); unchanged with staff_ui_v2 off. */
export function CourseEditorPage() {
  return <LegacySurface><CourseEditorPageBody /></LegacySurface>;
}

function CourseEditorPageBody() {
  const lt = useLegacyText();
  const titleFont = useLegacyTitleFont();
  const readOnly = useReadOnly();
  const { courseId } = useParams<{ courseId: string }>();
  const navigate = useNavigate();
  const numId = courseId ? parseInt(courseId) : undefined;

  const { data: course, isLoading: courseLoading } = useGetCourseQuery(numId!, { skip: !numId });
  const [updateCourse] = useUpdateCourseMutation();

  const { data: modules = [] } = useGetCourseModulesQuery(numId!, { skip: !numId });
  const [updateModule] = useUpdateModuleMutation();
  const [deleteModule] = useDeleteModuleMutation();

  const [selectedModuleId, setSelectedModuleId] = useState<number | null>(null);
  const [addingModule, setAddingModule] = useState<{ parentId: number | null } | null>(null);
  const [titleSaving, setTitleSaving] = useState(false);
  const confirm = useConfirm();

  const tree = buildTree(modules);

  async function handleSaveTitle(title: string) {
    if (!numId) return;
    setTitleSaving(true);
    await updateCourse({ id: numId, title });
    setTitleSaving(false);
  }

  if (courseLoading) {
    return (
      <div className="flex items-center justify-center h-full min-h-64">
        <div className="text-sm text-[#445A7A]">{t("courseEditor.loadingCourse")}</div>
      </div>
    );
  }

  if (!course) {
    return (
      <div className="flex flex-col items-center justify-center h-full min-h-64 gap-4">
        <p className="text-sm text-[#7A90B5]">{t("courseEditor.courseNotFound")}</p>
        <Button variant="ghost" size="sm" onClick={() => navigate("/courses")}>
          <ArrowLeft className="w-3.5 h-3.5" /> {t("courseEditor.backToCourses")}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* ── Sticky header ── */}
      <div className="flex items-center gap-3 px-6 py-3 border-b border-[#1C2E4A] bg-[#0B1524] shrink-0 z-10">
        <Button variant="ghost" size="sm" onClick={() => navigate("/courses")} className="shrink-0">
          <ArrowLeft className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{t("courseEditor.courses")}</span>
        </Button>

        <Separator orientation="vertical" className="h-5" />

        {/* Editable title */}
        <div className="flex-1 min-w-0">
          <InlineEdit
            value={course.title}
            onSave={handleSaveTitle}
            className={cn("text-sm font-semibold text-[#E8EEF8]", titleFont)}
          />
        </div>

        {titleSaving && <span className="text-xs text-[#445A7A] shrink-0">{t("courseEditor.saving")}</span>}

        {/* Active toggle */}
        <div className="flex items-center gap-2 shrink-0">
          <Switch
            checked={course.is_active}
            disabled={readOnly}
            onCheckedChange={(v) => updateCourse({ id: numId!, is_active: v })}
          />
          <Label className="text-xs normal-case tracking-normal text-[#7A90B5]">
            {course.is_active ? lt("legacyPublished", "Published") : lt("legacyDraft", "Draft")}
          </Label>
        </div>

        <Badge variant={course.is_active ? "success" : "outline"} className="shrink-0">
          {course.is_active ? lt("legacyLive", "Live") : lt("legacyHidden", "Hidden")}
        </Badge>
      </div>

      {/* ── Body: sidebar + content ── */}
      <div className="flex flex-1 overflow-hidden">

        {/* ── Left sidebar: module tree ── */}
        <div className="w-64 shrink-0 border-r border-[#1C2E4A] bg-[#0A1422] flex flex-col overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#1C2E4A]">
            <span className="text-xs font-semibold text-[#7A90B5] uppercase tracking-wide">{t("courseEditor.modules")}</span>
            <WriteAction><Button
              variant="ghost" size="icon"
              title={t("courseEditor.addRootModule")}
              onClick={() => setAddingModule({ parentId: null })}
            >
              <Plus className="w-3.5 h-3.5" />
            </Button></WriteAction>
          </div>

          <ScrollArea className="flex-1 py-2 px-2">
            {addingModule?.parentId === null && (
              <AddModuleForm
                courseId={numId!}
                parentId={null}
                onDone={() => setAddingModule(null)}
              />
            )}

            {tree.length === 0 && !addingModule ? (
              <div
                className="flex flex-col items-center justify-center py-10 text-center cursor-pointer group"
                onClick={() => setAddingModule({ parentId: null })}
              >
                <FolderOpen className="w-7 h-7 text-[#2E5080] mb-2 group-hover:text-[#3A8DE8] transition-colors" />
                <p className="text-xs text-[#445A7A]">{t("courseEditor.noModules")}</p>
                <p className="text-[11px] text-[#2E5080] mt-0.5 group-hover:text-[#3A8DE8] transition-colors">
                  {t("courseEditor.clickToAddOne")}
                </p>
              </div>
            ) : tree.map((node) => (
              <ModuleNode
                key={node.id}
                node={node}
                depth={0}
                selectedId={selectedModuleId}
                onSelect={setSelectedModuleId}
                onAdd={(parentId) => setAddingModule({ parentId })}
                onDelete={async (id) => {
                  if (await confirm({ title: t("courseEditor.deleteThisModuleAndAll"), tone: "danger", confirmLabel: t("courseEditor.delete") })) {
                    deleteModule(id);
                    if (selectedModuleId === id) setSelectedModuleId(null);
                  }
                }}
                onUpdate={(id, data) => updateModule({ id, ...data })}
                courseId={numId!}
                addingParentId={addingModule?.parentId}
                onDoneAdding={() => setAddingModule(null)}
              />
            ))}
          </ScrollArea>

          {/* Bottom: add root module button */}
          <div className="p-3 border-t border-[#1C2E4A] shrink-0">
            <WriteAction><Button
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => setAddingModule({ parentId: null })}
            >
              <Plus className="w-3.5 h-3.5" /> {t("courseEditor.addModule")}
            </Button></WriteAction>
          </div>
        </div>

        {/* ── Right: content area ── */}
        <div className="flex-1 overflow-auto">
          {selectedModuleId ? (
            <ModuleContentPanel moduleId={selectedModuleId} courseId={numId!} />
          ) : (
            <CourseInfoPanel courseId={numId!} />
          )}
        </div>
      </div>
    </div>
  );
}
