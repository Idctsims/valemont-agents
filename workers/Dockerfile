FROM python:3.12-slim

WORKDIR /app

# Without this, Railway's logs look dead — Python buffers stdout in containers.
ENV PYTHONUNBUFFERED=1
# At most two glibc malloc arenas (owner, 2026-11-30). Jobs run on scheduler
# threads, and each thread may get its own arena that is never shrunk; a big
# job's freed memory then stays in the process (the parlay re-quote ratcheted
# RSS from ~150 to ~330 MB, Nov 26-29).
ENV MALLOC_ARENA_MAX=2

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

CMD ["python", "main.py"]
