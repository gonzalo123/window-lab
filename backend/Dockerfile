FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.9.29 /uv /usr/local/bin/uv
WORKDIR /service
COPY pyproject.toml uv.lock ./
RUN --mount=type=secret,id=proxy_ca if [ -f /run/secrets/proxy_ca ]; then export SSL_CERT_FILE=/run/secrets/proxy_ca; fi; uv sync --frozen --no-dev
COPY app ./app
USER 65534
CMD [".venv/bin/uvicorn", "app.main:create", "--factory", "--host", "0.0.0.0", "--port","8765", "--workers", "1", "--no-access-log", "--ws", "websockets-sansio", "--ws-max-size", "4000000"]
