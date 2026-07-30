FROM denoland/deno:latest AS dev
WORKDIR /app
COPY deno.json deno.lock* ./
COPY scripts/ ./scripts/
RUN mkdir -p /app/dist
ENV DENO_DIR=/deno_cache
RUN deno cache scripts/dev.ts
CMD ["deno", "run", "-A", "scripts/dev.ts"]

FROM denoland/deno:latest AS builder
ARG GOOGLE_API_KEY
WORKDIR /app
COPY . .
RUN deno install
RUN deno task build

FROM nginx:alpine
COPY --from=builder /app/dist /usr/share/nginx/html
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q --spider http://localhost/ || exit 1
