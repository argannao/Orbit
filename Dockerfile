FROM node:22-alpine
WORKDIR /app
COPY server/package*.json server/
RUN cd server && npm ci --omit=dev
COPY server/server.js server/
COPY ui ui
ENV PORT=8787 DATA_DIR=/data UI_DIR=/app/ui
RUN mkdir -p /data && chown node:node /data
VOLUME /data
EXPOSE 8787
USER node
CMD ["node", "server/server.js"]
