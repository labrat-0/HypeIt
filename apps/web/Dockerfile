# Build the static SPA, serve it with nginx.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# API base baked at build time (Vite inlines VITE_*). Override per-deploy with
# --build-arg VITE_API_URL=...
ARG VITE_API_URL=https://hypeit-api.fly.dev
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
