import { lookup as dnsLookup, LookupAddress } from "node:dns"
import { request as httpRequest, IncomingMessage } from "node:http"
import { request as httpsRequest } from "node:https"
import { BlockList, isIP, LookupFunction } from "node:net"

import { MedusaError } from "@medusajs/framework/utils"

const NON_PUBLIC_RANGES: [string, number, "ipv4" | "ipv6"][] = [
  ["0.0.0.0", 8, "ipv4"],
  ["10.0.0.0", 8, "ipv4"],
  ["100.64.0.0", 10, "ipv4"],
  ["127.0.0.0", 8, "ipv4"],
  ["169.254.0.0", 16, "ipv4"],
  ["172.16.0.0", 12, "ipv4"],
  ["192.0.0.0", 24, "ipv4"],
  ["192.0.2.0", 24, "ipv4"],
  ["192.88.99.0", 24, "ipv4"],
  ["192.168.0.0", 16, "ipv4"],
  ["198.18.0.0", 15, "ipv4"],
  ["198.51.100.0", 24, "ipv4"],
  ["203.0.113.0", 24, "ipv4"],
  ["224.0.0.0", 4, "ipv4"],
  ["240.0.0.0", 4, "ipv4"],
  ["::", 128, "ipv6"],
  ["::1", 128, "ipv6"],
  ["::", 96, "ipv6"],
  ["64:ff9b::", 96, "ipv6"],
  ["64:ff9b:1::", 48, "ipv6"],
  ["100::", 64, "ipv6"],
  ["2001:db8::", 32, "ipv6"],
  ["2002::", 16, "ipv6"],
  ["fc00::", 7, "ipv6"],
  ["fe80::", 10, "ipv6"],
  ["fec0::", 10, "ipv6"],
  ["ff00::", 8, "ipv6"],
]

const nonPublic = new BlockList()
for (const [network, prefix, type] of NON_PUBLIC_RANGES) {
  nonPublic.addSubnet(network, prefix, type)
}

// BlockList matches IPv4-mapped IPv6 (::ffff:a.b.c.d) against the IPv4 rules.
export const isNonPublicAddress = (address: string): boolean => {
  const family = isIP(address)
  if (family === 0) {
    return true
  }
  return nonPublic.check(address, family === 6 ? "ipv6" : "ipv4")
}

const normalizeHost = (hostname: string) =>
  hostname.replace(/^\[|\]$/g, "").toLowerCase()

const isAllowedHost = (hostname: string, allowedHosts: string[]) =>
  allowedHosts.some((host) => normalizeHost(host) === hostname)

const resolveAll = (hostname: string) =>
  new Promise<LookupAddress[]>((resolve, reject) => {
    dnsLookup(hostname, { all: true }, (error, addresses) =>
      error ? reject(error) : resolve(addresses)
    )
  })

export const assertWebhookUrlAllowed = async (
  url: string,
  allowedHosts: string[] = []
): Promise<void> => {
  let target: URL
  try {
    target = new URL(url)
  } catch {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, `Webhook URL "${url}" is not valid`)
  }

  if (target.protocol !== "http:" && target.protocol !== "https:") {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Webhook URL must use http or https"
    )
  }

  const hostname = normalizeHost(target.hostname)
  if (isAllowedHost(hostname, allowedHosts)) {
    return
  }

  let addresses: string[]
  if (isIP(hostname)) {
    addresses = [hostname]
  } else {
    try {
      addresses = (await resolveAll(hostname)).map(({ address }) => address)
    } catch {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Webhook host "${hostname}" could not be resolved`
      )
    }
  }

  if (!addresses.length || addresses.some(isNonPublicAddress)) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Webhook host "${hostname}" must resolve to a public address`
    )
  }
}

// The check runs inside the socket's own DNS resolution, so a hostname that
// passes at registration but later re-resolves to an internal address
// (DNS rebinding) is refused at connect time.
const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) {
      callback(error, "")
      return
    }

    if (!addresses.length || addresses.some(({ address }) => isNonPublicAddress(address))) {
      callback(new Error(`Webhook host "${hostname}" resolves to a non-public address`), "")
      return
    }

    if (options.all) {
      callback(null, addresses)
      return
    }

    callback(null, addresses[0].address, addresses[0].family)
  })
}

export type PostWebhookInput = {
  url: string
  headers: Record<string, string>
  body: string
  timeoutMs: number
  maxResponseLength: number
  allowedHosts?: string[]
}

export type PostWebhookResult = {
  status: number
  body: string
}

// Uses node:http instead of fetch so the connection can be pinned to a
// validated address, and so redirects are never followed.
export const postWebhook = async ({
  url,
  headers,
  body,
  timeoutMs,
  maxResponseLength,
  allowedHosts = [],
}: PostWebhookInput): Promise<PostWebhookResult> => {
  const target = new URL(url)

  if (target.protocol !== "http:" && target.protocol !== "https:") {
    throw new Error("Webhook URL must use http or https")
  }

  const hostname = normalizeHost(target.hostname)
  const exempt = isAllowedHost(hostname, allowedHosts)

  if (!exempt && isIP(hostname) && isNonPublicAddress(hostname)) {
    throw new Error(`Webhook host "${hostname}" is not a public address`)
  }

  const send = target.protocol === "https:" ? httpsRequest : httpRequest

  return new Promise<PostWebhookResult>((resolve, reject) => {
    const request = send(
      target,
      {
        method: "POST",
        headers: { ...headers, "content-length": String(Buffer.byteLength(body)) },
        lookup: exempt ? undefined : publicOnlyLookup,
        signal: AbortSignal.timeout(timeoutMs),
      },
      (response: IncomingMessage) => {
        let received = ""
        const finish = () => {
          resolve({ status: response.statusCode ?? 0, body: received.slice(0, maxResponseLength) })
        }

        response.setEncoding("utf8")
        response.on("data", (chunk: string) => {
          received += chunk
          if (received.length >= maxResponseLength) {
            finish()
            response.destroy()
          }
        })
        response.on("end", finish)
        response.on("error", reject)
      }
    )

    request.on("error", reject)
    request.end(body)
  })
}
