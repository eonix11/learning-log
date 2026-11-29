const http = require('node:http');
const { Pool } = require('pg');

const pool = new Pool({ connectionString: 'postgres://postgres:dev@localhost:5432/cache-stampede_demo' });

const cache = new Map(); // key -> { value, expiresAt }
const inFlight = new Map(); // key -> {() => new Promise()}
const TTL_MS = 5000;
let dbCalls = 0;

async function getProducts() {
    dbCalls++;
    const { rows } = await pool.query('select pg_sleep(2), now() as fetched_at');
    return rows[0].fetched_at;
}

http.createServer(async (req, res) => {

    if (req.url === '/stats') return res.end(JSON.stringify({ dbCalls }));
    if (req.url === '/products') {
        const hit = cache.get('products');
        if (hit && hit.expiresAt > Date.now()) {
            return res.end(JSON.stringify({ from: 'cache', data: hit.value }));
        }

        const isInFlight = inFlight.get('products');
        if (isInFlight) {
            try {
                const value = await isInFlight;
                return res.end(JSON.stringify({ from: 'inflights', data: value }));
            } catch (error) {
                res.statusCode = 500;
                res.end();
                return;
            }
        }

        const productPromise = getProducts();
        inFlight.set('products', productPromise);
        try {
            const value = await productPromise;
            cache.set('products', { value, expiresAt: Date.now() + TTL_MS });
            return res.end(JSON.stringify({ from: 'db', data: value }));
        } catch (error) {
            res.statusCode = 500;
            res.end();
            return;
        } finally {
            inFlight.delete('products');
        }
    }
    res.statusCode = 404;
    res.end();
}).listen(3000, () => console.log('listening on 3000'));