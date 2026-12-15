FROM oven/bun:1.4.2@sha256:9114c058aeae42162ee16dd5084b95fe9473970bb6bcb5b232ab1630f0546895 AS deps
WORKDIR /opt/iris
COPY package.json bun.lock ./
RUN bun install --production --frozen-lockfile

FROM ghcr.io/browseros-ai/neo:0.52.1.2-d32f6ab@sha256:9f6302905f4db0d7d58a13e00b74cfc5c4448c5a7517a36700581a48e102d72e
ENV IRIS_HOME=/var/lib/iris BROWSERCLAW_HOSTED_MODE=0
COPY --from=deps /usr/local/bin/bun /usr/local/bin/bun
COPY --from=deps /opt/iris /opt/iris
COPY src/ /opt/iris/src/
COPY apps/ /opt/iris/apps/
COPY sdk/ /opt/iris/sdk/
COPY extensions/ /opt/iris/extensions/
COPY models/ /opt/iris/models/
COPY docker/browseros/ /opt/iris/extensions/browseros/
COPY docs/cli.md /opt/iris/docs/cli.md
COPY docker/first_start.ts /opt/iris/docker/first_start.ts
COPY --chmod=0755 docker/iris docker/iris-entrypoint /usr/local/bin/
RUN useradd --system --create-home --home-dir /var/lib/iris --shell /bin/bash iris \
    && chmod 0700 /var/lib/iris
WORKDIR /var/lib/iris
HEALTHCHECK --interval=10s --timeout=8s --start-period=90s --retries=3 \
    CMD neo-healthcheck && iris status | grep -q '"awake":true'
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/iris-entrypoint"]
