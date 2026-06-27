# Official Puppeteer image: pins Node + Chrome + all system deps, and runs as
# non-root pptruser. Keep this tag aligned with package-lock's Puppeteer version;
# the image has the matching browser cached already.
FROM ghcr.io/puppeteer/puppeteer:24.43.1

ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true \
    NODE_ENV=production \
    PORT=8080

# The base image's default user is pptruser, but /app is root-owned, so install
# as root then hand the tree back to pptruser for the (non-root) Chrome runtime.
USER root
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && chown -R pptruser:pptruser /app
COPY --chown=pptruser:pptruser src ./src
USER pptruser

EXPOSE 8080
CMD ["node", "src/server.mjs"]
