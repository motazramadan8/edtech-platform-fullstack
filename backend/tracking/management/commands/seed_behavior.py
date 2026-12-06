"""
seed_behavior: creates realistic BehaviorSession + BehaviorEvent records
so that the Behavior Tracking and Reports pages show data.

Usage:
    python manage.py seed_behavior
    python manage.py seed_behavior --days 14 --sessions-per-user 5

Dev only: refuses to run with DEBUG=False unless --allow-production is given.
"""
import uuid
import random
from datetime import timedelta
from django.core.management.base import BaseCommand
from django.contrib.auth import get_user_model
from django.utils import timezone
from core.dev_seed import add_allow_production_argument, refuse_in_production
from tracking.models import BehaviorSession, BehaviorEvent

User = get_user_model()

PAGES = [
    "/", "/courses", "/courses/1", "/courses/2", "/courses/3",
    "/exams", "/settings", "/students",
]

EVENT_SEQUENCES = [
    # Normal study session
    ["session_start", "page_view", "video_play", "scroll", "video_pause",
     "video_play", "video_complete", "page_view", "quiz_start", "quiz_submit", "session_end"],
    # Short session with idle
    ["session_start", "page_view", "idle_start", "idle_end", "scroll",
     "video_play", "tab_blur", "tab_focus", "video_pause", "session_end"],
    # Exam session
    ["session_start", "page_view", "video_play", "scroll", "click",
     "exam_start", "exam_submit", "page_view", "session_end"],
    # Suspicious session
    ["session_start", "page_view", "right_click", "copy_text", "devtools_open",
     "video_play", "screenshot_attempt", "session_end"],
    # Quick browse
    ["session_start", "page_view", "scroll", "click", "page_view", "session_end"],
]


class Command(BaseCommand):
    help = "Seed BehaviorSession and BehaviorEvent records for testing"

    def add_arguments(self, parser):
        parser.add_argument("--days", type=int, default=10,
                            help="How many days of history to generate (default: 10)")
        parser.add_argument("--sessions-per-user", type=int, default=4,
                            help="Average sessions per active user (default: 4)")
        parser.add_argument("--clear", action="store_true",
                            help="Delete existing behavior data before seeding")
        add_allow_production_argument(parser)

    def handle(self, *args, **options):
        refuse_in_production(options, "seed_behavior")
        days = options["days"]
        sessions_per = options["sessions_per_user"]

        if options["clear"]:
            count = BehaviorEvent.objects.count()
            BehaviorEvent.objects.all().delete()
            BehaviorSession.objects.all().delete()
            self.stdout.write(self.style.WARNING(f"Cleared {count} existing events."))

        users = list(User.objects.all())
        if not users:
            self.stdout.write(self.style.ERROR("No users found. Create some users first."))
            return

        now = timezone.now()
        total_sessions = 0
        total_events = 0

        for user in users:
            n_sessions = random.randint(max(1, sessions_per - 2), sessions_per + 2)
            for _ in range(n_sessions):
                # Random day offset within the window
                day_offset = random.randint(0, days - 1)
                hour = random.randint(8, 22)
                minute = random.randint(0, 59)
                session_start = now - timedelta(days=day_offset, hours=hour, minutes=minute)

                session_key = uuid.uuid4().hex
                sequence = random.choice(EVENT_SEQUENCES)
                session_duration_minutes = random.randint(5, 60)
                idle_seconds = random.randint(0, int(session_duration_minutes * 60 * 0.3))
                page_count = sequence.count("page_view")

                session = BehaviorSession.objects.create(
                    user=user,
                    session_id=session_key,
                    started_at=session_start,
                    ended_at=session_start + timedelta(minutes=session_duration_minutes),
                    total_idle_seconds=idle_seconds,
                    page_views=page_count,
                    ip_address=f"192.168.{random.randint(1, 254)}.{random.randint(1, 254)}",
                )

                t = session_start
                interval = timedelta(seconds=session_duration_minutes * 60 / max(len(sequence), 1))

                for event_type in sequence:
                    page = random.choice(PAGES)
                    metadata = {}

                    if event_type == "video_play":
                        metadata = {"video_id": random.randint(1, 20), "position": 0}
                    elif event_type in ("video_pause", "video_seek"):
                        metadata = {"video_id": random.randint(1, 20),
                                    "position": random.randint(10, 600)}
                    elif event_type == "video_complete":
                        metadata = {"video_id": random.randint(1, 20), "duration": random.randint(120, 1200)}
                    elif event_type == "idle_start":
                        metadata = {"idle_threshold": 30}
                    elif event_type == "idle_end":
                        metadata = {"idle_duration": idle_seconds}
                    elif event_type in ("quiz_start", "exam_start"):
                        metadata = {"assessment_id": random.randint(1, 10)}
                    elif event_type in ("quiz_submit", "exam_submit"):
                        metadata = {"assessment_id": random.randint(1, 10),
                                    "score": random.randint(40, 100),
                                    "time_taken": random.randint(60, 1800)}
                    elif event_type == "scroll":
                        metadata = {"depth": random.randint(10, 95)}
                    elif event_type == "click":
                        metadata = {"target": random.choice(["button", "link", "card"])}

                    BehaviorEvent.objects.create(
                        session=session,
                        user=user,
                        session_key=session_key,
                        event_type=event_type,
                        page=page,
                        metadata=metadata,
                        timestamp=t,
                    )
                    t += interval + timedelta(seconds=random.randint(-5, 30))
                    total_events += 1

                total_sessions += 1

        self.stdout.write(self.style.SUCCESS(
            f"Created {total_sessions} sessions and {total_events} events "
            f"for {len(users)} users over the last {days} days."
        ))
