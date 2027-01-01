# App budget for the home server (network mode). Data, tools and secrets are mounted, never copied in.
FROM node:24-trixie-slim AS build
RUN apt-get update \
	&& apt-get install -y --no-install-recommends python3 make g++ \
	&& rm -rf /var/lib/apt/lists/*
WORKDIR /budget/app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:24-trixie-slim
RUN apt-get update \
	&& apt-get install -y --no-install-recommends python3 ghostscript imagemagick tzdata \
	&& rm -rf /var/lib/apt/lists/*
ENV TZ=Europe/Paris \
	BUDGET_RESEAU=1 \
	BUDGET_TROUSSEAU=fichier:/budget/secrets/trousseau.json \
	CHEQUE_TOOLS_DIR=/budget/outils
WORKDIR /budget/app
COPY --from=build --chown=node:node /budget/app ./
RUN chown node:node /budget
USER node
EXPOSE 5173
HEALTHCHECK --interval=60s --timeout=5s --start-period=30s \
	CMD node -e "fetch('http://localhost:5173/').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "node_modules/vite/bin/vite.js", "preview", "--port", "5173", "--strictPort"]
