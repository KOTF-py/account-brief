FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f

WORKDIR /app
ENV NODE_ENV=production AG_HOST=0.0.0.0 AG_PORT=3483 AG_DATA_DIR=/state/private
RUN mkdir -p /state/private && chown node:node /state/private && chmod 700 /state/private
COPY LICENSE package.json server.mjs ./
COPY server/free-search.mjs server/indexed.mjs server/challenge.mjs ./server/
COPY server/analyst.mjs server/research.mjs server/people.mjs server/competitors.mjs ./server/
COPY server/article.mjs server/models.mjs server/store.mjs server/monitor.mjs server/discover.mjs server/external.mjs server/icons.mjs server/brand.mjs ./server/
COPY public/index.html public/app.mjs public/logic.mjs public/ui.mjs public/views.mjs public/style.css public/signals.mjs ./public/
COPY public/outreach.mjs public/briefing.mjs public/scabera.png ./public/
USER node
EXPOSE 3483
CMD ["node", "server.mjs"]
