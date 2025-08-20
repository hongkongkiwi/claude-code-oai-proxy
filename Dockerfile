FROM denoland/deno:alpine

WORKDIR /app

# Copy dependency files first for better caching
COPY deno.json ./
COPY config.example.json ./config.json

# Copy source code
COPY server.ts ./
COPY src/ ./src/

# Cache dependencies
RUN deno cache server.ts

# Create volume for KV storage
VOLUME ["/app/kv-data"]

# Expose port
EXPOSE 8000

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD curl -f http://localhost:8000/health || exit 1

# Run the server
CMD ["deno", "run", "--allow-all", "server.ts"]