# Vite 8 requires Node 20.19+ / 22.12+
FROM node:22-alpine

WORKDIR /app

# No lockfile is committed, so use a plain install. Copy the manifest first
# to leverage Docker layer caching for dependencies.
COPY dashboard/package.json ./
RUN npm install

# Copy the rest of the app. In development this is shadowed by the
# ./dashboard bind mount in docker-compose (node_modules is preserved by an
# anonymous volume).
COPY ./dashboard .

EXPOSE 5174

# --host 0.0.0.0 makes the dev server reachable from outside the container.
# The port (5174) is set in vite.config.ts.
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]
