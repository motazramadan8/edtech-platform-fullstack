# Vite 8 requires Node 20.19+ / 22.12+
FROM node:22-alpine

WORKDIR /app

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

# In development this is shadowed by the ./frontend bind mount in docker-compose.
COPY ./frontend .
COPY ./clients /clients

EXPOSE 5173

CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]
