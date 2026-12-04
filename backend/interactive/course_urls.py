"""Mounted under /api/courses/ (after courses.urls): chapters and checkpoints of a lecture in a course."""
from django.urls import path

from .student_views import CheckpointAnswerView, LectureChaptersView, LectureCheckpointsView

urlpatterns = [
    path('<int:course_pk>/lectures/<int:lecture_pk>/chapters/', LectureChaptersView.as_view(),
         name='lecture-chapters'),
    path('<int:course_pk>/lectures/<int:lecture_pk>/checkpoints/', LectureCheckpointsView.as_view(),
         name='lecture-checkpoints'),
    path('<int:course_pk>/lectures/<int:lecture_pk>/checkpoints/<int:pk>/answer/', CheckpointAnswerView.as_view(),
         name='checkpoint-answer'),
]
