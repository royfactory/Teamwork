# PostgreSQL 17 + pg_bigm (한글 2-gram 부분 일치 검색, 04 §8.4 / 05 §3.4)
ARG PG_VERSION=17.12-bookworm
FROM postgres:${PG_VERSION} AS build
ARG PG_BIGM_VERSION=v1.2-20261118
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential ca-certificates curl \
      postgresql-server-dev-17 \
 && curl -fsSL "https://github.com/pgbigm/pg_bigm/archive/refs/tags/${PG_BIGM_VERSION}.tar.gz" -o /tmp/pg_bigm.tar.gz \
 && mkdir /tmp/pg_bigm && tar -xzf /tmp/pg_bigm.tar.gz -C /tmp/pg_bigm --strip-components=1 \
 && make -C /tmp/pg_bigm USE_PGXS=1 \
 && make -C /tmp/pg_bigm USE_PGXS=1 install DESTDIR=/tmp/out

FROM postgres:${PG_VERSION}
COPY --from=build /tmp/out/ /
COPY initdb/ /docker-entrypoint-initdb.d/
