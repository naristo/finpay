FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
    && opentelemetry-bootstrap -a install \
    && useradd --system --create-home --uid 10001 appuser
COPY app ./app
USER appuser
EXPOSE 8084
CMD ["opentelemetry-instrument", "python", "-m", "app.main"]
