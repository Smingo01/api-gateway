FROM node:24-alpine
WORKDIR /app
COPY . .
RUN mkdir /data && chown node /data
USER node
ENV HOST=0.0.0.0 DB_FILE=/data/gateway.db TRUST_PROXY=1
CMD ["node","server.js"]
