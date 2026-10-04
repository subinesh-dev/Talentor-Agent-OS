FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci
COPY apps/api apps/api
RUN npm run build:api
ENV HOST=0.0.0.0
ENV NODE_ENV=production
EXPOSE 4100
CMD ["npm", "start"]
