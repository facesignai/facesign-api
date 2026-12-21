import { createHmac, timingSafeEqual } from "crypto"

/** Header that carries the signature, in the form `t=<timestamp>,v1=<hex>`. */
export const WEBHOOK_SIGNATURE_HEADER = "x-facesign-signature"

/** Header that carries the Unix timestamp (seconds) the delivery was signed at. */
export const WEBHOOK_TIMESTAMP_HEADER = "x-facesign-timestamp"

/** Default maximum age, in seconds, of a signature accepted by `verifyWebhookSignature`. */
export const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300

export interface ParsedWebhookSignature {
  /** Unix timestamp in seconds, from the `t=` part. */
  timestamp: number
  /** Hex HMAC-SHA256 digests, from every `v1=` part. */
  signatures: string[]
}

export interface VerifyWebhookSignatureParameters {
  /**
   * The raw request body, unchanged, as a string or the bytes received.
   * Do not parse and re-serialize the JSON first: the signature covers the
   * exact body FaceSign sent.
   */
  payload: string | Buffer
  /** Value of the `X-FaceSign-Signature` header. */
  signature: string | string[] | undefined | null
  /** The webhook's signing secret, including its `whsec_` prefix. */
  secret: string
  /**
   * Reject signatures whose timestamp is further than this many seconds from
   * now, to limit replays. Defaults to 300. Set to 0 to skip the check.
   */
  toleranceSeconds?: number
  /** Current time in Unix seconds. Defaults to the system clock. For tests. */
  now?: number
}

/**
 * Parses an `X-FaceSign-Signature` header of the form `t=<timestamp>,v1=<hex>`.
 * Returns `null` when the header has no usable timestamp or no `v1` signature.
 */
export const parseWebhookSignatureHeader = (
  header: string
): ParsedWebhookSignature | null => {
  let timestamp: number | undefined
  const signatures: string[] = []

  for (const part of header.split(",")) {
    const index = part.indexOf("=")
    if (index === -1) continue
    const key = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    if (key === "t" && /^\d+$/.test(value)) {
      timestamp = Number(value)
    } else if (key === "v1" && value.length > 0) {
      signatures.push(value)
    }
  }

  if (timestamp === undefined || signatures.length === 0) return null
  return { timestamp, signatures }
}

/**
 * Computes the `v1` signature FaceSign sends for a webhook delivery:
 * hex HMAC-SHA256, keyed with the webhook secret, over `<timestamp>.<payload>`.
 */
export const computeWebhookSignature = (
  payload: string | Buffer,
  timestamp: number,
  secret: string
): string => {
  return createHmac("sha256", secret)
    .update(`${timestamp}.`, "utf8")
    .update(payload)
    .digest("hex")
}

/**
 * Checks that a webhook delivery was signed by FaceSign with your webhook
 * secret. Returns `true` only when a `v1` signature in the header matches the
 * raw body and, unless `toleranceSeconds` is 0, the signed timestamp is within
 * the tolerance of the current time.
 *
 * ```ts
 * const ok = verifyWebhookSignature({
 *   payload: rawBody,
 *   signature: req.headers["x-facesign-signature"],
 *   secret: process.env.FACESIGN_WEBHOOK_SECRET,
 * })
 * if (!ok) return res.status(401).end()
 * const event: WebhookEvent = JSON.parse(rawBody)
 * ```
 */
export const verifyWebhookSignature = ({
  payload,
  signature,
  secret,
  toleranceSeconds = DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
  now = Math.floor(Date.now() / 1000),
}: VerifyWebhookSignatureParameters): boolean => {
  const header = Array.isArray(signature) ? signature[0] : signature
  if (!header || !secret) return false

  const parsed = parseWebhookSignatureHeader(header)
  if (!parsed) return false

  if (
    toleranceSeconds > 0 &&
    Math.abs(now - parsed.timestamp) > toleranceSeconds
  ) {
    return false
  }

  const expected = Buffer.from(
    computeWebhookSignature(payload, parsed.timestamp, secret),
    "hex"
  )

  return parsed.signatures.some(candidate => {
    if (!/^[0-9a-fA-F]+$/.test(candidate)) return false
    const received = Buffer.from(candidate, "hex")
    return (
      received.length === expected.length && timingSafeEqual(received, expected)
    )
  })
}
