import { useParams, Link } from "react-router-dom";
import { AccessProblem } from '@/components/LockedNotice';
import { accessExpiredOf, lockedByOf } from '@/lib/lockedBy';
import { ArrowRight, BookOpen, Download, FileText, AlertCircle } from "lucide-react";
import { useGetDocumentQuery, useGetCourseQuery } from "@/services/coursesApi";
import { DashboardLayout } from "@/components/dashboard/DashboardLayout";
import { useTranslation } from "react-i18next";

const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:8000";

function mediaUrl(path: string | null | undefined): string | null {
  if (!path) return null
  return path.startsWith('http') ? path : `${API_URL}${path}`
}

export default function DocumentPage() {
  const { t } = useTranslation();
  const { courseId, documentId } = useParams<{ courseId: string; documentId: string }>();
  const cId = Number(courseId);
  const dId = Number(documentId);

  const { data: course } = useGetCourseQuery(cId);
  const { data: document, isLoading, isError, error } = useGetDocumentQuery({ courseId: cId, documentId: dId });

  const fileUrl = mediaUrl(document?.file);

  if (isLoading) {
    return (
      <DashboardLayout>
        <div className="animate-pulse space-y-4">
          <div className="h-8 w-1/2 bg-accent rounded-xl" />
          <div className="h-16 bg-accent rounded-2xl" />
          <div className="h-[600px] bg-accent rounded-2xl" />
        </div>
      </DashboardLayout>
    );
  }

  if (isError && (lockedByOf(error) || accessExpiredOf(error))) {
    return <DashboardLayout><AccessProblem courseId={cId} error={error} /></DashboardLayout>;
  }

  if (isError || !document) {
    return (
      <DashboardLayout>
        <div className="flex flex-col items-center justify-center py-24 border border-dashed border-border rounded-2xl text-muted-foreground">
          <BookOpen className="w-12 h-12 mb-4 opacity-30" />
          <p className="font-medium">{t('document.notFound')}</p>
          <Link to={`/courses/${cId}`} className="mt-3 text-sm text-gold hover:underline cursor-pointer">
            {t('lecture.backToCourse')}
          </Link>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      {/* Breadcrumb */}
      <nav className="flex items-center gap-2 text-sm text-muted-foreground mb-5 flex-wrap">
        <Link to="/courses" className="hover:text-gold transition-colors duration-150 flex items-center gap-1 cursor-pointer">
          <ArrowRight className="w-4 h-4 ltr:rotate-180" />
          {t('nav.courses')}
        </Link>
        <span className="opacity-40">/</span>
        <Link to={`/courses/${cId}`} className="hover:text-gold transition-colors duration-150 cursor-pointer truncate max-w-40">
          {course?.title ?? "..."}
        </Link>
        <span className="opacity-40">/</span>
        <span className="text-foreground font-medium truncate max-w-48">{document.title}</span>
      </nav>

      {/* Header card */}
      <div className="flex items-center justify-between gap-4 mb-5 bg-card border border-border rounded-2xl p-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gold/10 flex items-center justify-center flex-shrink-0">
            <FileText className="w-5 h-5 text-gold" />
          </div>
          <div>
            <h1 className="font-bold text-foreground text-base leading-snug">{document.title}</h1>
            {document.description && (
              <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">{document.description}</p>
            )}
          </div>
        </div>

        {fileUrl && (
          <a
            href={fileUrl}
            download
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-gold text-chosen-blue text-sm font-bold hover:bg-gold/80 transition-colors duration-150 cursor-pointer flex-shrink-0 shadow-sm"
          >
            <Download className="w-4 h-4" />
            {t('document.download')}
          </a>
        )}
      </div>

      {/* PDF viewer */}
      {fileUrl ? (
        <div className="rounded-2xl overflow-hidden border border-border shadow-sm">
          <iframe
            src={`${fileUrl}#toolbar=1&navpanes=0&view=FitH`}
            className="w-full h-[75vh] min-h-[500px]"
            title={document.title}
          />
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center py-20 border border-dashed border-border rounded-2xl text-muted-foreground">
          <AlertCircle className="w-10 h-10 mb-3 opacity-30" />
          <p className="font-medium">{t('document.noFile')}</p>
          <Link to={`/courses/${cId}`} className="mt-3 text-sm text-gold hover:underline cursor-pointer">
            {t('lecture.backToCourse')}
          </Link>
        </div>
      )}
    </DashboardLayout>
  );
}
