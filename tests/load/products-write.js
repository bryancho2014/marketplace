import http from 'k6/http'
import { check, sleep } from 'k6'
import { Counter } from 'k6/metrics'

const BASE_URL = 'http://localhost:3001'

const productsCreated = new Counter('products_created')

export const options = {
  vus: 25,
  duration: '1m',
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
  },
}

export function setup() {
  const loginResponse = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({
      email: 'k6.loadtest@example.com',
      password: 'K6LoadTest2026!',
    }),
    {
      headers: {
        'Content-Type': 'application/json',
      },
    },
  )

  const loginSuccessful = check(loginResponse, {
    'login successful': (r) =>
      r.status === 200 && !!r.json('token'),
  })

  if (!loginSuccessful) {
    throw new Error(`Login failed: ${loginResponse.status}`)
  }

  return {
    token: loginResponse.json('token'),
  }
}

export default function (data) {
  const payload = JSON.stringify({
    name: `k6-product-${__VU}-${__ITER}-${Date.now()}`,
    description: 'Product created by k6 write load test',
    price: 9.99,
    stock_quantity: 10,
  })

  const response = http.post(
    `${BASE_URL}/api/products`,
    payload,
    {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${data.token}`,
      },
    },
  )

  const success = check(response, {
    'product created (201)': (r) => r.status === 201,
    'response is JSON': (r) =>
      r.headers['Content-Type']?.includes('application/json'),
  })

  if (success) {
    productsCreated.add(1)
  }

  sleep(1)
}
