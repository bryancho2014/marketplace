import type { RequestHandler } from 'express'
import {
  Counter,
  Histogram,
  collectDefaultMetrics,
  register,
} from '@prometheus-io/client'

// Collect default Node.js metrics.
collectDefaultMetrics({ register })

// Count completed HTTP requests.
const httpRequestsTotal = new Counter({
  name: 'http_requests_total',
  help: 'Total number of completed HTTP requests.',
  labelNames: ['method', 'route', 'status_code'] as const,
})

// Measure HTTP request duration in seconds.
const httpRequestDuration = new Histogram({
  name: 'http_request_duration_seconds',
  help: 'Duration of HTTP requests in seconds.',
  labelNames: ['method', 'route', 'status_code'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
})

export const metricsMiddleware: RequestHandler = (req, res, next) => {
  const start = process.hrtime.bigint()

  res.once('finish', () => {
    // Use the route template rather than the raw URL to avoid
    // creating a separate metric label for every product/user ID.
    const route = req.route
      ? `${req.baseUrl}${String(req.route.path)}`
      : 'unmatched'

    const labels = {
      method: req.method,
      route,
      status_code: String(res.statusCode),
    }

    const durationSeconds =
      Number(process.hrtime.bigint() - start) / 1_000_000_000

    httpRequestsTotal.inc(labels)
    httpRequestDuration.observe(labels, durationSeconds)
  })

  next()
}

export { register }
