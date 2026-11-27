import express from 'express'

import { pool } from './db.js'
import { metricsMiddleware, register } from './metrics.js'

import authRouter from './routes/auth.js'
import productsRouter from './routes/products.js'
import cartRouter from './routes/cart.js'
import ordersRouter from './routes/orders.js'
import connectRouter from './routes/connect.js'
import webhooksRouter from './routes/webhooks.js'

const app = express()

const PORT = Number(process.env.PORT) || 3001

// Register Stripe webhook route with raw body parser before express.json()
app.use(
  '/api/webhooks/stripe',
  express.raw({ type: 'application/json' }),
  webhooksRouter,
)

app.use(express.json())

// Prometheus scrapes this endpoint.
// Register it before the metrics middleware to avoid
// counting Prometheus scrape requests as application traffic.
app.get('/metrics', async (_req, res) => {
  try {
    res.setHeader('Content-Type', register.contentType)
    res.end(await register.metrics())
  } catch (error) {
    console.error('Failed to generate metrics:', error)
    res.status(500).send('Failed to generate metrics')
  }
})

// Measure application HTTP requests.
app.use(metricsMiddleware)

app.use('/api/auth', authRouter)
app.use('/api/products', productsRouter)
app.use('/api/cart', cartRouter)
app.use('/api/orders', ordersRouter)
app.use('/api/connect', connectRouter)

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' })
})

app.get('/api/db-health', async (_req, res) => {
  try {
    const result = await pool.query('SELECT NOW()')

    res.json({
      status: 'ok',
      databaseTime: result.rows[0].now,
    })
  } catch (error) {
    console.error('Database connection failed:', error)

    res.status(500).json({
      status: 'error',
      message: 'Database connection failed',
    })
  }
})

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`)
})
