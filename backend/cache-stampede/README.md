# cache-stampede

Date: 2026-11-10

## What I tried
When the cache expires and many requests (e.g. 50) come at the same time, each one hits the DB. 50 requests = 50 DB calls.

Setup: Node http server, Map-based cache with 5s TTL, and pg_sleep(2) to simulate a slow query.

Fix: store the DB promise in an inFlight map before await. All other requests await the same promise, so only 1 DB call is made.

## Run
Start Postgres, install node modules and start the local server.

```bash
# first time only
docker run --name cache-stampede-pg \
  -e POSTGRES_PASSWORD=dev \
  -e POSTGRES_DB=cache-stampede_demo \
  -p 5432:5432 \
  -d postgres:18

# next times
docker start cache-stampede-pg

npm install
node server.js
```

Stampede test: 50 requests are sent at once in parallel, then the stats endpoint shows how many DB calls were made:
```bash
seq 50 | xargs -P 50 -I{} curl -s localhost:3000/products > /dev/null
curl localhost:3000/stats
```

TTL test: checks that the server returns a fresh response after the cache expires:
```bash
curl localhost:3000/products
sleep 6
curl localhost:3000/products
curl localhost:3000/stats
```

DB down test: checks that the server does not crash when the DB is down, and returns 500:
```bash
docker stop cache-stampede-pg
seq 5 | xargs -P 5 -I{} curl -s -o /dev/null -w "%{http_code}\n" localhost:3000/products
docker start cache-stampede-pg
sleep 2
curl localhost:3000/products
```

## What happened
Before fix: 50 requests let to 50 DB calls.
```
{"dbCalls":50}
```

After fix: 50 requests and only 1 DB call. The other 49 awaited the same promise.
```
{"dbCalls":1}
```

TTL test: after the cache expired, a new DB call was made with a fresh time. (3 = 1 from the stampede test + 2 here.)
```
{"from":"db","data":"2026-11-18T18:09:11.396Z"}
{"from":"db","data":"2026-11-18T18:09:19.440Z"}
{"dbCalls":3}
```

DB down test: all 5 requests got 500, and the server did not crash. After the DB came back, data came back too, so the failed promise was not stuck.
```
500
500
500
500
500
{"from":"db","data":"2026-11-18T18:10:39.248Z"}
```

## Doubts
- inFlight lives in one server's memory. With 4 or more servers, 4 or more DB calls. Fix is a shared lock (Redis SET NX / Postgres advisory lock), similar to the idempotency claim.
- If there are many keys and all have same TTL, so they will expire at same time and can still stampede the server, Fix is TTL jitter which is random ness in TTL expiry time
- Waiters still wait for 2 secs (db call) on expiry, Fix is serve stale while revalidate

Write-up: https://eonix11.github.io/posts/cache-stampede/
