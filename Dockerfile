FROM oven/bun:1.4.4 AS deps
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile --production && mkdir -p node_modules/@scherff && ln -sfn ../../packages/adapter-web node_modules/@scherff/adapter-web && ln -sfn ../../packages/adapter-telegram node_modules/@scherff/adapter-telegram

FROM oven/bun:1.4.4-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=deps /app /app
COPY deploy/docker-entrypoint.sh /usr/local/bin/scherff-entrypoint
RUN chmod 755 /usr/local/bin/scherff-entrypoint && mkdir /data && chown bun:bun /data
ENV SCHERFF_HUB_DIR=/data
VOLUME /data
USER bun
EXPOSE 7787 7788 7789
ENTRYPOINT ["scherff-entrypoint"]
CMD ["bun", "packages/core/bin/scherff-hub.ts", "serve"]
