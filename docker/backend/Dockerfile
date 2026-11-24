# Django 6 requires Python 3.12+
FROM python:3.13-slim

WORKDIR /app

# Set environment variables
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

# ffmpeg/ffprobe: video metadata + encrypted HLS transcoding (same as the prod image).
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*

# Copy only requirements first to leverage Docker layer caching.
# psycopg2-binary and pillow ship manylinux wheels, so no apt build deps are needed.
COPY backend/requirements.txt .

RUN pip install --upgrade pip && pip install -r requirements.txt

# Copy the application source. In development this is shadowed by the
# ./backend bind mount in docker-compose, giving live reload.
COPY ./backend ./

EXPOSE 8000

# Wait for the DB (compose handles ordering via healthcheck), migrate, then serve.
CMD ["sh", "-c", "python manage.py migrate --noinput && python manage.py runserver 0.0.0.0:8000"]
