from django.db import models
from django.conf import settings


class BehaviorSession(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
        related_name="behavior_sessions", verbose_name="المستخدم"
    )
    session_id = models.CharField(max_length=64, unique=True, verbose_name="معرف الجلسة")
    started_at = models.DateTimeField(auto_now_add=True, verbose_name="بداية الجلسة")
    ended_at = models.DateTimeField(null=True, blank=True, verbose_name="نهاية الجلسة")
    total_idle_seconds = models.PositiveIntegerField(default=0, verbose_name="إجمالي وقت الخمول (ثانية)")
    page_views = models.PositiveIntegerField(default=0, verbose_name="عدد الصفحات")
    user_agent = models.TextField(blank=True, verbose_name="متصفح المستخدم")
    ip_address = models.GenericIPAddressField(null=True, blank=True, verbose_name="عنوان IP")

    class Meta:
        verbose_name = "جلسة سلوكية"
        verbose_name_plural = "الجلسات السلوكية"
        ordering = ["-started_at"]

    def __str__(self):
        return f"{self.user} — {self.session_id[:12]}"


class BehaviorEvent(models.Model):
    EVENT_TYPES = [
        ("session_start", "بداية الجلسة"),
        ("session_end", "نهاية الجلسة"),
        ("page_view", "مشاهدة صفحة"),
        ("idle_start", "بداية الخمول"),
        ("idle_end", "نهاية الخمول"),
        ("video_play", "تشغيل فيديو"),
        ("video_pause", "إيقاف فيديو"),
        ("video_seek", "تخطي في الفيديو"),
        ("video_complete", "إكمال الفيديو"),
        ("quiz_start", "بدء اختبار"),
        ("quiz_submit", "إرسال اختبار"),
        ("exam_start", "بدء امتحان"),
        ("exam_submit", "إرسال امتحان"),
        ("scroll", "تمرير الصفحة"),
        ("click", "نقرة"),
        ("tab_blur", "مغادرة التبويب"),
        ("tab_focus", "العودة للتبويب"),
        ("copy_text", "نسخ نص"),
        ("screenshot_attempt", "محاولة لقطة شاشة"),
        ("devtools_open", "فتح أدوات المطور"),
        ("right_click", "النقر بزر الماوس الأيمن"),
        # Content protection (see tracking/protection.py)
        ("window_blur", "إخفاء المحتوى عند مغادرة النافذة"),
        ("adblock_detected", "اكتشاف مانع إعلانات"),
        ("download_tool_detected", "اكتشاف برنامج تحميل"),
    ]

    session = models.ForeignKey(
        BehaviorSession, on_delete=models.CASCADE,
        related_name="events", verbose_name="الجلسة",
        null=True, blank=True
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
        related_name="behavior_events", verbose_name="المستخدم"
    )
    session_key = models.CharField(max_length=64, verbose_name="معرف الجلسة")
    event_type = models.CharField(max_length=30, choices=EVENT_TYPES, verbose_name="نوع الحدث")
    page = models.CharField(max_length=500, blank=True, verbose_name="الصفحة")
    metadata = models.JSONField(default=dict, verbose_name="بيانات إضافية")
    timestamp = models.DateTimeField(verbose_name="الوقت")
    # Random id the student app gives each event, so one that is sent twice is stored once. Null: sent without one
    # (every row before this field, and pages loaded before the app had it).
    event_id = models.UUIDField(null=True, blank=True, editable=False)

    class Meta:
        verbose_name = "حدث سلوكي"
        verbose_name_plural = "الأحداث السلوكية"
        ordering = ["-timestamp"]
        indexes = [
            models.Index(fields=["user", "event_type"]),
            models.Index(fields=["session_key"]),
            models.Index(fields=["timestamp"]),
        ]
        constraints = [
            models.UniqueConstraint(fields=["user", "event_id"], condition=models.Q(event_id__isnull=False),
                                    name="uniq_behaviorevent_user_event_id"),
        ]

    def __str__(self):
        return f"{self.user} — {self.event_type} @ {self.timestamp:%H:%M:%S}"
