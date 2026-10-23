FROM node:20-alpine AS base
WORKDIR /app/apps/web

COPY apps/web/package.json apps/web/package-lock.json* ./
RUN npm install

COPY apps/web ./
# NEXT_PUBLIC_* entra no código do navegador na hora do build: sem este argumento,
# o painel publicado chamaria http://localhost:3001 na máquina de quem acessa.
ARG NEXT_PUBLIC_API_URL=http://localhost:3001/v1
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
RUN npm run build

EXPOSE 3000
CMD ["npm", "run", "start"]
