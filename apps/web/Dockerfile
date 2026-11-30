FROM node:22-alpine
WORKDIR /app

COPY package.json package-lock.json* ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
RUN npm install --workspace=@qcm/web --workspace=@qcm/shared --include-workspace-root

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web

EXPOSE 5173
CMD ["npm", "run", "dev", "--workspace=@qcm/web"]
