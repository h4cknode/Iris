FROM oven/bun:1.4.2@sha256:9114c058aeae42162ee16dd5084b95fe9473970bb6bcb5b232ab1630f0546895 AS dependencies
WORKDIR /opt/iris
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production --ignore-scripts

FROM dependencies AS provider
COPY models/claude-code/*.ts ./models/claude-code/
COPY examples/dispatch/provider.js ./
USER bun
ENTRYPOINT ["bun", "provider.js"]

FROM oven/bun:1.4.2@sha256:9114c058aeae42162ee16dd5084b95fe9473970bb6bcb5b232ab1630f0546895 AS gateway
COPY examples/dispatch/gateway.js /gateway.js
USER bun
ENTRYPOINT ["bun","/gateway.js"]

FROM dependencies AS dispatch
WORKDIR /opt/iris/examples/dispatch
RUN bun init -y > /dev/null && bun add --ignore-scripts --no-save amqplib@0.10.9
COPY src /opt/iris/src
COPY sdk /opt/iris/sdk
COPY apps /opt/iris/apps
COPY models/default.json /opt/iris/models/
COPY examples/dispatch/*.js examples/dispatch/*.css examples/dispatch/*.sql ./
COPY examples/dispatch/release/broken.js ./broken.js
COPY examples/dispatch/release/probe.js ./probe.js
COPY examples/dispatch/release/ticket.sql ./ticket.sql
RUN bun manifest.js
USER bun
ENTRYPOINT ["bun"]
