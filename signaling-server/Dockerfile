FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production
COPY . .
VOLUME ["/app/data"]
EXPOSE 8080
ENV PORT=8080
ENV DATA_DIR=/app/data
CMD ["node", "index.js"]
