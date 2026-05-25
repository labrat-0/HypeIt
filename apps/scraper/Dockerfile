# Official Puppeteer image: pins Node + Puppeteer + Chrome + all system deps,
# runs as non-root pptruser. The base image already installed Chrome into
# PUPPETEER_CACHE_DIR for this exact Puppeteer version, so skip the redundant
# download and let puppeteer.launch() auto-resolve the cached browser.
FROM ghcr.io/puppeteer/puppeteer:24.15.0

ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true \
    NODE_ENV=production \
    PORT=8080

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src

EXPOSE 8080
CMD ["node", "src/server.mjs"]
