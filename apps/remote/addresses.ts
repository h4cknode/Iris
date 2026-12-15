/** Where this computer answers a device, and whom it answers: private addresses only. */
import { networkInterfaces } from "node:os";

/**
 * The addresses a device may reach this computer at, as they are now: those of its local networks,
 * and the one a private VPN gave it, which answers wherever the device is.
 */
export function addresses(): string[] {
  return Object.values(networkInterfaces()).flat()
    .flatMap((each) => each?.family === "IPv4" && !each.internal ? [each.address] : [])
    .filter(isPrivate);
}

/** An address of a local network, of this machine or of a private VPN. */
export function isPrivate(address: string): boolean {
  const [a = -1, b = -1] = address.split(".").map(Number);
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b < 32) ||
    (a === 169 && b === 254) || isFar(address);
}

/** An address in the range no local network uses, where VPNs such as Tailscale put their machines. */
export function isFar(address: string): boolean {
  const [a = -1, b = -1] = address.split(".").map(Number);
  return a === 100 && b >= 64 && b < 128;
}
