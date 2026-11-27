import { Router, type Request, type Response } from 'express'
import Stripe from 'stripe'
import { pool } from '../db.js'
import { stripe } from '../services/stripe.js'

const router = Router()

interface OrderRow {
  id: string
  status: string
  payment_status: string
  total_amount: string | number
}

interface SellerAggregateRow {
  seller_id: string
  gross_amount: string
  stripe_account_id: string | null
  stripe_transfers_status: string
  platform_fee_bps: number
}

async function handlePaymentIntentSucceeded(
  paymentIntent: Stripe.PaymentIntent,
): Promise<void> {
  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const orderResult = await client.query<OrderRow>(
      `
        SELECT id, status, payment_status, total_amount
        FROM orders
        WHERE stripe_payment_intent_id = $1
        FOR UPDATE
      `,
      [paymentIntent.id],
    )

    const order = orderResult.rows[0]
    if (!order) {
      await client.query('COMMIT')
      return
    }

    await client.query(
      `
        UPDATE orders
        SET payment_status = 'succeeded',
            status = CASE WHEN status = 'pending' THEN 'confirmed' ELSE status END,
            updated_at = NOW()
        WHERE id = $1
      `,
      [order.id],
    )

    const sellersResult = await client.query<SellerAggregateRow>(
      `
        SELECT
          p.seller_id,
          COALESCE(SUM(oi.unit_price_at_purchase * oi.quantity), 0)::NUMERIC(12, 2) AS gross_amount,
          u.stripe_account_id,
          u.stripe_transfers_status,
          u.platform_fee_bps
        FROM order_items oi
        JOIN products p ON p.id = oi.product_id
        JOIN users u ON u.id = p.seller_id
        WHERE oi.order_id = $1
        GROUP BY p.seller_id, u.stripe_account_id, u.stripe_transfers_status, u.platform_fee_bps
      `,
      [order.id],
    )

    const transferJobs: Array<{
      sellerId: string
      stripeAccountId: string
      grossAmount: number
      platformFeeAmount: number
      transferAmount: number
    }> = []

    for (const row of sellersResult.rows) {
      const grossAmount = Number(row.gross_amount)
      const feeBps = Number(row.platform_fee_bps ?? 1000)
      const grossCents = Math.round(grossAmount * 100)
      const feeCents = Math.round((grossCents * feeBps) / 10000)
      const transferCents = Math.max(0, grossCents - feeCents)

      const platformFeeAmount = Number((feeCents / 100).toFixed(2))
      const transferAmount = Number((transferCents / 100).toFixed(2))

      const existingTransfer = await client.query<{
        id: string
        status: string
        stripe_transfer_id: string | null
      }>(
        `
          SELECT id, status, stripe_transfer_id
          FROM seller_transfers
          WHERE order_id = $1 AND seller_id = $2
          FOR UPDATE
        `,
        [order.id, row.seller_id],
      )

      if (existingTransfer.rows[0]?.status === 'created') {
        continue
      }

      if (!row.stripe_account_id || row.stripe_transfers_status !== 'active') {
        await client.query(
          `
            INSERT INTO seller_transfers (
              order_id,
              seller_id,
              stripe_account_id,
              gross_amount,
              platform_fee_amount,
              transfer_amount,
              status,
              failure_reason
            )
            VALUES ($1, $2, $3, $4, $5, $6, 'blocked_capability', $7)
            ON CONFLICT (order_id, seller_id)
            DO UPDATE SET
              stripe_account_id = EXCLUDED.stripe_account_id,
              gross_amount = EXCLUDED.gross_amount,
              platform_fee_amount = EXCLUDED.platform_fee_amount,
              transfer_amount = EXCLUDED.transfer_amount,
              status = 'blocked_capability',
              failure_reason = EXCLUDED.failure_reason,
              updated_at = NOW()
          `,
          [
            order.id,
            row.seller_id,
            row.stripe_account_id ?? 'unassigned',
            grossAmount.toFixed(2),
            platformFeeAmount.toFixed(2),
            transferAmount.toFixed(2),
            !row.stripe_account_id
              ? 'Seller has no connected Stripe account'
              : `Seller transfers capability is ${row.stripe_transfers_status}`,
          ],
        )
        continue
      }

      await client.query(
        `
          INSERT INTO seller_transfers (
            order_id,
            seller_id,
            stripe_account_id,
            gross_amount,
            platform_fee_amount,
            transfer_amount,
            status,
            failure_reason
          )
          VALUES ($1, $2, $3, $4, $5, $6, 'pending', NULL)
          ON CONFLICT (order_id, seller_id)
          DO UPDATE SET
            stripe_account_id = EXCLUDED.stripe_account_id,
            gross_amount = EXCLUDED.gross_amount,
            platform_fee_amount = EXCLUDED.platform_fee_amount,
            transfer_amount = EXCLUDED.transfer_amount,
            status = 'pending',
            failure_reason = NULL,
            updated_at = NOW()
        `,
        [
          order.id,
          row.seller_id,
          row.stripe_account_id,
          grossAmount.toFixed(2),
          platformFeeAmount.toFixed(2),
          transferAmount.toFixed(2),
        ],
      )

      if (transferCents > 0) {
        transferJobs.push({
          sellerId: row.seller_id,
          stripeAccountId: row.stripe_account_id,
          grossAmount,
          platformFeeAmount,
          transferAmount,
        })
      }
    }

    await client.query('COMMIT')

    for (const job of transferJobs) {
      const amountCents = Math.round(job.transferAmount * 100)
      try {
        const transfer = await stripe.transfers.create(
          {
            amount: amountCents,
            currency: 'usd',
            destination: job.stripeAccountId,
            source_transaction:
              typeof paymentIntent.latest_charge === 'string'
                ? paymentIntent.latest_charge
                : undefined,
            metadata: {
              order_id: String(order.id),
              seller_id: job.sellerId,
              payment_intent_id: paymentIntent.id,
            },
          },
          {
            idempotencyKey: `transfer_order_${order.id}_seller_${job.sellerId}`,
          },
        )

        await pool.query(
          `
            UPDATE seller_transfers
            SET stripe_transfer_id = $1,
                status = 'created',
                failure_reason = NULL,
                updated_at = NOW()
            WHERE order_id = $2 AND seller_id = $3
          `,
          [transfer.id, order.id, job.sellerId],
        )
      } catch (transferError: unknown) {
        const reason =
          transferError instanceof Error
            ? transferError.message
            : 'Failed to create Stripe transfer'

        await pool.query(
          `
            UPDATE seller_transfers
            SET status = 'failed',
                failure_reason = $1,
                updated_at = NOW()
            WHERE order_id = $2 AND seller_id = $3
          `,
          [reason, order.id, job.sellerId],
        )
      }
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

router.post(
  '/',
  async (req: Request, res: Response): Promise<void> => {
    const signature = req.headers['stripe-signature']
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET

    if (!webhookSecret) {
      console.error('STRIPE_WEBHOOK_SECRET is not configured')
      res.status(500).json({ message: 'Webhook secret not configured' })
      return
    }

    if (typeof signature !== 'string') {
      res.status(400).json({ message: 'Missing Stripe-Signature header' })
      return
    }

    let event: Stripe.Event
    try {
      event = stripe.webhooks.constructEvent(
        req.body as Buffer,
        signature,
        webhookSecret,
      )
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Invalid webhook signature'
      console.error('Webhook signature verification failed:', message)
      res.status(400).json({ message: `Webhook Error: ${message}` })
      return
    }

    try {
      switch (event.type) {
        case 'payment_intent.succeeded': {
          const paymentIntent = event.data.object as Stripe.PaymentIntent
          await handlePaymentIntentSucceeded(paymentIntent)
          break
        }
        case 'payment_intent.payment_failed': {
          const paymentIntent = event.data.object as Stripe.PaymentIntent
          await pool.query(
            `
              UPDATE orders
              SET payment_status = 'failed',
                  updated_at = NOW()
              WHERE stripe_payment_intent_id = $1
            `,
            [paymentIntent.id],
          )
          break
        }
        default:
          break
      }

      res.json({ received: true })
    } catch (error) {
      console.error('Webhook handler error:', error)
      res.status(500).json({ message: 'Failed to process webhook event' })
    }
  },
)

export default router
