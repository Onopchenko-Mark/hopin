import { isIPv4, isIPv6 } from "node:net";

// The 16-bit groups of an IPv6 address, with "::" expanded. An IPv4 tail
// (::ffff:1.2.3.4) stands for its two groups.
const groupsOf = (part) =>
  part ? part.split(":").flatMap((g) => (g.includes(".") ? [0, 0] : [g])) : [];

// Who a request comes from, for rate limits: an IPv4 address, or the /64 an
// IPv6 address is in, since one host usually holds a whole /64. An
// IPv4-mapped IPv6 address is its IPv4 address.
export function clientKey(ip) {
  const address = String(ip ?? "").split("%")[0];
  const mapped = /^::ffff:([\d.]+)$/i.exec(address)?.[1];
  if (mapped && isIPv4(mapped)) return mapped;
  if (!isIPv6(address)) return address;
  const [head, tail] = address.split("::");
  const left = groupsOf(head);
  const right = groupsOf(tail);
  const zeros = tail === undefined ? 0 : 8 - left.length - right.length;
  const groups = [...left, ...Array(zeros).fill(0), ...right];
  return `${groups
    .slice(0, 4)
    .map((g) => parseInt(g, 16).toString(16))
    .join(":")}::/64`;
}
