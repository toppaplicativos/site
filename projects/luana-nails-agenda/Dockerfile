FROM node:20-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package.json ./
COPY server ./server
COPY public ./public

EXPOSE 8080
USER node
CMD ["node", "server/index.mjs"]
