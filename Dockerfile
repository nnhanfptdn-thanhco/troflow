FROM node:24-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run typecheck && npm run build

FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/src/core ./src/core
COPY --from=builder /app/src/server ./src/server
COPY --from=builder /app/db ./db
EXPOSE 8787
CMD ["npx", "tsx", "src/server/index.ts"]
