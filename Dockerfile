FROM node:24-alpine AS build
WORKDIR /src
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile --filter @flugpost/server... --filter @flugpost/web... && pnpm build

FROM node:24-alpine
WORKDIR /app
COPY --from=build /src/apps/server/dist ./server
COPY --from=build /src/apps/web/dist ./web
RUN mkdir /data && chown node /data
ENV NODE_ENV=production FLUGPOST_DATA=/data
VOLUME /data
USER node
EXPOSE 4400
HEALTHCHECK CMD wget -qO /dev/null http://127.0.0.1:4400/api/health
CMD ["node", "--disable-warning=ExperimentalWarning", "server/server.js"]
