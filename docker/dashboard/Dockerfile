# Vite 8 requires Node 20.19+ / 22.12+
FROM node:22-alpine

WORKDIR /app

COPY dashboard/package.json dashboard/package-lock.json ./
RUN npm ci

# In development this is shadowed by the ./dashboard bind mount in docker-compose.
COPY ./dashboard .
COPY ./clients /clients

EXPOSE 5174

CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]
