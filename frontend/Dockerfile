FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:1.27-alpine
# The site comes as http.conf or https.conf: scheme.sh puts one of them in
# conf.d when the container starts, in place of the stock default.conf.
RUN rm /etc/nginx/conf.d/default.conf
COPY nginx/*.conf /etc/nginx/shelly/
COPY --chmod=755 nginx/scheme.sh /docker-entrypoint.d/40-scheme.sh
COPY --from=build /app/dist /usr/share/nginx/html
