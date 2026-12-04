FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app
COPY pyproject.toml ./
COPY shelly_monitor ./shelly_monitor
RUN pip install . \
    && useradd --uid 1000 --create-home app \
    && mkdir /data && chown app:app /data

USER app
VOLUME ["/data"]
# The command is set per service in docker-compose.yml (collector or api).
CMD ["python", "-m", "shelly_monitor.collector"]
