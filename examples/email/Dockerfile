FROM oven/bun:1.4.2@sha256:9114c058aeae42162ee16dd5084b95fe9473970bb6bcb5b232ab1630f0546895 AS dependencies
WORKDIR /opt/iris
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production --ignore-scripts

FROM dependencies AS provider
COPY models/claude-code/*.ts ./models/claude-code/
COPY examples/dispatch/provider.js ./
USER bun
ENTRYPOINT ["bun", "provider.js"]

FROM dependencies AS desk
RUN apt-get update && apt-get install -y --no-install-recommends python3 && rm -rf /var/lib/apt/lists/*
COPY src ./src
COPY sdk ./sdk
COPY apps ./apps
COPY models/default.json ./models/
WORKDIR /opt/iris/examples/email
COPY examples/email/usage.html ./
COPY examples/email/*.js examples/email/imap.py examples/email/intake.py examples/email/source.py examples/email/regression.py ./
COPY examples/email/source/shipments.js ./client/shipments.js
RUN mkdir -p /state /releases && chown bun:bun /state /releases && bun manifest.js && bun build --target=bun --no-bundle agent.js workflow.js tool.js release.js --outdir /tmp/check >/dev/null
USER bun
ENTRYPOINT ["bun","agent.js"]
