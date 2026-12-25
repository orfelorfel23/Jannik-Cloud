FROM node:22-alpine

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY server.mjs ./

RUN addgroup -g 10001 -S appgroup \
    && adduser -u 10001 -S appuser -G appgroup \
    && mkdir -p /data/tts \
    && chown -R appuser:appgroup /app /data/tts

USER appuser

EXPOSE 3090

HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:3090/health || exit 1

CMD ["node", "server.mjs"]
