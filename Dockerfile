# The invite-only alpha: mua_server, its World and the browser client, as one
# image (#130). It lives at the repository root because the build needs
# several packages: the client, mua_world and mua_server.
#
# The ECS libraries come from odgn-ecs. Until its first release is published,
# the build needs a candidate staged in .odgn-ecs: build from a disposable
# context that tools/ecs/docker-context.sh makes with one enabled
# (docs/agents/ecs-candidate.md):
#
#   bun tools/ecs/override.ts enable <odgn-ecs checkout>
#   sh tools/ecs/docker-context.sh /tmp/mua-context
#   docker build -t mua /tmp/mua-context
#   docker run -p 4000:4000 -v mua-data:/data --env-file mua.env mua
#
# Bun builds the client and Mix builds the release; the image that runs
# needs neither (ADR 0009).

# -- The browser client -------------------------------------------------------
FROM oven/bun:1.4.4 AS client
WORKDIR /src
COPY package.json bun.lock ./
COPY packages ./packages
# the candidate's npm packages, which the staged manifests name
COPY .odgn-ecs/packages ./.odgn-ecs/packages
# The whole workspace: the client bundles mua-local's Worker, which pulls in
# other packages' dependencies, and this stage's node_modules are not shipped.
# --ignore-scripts skips the root's git hook setup, which needs git.
RUN bun install --frozen-lockfile --ignore-scripts
RUN cd packages/mua_client && bun run build

# -- The release --------------------------------------------------------------
FROM elixir:1.20-otp-28 AS release
ENV MIX_ENV=prod
WORKDIR /src
RUN mix local.hex --force && mix local.rebar --force
# the candidate's Elixir libraries, which mua_world and mua_server take from
# .odgn-ecs/elixir while it is there
COPY .odgn-ecs/elixir ./.odgn-ecs/elixir
COPY packages/mua_world ./packages/mua_world
COPY packages/mua_server ./packages/mua_server
COPY --from=client /src/packages/mua_server/priv/static ./packages/mua_server/priv/static
WORKDIR /src/packages/mua_server
RUN mix deps.get --only prod && mix release

# -- The image that runs ------------------------------------------------------
FROM debian:trixie-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends libstdc++6 openssl libncurses6 locales ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && sed -i '/en_US.UTF-8/s/^# //' /etc/locale.gen && locale-gen
ENV LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 \
  DATABASE_PATH=/data/world.db PORT=4000 MUA_SCRIPTS_DIR=/app/mua-scripts
RUN useradd --system --create-home --uid 1000 mua && mkdir /data && chown mua /data
WORKDIR /app
COPY --from=release --chown=mua /src/packages/mua_server/_build/prod/rel/mua_server ./
# The Base Verbs and Service Scripts every World shares (ADR 0024)
COPY --chown=mua packages/mua-scripts ./mua-scripts
USER mua
VOLUME /data
EXPOSE 4000
CMD ["/app/bin/mua_server", "start"]
