FROM node:22.22.2-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

COPY shopee-analytics ./shopee-analytics
COPY skills/shopee-gmv-max ./skills/shopee-gmv-max

ARG SHOPEE_SOURCE_COMMIT=unknown
ENV SHOPEE_SOURCE_COMMIT=$SHOPEE_SOURCE_COMMIT
ENV NODE_ENV=production

COPY shopee-analytics/deploy/desktop/docker-entrypoint.sh /usr/local/bin/shopee-entrypoint.sh
RUN chmod +x /usr/local/bin/shopee-entrypoint.sh

# 启动入口按 AMAP_WEB_KEY / AMAP_WEB_SECURITY_CODE 生成前端高德运行时文件。
ENTRYPOINT ["/usr/local/bin/shopee-entrypoint.sh"]
CMD ["node", "shopee-analytics/src/standalone-server.js"]
