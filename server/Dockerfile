FROM node:20-alpine

WORKDIR /app

# Install dependencies first so the image layer is cached.
COPY package*.json ./
RUN npm install --omit=dev

COPY . .

ENV NODE_ENV=production
ENV PORT=2567

EXPOSE 2567

CMD ["npm", "start"]
