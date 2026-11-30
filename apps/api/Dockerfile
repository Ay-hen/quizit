FROM node:22-alpine
WORKDIR /app

# Prisma's engines need OpenSSL on Alpine
RUN apk add --no-cache openssl

COPY package.json package-lock.json* ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN npm install --workspace=@qcm/api --workspace=@qcm/shared --include-workspace-root

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api

RUN npx prisma generate --schema=apps/api/prisma/schema.prisma

EXPOSE 4000
CMD ["npm", "run", "dev", "--workspace=@qcm/api"]
