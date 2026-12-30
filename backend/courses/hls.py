"""Encrypted HLS streaming for uploaded lecture videos.

Why: an uploaded MP4 handed to the browser is one right-click (or one download-manager
click) away from being saved. Instead every upload is transcoded (Celery + ffmpeg) into
360/480/720/1080p HLS renditions — never above the source resolution — with AES-128
encrypted segments. Students receive a short-lived, per-user playback URL; the playlists
are generated per request, segment URLs are short-lived signed URLs, and the AES key is
only served after re-checking that the viewer still has access to the course.

Nothing here makes copying impossible (screen recording always works — hence the moving
phone-number watermark in the player), but there is no file to download.

Layout in storage:  <hls_dir>/master.m3u8, <hls_dir>/<height>/index.m3u8, <hls_dir>/<height>/seg_00000.ts
"""
import os
import secrets
import shutil
import subprocess
import tempfile
import time
import uuid

from django.conf import settings
from django.core import signing
from django.core.files import File
from django.core.files.storage import default_storage

from media_access.signing import check_expiry, signed_name_url

LADDER = [  # (height, video bitrate, audio bitrate)
    (360, '800k', '96k'),
    (480, '1400k', '128k'),
    (720, '2800k', '128k'),
    (1080, '5000k', '128k'),
]
SEGMENT_SECONDS = 6
TOKEN_SALT = 'courses.hls.playback'


# ── Renditions ──────────────────────────────────────────────────────────────
def renditions_for(source_height):
    """Ladder rungs that don't upscale the source; tiny sources keep their own height."""
    if not source_height:
        return [LADDER[0]]
    rungs = [r for r in LADDER if r[0] <= source_height]
    if rungs:
        return rungs
    height = max(2, source_height - source_height % 2)
    return [(height, LADDER[0][1], LADDER[0][2])]


def ffmpeg_command(src, out_dir, keyinfo_path, rungs, has_audio):
    n = len(rungs)
    split = f'[0:v]split={n}' + ''.join(f'[v{i}]' for i in range(n))
    scales = ';'.join(f'[v{i}]scale=-2:{h}[v{i}o]' for i, (h, _, _) in enumerate(rungs))
    cmd = ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-i', src,
           '-filter_complex', f'{split};{scales}']
    for i, (h, vbr, abr) in enumerate(rungs):
        cmd += ['-map', f'[v{i}o]', f'-c:v:{i}', 'libx264', f'-b:v:{i}', vbr,
                f'-maxrate:v:{i}', vbr, f'-bufsize:v:{i}', str(int(vbr[:-1]) * 2) + 'k']
        if has_audio:
            cmd += ['-map', '0:a:0', f'-c:a:{i}', 'aac', f'-b:a:{i}', abr, '-ac', '2']
    stream_map = ' '.join(f'v:{i},a:{i},name:{h}' if has_audio else f'v:{i},name:{h}'
                          for i, (h, _, _) in enumerate(rungs))
    cmd += ['-preset', 'veryfast', '-profile:v', 'main', '-pix_fmt', 'yuv420p',
            '-force_key_frames', f'expr:gte(t,n_forced*{SEGMENT_SECONDS})', '-sc_threshold', '0',
            '-f', 'hls', '-hls_time', str(SEGMENT_SECONDS), '-hls_playlist_type', 'vod',
            '-hls_flags', 'independent_segments', '-hls_key_info_file', keyinfo_path,
            '-hls_segment_filename', os.path.join(out_dir, '%v', 'seg_%05d.ts'),
            '-master_pl_name', 'master.m3u8', '-var_stream_map', stream_map,
            os.path.join(out_dir, '%v', 'index.m3u8')]
    return cmd


def transcode(src_path, probe):
    """Run ffmpeg into a temp dir. Returns (out_dir, key_hex, heights). Caller removes out_dir."""
    streams = probe.get('streams', []) if probe else []
    video = next((s for s in streams if s.get('codec_type') == 'video'), {})
    has_audio = any(s.get('codec_type') == 'audio' for s in streams)
    rungs = renditions_for(video.get('height'))
    work = tempfile.mkdtemp(prefix='ce-hls-')
    out_dir = os.path.join(work, 'out')
    os.makedirs(out_dir)
    key = secrets.token_bytes(16)
    key_path = os.path.join(work, 'enc.key')  # stays outside out_dir: never uploaded
    with open(key_path, 'wb') as fh:
        fh.write(key)
    keyinfo = os.path.join(work, 'enc.keyinfo')
    with open(keyinfo, 'w') as fh:
        fh.write(f'key\n{key_path}\n')  # URI "key" is relative to the variant playlist URL
    subprocess.run(ffmpeg_command(src_path, out_dir, keyinfo, rungs, has_audio),
                   check=True, capture_output=True, timeout=6 * 3600)
    os.remove(key_path)
    return work, out_dir, key.hex(), [h for h, _, _ in rungs]


def new_hls_dir(lecture_id):
    return f'courses/hls/{lecture_id}/{uuid.uuid4().hex[:12]}'


def upload_dir(out_dir, hls_dir, storage=default_storage):
    for root, _, files in os.walk(out_dir):
        for name in files:
            rel = os.path.relpath(os.path.join(root, name), out_dir).replace(os.sep, '/')
            with open(os.path.join(root, name), 'rb') as fh:
                saved = storage.save(f'{hls_dir}/{rel}', File(fh))
            if saved != f'{hls_dir}/{rel}':  # pragma: no cover - fresh dir, cannot collide
                raise RuntimeError(f'storage renamed {rel}')


def delete_dir(hls_dir, storage=default_storage):
    """Best-effort recursive delete of an old stream version."""
    if not hls_dir or not hls_dir.startswith('courses/hls/'):
        return
    try:
        dirs, files = storage.listdir(hls_dir)
    except (FileNotFoundError, NotImplementedError, OSError):
        return
    for name in files:
        storage.delete(f'{hls_dir}/{name}')
    for sub in dirs:
        delete_dir(f'{hls_dir}/{sub}', storage)


def delete_unused_dir(hls_dir, storage=default_storage):
    """Delete an old stream version unless a lecture still plays it: a copied lecture shares its original's stream."""
    from .models import Lecture
    if hls_dir and not Lecture.objects.filter(hls_dir=hls_dir).exists():
        delete_dir(hls_dir, storage)


# ── Playback tokens ─────────────────────────────────────────────────────────
def make_token(lecture, user, course_id):
    exp = int(time.time()) + settings.MEDIA_VIDEO_SIGNED_URL_TTL
    return signing.dumps({'l': lecture.pk, 'u': user.pk, 'c': int(course_id), 'd': lecture.hls_dir, 'e': exp},
                         salt=TOKEN_SALT, compress=True)


def read_token(token):
    data = signing.loads(token, salt=TOKEN_SALT)
    check_expiry(int(data.get('e', 0)))
    return data


def playback_url(lecture, request, course_id):
    """Master playlist URL for this viewer, or None when the stream isn't ready."""
    if lecture.hls_status != 'READY' or not lecture.hls_dir or not request or not request.user.is_authenticated:
        return None
    token = make_token(lecture, request.user, course_id)
    return request.build_absolute_uri(f'/api/courses/hls/{token}/master.m3u8')


# ── Playlist rewriting ──────────────────────────────────────────────────────
def rewrite_master(text):
    """`720/index.m3u8` → `720.m3u8` (resolved next to the master URL, i.e. inside the token path)."""
    out = []
    for line in text.splitlines():
        if line and not line.startswith('#') and line.endswith('/index.m3u8'):
            line = line[:-len('/index.m3u8')] + '.m3u8'
        out.append(line)
    return '\n'.join(out) + '\n'


def rewrite_variant(text, hls_dir, height, request, storage=default_storage):
    """Segment file names → short-lived signed URLs. The `URI="key"` entry stays relative."""
    out = []
    for line in text.splitlines():
        if line and not line.startswith('#'):
            line = signed_name_url(f'{hls_dir}/{height}/{line.strip()}', storage, request,
                                   ttl=settings.MEDIA_VIDEO_SIGNED_URL_TTL)
        out.append(line)
    return '\n'.join(out) + '\n'


def read_text(name, storage=default_storage):
    with storage.open(name, 'rb') as fh:
        return fh.read().decode('utf-8')


def cleanup(path):
    shutil.rmtree(path, ignore_errors=True)
