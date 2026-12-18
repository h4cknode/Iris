FROM oven/bun:1.4.2@sha256:9114c058aeae42162ee16dd5084b95fe9473970bb6bcb5b232ab1630f0546895 AS provider
WORKDIR /opt/iris
COPY models/chatgpt/*.ts ./models/chatgpt/
USER bun
ENTRYPOINT ["bun", "models/chatgpt/chatgpt.ts", "model"]

FROM oven/bun:1.4.2@sha256:9114c058aeae42162ee16dd5084b95fe9473970bb6bcb5b232ab1630f0546895
WORKDIR /opt/iris
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production --ignore-scripts
COPY src ./src
COPY sdk ./sdk
COPY apps ./apps
COPY models ./models
COPY examples/factory/*.ts ./examples/factory/
COPY examples/factory/report.css ./examples/factory/
USER bun
ENV IRIS_FACTORY=1 HOME=/tmp IRIS_HOME=/tmp/iris
ENTRYPOINT ["bun", "examples/factory/lab.ts"]
