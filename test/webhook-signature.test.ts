import * as crypto from "crypto"
import {
  computeWebhookSignature,
  parseWebhookSignatureHeader,
  verifyWebhookSignature,
  WebhookEvent,
  WebhookType,
} from "../src"

// Copied from the server's webhook sender (facesign-ff, src/webhookHandler.ts,
// generateWebhookSignature) so these tests check the SDK against the scheme
// FaceSign actually uses: `t=<ts>,v1=<hex HMAC-SHA256(secret, "<ts>.<body>")>`.
const serverGenerateWebhookSignature = (
  payload: string,
  timestamp: number,
  secret: string
): string => {
  const signedPayload = `${timestamp}.${payload}`
  const signature = crypto
    .createHmac("sha256", secret)
    .update(signedPayload, "utf8")
    .digest("hex")

  return `t=${timestamp},v1=${signature}`
}

const secret = `whsec_${"ab".repeat(32)}`
const timestamp = 1766300000

// The server sends JSON.stringify(webhookEvent) as the request body.
const event: WebhookEvent = {
  id: "evt_1",
  type: WebhookType.SESSION_STATUS,
  createdAt: 1766299999123,
  sessionId: "3f0a4e1e-9c2b-4b6f-8d3a-2a8e1b7c4f01",
}
const body = JSON.stringify(event)
const header = serverGenerateWebhookSignature(body, timestamp, secret)

describe("verifyWebhookSignature", () => {
  it("accepts a delivery signed the way the server signs it", () => {
    expect(
      verifyWebhookSignature({
        payload: body,
        signature: header,
        secret,
        now: timestamp,
      })
    ).toBe(true)
  })

  it("accepts the raw body as bytes", () => {
    expect(
      verifyWebhookSignature({
        payload: Buffer.from(body, "utf8"),
        signature: header,
        secret,
        now: timestamp,
      })
    ).toBe(true)
  })

  it("accepts non ASCII bodies", () => {
    const media = JSON.stringify({ ...event, sessionId: "séance-日本" })
    const signed = serverGenerateWebhookSignature(media, timestamp, secret)
    expect(
      verifyWebhookSignature({
        payload: Buffer.from(media, "utf8"),
        signature: signed,
        secret,
        now: timestamp,
      })
    ).toBe(true)
  })

  it("takes the first value when the header arrives as an array", () => {
    expect(
      verifyWebhookSignature({
        payload: body,
        signature: [header],
        secret,
        now: timestamp,
      })
    ).toBe(true)
  })

  it("rejects a body that was re-serialized differently", () => {
    expect(
      verifyWebhookSignature({
        payload: JSON.stringify(event, null, 2),
        signature: header,
        secret,
        now: timestamp,
      })
    ).toBe(false)
  })

  it("rejects a tampered body", () => {
    expect(
      verifyWebhookSignature({
        payload: body.replace("evt_1", "evt_2"),
        signature: header,
        secret,
        now: timestamp,
      })
    ).toBe(false)
  })

  it("rejects the wrong secret", () => {
    expect(
      verifyWebhookSignature({
        payload: body,
        signature: header,
        secret: `whsec_${"cd".repeat(32)}`,
        now: timestamp,
      })
    ).toBe(false)
  })

  it("rejects a secret without its whsec_ prefix", () => {
    expect(
      verifyWebhookSignature({
        payload: body,
        signature: header,
        secret: secret.replace("whsec_", ""),
        now: timestamp,
      })
    ).toBe(false)
  })

  it("rejects a changed timestamp", () => {
    const forged = header.replace(`t=${timestamp}`, `t=${timestamp + 1}`)
    expect(
      verifyWebhookSignature({
        payload: body,
        signature: forged,
        secret,
        now: timestamp,
      })
    ).toBe(false)
  })

  it("rejects signatures outside the tolerance", () => {
    expect(
      verifyWebhookSignature({
        payload: body,
        signature: header,
        secret,
        now: timestamp + 301,
      })
    ).toBe(false)
    expect(
      verifyWebhookSignature({
        payload: body,
        signature: header,
        secret,
        now: timestamp + 300,
      })
    ).toBe(true)
  })

  it("skips the age check when toleranceSeconds is 0", () => {
    expect(
      verifyWebhookSignature({
        payload: body,
        signature: header,
        secret,
        toleranceSeconds: 0,
        now: timestamp + 86400,
      })
    ).toBe(true)
  })

  it.each([undefined, null, "", "garbage", `t=${timestamp}`, "v1=abcd"])(
    "rejects a missing or malformed header (%p)",
    value => {
      expect(
        verifyWebhookSignature({
          payload: body,
          signature: value,
          secret,
          now: timestamp,
        })
      ).toBe(false)
    }
  )

  it("rejects a non hex or truncated v1 value", () => {
    const v1 = header.split("v1=")[1] as string
    for (const bad of [v1.slice(0, -2), `${v1.slice(0, -1)}z`]) {
      expect(
        verifyWebhookSignature({
          payload: body,
          signature: `t=${timestamp},v1=${bad}`,
          secret,
          now: timestamp,
        })
      ).toBe(false)
    }
  })

  it("rejects an empty secret", () => {
    expect(
      verifyWebhookSignature({
        payload: body,
        signature: header,
        secret: "",
        now: timestamp,
      })
    ).toBe(false)
  })
})

describe("computeWebhookSignature", () => {
  it("matches the server's v1 value", () => {
    expect(
      `t=${timestamp},v1=${computeWebhookSignature(body, timestamp, secret)}`
    ).toBe(header)
  })
})

describe("parseWebhookSignatureHeader", () => {
  it("reads the timestamp and signature", () => {
    expect(parseWebhookSignatureHeader(header)).toEqual({
      timestamp,
      signatures: [header.split("v1=")[1]],
    })
  })
})
