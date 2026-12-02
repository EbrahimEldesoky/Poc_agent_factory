FROM node:22.11.0-alpine3.20

# Apply Alpine security updates at build time (base images lag behind patched packages).
# hadolint ignore=DL3017
RUN apk upgrade --no-cache && adduser -D -u 10001 channels

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts \
 && npm cache clean --force \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn* \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
COPY src ./src

RUN mkdir -p /data && chown -R channels:channels /app /data

USER channels
EXPOSE 8200
CMD ["node", "src/index.mjs"]
