const V4_RE = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/
const V6_RE = /^(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,7}:|(?:[0-9a-f]{1,4}:){1,6}:[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,5}(?::[0-9a-f]{1,4}){1,2}|(?:[0-9a-f]{1,4}:){1,4}(?::[0-9a-f]{1,4}){1,3}|(?:[0-9a-f]{1,4}:){1,3}(?::[0-9a-f]{1,4}){1,4}|(?:[0-9a-f]{1,4}:){1,2}(?::[0-9a-f]{1,4}){1,5}|[0-9a-f]{1,4}:(?::[0-9a-f]{1,4}){1,6}|:(?:(?::[0-9a-f]{1,4}){1,7}|:)|fe80:(?::[0-9a-f]{0,4}){0,4}%[0-9a-z]+|::(?:ffff(?::0{1,4})?:)?(?:25[0-5]|(?:2[0-4]|1?\d)?\d)\.(?:25[0-5]|(?:2[0-4]|1?\d)?\d)\.(?:25[0-5]|(?:2[0-4]|1?\d)?\d)\.(?:25[0-5]|(?:2[0-4]|1?\d)?\d)|(?:[0-9a-f]{1,4}:){1,4}:(?:25[0-5]|(?:2[0-4]|1?\d)?\d)\.(?:25[0-5]|(?:2[0-4]|1?\d)?\d)\.(?:25[0-5]|(?:2[0-4]|1?\d)?\d)\.(?:25[0-5]|(?:2[0-4]|1?\d)?\d)$/i

export function isIpAddress(value) {
  const address = String(value || '').toLowerCase().replace(/^\[|\]$/g, '')
  if (V4_RE.test(address)) return 4
  if (address.includes(':') && V6_RE.test(address)) return 6
  return 0
}

function denoRecords(hostname) {
  const resolve = globalThis.Deno?.resolveDns
  if (typeof resolve !== 'function') return null
  return Promise.all([
    resolve(hostname, { recordType: 'A' }).catch(() => []),
    resolve(hostname, { recordType: 'AAAA' }).catch(() => []),
  ]).then(([a, aaaa]) => [
    ...a.map((address) => ({ address, family: 4 })),
    ...aaaa.map((address) => ({ address, family: 6 })),
  ])
}

export async function defaultLookup(hostname) {
  const records = denoRecords(hostname)
  if (records) return records
  if (globalThis.process?.versions?.node) {
    const importModule = globalThis.Function('specifier', 'return import(specifier)')
    const dns = await importModule('node:dns/promises')
    return dns.lookup(hostname, { all: true, verbatim: true })
  }
  return []
}
