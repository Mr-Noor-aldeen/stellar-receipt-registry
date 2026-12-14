FROM node:22-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .

ENV PORT=4021
EXPOSE 4021

# First start creates throwaway testnet keys in .env, then runs the paid API and
# the indexer together. Nothing here touches mainnet.
CMD ["bash", "-lc", "if [ ! -f .env ]; then npm run setup; fi; exec bash scripts/demo.sh"]
