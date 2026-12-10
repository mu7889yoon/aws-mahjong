FROM node:24.19.0-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY .build/ .build/
RUN npm ci --omit=dev
COPY phase4/server.cjs phase4/cpu-seat.cjs phase4/
ENV NODE_ENV=production
USER node
EXPOSE 8080 9000
CMD ["node", "phase4/server.cjs"]
