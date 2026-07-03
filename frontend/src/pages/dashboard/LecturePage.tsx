import { useParams, Link } from 'react-router-dom'
import { ArrowRight, Clock, Video, BookOpen } from 'lucide-react'
import { useGetLectureQuery, useGetCourseQuery } from '@/services/coursesApi'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'

const API_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000'

function mediaUrl(path: string | null | undefined): string | null {
  if (!path) return null
  return path.startsWith('http') ? path : `${API_URL}${path}`
}

function getYouTubeId(url: string): string | null {
  const m = url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|v\/))([^&?/\s]{11})/)
  return m ? m[1] : null
}

function getVimeoId(url: string): string | null {
  const m = url.match(/vimeo\.com\/(\d+)/)
  return m ? m[1] : null
}

function VideoPlayer({ videoUrl, videoFile }: { videoUrl?: string; videoFile?: string | null }) {
  if (videoUrl) {
    const ytId = getYouTubeId(videoUrl)
    if (ytId) {
      return (
        <div className="relative w-full aspect-video rounded-2xl overflow-hidden bg-chosen-blue shadow-lg">
          <iframe
            src={`https://www.youtube.com/embed/${ytId}?rel=0&modestbranding=1`}
            title="YouTube video"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            className="absolute inset-0 w-full h-full"
          />
        </div>
      )
    }

    const vimeoId = getVimeoId(videoUrl)
    if (vimeoId) {
      return (
        <div className="relative w-full aspect-video rounded-2xl overflow-hidden bg-chosen-blue shadow-lg">
          <iframe
            src={`https://player.vimeo.com/video/${vimeoId}`}
            title="Vimeo video"
            allow="autoplay; fullscreen; picture-in-picture"
            allowFullScreen
            className="absolute inset-0 w-full h-full"
          />
        </div>
      )
    }

    // Generic video URL
    return (
      <div className="w-full aspect-video rounded-2xl overflow-hidden bg-chosen-blue shadow-lg">
        <video controls className="w-full h-full" src={videoUrl}>
          متصفحك لا يدعم تشغيل الفيديو.
        </video>
      </div>
    )
  }

  if (videoFile) {
    return (
      <div className="w-full aspect-video rounded-2xl overflow-hidden bg-chosen-blue shadow-lg">
        <video controls className="w-full h-full" src={mediaUrl(videoFile)!}>
          متصفحك لا يدعم تشغيل الفيديو.
        </video>
      </div>
    )
  }

  // No video available
  return (
    <div className="w-full aspect-video rounded-2xl bg-gradient-to-br from-atlantic/20 to-chosen-blue/20 border border-border flex flex-col items-center justify-center gap-4">
      <div className="w-16 h-16 rounded-2xl bg-astral/10 flex items-center justify-center">
        <Video className="w-8 h-8 text-astral/50" />
      </div>
      <p className="text-muted-foreground text-sm">لم يُضَف رابط الفيديو بعد</p>
    </div>
  )
}

export default function LecturePage() {
  const { courseId, lectureId } = useParams<{ courseId: string; lectureId: string }>()
  const cId = Number(courseId)
  const lId = Number(lectureId)

  const { data: course } = useGetCourseQuery(cId)
  const { data: lecture, isLoading, isError } = useGetLectureQuery({ courseId: cId, lectureId: lId })

  return (
    <DashboardLayout>
      {/* Breadcrumb */}
      <nav className="flex items-center gap-2 text-sm text-muted-foreground mb-5 flex-wrap">
        <Link to="/courses" className="hover:text-gold transition-colors duration-150 flex items-center gap-1 cursor-pointer">
          <ArrowRight className="w-4 h-4" />
          الكورسات
        </Link>
        <span className="opacity-40">/</span>
        <Link to={`/courses/${cId}`} className="hover:text-gold transition-colors duration-150 cursor-pointer truncate max-w-40">
          {course?.title ?? '...'}
        </Link>
        <span className="opacity-40">/</span>
        <span className="text-foreground font-medium truncate max-w-52">{lecture?.title ?? '...'}</span>
      </nav>

      {isLoading && (
        <div className="space-y-4 animate-pulse">
          <div className="w-full aspect-video rounded-2xl bg-accent" />
          <div className="h-8 w-2/3 bg-accent rounded-xl" />
          <div className="h-4 w-full bg-accent rounded-lg" />
        </div>
      )}

      {isError && (
        <div className="flex flex-col items-center justify-center py-24 border border-dashed border-border rounded-2xl text-muted-foreground">
          <BookOpen className="w-12 h-12 mb-4 opacity-30" />
          <p className="font-medium">المحاضرة غير موجودة</p>
          <Link to={`/courses/${cId}`} className="mt-3 text-sm text-gold hover:underline cursor-pointer">
            العودة للكورس
          </Link>
        </div>
      )}

      {lecture && (
        <div className="space-y-6">
          {/* Video player */}
          <VideoPlayer videoUrl={lecture.video_url} videoFile={lecture.video_file} />

          {/* Info card */}
          <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-2">
                  <div className="w-7 h-7 rounded-lg bg-astral/10 flex items-center justify-center flex-shrink-0">
                    <Video className="w-3.5 h-3.5 text-astral" />
                  </div>
                  <span className="text-xs font-semibold text-astral uppercase tracking-wider">محاضرة</span>
                </div>
                <h1 className="text-xl font-bold text-foreground leading-snug">{lecture.title}</h1>
              </div>

              <div className="flex items-center gap-3 flex-shrink-0">
                {lecture.duration && (
                  <span className="flex items-center gap-1.5 text-sm text-muted-foreground bg-accent px-3 py-1.5 rounded-full">
                    <Clock className="w-4 h-4" /> {lecture.duration} دقيقة
                  </span>
                )}
                {/* {lecture.video_url && (
                  <a
                    href={lecture.video_url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-1.5 text-sm text-astral bg-astral/10 px-3 py-1.5 rounded-full hover:bg-astral/20 transition-colors cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> فتح في المصدر
                  </a>
                )} */}
              </div>
            </div>

            {lecture.description && (
              <p className="text-sm text-muted-foreground leading-relaxed border-t border-border pt-4">
                {lecture.description}
              </p>
            )}
          </div>

          {/* Back button */}
          <div className="pt-2">
            <Link
              to={`/courses/${cId}`}
              className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-gold transition-colors duration-150 cursor-pointer"
            >
              <ArrowRight className="w-4 h-4" />
              العودة لمحتوى الكورس
            </Link>
          </div>
        </div>
      )}
    </DashboardLayout>
  )
}
