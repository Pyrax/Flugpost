# What it builds is the same for every processor, so none has to be emulated.
FROM --platform=$BUILDPLATFORM node:26-alpine AS build
WORKDIR /src
# Any version of pnpm will do. It fetches the one that package.json names.
RUN npm install --global pnpm@12
COPY . .
RUN pnpm install --frozen-lockfile --filter @flugpost/server... --filter @flugpost/web... && pnpm build

FROM node:26-alpine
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
