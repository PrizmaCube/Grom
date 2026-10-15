FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN mkdir -p данные \
  && if [ ! -s данные/демо-счёт.json ]; then \
    printf '%s' '{"версия":1,"создан":0,"старт":100,"кошелёк":100,"пополнения":[],"плечи":{},"ордера":[],"позиции":[],"сделки":[],"тики":{},"счётчик":0}' > данные/демо-счёт.json; \
  fi
RUN npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=8080
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs
COPY --from=build --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=build --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=build --chown=nextjs:nodejs /app/public ./public
COPY --chown=nextjs:nodejs docker-вход.sh ./docker-вход.sh
RUN mkdir -p данные seed \
  && chmod +x docker-вход.sh \
  && chown nextjs:nodejs данные seed
COPY --from=build --chown=nextjs:nodejs /app/данные/демо-счёт.json ./seed/демо-счёт.json
COPY --from=build --chown=nextjs:nodejs /app/данные/демо-счёт.json ./данные/демо-счёт.json
VOLUME ["/app/данные"]
USER nextjs
EXPOSE 8080
CMD ["./docker-вход.sh"]
