FROM node:22-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY otel.mjs ./
COPY src ./src
USER node
EXPOSE 8082
CMD ["npm", "start"]
